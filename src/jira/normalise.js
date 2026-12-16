/**
 * Turn raw Jira REST payloads into the compact dataset the engine reads.
 * Pure functions, unit tested in test/normalise.test.js.
 */

const EPIC_NAMES = new Set(['epic']);

/**
 * Service and demo accounts that are typed as ordinary users (for example
 * "field-demo-bot" or "Automation for Jira") must never count as people who
 * know an area or be suggested as cover.
 */
const BOT_NAME = /(^|[\s_.-])bot\d*$|\bbot\b|^automation for jira$|^jira (service management )?widget$/i;
// Integration service accounts that Jira types as ordinary users (for example
// "OneAtlassian Bitbucket" or "GitHub for Jira"): named after a tool, not a person.
const INTEGRATION_NAME =
  /\b(bitbucket|github|gitlab|jenkins|circleci|bamboo|opsgenie|statuspage|sonarqube|dependabot|renovate|service account|integration user|system user)\d*\b/i;
export const looksLikeBot = (name) => {
  const n = String(name || '').trim();
  return BOT_NAME.test(n) || INTEGRATION_NAME.test(n);
};

export function personFromJira(user) {
  if (!user || !user.accountId) return null;
  return {
    accountId: user.accountId,
    displayName: user.displayName || 'Unknown person',
    avatarUrl: (user.avatarUrls && (user.avatarUrls['48x48'] || user.avatarUrls['24x24'])) || null,
    kind:
      user.accountType === 'app' || looksLikeBot(user.displayName)
        ? 'app'
        : user.accountType === 'customer'
          ? 'customer'
          : 'atlassian',
    active: user.active !== false,
  };
}

/** Normalise one issue from POST /rest/api/3/search/jql. */
export function normaliseIssue(raw, people) {
  const f = raw.fields || {};
  const remember = (u) => {
    const p = personFromJira(u);
    if (p && !people[p.accountId]) people[p.accountId] = p;
    return p ? p.accountId : null;
  };

  const parent = f.parent || null;
  const parentType = parent && parent.fields && parent.fields.issuetype;
  const parentIsEpic = Boolean(
    parentType && (parentType.hierarchyLevel === 1 || EPIC_NAMES.has(String(parentType.name || '').toLowerCase())),
  );

  const comments = (f.comment && f.comment.comments) || [];
  const commenters = [...new Set(comments.map((c) => remember(c.author)).filter(Boolean))];

  const links = [];
  for (const l of f.issuelinks || []) {
    const other = l.outwardIssue || l.inwardIssue;
    if (other && other.key) links.push(other.key);
  }

  const type = f.issuetype || {};
  return {
    key: raw.key,
    id: raw.id,
    summary: f.summary || '',
    status: (f.status && f.status.name) || 'Unknown',
    statusCategory: (f.status && f.status.statusCategory && f.status.statusCategory.key) || 'new',
    issueType: type.name || 'Issue',
    isSubtask: Boolean(type.subtask),
    isEpic: type.hierarchyLevel === 1 || EPIC_NAMES.has(String(type.name || '').toLowerCase()),
    components: (f.components || []).map((c) => c.name).filter(Boolean),
    labels: f.labels || [],
    parentKey: parent ? parent.key : null,
    parentSummary: parent && parent.fields ? parent.fields.summary || null : null,
    parentIsEpic,
    reporter: remember(f.reporter),
    assignee: remember(f.assignee),
    assigneeHistory: [],
    commenters,
    commentTotal: (f.comment && f.comment.total) || comments.length,
    commentsFetched: comments.length,
    links,
    updated: f.updated || null,
  };
}

/**
 * Fold the assignee changelog into issues. Accepts the bulk changelog payload
 * shape: [{ issueId, changeHistories: [{ items: [{ fieldId, from, to, fromString, toString }] }] }]
 */
export function applyAssigneeHistory(issues, changeLogs, people) {
  const byId = new Map(issues.map((i) => [String(i.id), i]));
  for (const log of changeLogs || []) {
    const issue = byId.get(String(log.issueId));
    if (!issue) continue;
    const seen = new Set(issue.assigneeHistory);
    for (const history of log.changeHistories || log.values || []) {
      for (const item of history.items || []) {
        if (item.fieldId !== 'assignee' && item.field !== 'assignee') continue;
        for (const [accountId, name] of [
          [item.from, item.fromString],
          [item.to, item.toString],
        ]) {
          if (!accountId) continue;
          seen.add(accountId);
          if (!people[accountId]) {
            people[accountId] = { accountId, displayName: name || 'Unknown person', avatarUrl: null, kind: looksLikeBot(name) ? 'app' : null, active: true }; // kind resolved later via /user/bulk
          }
        }
      }
    }
    issue.assigneeHistory = [...seen];
  }
  return issues;
}

/** Compact form for storage (KVS values are capped at 240 KB). */
export function packIssue(i) {
  return [
    i.key, i.id, i.summary.slice(0, 140), i.status, i.statusCategory, i.issueType, i.isSubtask ? 1 : 0,
    i.components, i.labels, i.parentKey, i.parentSummary, i.parentIsEpic ? 1 : 0,
    i.reporter, i.assignee, i.assigneeHistory, i.commenters, i.links, i.isEpic ? 1 : 0,
  ];
}

export function unpackIssue(a) {
  return {
    key: a[0], id: a[1], summary: a[2], status: a[3], statusCategory: a[4], issueType: a[5], isSubtask: a[6] === 1,
    components: a[7] || [], labels: a[8] || [], parentKey: a[9], parentSummary: a[10], parentIsEpic: a[11] === 1,
    reporter: a[12], assignee: a[13], assigneeHistory: a[14] || [], commenters: a[15] || [], links: a[16] || [],
    isEpic: a[17] === 1,
  };
}
