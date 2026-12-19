/**
 * Keystone service layer: one computation shared by the global page, the
 * Rovo agent actions and the MCP tools.
 */
import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import { analyze, taskProgress, DEFAULT_WEIGHTS, STATUS } from './engine/analyze.js';
import { buildSampleDataset, SAMPLE_PROJECT, SAMPLE_PROJECT_KEY } from './engine/sample.js';
import { applyAcceptances } from './engine/accept.js';
import { packIssue, unpackIssue } from './jira/normalise.js';
import { fetchProjectDataset, listProjects, jiraPost, jiraGet } from './jira/fetch.js';
import { fetchTeams } from './twg/teams.js';
import { getAcceptances, pruneLapsed } from './actions/accept.js';

const CHUNK = 400;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000;
const CACHE_VERSION = 'v6'; // bump when the packed issue format changes

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

export async function getWeights() {
  const stored = await kvs.get('settings:weights').catch(() => null);
  return { ...DEFAULT_WEIGHTS, ...(stored || {}) };
}

/**
 * Weights change the results for everyone on the site, so only Jira
 * administrators may change them. Checked as the user, on the server.
 */
export async function canEditWeights() {
  try {
    const res = await jiraGet(route`/rest/api/3/mypermissions?permissions=ADMINISTER`);
    return Boolean(res && res.permissions && res.permissions.ADMINISTER && res.permissions.ADMINISTER.havePermission);
  } catch (e) {
    return false;
  }
}

/** Jira administrators can see every project, so they may switch on alerts that read projects as the app. */
export const isJiraAdmin = () => canEditWeights();

/** ISO time an alert check last saw coverage change in a project (written by src/alerts.js). */
export const alertsChangedKey = (projectKey) => `alerts:changed:${projectKey}`;

export async function setWeights(weights) {
  if (!(await canEditWeights())) {
    const err = new Error('Only Jira administrators can change the weights, because they apply to everyone on this site.');
    err.status = 403;
    throw err;
  }
  const clean = {};
  for (const k of Object.keys(DEFAULT_WEIGHTS)) {
    const v = Number(weights && weights[k]);
    clean[k] = Number.isFinite(v) ? Math.max(0, Math.min(5, Math.round(v))) : DEFAULT_WEIGHTS[k];
  }
  if (!clean.assignee && !clean.commenter && !clean.reporter) clean.assignee = 1;
  await kvs.set('settings:weights', clean);
  return clean;
}

// ---------------------------------------------------------------------------
// Dataset cache (per user and project, so cached results never cross
// permission boundaries)
// ---------------------------------------------------------------------------

const metaKey = (accountId, projectKey) => `ds:${CACHE_VERSION}:${accountId}:${projectKey}:meta`;
const chunkKey = (accountId, projectKey, i) => `ds:${CACHE_VERSION}:${accountId}:${projectKey}:${i}`;

async function readCachedDataset(accountId, projectKey) {
  const meta = await kvs.get(metaKey(accountId, projectKey)).catch(() => null);
  if (!meta) return null;
  const chunks = await Promise.all(
    Array.from({ length: meta.chunks }, (_, i) => kvs.get(chunkKey(accountId, projectKey, i))),
  );
  if (chunks.some((c) => !c)) return null;
  return {
    project: meta.project,
    people: meta.people,
    teams: meta.teams || {},
    teamworkGraph: meta.teamworkGraph || 'unavailable',
    truncated: meta.truncated,
    windowMonths: meta.windowMonths,
    fetchedAt: meta.fetchedAt,
    issues: chunks.flat().map(unpackIssue),
  };
}

async function writeCachedDataset(accountId, projectKey, ds) {
  const packed = ds.issues.map(packIssue);
  const chunks = [];
  for (let i = 0; i < packed.length; i += CHUNK) chunks.push(packed.slice(i, i + CHUNK));
  await Promise.all(chunks.map((c, i) => kvs.set(chunkKey(accountId, projectKey, i), c)));
  await kvs.set(metaKey(accountId, projectKey), {
    project: ds.project,
    people: ds.people,
    teams: ds.teams,
    teamworkGraph: ds.teamworkGraph,
    truncated: ds.truncated,
    windowMonths: ds.windowMonths,
    fetchedAt: ds.fetchedAt,
    chunks: chunks.length,
  });
}

export async function clearCachedDataset(accountId, projectKey) {
  const meta = await kvs.get(metaKey(accountId, projectKey)).catch(() => null);
  if (!meta) return;
  await Promise.all(
    Array.from({ length: meta.chunks }, (_, i) => kvs.delete(chunkKey(accountId, projectKey, i)).catch(() => null)),
  );
  await kvs.delete(metaKey(accountId, projectKey)).catch(() => null);
}

async function loadDataset(accountId, projectKey, { refresh = false } = {}) {
  if (projectKey === SAMPLE_PROJECT_KEY) {
    return { ...buildSampleDataset(), teams: {}, teamworkGraph: 'skipped' };
  }
  if (!refresh) {
    const [cached, changedAt] = await Promise.all([
      readCachedDataset(accountId, projectKey),
      kvs.get(alertsChangedKey(projectKey)).catch(() => null),
    ]);
    const fresh = cached && Date.now() - Date.parse(cached.fetchedAt) < STALE_AFTER_MS;
    // An alert check saw coverage change after this copy was read: read again.
    const overtaken = cached && changedAt && Date.parse(changedAt) > Date.parse(cached.fetchedAt);
    if (fresh && !overtaken) return { ...cached, fromCache: true };
  }
  const ds = await fetchProjectDataset(projectKey);

  // Teamwork Graph enrichment for the people the suggestion rule will compare.
  const weights = await getWeights();
  const first = analyze(ds, { weights });
  const ids = new Set();
  for (const a of first.areas) {
    ids.add(a.ownerAccountId);
    if (a.suggestion) {
      ids.add(a.suggestion.accountId);
      a.suggestion.alternatives.forEach((c) => ids.add(c.accountId));
    }
  }
  const { status, teams } = await fetchTeams([...ids]);
  const full = { ...ds, teams, teamworkGraph: status };
  try {
    await writeCachedDataset(accountId, projectKey, full);
  } catch (e) {
    console.warn(`Keystone: could not cache dataset (${e.message})`);
  }
  return { ...full, fromCache: false };
}

// ---------------------------------------------------------------------------
// Knowledge-sharing tasks created by Keystone
// ---------------------------------------------------------------------------

export const tasksKey = (projectKey) => `tasks:${projectKey}`;

export async function getTaskRecords(projectKey) {
  return (await kvs.get(tasksKey(projectKey)).catch(() => null)) || {};
}

export async function withLiveTaskStatus(records) {
  const keys = Object.values(records).map((r) => r.issueKey);
  if (!keys.length) return {};
  const live = {};
  let fetched = false;
  try {
    const res = await jiraPost(route`/rest/api/3/search/jql`, {
      jql: `key in (${keys.map((k) => `"${k}"`).join(',')})`,
      fields: ['status', 'assignee'],
      maxResults: 100,
    });
    for (const i of res.issues || []) {
      live[i.key] = {
        status: i.fields.status && i.fields.status.name,
        statusCategory: i.fields.status && i.fields.status.statusCategory && i.fields.status.statusCategory.key,
      };
    }
    fetched = true;
  } catch (e) {
    // fall through: tasks are shown without live status
  }
  const out = {};
  for (const [areaId, r] of Object.entries(records)) {
    if (fetched && !live[r.issueKey]) continue; // deleted, or not visible to this user
    out[areaId] = { ...r, ...(live[r.issueKey] || {}) };
  }
  return out;
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export async function getProjects() {
  let projects = [];
  let error = null;
  try {
    projects = await listProjects();
  } catch (e) {
    error = e.message;
  }
  return { projects, sample: SAMPLE_PROJECT, error };
}

/**
 * Full analysis plus everything needed to show the working: issue details,
 * people, knowledge tasks and data-source status.
 */
export async function getAnalysis(accountId, projectKey, { refresh = false, includeIssues = true } = {}) {
  const [ds, weights] = await Promise.all([loadDataset(accountId, projectKey, { refresh }), getWeights()]);
  const result = analyze(ds, { weights, teams: ds.teams });

  const isSample = projectKey === SAMPLE_PROJECT_KEY;
  const tasks = isSample ? {} : await withLiveTaskStatus(await getTaskRecords(projectKey));
  const areaById = new Map(result.areas.map((a) => [a.id, a]));
  for (const [areaId, t] of Object.entries(tasks)) t.progress = taskProgress(t, areaById.get(areaId));

  // Areas a person has marked as expected leave the map and the headline, but
  // only while their acceptance holds. A failed read means nothing is accepted.
  const acceptance = applyAcceptances(result.areas, result.summary, isSample ? {} : await getAcceptances(projectKey));
  if (acceptance.lapsed.length) {
    // The areas are already back on the map; tidying storage must not block the page.
    pruneLapsed(projectKey, acceptance.lapsed).catch(() => null);
  }

  const issues = {};
  if (includeIssues) {
    for (const i of ds.issues) {
      issues[i.key] = {
        key: i.key,
        summary: i.summary,
        status: i.status,
        statusCategory: i.statusCategory,
        issueType: i.issueType,
        assignee: i.assignee,
      };
    }
  }

  const people = {};
  for (const [id, p] of Object.entries(ds.people || {})) {
    people[id] = { accountId: id, displayName: p.displayName, kind: p.kind };
  }

  return {
    project: isSample ? SAMPLE_PROJECT : { key: projectKey, ...(ds.project || {}) },
    isSample,
    computedAt: ds.fetchedAt,
    fromCache: Boolean(ds.fromCache),
    truncated: Boolean(ds.truncated),
    windowMonths: ds.windowMonths === undefined ? 12 : ds.windowMonths,
    windowLabel: windowLabel(ds.windowMonths === undefined ? 12 : ds.windowMonths),
    sources: { jiraRest: !isSample, teamworkGraph: ds.teamworkGraph || 'skipped' },
    ...result,
    areas: acceptance.areas,
    summary: acceptance.summary,
    accepted: acceptance.accepted,
    canAccept: !isSample,
    tasks,
    issues,
    people,
    verdict: verdictFor(result),
  };
}

/** "last 12 months", or "all time" when the project was read in full. */
export const windowLabel = (months) => (months ? `last ${months} months` : 'all time');

/** Plain-language read on whether there is enough history to trust the map. */
function verdictFor(result) {
  const { issueCount, activePeople, areaCount } = result.summary;
  if (issueCount === 0) {
    return { level: 'empty', message: 'This project has no issues you can see yet.' };
  }
  if (activePeople === 0) {
    return {
      level: 'single',
      message: `None of the ${issueCount} issues here has been assigned to, commented on or reported by a person yet, so there is no work to learn coverage from.`,
    };
  }
  if (activePeople < 2) {
    return {
      level: 'single',
      message:
        'Only one person has worked in this project, so every area is held by one person. Coverage needs at least two people to mean anything.',
    };
  }
  if (issueCount < 8 || areaCount < 2) {
    return {
      level: 'thin-history',
      message: `There are only ${issueCount} issues across ${areaCount} ${areaCount === 1 ? 'area' : 'areas'}, so treat this map as a first look.`,
    };
  }
  return { level: 'ok', message: null };
}

export { STATUS, SAMPLE_PROJECT_KEY };

/**
 * Update one issue in this user's cached dataset after Keystone itself changed
 * it (for example an assignment from the issue panel), so the page reflects it
 * without re-reading the whole project.
 */
export async function patchCachedIssue(accountId, projectKey, issueKey, patch) {
  const cached = await readCachedDataset(accountId, projectKey);
  if (!cached) return false;
  const issue = cached.issues.find((i) => i.key === issueKey);
  if (!issue) return false;
  patch(issue);
  await writeCachedDataset(accountId, projectKey, cached);
  return true;
}
