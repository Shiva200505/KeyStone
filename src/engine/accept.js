/**
 * Accepted risk.
 *
 * Some areas are held by one person by design: an integration a contractor
 * maintains, work that needs a licensed specialist, a label that sees three
 * issues a year. Keystone is right to call those at risk, but nobody can act
 * on them, so they stay red for ever. A map that is always red stops being
 * read, and the areas that could be fixed are lost among the ones that cannot.
 *
 * A person can mark such an area as expected, with a reason and a review date.
 * Nothing is hidden permanently:
 *   - the acceptance expires on its review date and the area comes back;
 *   - it lapses early if the area gets worse than it was when accepted, so
 *     "thin, and that is fine" never silently covers "now one person".
 *
 * Pure functions only, so every rule here is unit tested without the Forge
 * runtime, and the scoring engine in analyze.js is left untouched.
 */
import { STATUS, STATUS_ORDER } from './analyze.js';

/** Review periods offered in the UI. `days: null` means "no review date". */
export const REVIEW_PERIODS = Object.freeze([
  { value: '30', label: 'Remind me in 30 days', days: 30 },
  { value: '90', label: 'Remind me in 90 days', days: 90 },
  { value: '180', label: 'Remind me in 6 months', days: 180 },
  { value: 'never', label: 'No review date', days: null },
]);

export const MAX_REASON_LENGTH = 200;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Why an acceptance is no longer in force. */
export const LAPSE = Object.freeze({
  EXPIRED: 'expired',
  WORSENED: 'worsened',
});

/**
 * Build the record to store. Throws on input the UI should have caught, so a
 * bad call can never write a record that later reads as "accepted for ever".
 */
export function buildAcceptance({ areaId, reason, period, status, accountId, now = Date.now() }) {
  const text = String(reason || '').trim();
  if (!areaId) throw new Error('Which area is this?');
  if (!text) throw new Error('Add a short reason, so the next person knows why this is expected.');
  if (!accountId) throw new Error('Keystone could not tell who you are.');
  if (!Number.isInteger(STATUS_ORDER[status])) throw new Error('That area has no coverage status.');

  const chosen = REVIEW_PERIODS.find((p) => p.value === String(period)) || REVIEW_PERIODS[1];
  return {
    reason: text.slice(0, MAX_REASON_LENGTH),
    by: accountId,
    at: new Date(now).toISOString(),
    until: chosen.days === null ? null : new Date(now + chosen.days * DAY_MS).toISOString(),
    // The status when it was accepted. If the area gets worse than this, the
    // acceptance lapses: the person agreed to the risk they were shown.
    statusAtAcceptance: status,
  };
}

/**
 * Is this record still in force for the area as it stands now?
 * @returns {{ active: boolean, lapse: string|null, daysLeft: number|null }}
 */
export function acceptanceState(record, area, now = Date.now()) {
  if (!record || !area) return { active: false, lapse: null, daysLeft: null };

  const accepted = STATUS_ORDER[record.statusAtAcceptance];
  const current = STATUS_ORDER[area.status];
  // Lower order is worse (AT_RISK 0, THIN 1, COVERED 2).
  if (Number.isInteger(accepted) && Number.isInteger(current) && current < accepted) {
    return { active: false, lapse: LAPSE.WORSENED, daysLeft: null };
  }

  if (!record.until) return { active: true, lapse: null, daysLeft: null };

  const until = Date.parse(record.until);
  if (!Number.isFinite(until)) return { active: true, lapse: null, daysLeft: null };
  if (until <= now) return { active: false, lapse: LAPSE.EXPIRED, daysLeft: null };

  return { active: true, lapse: null, daysLeft: Math.max(0, Math.ceil((until - now) / DAY_MS)) };
}

/**
 * Recount the headline figures over a set of areas, keeping the counts that
 * do not come from areas (issues read, people active) from the original.
 */
export function recountSummary(summary, areas) {
  const openAll = new Set();
  const openFragile = new Set();
  const openAtRisk = new Set();
  for (const a of areas) {
    for (const k of a.openIssueKeys || []) {
      openAll.add(k);
      if (a.status !== STATUS.COVERED) openFragile.add(k);
      if (a.status === STATUS.AT_RISK) openAtRisk.add(k);
    }
  }
  return {
    ...summary,
    openIssues: openAll.size,
    openInFragileAreas: openFragile.size,
    openInAtRiskAreas: openAtRisk.size,
    fragileOpenShare: openAll.size ? openFragile.size / openAll.size : 0,
    atRisk: areas.filter((a) => a.status === STATUS.AT_RISK).length,
    thin: areas.filter((a) => a.status === STATUS.THIN).length,
    covered: areas.filter((a) => a.status === STATUS.COVERED).length,
    areaCount: areas.length,
  };
}

/**
 * Split the analysed areas into the ones still being tracked and the ones a
 * person has marked as expected, and recount the headline over what is left.
 *
 * Records whose acceptance has lapsed are returned in `lapsed` so the caller
 * can tidy storage; their areas stay in the main list, as they should.
 *
 * @param {object[]} areas   areas from analyze()
 * @param {object}   summary summary from analyze()
 * @param {object}   records { [areaId]: acceptance record }
 * @returns {{ areas, accepted, summary, lapsed }}
 */
export function applyAcceptances(areas, summary, records, now = Date.now()) {
  const safeRecords = records && typeof records === 'object' ? records : {};
  const tracked = [];
  const accepted = [];
  const lapsed = [];

  for (const area of areas) {
    const record = safeRecords[area.id];
    if (!record) {
      tracked.push(area);
      continue;
    }
    const state = acceptanceState(record, area, now);
    if (state.active) {
      accepted.push({ ...area, acceptance: { ...record, daysLeft: state.daysLeft } });
    } else {
      if (state.lapse) lapsed.push({ areaId: area.id, lapse: state.lapse, record });
      tracked.push(state.lapse ? { ...area, lapsedAcceptance: { ...record, lapse: state.lapse } } : area);
    }
  }

  accepted.sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || a.name.localeCompare(b.name));

  return { areas: tracked, accepted, summary: recountSummary(summary, tracked), lapsed };
}

/** One line for the UI: who marked it, and when it is next looked at. */
export function acceptanceLine(acceptance, nameFor) {
  const who = (nameFor && nameFor(acceptance.by)) || 'someone';
  if (!acceptance.until) return `Marked as expected by ${who}, with no review date`;
  const left = acceptance.daysLeft;
  if (left === null || left === undefined) return `Marked as expected by ${who}`;
  if (left === 0) return `Marked as expected by ${who}, back on the map today`;
  return `Marked as expected by ${who}, back on the map in ${left} ${left === 1 ? 'day' : 'days'}`;
}
