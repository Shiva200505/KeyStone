/**
 * Demo data: seed a small, clearly labelled set of issues into a real project
 * so the full loop (map, detail, create task) can be tried on a fresh site,
 * and remove everything it created afterwards.
 *
 * Every seeded issue carries the label `keystone-demo` and a summary prefixed
 * with [Keystone demo]. Keystone never treats its own labels as areas.
 */
import { kvs } from '@forge/kvs';
import { route } from '@forge/api';
import { jiraGet, jiraPost, jiraPut, jiraDelete, assignableUsers, getMyself, taskIssueType, JiraError } from '../jira/fetch.js';
import { clearCachedDataset, getTaskRecords, tasksKey } from '../service.js';
import { TEMPLATE, AREA_NOTE, COMMENTS, LINKS, adf, slotPicker } from './demo-data.js';

export const DEMO_LABEL = 'keystone-demo';
export const DEMO_LABELS = ['payments', 'ledger', 'refunds', 'mobile-sdk', 'checkout', 'notifications'];
const demoKey = (projectKey) => `demo:${projectKey}`;

// Seeding creates issues the user must later be able to delete, so the panel checks both
// permissions up front instead of leaving undeletable demo issues behind. null = unknown.
async function demoPermissions(projectKey) {
  try {
    const res = await jiraGet(route`/rest/api/3/mypermissions?projectKey=${projectKey}&permissions=CREATE_ISSUES,DELETE_ISSUES`);
    const has = (k) => Boolean(res.permissions && res.permissions[k] && res.permissions[k].havePermission);
    return { canCreate: has('CREATE_ISSUES'), canDelete: has('DELETE_ISSUES') };
  } catch (e) {
    return { canCreate: null, canDelete: null };
  }
}

export async function getDemoState(projectKey) {
  const [record, perms] = await Promise.all([kvs.get(demoKey(projectKey)).catch(() => null), demoPermissions(projectKey)]);
  if (record) return { seeded: true, count: record.keys.length, createdAt: record.createdAt, ...perms };
  // No seed record, but issues labelled as demo data may still be here (left over from an
  // earlier seed, or made by hand for a test). Offer to remove those too.
  const leftover = await labelledDemoCount(projectKey);
  return leftover ? { seeded: true, count: leftover, leftover: true, ...perms } : { seeded: false, ...perms };
}

async function labelledDemoCount(projectKey) {
  try {
    const res = await jiraPost(route`/rest/api/3/search/approximate-count`, {
      jql: `project = "${projectKey.replace(/"/g, '')}" AND labels = "${DEMO_LABEL}"`,
    });
    return (res && res.count) || 0;
  } catch (e) {
    return 0;
  }
}

export async function seedDemo(accountId, projectKey) {
  const existing = await kvs.get(demoKey(projectKey)).catch(() => null);
  if (existing && existing.keys.length) {
    return { ok: false, message: `Demo issues already exist in ${projectKey}. Remove them first.` };
  }

  const perms = await demoPermissions(projectKey);
  if (perms.canCreate === false || perms.canDelete === false) {
    return {
      ok: false,
      message: `Keystone only seeds demo data where you can also remove it. In ${projectKey} you are missing the ${
        perms.canCreate === false ? 'Create issues' : 'Delete issues'
      } permission. Pick another project, or ask a project admin to grant it.`,
    };
  }

  const me = await getMyself();
  const others = (await assignableUsers(projectKey)).filter((u) => u.accountId !== me.accountId);
  if (!others.length) {
    return {
      ok: false,
      reason: 'needs-people',
      message:
        'Only you can be assigned issues in this project, and coverage needs at least two people. Add a teammate to the project, or explore the built-in sample data instead.',
    };
  }
  const slots = [me.accountId, ...others.map((u) => u.accountId)];
  const slot = slotPicker(slots);

  const type = await taskIssueType(projectKey);
  if (!type) return { ok: false, message: 'This project has no standard issue type to create demo issues with.' };

  const makeFields = (row, withReporter, withDescription = true) => {
    const [label, summary, owner] = row;
    const assignee = slot(owner);
    return {
      project: { key: projectKey },
      issuetype: { id: type.id },
      summary: `[Keystone demo] ${summary}`,
      labels: [DEMO_LABEL, label],
      ...(withDescription
        ? {
            description: adf(
              `${AREA_NOTE[label] || ''} Demo issue created by Keystone to show knowledge coverage; remove it from the Keystone page when you are done.`.trim(),
            ),
          }
        : {}),
      assignee: { accountId: assignee },
      ...(withReporter ? { reporter: { accountId: assignee } } : {}),
    };
  };

  // Bulk create returns created issues in request order, skipping failed rows,
  // and answers 400 when every row fails.
  const bulk = async (rows, withReporter, withDescription = true) => {
    let res;
    try {
      res = await jiraPost(route`/rest/api/3/issue/bulk`, {
        issueUpdates: rows.map((row) => ({ fields: makeFields(row, withReporter, withDescription) })),
      });
    } catch (e) {
      if (e instanceof JiraError && e.detail && Array.isArray(e.detail.errors)) res = { issues: [], errors: e.detail.errors };
      else throw e;
    }
    const failedIdx = new Set((res.errors || []).map((x) => x.failedElementNumber));
    const ok = rows.filter((_, i) => !failedIdx.has(i));
    return {
      created: (res.issues || []).map((issue, i) => ({ row: ok[i], key: issue.key })),
      failed: rows.filter((_, i) => failedIdx.has(i)),
      errors: res.errors || [],
    };
  };

  // Setting another person as reporter needs the Modify Reporter permission, and
  // some create screens leave out the description, so failed rows are retried
  // first without a reporter, then without a description as well.
  const first = await bulk(TEMPLATE, true);
  let created = first.created;
  let lastErrors = first.errors;
  let pending = first.failed;
  const reporterSet = pending.length === 0;
  for (const [withReporter, withDescription] of [
    [false, true],
    [false, false],
  ]) {
    if (!pending.length) break;
    const retry = await bulk(pending, withReporter, withDescription);
    created = [...created, ...retry.created];
    lastErrors = retry.errors;
    pending = retry.failed;
  }
  const stillFailed = pending.length;
  if (!created.length) {
    return { ok: false, message: `Jira did not create the demo issues. ${firstError(lastErrors)}`.trim() };
  }

  const rowsCreated = created.map((c) => c.row);
  const bySummary = {};
  for (const c of created) bySummary[c.row[1]] = c.key;
  created = created.map((c) => ({ key: c.key }));
  const keys = created.map((c) => c.key);
  await kvs.set(demoKey(projectKey), { keys, createdAt: new Date().toISOString(), by: accountId });

  // These steps are independent, so they run together to stay well inside the
  // 25-second limit of a UI call.
  const started = Date.now();
  const steps = [];
  // Reassignments leave changelog history for the "assignee at any point" signal.
  for (const row of rowsCreated) {
    if (row[4] === undefined) continue;
    steps.push(jiraPut(route`/rest/api/3/issue/${bySummary[row[1]]}/assignee`, { accountId: slot(row[4]) }));
  }
  for (const [a, b] of LINKS) {
    if (!bySummary[a] || !bySummary[b]) continue;
    steps.push(
      jiraPost(route`/rest/api/3/issueLink`, {
        type: { name: 'Relates' },
        inwardIssue: { key: bySummary[a] },
        outwardIssue: { key: bySummary[b] },
      }),
    );
  }
  // Comments give the commenter signal (x2) something to count.
  for (const row of rowsCreated) {
    if (!row[5] || !COMMENTS[row[1]]) continue;
    steps.push(jiraPost(route`/rest/api/3/issue/${bySummary[row[1]]}/comment`, { body: adf(COMMENTS[row[1]]) }));
  }
  await Promise.all(steps.map((p) => p.catch(() => null)));

  // Move issues to a realistic mix of statuses.
  const toMove = rowsCreated.filter((r) => r[3] !== 'new');
  let moved = 0;
  for (let i = 0; i < toMove.length; i += 10) {
    const results = await Promise.all(toMove.slice(i, i + 10).map((row) => transitionTo(bySummary[row[1]], row[3])));
    moved += results.filter(Boolean).length;
  }
  console.log(`Keystone demo: ${keys.length} issues, ${moved}/${toMove.length} moved, extras in ${Date.now() - started} ms`);

  await clearCachedDataset(accountId, projectKey);
  const used = new Set();
  for (const row of rowsCreated) {
    used.add(slot(row[2]));
    if (row[4] !== undefined) used.add(slot(row[4]));
  }
  return {
    ok: true,
    count: keys.length,
    reporterSet,
    people: used.size,
    message: `Created ${keys.length} demo issues in ${projectKey} across ${used.size} people.${
      reporterSet ? '' : ' Jira would not let Keystone set other people as reporter, so you are the reporter on some of them.'
    }${stillFailed ? ` ${stillFailed} could not be created: ${firstError(lastErrors)}` : ''}`,
  };
}

function firstError(errors) {
  const why = (errors && errors[0] && errors[0].elementErrors) || {};
  return (why.errorMessages && why.errorMessages.join(' ')) || Object.values(why.errors || {}).join(' ') || '';
}

// Move an issue to a status in the given category. Many workflows only reach
// Done through In Progress, so if there is no direct route, go there first.
async function transitionTo(issueKey, category, hops = 2) {
  try {
    const res = await jiraGet(route`/rest/api/3/issue/${issueKey}/transitions`);
    const transitions = res.transitions || [];
    const to = (cat) => transitions.find((x) => x.to && x.to.statusCategory && x.to.statusCategory.key === cat);
    const direct = to(category);
    if (direct) {
      await jiraPost(route`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: direct.id } });
      return true;
    }
    const step = category === 'done' && hops > 1 ? to('indeterminate') : null;
    if (!step) return false;
    await jiraPost(route`/rest/api/3/issue/${issueKey}/transitions`, { transition: { id: step.id } });
    return transitionTo(issueKey, category, hops - 1);
  } catch (e) {
    return false; // status stays where the workflow left it
  }
}

export async function removeDemo(accountId, projectKey) {
  const record = await kvs.get(demoKey(projectKey)).catch(() => null);
  const keys = new Set((record && record.keys) || []);

  // Also catch anything labelled as demo data (for example a knowledge task created on a demo area).
  try {
    const res = await jiraPost(route`/rest/api/3/search/jql`, {
      jql: `project = "${projectKey.replace(/"/g, '')}" AND labels = "${DEMO_LABEL}"`,
      fields: ['summary'],
      maxResults: 200,
    });
    (res.issues || []).forEach((i) => keys.add(i.key));
  } catch (e) {
    // rely on the stored record
  }

  let removed = 0;
  const failed = [];
  const reasons = new Set();
  const list = [...keys];
  for (let i = 0; i < list.length; i += 5) {
    await Promise.all(
      list.slice(i, i + 5).map((key) =>
        jiraDelete(route`/rest/api/3/issue/${key}?deleteSubtasks=true`)
          .then(() => {
            removed += 1;
          })
          .catch((e) => {
            if (e.status === 404) removed += 1;
            else {
              failed.push(key);
              reasons.add(e.status === 403 ? 'no permission to delete issues in this project' : `Jira answered ${e.status || 'with an error'}`);
              console.warn(`Keystone: could not delete demo issue ${key} (${e.status}): ${e.message}`);
            }
          }),
      ),
    );
  }

  if (!failed.length) await kvs.delete(demoKey(projectKey)).catch(() => null);
  else await kvs.set(demoKey(projectKey), { ...(record || {}), keys: failed });

  // Forget knowledge tasks that pointed at demo areas.
  const tasks = await getTaskRecords(projectKey);
  for (const [areaId, t] of Object.entries(tasks)) if (keys.has(t.issueKey)) delete tasks[areaId];
  await kvs.set(tasksKey(projectKey), tasks);
  // ...and pairing and handover tasks (same keys as actions/growth.js; imported by name there, inlined here to avoid an import cycle).
  for (const key of [`pairing:${projectKey}`, `handover:${projectKey}`]) {
    const records = (await kvs.get(key).catch(() => null)) || {};
    const before = Object.keys(records).length;
    for (const [areaId, r] of Object.entries(records)) if (keys.has(r.issueKey)) delete records[areaId];
    if (Object.keys(records).length !== before) await kvs.set(key, records);
  }

  await clearCachedDataset(accountId, projectKey);
  return {
    ok: failed.length === 0,
    removed,
    failed,
    message: failed.length
      ? `Removed ${removed} demo issues. ${failed.length} could not be deleted (${[...reasons].join('; ')}): ${failed.join(', ')}. A project admin can delete them, or grant you the Delete issues permission and try again.`
      : `Removed ${removed} demo issues from ${projectKey}.`,
  };
}
