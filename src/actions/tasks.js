/**
 * The one action Keystone takes: create a Jira task that spreads knowledge of
 * a thinly covered area, assigned to the area's current owner, naming the
 * suggested second person.
 */
import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import { getAnalysis, getTaskRecords, tasksKey, SAMPLE_PROJECT_KEY } from '../service.js';
import { jiraPost, taskIssueType, JiraError } from '../jira/fetch.js';
import { DEMO_LABELS, DEMO_LABEL } from './demo.js';
import { buildDescription } from './description.js';

export { KNOWLEDGE_TASK_LABEL as TASK_LABEL } from '../engine/analyze.js';
import { KNOWLEDGE_TASK_LABEL as TASK_LABEL, taskSnapshot } from '../engine/analyze.js';

/**
 * Create an issue with the fields every project accepts (`base`) plus the ones
 * some create screens hide (`optional`: assignee, due date, component, parent).
 * If Jira rejects an optional field, retry without it and report what was dropped.
 */
export async function createIssue(base, optional) {
  try {
    return { created: await jiraPost(route`/rest/api/3/issue`, { fields: { ...base, ...optional } }), dropped: [] };
  } catch (e) {
    if (!(e instanceof JiraError) || e.status !== 400) throw e;
    const keep = { ...optional };
    const dropped = [];
    const errs = (e.detail && e.detail.errors) || {};
    for (const f of Object.keys(optional)) {
      if (errs[f] || Object.keys(errs).length === 0) {
        delete keep[f];
        dropped.push(f);
      }
    }
    return { created: await jiraPost(route`/rest/api/3/issue`, { fields: { ...base, ...keep } }), dropped };
  }
}

/** Labels for a Keystone task on an area: never counted as coverage, and removed with demo data. */
export function taskLabels(area, ...extra) {
  const labels = [TASK_LABEL, ...extra];
  if (area.kind === 'label') labels.push(area.name);
  if (area.kind === 'label' && DEMO_LABELS.includes(area.name)) labels.push(DEMO_LABEL);
  return labels;
}

/** Component or epic of the area, so the task shows up where the area's work does. */
export const areaPlacement = (area) => ({
  ...(area.kind === 'component' ? { components: [{ name: area.name }] } : {}),
  ...(area.kind === 'epic' && area.ref ? { parent: { key: area.ref } } : {}),
});

export async function createKnowledgeTask(accountId, { projectKey, areaId, suggestedAccountId }) {
  if (projectKey === SAMPLE_PROJECT_KEY) {
    return {
      ok: false,
      message:
        'The sample project is read-only, so no Jira task was created. Seed demo issues into one of your projects to try the full loop.',
    };
  }

  const analysis = await getAnalysis(accountId, projectKey);
  // Areas marked as expected to have one owner can still get a task.
  const area = [...analysis.areas, ...(analysis.accepted || [])].find((a) => a.id === areaId);
  if (!area) return { ok: false, message: 'That area is no longer in the latest analysis. Refresh and try again.' };

  const existing = (await getTaskRecords(projectKey))[areaId];
  if (existing && analysis.tasks[areaId] && analysis.tasks[areaId].statusCategory !== 'done') {
    return { ok: true, alreadyExists: true, issueKey: existing.issueKey, message: `${existing.issueKey} is already open for this area.` };
  }

  let suggestion = area.suggestion;
  if (suggestedAccountId && (!suggestion || suggestion.accountId !== suggestedAccountId)) {
    const p = analysis.people[suggestedAccountId];
    if (p) suggestion = { accountId: suggestedAccountId, displayName: p.displayName, reason: 'chosen by the person creating this task' };
  }

  const type = await taskIssueType(projectKey);
  if (!type) return { ok: false, message: 'This project has no standard issue type Keystone can use for a task.' };

  const labels = taskLabels(area);

  const base = {
    project: { key: projectKey },
    issuetype: { id: type.id },
    summary: `Share knowledge of ${area.name}`.slice(0, 250),
    labels,
    description: buildDescription(area, suggestion, analysis.issues, analysis.windowMonths),
  };
  const optional = {
    assignee: { accountId: area.ownerAccountId },
    ...areaPlacement(area),
  };

  const { created, dropped } = await createIssue(base, optional);

  if (suggestion) {
    // Add the suggested person as a watcher so they see the task. Best effort.
    await jiraPost(route`/rest/api/3/issue/${created.key}/watchers`, suggestion.accountId).catch(() => null);
  }

  const records = await getTaskRecords(projectKey);
  records[areaId] = {
    issueKey: created.key,
    areaName: area.name,
    ownerAccountId: area.ownerAccountId,
    suggestedAccountId: suggestion ? suggestion.accountId : null,
    statusAtCreation: area.status,
    snapshot: taskSnapshot(area, suggestion ? suggestion.accountId : null),
    createdAt: new Date().toISOString(),
    createdBy: accountId,
  };
  await kvs.set(tasksKey(projectKey), records);

  return {
    ok: true,
    issueKey: created.key,
    dropped,
    message: `Created ${created.key}${dropped.length ? ` (without ${dropped.join(', ')}, which this project's create screen does not allow)` : ''}.`,
  };
}
