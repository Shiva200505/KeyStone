/**
 * Turning a coverage map into action, three ways. Pure functions over the
 * output of analyze(), unit tested in test/growth.test.js.
 *
 *   pairingPlan       who should pair with whom, on which issue, and when
 *   needsHandover     when to ask the only person who knows an area to write it down
 *   onboardingMatrix  areas by how widely they are known x how much open work they have
 *   onboardingPlan    where a new team member would spread knowledge fastest
 *
 * Like the rest of Keystone, these rank areas and issues, never people.
 */
import { STATUS, plural } from './analyze.js';

export const PAIRING_LABEL = 'keystone-pairing';
export const HANDOVER_LABEL = 'keystone-handover';

/** Days between the two sessions of a pairing: long enough to try it alone in between. */
export const PAIRING_GAP_DAYS = 7;
export const MAX_PAIRINGS = 6;
export const MAX_ONBOARDING_AREAS = 3;

const DAY = 24 * 60 * 60 * 1000;
const toDate = (s) => new Date(`${s}T00:00:00Z`);
export const isoDate = (d) => d.toISOString().slice(0, 10);
const isWorkday = (d) => d.getUTCDay() !== 0 && d.getUTCDay() !== 6;
const addDays = (d, n) => new Date(d.getTime() + n * DAY);
const isOpenRecord = (r) => r && r.statusCategory !== 'done';

/** The date `n` working days after `fromIso` (Monday to Friday), as 'YYYY-MM-DD'. */
export function addWorkdays(fromIso, n) {
  let d = toDate(fromIso);
  let left = n;
  while (left > 0) {
    d = addDays(d, 1);
    if (isWorkday(d)) left -= 1;
  }
  return isoDate(d);
}

/** Issues that open pairing tasks are working on: kept for the pair, not offered elsewhere. */
export const reservedIssueKeys = (scheduled = {}) =>
  new Set(Object.values(scheduled).filter((r) => isOpenRecord(r) && r.pairIssueKey).map((r) => r.pairIssueKey));

function firstFreeWorkday(from, people, booked) {
  let d = from;
  for (let guard = 0; guard < 60; guard += 1) {
    if (isWorkday(d) && !people.some((p) => booked.has(`${p}|${isoDate(d)}`))) return d;
    d = addDays(d, 1);
  }
  return d;
}

/** The open issue to learn on: the owner's own open work first, then unassigned work. */
function pairingIssue(area, issues) {
  const info = (k) => issues[k] || {};
  const owners = area.ownerOpenIssueKeys || [];
  const notStarted = (k) => info(k).statusCategory !== 'indeterminate';
  return (
    owners.find(notStarted) ||
    owners[0] ||
    area.openIssueKeys.find((k) => !info(k).assignee) ||
    area.openIssueKeys[0] ||
    null
  );
}

/**
 * Suggested pairing sessions for the most fragile areas.
 *
 * Each area with open work and a suggested second person gets two sessions on
 * one real issue: first the owner drives while the partner watches and asks,
 * then, a week later, the partner drives and the owner reviews. Sessions go on
 * working days, and nobody is booked twice on the same day, so an owner who is
 * the only person on several areas has their sessions spread out rather than
 * stacked. Areas with an open pairing task are listed as scheduled, and their
 * dates block those people's calendars here too.
 *
 * Keystone cannot see calendars, so the dates are proposals to agree a time on.
 *
 * @param {object} analysis  output of analyze()
 * @param {{ today: string, scheduled?: object, issues?: object, maxAreas?: number }} options
 *   today: 'YYYY-MM-DD'; scheduled: pairing records by area id, with live statusCategory;
 *   issues: issue details by key ({ summary, statusCategory, assignee })
 */
export function pairingPlan(analysis, { today, scheduled = {}, issues = {}, maxAreas = MAX_PAIRINGS } = {}) {
  const booked = new Set();
  for (const r of Object.values(scheduled)) {
    if (!isOpenRecord(r)) continue;
    for (const s of r.sessions || []) {
      booked.add(`${r.ownerAccountId}|${s.date}`);
      booked.add(`${r.partnerAccountId}|${s.date}`);
    }
  }

  const start = addDays(toDate(today), 1);
  const plan = [];
  for (const area of analysis.areas) {
    if (plan.length >= maxAreas) break;
    if (area.status === STATUS.COVERED || area.lowEvidence) continue;

    const record = scheduled[area.id];
    const base = {
      areaId: area.id,
      areaName: area.name,
      kindLabel: area.kindLabel,
      status: area.status,
      topShare: area.topShare,
      owner: { accountId: area.ownerAccountId, displayName: area.ownerName },
    };
    if (isOpenRecord(record)) {
      plan.push({
        ...base,
        partner: { accountId: record.partnerAccountId, displayName: record.partnerName },
        issueKey: record.pairIssueKey || null,
        issueSummary: record.pairIssueKey && issues[record.pairIssueKey] ? issues[record.pairIssueKey].summary : null,
        sessions: record.sessions || [],
        scheduled: { issueKey: record.issueKey, status: record.status || null },
      });
      continue;
    }
    if (!area.suggestion || !area.openIssueKeys.length) continue;

    const issueKey = pairingIssue(area, issues);
    const pair = [area.ownerAccountId, area.suggestion.accountId];
    const first = firstFreeWorkday(start, pair, booked);
    const second = firstFreeWorkday(addDays(first, PAIRING_GAP_DAYS), pair, booked);
    for (const d of [first, second]) for (const p of pair) booked.add(`${p}|${isoDate(d)}`);

    plan.push({
      ...base,
      partner: { accountId: area.suggestion.accountId, displayName: area.suggestion.displayName },
      partnerReason: area.suggestion.reason,
      issueKey,
      issueSummary: issueKey && issues[issueKey] ? issues[issueKey].summary : null,
      sessions: [
        { date: isoDate(first), role: `${area.ownerName} drives; ${area.suggestion.displayName} watches and asks` },
        { date: isoDate(second), role: `${area.suggestion.displayName} drives; ${area.ownerName} reviews` },
      ],
      why:
        area.status === STATUS.AT_RISK
          ? `Only ${area.ownerName} has worked on ${area.name}, and ${plural(area.openIssueKeys.length, 'issue')} ${
              area.openIssueKeys.length === 1 ? 'is' : 'are'
            } open there.`
          : `${area.ownerName} holds ${Math.round(area.topShare * 100)}% of ${area.name}, with ${plural(
              area.openIssueKeys.length,
              'open issue',
            )}.`,
      scheduled: null,
    });
  }
  return plan;
}

/**
 * Whether to ask for a handover note on an issue. Only when the issue is open,
 * sits in an area that depends on one person, is assigned to that person, and
 * the area has no open or finished handover note yet. One ask per area, so the
 * prompt never turns into nagging.
 *
 * @param {object} nudge  output of issueNudge()
 * @param {object|null} record  handover record for the area, with live statusCategory
 */
export function needsHandover(nudge, record) {
  if (!nudge || !nudge.area || nudge.state !== 'nudge') return false;
  if (nudge.area.status !== STATUS.AT_RISK) return false;
  if (!nudge.assignee || nudge.assignee !== nudge.area.ownerAccountId) return false;
  return !record;
}

// ---------------------------------------------------------------------------
// Onboarding
// ---------------------------------------------------------------------------

export const SPREAD_ROWS = [
  { status: STATUS.AT_RISK, label: 'One person knows it' },
  { status: STATUS.THIN, label: 'Two people, or one dominates' },
  { status: STATUS.COVERED, label: 'Knowledge is shared' },
];
export const WORK_COLUMNS = [
  { band: 'none', label: 'No open work', test: (n) => n === 0 },
  { band: 'some', label: '1-2 open issues', test: (n) => n > 0 && n < 3 },
  { band: 'plenty', label: '3+ open issues', test: (n) => n >= 3 },
];

/**
 * Areas placed by how widely they are known (rows) and how much open work they
 * have (columns). The top-right cells are where a new person helps most: the
 * knowledge is held by one or two people and there is real work to learn on.
 */
export function onboardingMatrix(analysis) {
  return SPREAD_ROWS.map((row) => ({
    ...row,
    cells: WORK_COLUMNS.map((col) => {
      const areas = analysis.areas
        .filter((a) => a.status === row.status && col.test(a.openIssueKeys.length))
        .map((a) => ({ id: a.id, name: a.name, openCount: a.openIssueKeys.length }));
      return { band: col.band, label: col.label, target: row.status !== STATUS.COVERED && col.band !== 'none', areas };
    }),
  }));
}

/**
 * A first issue that will not take work away from anyone but the area's owner,
 * and is not the issue a scheduled pairing is working on.
 */
function starterIssue(area, issues, reserved, avoid) {
  const info = (k) => issues[k] || {};
  const free = (k) => !reserved.has(k) && (!info(k).assignee || info(k).assignee === area.ownerAccountId);
  const notStarted = (k) => info(k).statusCategory !== 'indeterminate';
  const best = (candidates) =>
    candidates.find((k) => !info(k).assignee && notStarted(k)) || candidates.find(notStarted) || candidates[0] || null;
  const candidates = area.openIssueKeys.filter(free);
  // An issue a pairing proposal would use is only a last resort, so the two plans do not collide.
  return best(candidates.filter((k) => !avoid.has(k))) || best(candidates);
}

/**
 * Where a new team member would spread knowledge fastest: up to three areas
 * that depend on one or two people, have open work to learn on, and that this
 * person does not already know. Each comes with a first issue to take (never
 * one assigned to someone other than the owner, nor one a scheduled pairing is
 * using, and preferably not one a proposed pairing would use) and the owner as mentor. Mentors are spread: an owner is asked to
 * mentor a second area only when no other fragile area has a free first issue,
 * so onboarding does not pile onto the one person the team already leans on.
 *
 * @param {object} analysis  output of analyze()
 * @param {string} accountId  the new team member
 * @param {{ issues?: object, reserved?: Set<string>, avoid?: Set<string>, maxAreas?: number }} options
 *   reserved: issues never to offer (scheduled pairings); avoid: issues to offer only as a last resort (proposed pairings)
 */
export function onboardingPlan(
  analysis,
  accountId,
  { issues = {}, reserved = new Set(), avoid = new Set(), maxAreas = MAX_ONBOARDING_AREAS } = {},
) {
  // Any area they have already worked on (including a first issue Keystone gave them) is
  // started, not a new place to send them.
  const knows = (a) => a.ownerAccountId === accountId || a.contributors.some((c) => c.accountId === accountId);
  const familiar = analysis.areas.filter((a) => a.contributors.some((c) => c.accountId === accountId)).map((a) => a.name);

  const pool = analysis.areas
    .filter((a) => a.status !== STATUS.COVERED && a.openIssueKeys.length && !knows(a))
    // analysis.areas is already sorted most fragile first; prefer areas with enough history to trust
    .sort((a, b) => Number(a.lowEvidence) - Number(b.lowEvidence))
    .map((area) => ({ area, issueKey: starterIssue(area, issues, reserved, avoid) }))
    .filter((c) => c.issueKey);

  // Preference: areas with enough history, one per mentor; then those areas again;
  // then areas with too little history to trust. Most fragile first within each pass.
  const chosen = [];
  const mentors = new Set();
  const take = (c) => chosen.length < maxAreas && !chosen.includes(c) && chosen.push(c);
  for (const c of pool) {
    if (c.area.lowEvidence || mentors.has(c.area.ownerAccountId)) continue;
    if (take(c)) mentors.add(c.area.ownerAccountId);
  }
  for (const c of pool) if (!c.area.lowEvidence) take(c);
  for (const c of pool) take(c);
  chosen.sort((a, b) => pool.indexOf(a) - pool.indexOf(b));

  const picks = [];
  for (const { area, issueKey } of chosen) {
    picks.push({
      areaId: area.id,
      areaName: area.name,
      kindLabel: area.kindLabel,
      status: area.status,
      contributorCount: area.contributorCount,
      openCount: area.openIssueKeys.length,
      mentor: { accountId: area.ownerAccountId, displayName: area.ownerName },
      issueKey,
      issueSummary: issues[issueKey] ? issues[issueKey].summary : null,
      issueAssignee: issues[issueKey] ? issues[issueKey].assignee || null : null,
      why:
        area.status === STATUS.AT_RISK
          ? `Only ${area.ownerName} knows ${area.name}. A second person here turns it from at risk to thin.`
          : `${area.ownerName} holds ${Math.round(area.topShare * 100)}% of ${area.name}. Another person evens it out.`,
    });
  }
  return { accountId, familiarAreas: familiar, areas: picks };
}
