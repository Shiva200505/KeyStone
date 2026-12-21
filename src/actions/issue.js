/**
 * Keystone on a Jira issue (jira:issueContext). Shows which area the issue
 * belongs to and, when that area depends on one person, offers to give the
 * issue to the suggested second person: knowledge spreads by doing the work.
 */
import { route } from '@forge/api';
import { getAnalysis, patchCachedIssue } from '../service.js';
import { issueNudge, STATUS } from '../engine/analyze.js';
import { needsHandover } from '../engine/growth.js';
import { handoverFor } from './growth.js';
import { normaliseIssue } from '../jira/normalise.js';
import { jiraGet, jiraPut } from '../jira/fetch.js';

const FIELDS = 'summary,status,issuetype,components,labels,parent,assignee';

async function liveIssue(issueKey) {
  const raw = await jiraGet(route`/rest/api/3/issue/${issueKey}?fields=${FIELDS}`);
  const people = {};
  const issue = normaliseIssue(raw, people);
  return { issue, people, projectKey: raw.fields && raw.fields.project ? raw.fields.project.key : null };
}

function nameOf(accountId, analysis, people) {
  if (!accountId) return null;
  return (
    (people[accountId] && people[accountId].displayName) ||
    (analysis.people[accountId] && analysis.people[accountId].displayName) ||
    'Unknown person'
  );
}

export async function getIssueCoverage(accountId, { issueKey, projectKey }) {
  if (!issueKey || !projectKey) throw new Error('Keystone needs an issue and a project.');
  const [analysis, live] = await Promise.all([
    getAnalysis(accountId, projectKey, { includeIssues: false }),
    liveIssue(issueKey),
  ]);
  let nudge = issueNudge(analysis, live.issue);
  if (nudge.state === 'none' && analysis.accepted && analysis.accepted.length) {
    // The issue's area is marked as expected to have one owner: say so instead of "no information".
    const hit = issueNudge({ ...analysis, areas: analysis.accepted }, live.issue);
    const area = hit.area && analysis.accepted.find((a) => a.id === hit.area.id);
    if (area) nudge = { state: 'accepted', area: hit.area, acceptance: { reason: area.acceptance.reason, until: area.acceptance.until || null } };
  }
  const task = nudge.area ? analysis.tasks[nudge.area.id] || null : null;
  const handover = nudge.area && nudge.area.status !== STATUS.COVERED ? await handoverFor(projectKey, nudge.area.id) : null;
  return {
    ...nudge,
    viewerIsOwner: Boolean(nudge.area && nudge.area.ownerAccountId === accountId),
    askHandover: needsHandover(nudge, handover),
    handover: handover ? { issueKey: handover.issueKey, status: handover.status || null, statusCategory: handover.statusCategory || null } : null,
    issueKey,
    projectKey,
    assigneeName: nameOf(nudge.assignee, analysis, live.people),
    task: task ? { issueKey: task.issueKey, status: task.status || null } : null,
    computedAt: analysis.computedAt,
    truncated: analysis.truncated,
  };
}

/**
 * Assign the issue to the area's suggested second person (or one of the listed
 * alternatives). The choice is re-checked on the server, so the panel cannot
 * be used to assign arbitrary people, and Jira still enforces the user's own
 * Assign issues permission because the call runs as the user.
 */
export async function assignForCover(accountId, { issueKey, projectKey, assigneeAccountId }) {
  const current = await getIssueCoverage(accountId, { issueKey, projectKey });
  if (current.state !== 'nudge' || !current.suggestion) {
    return { ok: false, message: 'This issue no longer needs a second person. Refresh to see why.' };
  }
  const allowed = [current.suggestion, ...current.suggestion.alternatives];
  const pick = allowed.find((p) => p.accountId === assigneeAccountId);
  if (!pick) return { ok: false, message: 'That person is not one of the suggested people for this area.' };

  try {
    await jiraPut(route`/rest/api/3/issue/${issueKey}/assignee`, { accountId: pick.accountId });
  } catch (e) {
    const why =
      e.status === 403
        ? 'you do not have the Assign issues permission in this project'
        : e.status === 400
          ? `${pick.displayName} cannot be assigned issues in this project`
          : `Jira answered ${e.status || 'with an error'}`;
    return { ok: false, message: `Could not assign ${issueKey}: ${why}.` };
  }

  await patchCachedIssue(accountId, projectKey, issueKey, (i) => {
    i.assignee = pick.accountId;
    if (!i.assigneeHistory.includes(pick.accountId)) i.assigneeHistory.push(pick.accountId);
  }).catch(() => false);

  const areaWord = current.area.status === STATUS.AT_RISK ? 'the only person who knows' : 'the main person on';
  return {
    ok: true,
    message: `${issueKey} is now with ${pick.displayName}. ${current.area.ownerName} is ${areaWord} ${current.area.name}, so ask them to review or pair on it.`,
  };
}
