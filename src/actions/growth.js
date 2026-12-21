/**
 * Pairing sessions, handover notes and onboarding: the three ways Keystone
 * turns a fragile area into a shared one. The plans are computed by the pure
 * functions in engine/growth.js; this module reads and writes Jira.
 *
 * Every Jira write runs as the signed-in user, so Jira's own permissions
 * (Create issues, Assign issues) still apply. Tasks Keystone creates carry the
 * keystone-knowledge-share label, so they never count as coverage themselves.
 */
import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import { getAnalysis, withLiveTaskStatus, patchCachedIssue, SAMPLE_PROJECT_KEY } from '../service.js';
import { jiraPost, jiraPut, taskIssueType, assignableUsers } from '../jira/fetch.js';
import { createIssue, taskLabels, areaPlacement } from './tasks.js';
import { STATUS } from '../engine/analyze.js';
import {
  pairingPlan,
  onboardingMatrix,
  onboardingPlan,
  PAIRING_LABEL,
  HANDOVER_LABEL,
  isoDate,
  addWorkdays,
  reservedIssueKeys,
} from '../engine/growth.js';
import { buildPairingDescription, buildHandoverDescription } from './description.js';

export const pairingKey = (projectKey) => `pairing:${projectKey}`;
export const handoverKey = (projectKey) => `handover:${projectKey}`;

const longDay = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const readRecords = async (key) => (await kvs.get(key).catch(() => null)) || {};
const today = () => isoDate(new Date());
const READ_ONLY = {
  ok: false,
  message: 'The sample project is read-only, so nothing was created in Jira. Seed demo issues into one of your projects to try it.',
};

/** Pairing and handover records with live Jira status; deleted issues drop out. */
export async function getGrowthRecords(projectKey) {
  if (projectKey === SAMPLE_PROJECT_KEY) return { pairings: {}, handovers: {} };
  const [p, h] = await Promise.all([readRecords(pairingKey(projectKey)), readRecords(handoverKey(projectKey))]);
  const [pairings, handovers] = await Promise.all([withLiveTaskStatus(p), withLiveTaskStatus(h)]);
  return { pairings, handovers };
}

/** Everything the page needs for the three features, from an analysis it already has. */
export async function growthFor(analysis, projectKey) {
  const { pairings, handovers } = await getGrowthRecords(projectKey);
  return {
    pairing: pairingPlan(analysis, { today: today(), scheduled: pairings, issues: analysis.issues }),
    handovers: Object.fromEntries(
      Object.entries(handovers).map(([areaId, r]) => [
        areaId,
        { issueKey: r.issueKey, status: r.status || null, statusCategory: r.statusCategory || null },
      ]),
    ),
    matrix: onboardingMatrix(analysis),
  };
}

const bestEffort = (p) => p.catch(() => null);
const addWatcher = (issueKey, accountId) =>
  bestEffort(jiraPost(route`/rest/api/3/issue/${issueKey}/watchers`, accountId));
const relate = (fromKey, toKey) =>
  bestEffort(
    jiraPost(route`/rest/api/3/issueLink`, {
      type: { name: 'Relates' },
      inwardIssue: { key: fromKey },
      outwardIssue: { key: toKey },
    }),
  );
const withoutNote = (dropped) =>
  dropped.length ? ` (without ${dropped.join(', ')}, which this project's create screen does not allow)` : '';

// ---------------------------------------------------------------------------
// Pairing
// ---------------------------------------------------------------------------

export async function schedulePairing(accountId, { projectKey, areaId }) {
  if (projectKey === SAMPLE_PROJECT_KEY) return READ_ONLY;
  const analysis = await getAnalysis(accountId, projectKey);
  const area = analysis.areas.find((a) => a.id === areaId);
  if (!area) return { ok: false, message: 'That area is no longer in the latest analysis. Refresh and try again.' };

  const { pairings } = await getGrowthRecords(projectKey);
  const plan = pairingPlan(analysis, { today: today(), scheduled: pairings, issues: analysis.issues }).find(
    (p) => p.areaId === areaId,
  );
  if (!plan) return { ok: false, message: `${area.name} has no pairing to plan: it needs open work and a suggested second person.` };
  if (plan.scheduled) {
    return { ok: true, alreadyExists: true, issueKey: plan.scheduled.issueKey, message: `${plan.scheduled.issueKey} already schedules pairing on ${area.name}.` };
  }

  const type = await taskIssueType(projectKey);
  if (!type) return { ok: false, message: 'This project has no standard issue type Keystone can use for a task.' };

  const { created, dropped } = await createIssue(
    {
      project: { key: projectKey },
      issuetype: { id: type.id },
      summary: `Pair on ${area.name}: ${plan.owner.displayName} and ${plan.partner.displayName}`.slice(0, 250),
      labels: taskLabels(area, PAIRING_LABEL),
      description: buildPairingDescription(plan),
    },
    {
      assignee: { accountId: plan.partner.accountId },
      duedate: plan.sessions[0].date,
      ...areaPlacement(area),
    },
  );
  await Promise.all([
    addWatcher(created.key, plan.owner.accountId),
    plan.issueKey ? relate(created.key, plan.issueKey) : null,
  ]);

  const records = await readRecords(pairingKey(projectKey));
  records[areaId] = {
    issueKey: created.key,
    areaName: area.name,
    ownerAccountId: plan.owner.accountId,
    ownerName: plan.owner.displayName,
    partnerAccountId: plan.partner.accountId,
    partnerName: plan.partner.displayName,
    pairIssueKey: plan.issueKey,
    sessions: plan.sessions,
    createdAt: new Date().toISOString(),
    createdBy: accountId,
  };
  await kvs.set(pairingKey(projectKey), records);

  return {
    ok: true,
    issueKey: created.key,
    message: `Created ${created.key}${withoutNote(dropped)}: ${plan.partner.displayName} pairs with ${plan.owner.displayName} on ${longDay(plan.sessions[0].date)} and ${longDay(plan.sessions[1].date)}.`,
  };
}

// ---------------------------------------------------------------------------
// Handover notes
// ---------------------------------------------------------------------------

export async function createHandover(accountId, { projectKey, areaId, fromIssueKey }) {
  if (projectKey === SAMPLE_PROJECT_KEY) return READ_ONLY;
  const analysis = await getAnalysis(accountId, projectKey);
  // A handover note is most useful exactly where one owner is expected, so accepted areas count too.
  const area = [...analysis.areas, ...(analysis.accepted || [])].find((a) => a.id === areaId);
  if (!area) return { ok: false, message: 'That area is no longer in the latest analysis. Refresh and try again.' };
  if (area.status === STATUS.COVERED) return { ok: false, message: `${area.name} is already shared across several people.` };

  const { handovers } = await getGrowthRecords(projectKey);
  if (handovers[areaId]) {
    return { ok: true, alreadyExists: true, issueKey: handovers[areaId].issueKey, message: `${handovers[areaId].issueKey} is the handover note for ${area.name}.` };
  }

  const type = await taskIssueType(projectKey);
  if (!type) return { ok: false, message: 'This project has no standard issue type Keystone can use for a task.' };

  const { created, dropped } = await createIssue(
    {
      project: { key: projectKey },
      issuetype: { id: type.id },
      summary: `Handover note: ${area.name}`.slice(0, 250),
      labels: taskLabels(area, HANDOVER_LABEL),
      description: buildHandoverDescription(area, fromIssueKey || null),
    },
    { assignee: { accountId: area.ownerAccountId }, duedate: addWorkdays(today(), 5), ...areaPlacement(area) },
  );
  if (fromIssueKey) await relate(created.key, fromIssueKey);

  const records = await readRecords(handoverKey(projectKey));
  records[areaId] = {
    issueKey: created.key,
    areaName: area.name,
    ownerAccountId: area.ownerAccountId,
    fromIssueKey: fromIssueKey || null,
    createdAt: new Date().toISOString(),
    createdBy: accountId,
  };
  await kvs.set(handoverKey(projectKey), records);

  return {
    ok: true,
    issueKey: created.key,
    message: `Created ${created.key}${withoutNote(dropped)}, assigned to ${area.ownerName} and due in five working days.`,
  };
}

/** The handover record for one area, with live status (null when there is none, or it was deleted). */
export async function handoverFor(projectKey, areaId) {
  if (!areaId || projectKey === SAMPLE_PROJECT_KEY) return null;
  const records = await readRecords(handoverKey(projectKey));
  if (!records[areaId]) return null;
  const live = await withLiveTaskStatus({ [areaId]: records[areaId] });
  return live[areaId] || null;
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

const SAMPLE_NEWCOMER = { accountId: 'sample:NEW', displayName: 'Alex Rivera (example new joiner)' };

/** People who could be onboarded, alphabetically, each marked if they have no history in the project yet. */
async function onboardingCandidates(analysis, projectKey) {
  const known = new Set();
  for (const a of analysis.areas) for (const c of a.contributors) known.add(c.accountId);

  let people;
  if (analysis.isSample) {
    people = [SAMPLE_NEWCOMER, ...Object.values(analysis.people).filter((p) => p.kind !== 'app')];
  } else {
    try {
      people = await assignableUsers(projectKey);
    } catch (e) {
      people = Object.values(analysis.people).filter((p) => p.kind === 'atlassian');
    }
  }
  return people
    .map((p) => ({ accountId: p.accountId, displayName: p.displayName, isNew: !known.has(p.accountId) }))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** Onboarding plan that never offers a scheduled pairing's issue and avoids a proposed one's. */
function onboardingFor(analysis, personId, pairings) {
  const proposed = pairingPlan(analysis, { today: today(), scheduled: pairings, issues: analysis.issues })
    .filter((p) => !p.scheduled && p.issueKey)
    .map((p) => p.issueKey);
  return onboardingPlan(analysis, personId, {
    issues: analysis.issues,
    reserved: reservedIssueKeys(pairings),
    avoid: new Set(proposed),
  });
}

export async function getOnboarding(accountId, { projectKey, personId }) {
  const analysis = await getAnalysis(accountId, projectKey);
  const candidates = await onboardingCandidates(analysis, projectKey);
  const { pairings } = personId ? await getGrowthRecords(projectKey) : { pairings: {} };
  const plan = personId ? onboardingFor(analysis, personId, pairings) : null;
  return { candidates, plan };
}

/**
 * Give a new team member the first issue Keystone suggested in an area. The pick
 * is re-checked against a fresh plan, so the page cannot be used to assign
 * arbitrary issues, and the mentor is added as a watcher.
 */
export async function assignStarter(accountId, { projectKey, personId, issueKey }) {
  if (projectKey === SAMPLE_PROJECT_KEY) return READ_ONLY;
  const [analysis, { pairings }] = await Promise.all([getAnalysis(accountId, projectKey), getGrowthRecords(projectKey)]);
  const plan = onboardingFor(analysis, personId, pairings);
  const pick = plan.areas.find((p) => p.issueKey === issueKey);
  if (!pick) return { ok: false, message: `${issueKey} is no longer a suggested first issue. Refresh to see the current plan.` };
  const person = (await onboardingCandidates(analysis, projectKey)).find((c) => c.accountId === personId);
  const name = person ? person.displayName : 'them';

  try {
    await jiraPut(route`/rest/api/3/issue/${issueKey}/assignee`, { accountId: personId });
  } catch (e) {
    const why =
      e.status === 403
        ? 'you do not have the Assign issues permission in this project'
        : e.status === 400
          ? `${name} cannot be assigned issues in this project`
          : `Jira answered ${e.status || 'with an error'}`;
    return { ok: false, message: `Could not assign ${issueKey}: ${why}.` };
  }
  await addWatcher(issueKey, pick.mentor.accountId);
  await patchCachedIssue(accountId, projectKey, issueKey, (i) => {
    i.assignee = personId;
    if (!i.assigneeHistory.includes(personId)) i.assigneeHistory.push(personId);
  }).catch(() => false);

  return {
    ok: true,
    message: `${issueKey} is now with ${name}, with ${pick.mentor.displayName} watching it as mentor for ${pick.areaName}.`,
  };
}
