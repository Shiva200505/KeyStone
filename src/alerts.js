/**
 * At-risk alerts. A Jira administrator switches them on per project from the
 * Keystone page. From then on every issue event in that project schedules one
 * coverage check about 20 seconds later (events in a burst share it). The
 * check reads the project as the app, compares the areas with the last check,
 * records what changed for the page, and has Jira email the people who
 * switched alerts on about each area that has just come to depend on one person.
 */
import { kvs } from '@forge/kvs';
import { Queue } from '@forge/events';
import { route } from '@forge/api';
import { analyze } from './engine/analyze.js';
import { alertableIds, newlyAtRisk, recoveredAreas, feedEntry, alertMessage } from './engine/alerts.js';
import { fetchProjectDataset, appPost } from './jira/fetch.js';
import { getWeights, isJiraAdmin, alertsChangedKey as changedKey } from './service.js';

export const ALERT_QUEUE = 'keystone-alert-checks';
const DEBOUNCE_SECONDS = 20;
const PENDING_TTL_SECONDS = DEBOUNCE_SECONDS + 120; // a lost check never blocks the next one for long
const LOCK_TTL_SECONDS = 150; // longer than a check can run (consumer timeout 120 s)
const RETRY_SECONDS = 15;
const FEED_LIMIT = 20;
const EMAILS_PER_CHECK = 3;

const queue = new Queue({ key: ALERT_QUEUE });

const watchKey = (p) => `alerts:watch:${p}`; // { subscribers: [accountId], pageUrl, projectName, enabledAt }
const stateKey = (p) => `alerts:state:${p}`; // { atRisk: [areaId], checkedAt, truncated }
const feedKey = (p) => `alerts:feed:${p}`; // [feedEntry], newest first
const pendingKey = (p) => `alerts:pending:${p}`; // exists while a check is scheduled
const lockKey = (p) => `alerts:lock:${p}`; // exists while a check runs

/**
 * Atomic claim: writes the key only if it does not exist yet, so two events (or
 * two checks) arriving in the same instant cannot both win. Expires on its own.
 */
async function claim(key, seconds) {
  try {
    await kvs.set(key, Date.now(), { keyPolicy: 'FAIL_IF_EXISTS', ttl: { value: seconds, unit: 'SECONDS' } });
    return true;
  } catch (e) {
    return false;
  }
}

const get = (key) => kvs.get(key).catch(() => null);

/** What the page shows: whether this person gets alerts, and recent changes. */
export async function getAlertState(accountId, projectKey) {
  const [watch, feed, state] = await Promise.all([get(watchKey(projectKey)), get(feedKey(projectKey)), get(stateKey(projectKey))]);
  const subscribers = (watch && watch.subscribers) || [];
  return {
    on: subscribers.length > 0,
    watching: subscribers.includes(accountId),
    subscriberCount: subscribers.length,
    lastCheckedAt: (state && state.checkedAt) || null,
    // Drop back-to-back repeats of the same change to the same area.
    feed: (feed || []).filter((e, i, all) => !(i > 0 && all[i - 1].areaId === e.areaId && all[i - 1].change === e.change)).slice(0, 5),
  };
}

/** Switch at-risk alerts on or off for the current person. Administrators only. */
export async function setAlertWatch(accountId, projectKey, { on, pageUrl, projectName } = {}) {
  if (!projectKey || projectKey === 'SAMPLE') throw new Error('Choose a Jira project first.');
  if (!(await isJiraAdmin())) {
    const err = new Error('Only Jira administrators can switch on alerts, because the checks read the whole project.');
    err.status = 403;
    throw err;
  }
  const watch = (await get(watchKey(projectKey))) || { subscribers: [] };
  const subscribers = new Set(watch.subscribers || []);
  if (on) subscribers.add(accountId);
  else subscribers.delete(accountId);
  const next = {
    ...watch,
    subscribers: [...subscribers],
    pageUrl: pageUrl || watch.pageUrl || null,
    projectName: projectName || watch.projectName || null,
    enabledAt: watch.enabledAt || new Date().toISOString(),
  };
  if (!next.subscribers.length) {
    await Promise.all([kvs.delete(watchKey(projectKey)), kvs.delete(stateKey(projectKey)).catch(() => null)]);
  } else {
    await kvs.set(watchKey(projectKey), next);
    // First subscriber: record today's areas as a fresh baseline, so only later changes alert.
    if (!(watch.subscribers || []).length) {
      await kvs.delete(stateKey(projectKey)).catch(() => null);
      await scheduleCheck(projectKey, 0, { force: true });
    }
  }
  return getAlertState(accountId, projectKey);
}

const projectKeyOf = (event) => {
  const issue = event && event.issue;
  if (!issue) return null;
  const fromFields = issue.fields && issue.fields.project && issue.fields.project.key;
  if (fromFields) return fromFields;
  const m = String(issue.key || '').match(/^([A-Z][A-Z0-9_]+)-\d+$/);
  return m ? m[1] : null;
};

async function scheduleCheck(projectKey, delayInSeconds, { force = false } = {}) {
  if (force) await kvs.delete(pendingKey(projectKey)).catch(() => null);
  // Many events in a burst: only the first one schedules the check.
  if (!(await claim(pendingKey(projectKey), PENDING_TTL_SECONDS))) return false;
  await queue.push({ body: { projectKey }, delayInSeconds });
  return true;
}

/** Jira issue event trigger: cheap unless the project has alerts switched on. */
export async function onIssueEvent(event) {
  const projectKey = projectKeyOf(event);
  if (!projectKey) return;
  const watch = await get(watchKey(projectKey));
  if (!watch || !(watch.subscribers || []).length) return;
  try {
    await scheduleCheck(projectKey, DEBOUNCE_SECONDS);
  } catch (e) {
    console.warn(`Keystone alerts: could not schedule a check for ${projectKey} (${e.message})`);
  }
}

async function email(area, watch, projectKey) {
  const msg = alertMessage(area, { projectKey, projectName: watch.projectName, pageUrl: watch.pageUrl });
  if (!msg.issueKey) return { sent: false, error: 'no issue to send from' };
  try {
    await appPost(route`/rest/api/3/issue/${msg.issueKey}/notify`, {
      subject: msg.subject,
      textBody: msg.textBody,
      htmlBody: msg.htmlBody,
      to: {
        reporter: false,
        assignee: false,
        watchers: false,
        voters: false,
        users: watch.subscribers.map((accountId) => ({ accountId })),
      },
    });
    return { sent: true };
  } catch (e) {
    console.warn(`Keystone alerts: email for an area in ${projectKey} failed (${e.status || ''} ${e.message})`);
    const off = /outgoing e-?mails? (are )?disabled/i.test(e.message || '');
    return { sent: false, error: off ? 'outgoing email is switched off on this site' : 'Jira did not send it' };
  }
}

/** Queue consumer: one coverage check for one project. */
export async function runCheck(projectKey) {
  // One check per project at a time, so the same change is never alerted twice.
  if (!(await claim(lockKey(projectKey), LOCK_TTL_SECONDS))) {
    await queue.push({ body: { projectKey }, delayInSeconds: RETRY_SECONDS });
    return { skipped: 'another check is running; retrying shortly' };
  }
  try {
    return await check(projectKey);
  } finally {
    await kvs.delete(lockKey(projectKey)).catch(() => null);
  }
}

async function check(projectKey) {
  // Events from here on schedule a new check, so nothing that happens during this one is missed.
  await kvs.delete(pendingKey(projectKey)).catch(() => null);
  const watch = await get(watchKey(projectKey));
  if (!watch || !(watch.subscribers || []).length) return { skipped: 'alerts are off' };

  const started = Date.now();
  const [ds, weights, prev] = await Promise.all([
    fetchProjectDataset(projectKey, { asApp: true }),
    getWeights(),
    get(stateKey(projectKey)),
  ]);
  const analysis = analyze(ds, { weights });
  const checkedAt = new Date().toISOString();
  // Counts only: no names or issue content in the logs.
  console.log(
    `Keystone alerts: read ${projectKey} as app: ${ds.issues.length} issues, ${analysis.areas.length} areas, ${analysis.summary.atRisk} at risk`,
  );
  const still = await get(watchKey(projectKey));
  if (!still || !(still.subscribers || []).length) return { skipped: 'alerts switched off during the check' };
  await kvs.set(stateKey(projectKey), { atRisk: alertableIds(analysis), checkedAt, truncated: Boolean(ds.truncated) });

  if (!prev) {
    console.log(`Keystone alerts: baseline for ${projectKey}, ${alertableIds(analysis).length} area(s) at risk`);
    return { baseline: true };
  }
  if (ds.truncated) {
    // A partial read can make areas appear and vanish; never alert on one.
    return { skipped: 'project too large to read in full' };
  }

  const fresh = newlyAtRisk(prev.atRisk, analysis);
  const better = recoveredAreas(prev.atRisk, analysis);
  if (!fresh.length && !better.length) return { changed: 0 };

  const entries = [];
  for (const [i, area] of fresh.entries()) {
    const result = i < EMAILS_PER_CHECK ? await email(area, watch, projectKey) : { sent: false, error: 'email limit per check' };
    entries.push({ ...feedEntry(area, 'at-risk', checkedAt), emailed: result.sent, emailError: result.error || null });
  }
  for (const area of better) entries.push(feedEntry(area, 'recovered', checkedAt));

  const feed = (await get(feedKey(projectKey))) || [];
  await Promise.all([
    kvs.set(feedKey(projectKey), [...entries, ...feed].slice(0, FEED_LIMIT)),
    kvs.set(changedKey(projectKey), checkedAt), // makes cached maps re-read
  ]);
  console.log(
    `Keystone alerts: ${projectKey} ${fresh.length} newly at risk, ${better.length} recovered, ${Date.now() - started} ms`,
  );
  return { changed: entries.length };
}
