/**
 * Jira REST access. Every read runs as the signed-in user, so Keystone never
 * shows anyone an issue they could not open in Jira themselves.
 */
import api, { route } from '@forge/api';
import { normaliseIssue, applyAssigneeHistory, personFromJira } from './normalise.js';

export const WINDOW_MONTHS = 12;
export const ISSUE_CAP = 1500;
const SEARCH_PAGE = 100;
const CHANGELOG_BATCH = 1000;
const COMMENT_FETCH_LIMIT = 60; // issues whose embedded comment list was truncated
/**
 * Forge stops a UI resolver after 25 seconds. Issue search gets this much of
 * it; history and comment enrichment stop early past the overall budget, so a
 * very large project returns a smaller, honest map instead of timing out.
 */
const SEARCH_BUDGET_MS = 12000;
const TOTAL_BUDGET_MS = 18000;

export class JiraError extends Error {
  constructor(message, status, detail) {
    super(message);
    this.status = status;
    this.detail = detail;
  }
}

async function jira(method, path, body, { asApp = false } = {}) {
  const requester = asApp ? api.asApp() : api.asUser();
  const res = await requester.requestJira(path, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    json = { raw: text };
  }
  if (!res.ok) {
    const msg =
      (json && json.errorMessages && json.errorMessages.join(' ')) ||
      (json && json.errors && Object.values(json.errors).join(' ')) ||
      `Jira returned ${res.status}`;
    throw new JiraError(msg, res.status, json);
  }
  return json;
}

export const jiraGet = (path) => jira('GET', path);
export const jiraPost = (path, body) => jira('POST', path, body);
export const jiraPut = (path, body) => jira('PUT', path, body);
export const jiraDelete = (path) => jira('DELETE', path);

/**
 * Reads for the project dataset. As the user everywhere a person is looking;
 * as the app only for at-risk alert checks, which run from Jira issue events
 * with no user behind them and are switched on by a Jira administrator.
 */
const USER_IO = { get: (path) => jira('GET', path), post: (path, body) => jira('POST', path, body) };
const APP_IO = {
  get: (path) => jira('GET', path, undefined, { asApp: true }),
  post: (path, body) => jira('POST', path, body, { asApp: true }),
};
export const appGet = APP_IO.get;
export const appPost = APP_IO.post;

/** Projects the user can browse, most recently active first. */
export async function listProjects() {
  const projects = [];
  let startAt = 0;
  for (let page = 0; page < 5; page += 1) {
    const res = await jiraGet(
      route`/rest/api/3/project/search?startAt=${startAt}&maxResults=50&expand=insight&action=browse`,
    );
    for (const p of res.values || []) {
      if (p.archived) continue;
      projects.push({
        key: p.key,
        id: p.id,
        name: p.name,
        avatarUrl: (p.avatarUrls && p.avatarUrls['24x24']) || null,
        style: p.style || null,
        issueCount: (p.insight && p.insight.totalIssueCount) || 0,
        lastIssueUpdate: (p.insight && p.insight.lastIssueUpdateTime) || null,
      });
    }
    if (res.isLast !== false) break;
    startAt += 50;
  }
  projects.sort((a, b) => String(b.lastIssueUpdate || '').localeCompare(String(a.lastIssueUpdate || '')));
  return projects;
}

const SEARCH_FIELDS = [
  'summary', 'status', 'issuetype', 'components', 'labels', 'parent',
  'reporter', 'assignee', 'comment', 'issuelinks', 'updated',
];

/**
 * Below this many issues in the 12-month window, Keystone reads the whole
 * project instead. Quiet projects and demo sites (whose sample data carries
 * old dates) would otherwise show a map built from a handful of issues.
 */
export const MIN_WINDOW_ISSUES = 30;

/** Fetch the project's recent issues (or all of them, if recent ones are few), plus history. */
export async function fetchProjectDataset(projectKey, { asApp = false } = {}) {
  const io = asApp ? APP_IO : USER_IO;
  const started = Date.now();
  const searchDeadline = started + SEARCH_BUDGET_MS;
  const deadline = started + TOTAL_BUDGET_MS;
  const safeKey = projectKey.replace(/"/g, '');
  let people = {};
  let found = await searchIssues(
    `project = "${safeKey}" AND updated >= -${WINDOW_MONTHS * 30}d ORDER BY updated DESC`,
    people,
    searchDeadline,
    io,
  );
  let windowMonths = WINDOW_MONTHS;
  if (found.issues.length < MIN_WINDOW_ISSUES && !found.truncated) {
    const allPeople = {};
    const all = await searchIssues(`project = "${safeKey}" ORDER BY updated DESC`, allPeople, searchDeadline, io);
    if (all.issues.length > found.issues.length) {
      found = all;
      people = allPeople;
      windowMonths = null; // all time
    }
  }
  const { issues, truncated } = found;

  await Promise.all([
    fillAssigneeHistory(issues, people, deadline, io),
    fillTruncatedComments(issues, people, deadline, io),
  ]);
  await fillUserTypes(people, io);

  return {
    project: { key: projectKey },
    issues: issues.map(({ commentTotal, commentsFetched, updated, ...rest }) => rest),
    people,
    truncated,
    windowMonths,
    fetchedAt: new Date().toISOString(),
  };
}

async function searchIssues(jql, people, deadline = Infinity, io = USER_IO) {
  const issues = [];
  let nextPageToken;
  let truncated = false;
  do {
    const res = await io.post(route`/rest/api/3/search/jql`, {
      jql,
      fields: SEARCH_FIELDS,
      maxResults: SEARCH_PAGE,
      ...(nextPageToken ? { nextPageToken } : {}),
    });
    for (const raw of res.issues || []) issues.push(normaliseIssue(raw, people));
    nextPageToken = res.nextPageToken;
    if (issues.length >= ISSUE_CAP) {
      truncated = Boolean(nextPageToken) || issues.length > ISSUE_CAP;
      issues.length = Math.min(issues.length, ISSUE_CAP);
      break;
    }
    if (nextPageToken && Date.now() > deadline) {
      truncated = true;
      break;
    }
  } while (nextPageToken);
  return { issues, truncated };
}

async function fillAssigneeHistory(issues, people, deadline = Infinity, io = USER_IO) {
  if (!issues.length) return;
  try {
    for (let i = 0; i < issues.length; i += CHANGELOG_BATCH) {
      const batch = issues.slice(i, i + CHANGELOG_BATCH).map((x) => x.id);
      let token;
      const logs = [];
      let guard = 0;
      do {
        const res = await io.post(route`/rest/api/3/changelog/bulkfetch`, {
          issueIdsOrKeys: batch,
          fieldIds: ['assignee'],
          maxResults: 1000,
          ...(token ? { nextPageToken: token } : {}),
        });
        logs.push(...((res && res.issueChangeLogs) || []));
        token = res && res.nextPageToken;
        guard += 1;
      } while (token && guard < 20 && Date.now() < deadline);
      applyAssigneeHistory(issues, logs, people);
    }
  } catch (e) {
    // Bulk changelog unavailable: fall back to per-issue changelog for the
    // most recent issues, in small parallel batches.
    console.warn(`Keystone: bulk changelog failed (${e.message}); using per-issue fallback`);
    const subset = issues.slice(0, 300);
    for (let i = 0; i < subset.length && Date.now() < deadline; i += 10) {
      const chunk = subset.slice(i, i + 10);
      const results = await Promise.all(
        chunk.map((issue) =>
          io.get(route`/rest/api/3/issue/${issue.id}/changelog?maxResults=100`)
            .then((r) => ({ issueId: issue.id, changeHistories: (r && r.values) || [] }))
            .catch(() => null),
        ),
      );
      applyAssigneeHistory(issues, results.filter(Boolean), people);
    }
  }
}

async function fillTruncatedComments(issues, people, deadline = Infinity, io = USER_IO) {
  const truncated = issues.filter((i) => i.commentTotal > i.commentsFetched).slice(0, COMMENT_FETCH_LIMIT);
  for (let i = 0; i < truncated.length && Date.now() < deadline; i += 10) {
    await Promise.all(
      truncated.slice(i, i + 10).map(async (issue) => {
        try {
          const res = await io.get(route`/rest/api/3/issue/${issue.id}/comment?maxResults=100&orderBy=-created`);
          const ids = new Set(issue.commenters);
          for (const c of (res && res.comments) || []) {
            const p = personFromJira(c.author);
            if (!p) continue;
            if (!people[p.accountId]) people[p.accountId] = p;
            ids.add(p.accountId);
          }
          issue.commenters = [...ids];
        } catch (e) {
          // keep the embedded comments we already have
        }
      }),
    );
  }
}

/** Resolve account type for people only seen in changelogs, so bots are excluded. */
async function fillUserTypes(people, io = USER_IO) {
  const unknown = Object.values(people).filter((p) => p.displayName === 'Unknown person' || !p.kind);
  for (let i = 0; i < unknown.length; i += 50) {
    const ids = unknown.slice(i, i + 50).map((p) => p.accountId);
    try {
      const params = new URLSearchParams({ maxResults: '50' });
      ids.forEach((id) => params.append('accountId', id));
      const res = await io.get(route`/rest/api/3/user/bulk?${params}`);
      for (const u of (res && res.values) || []) {
        const p = personFromJira(u);
        if (p) people[p.accountId] = p;
      }
    } catch (e) {
      // names stay as recorded in the changelog
    }
  }
}

/** Current user. */
export async function getMyself() {
  return jiraGet(route`/rest/api/3/myself`);
}

/** Users who can be assigned issues in the project (for demo data). */
export async function assignableUsers(projectKey) {
  const res = await jiraGet(route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=50`);
  return (res || []).map(personFromJira).filter((p) => p && p.kind === 'atlassian' && p.active);
}

/** Pick the best standard issue type for a task in this project. */
export async function taskIssueType(projectKey) {
  const res = await jiraGet(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes?maxResults=50`);
  const types = ((res && (res.issueTypes || res.values)) || []).filter((t) => !t.subtask);
  const prefer = ['task', 'story', 'improvement'];
  for (const name of prefer) {
    const hit = types.find((t) => String(t.name).toLowerCase() === name);
    if (hit) return hit;
  }
  return types.find((t) => t.hierarchyLevel === 0 || t.hierarchyLevel === undefined) || types[0] || null;
}
