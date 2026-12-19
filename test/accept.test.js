import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAcceptance,
  acceptanceState,
  applyAcceptances,
  recountSummary,
  acceptanceLine,
  LAPSE,
  MAX_REASON_LENGTH,
} from '../src/engine/accept.js';
import { STATUS } from '../src/engine/analyze.js';

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse('2026-06-01T00:00:00.000Z');

const area = (id, status, open = [], name = id) => ({
  id,
  name,
  status,
  openIssueKeys: open,
  kindLabel: 'Label',
});

const summaryOf = (extra = {}) => ({
  openIssues: 0,
  openInFragileAreas: 0,
  openInAtRiskAreas: 0,
  fragileOpenShare: 0,
  atRisk: 0,
  thin: 0,
  covered: 0,
  areaCount: 0,
  issueCount: 40,
  activePeople: 6,
  ...extra,
});

test('an acceptance needs a reason, and keeps who, when and the status agreed to', () => {
  assert.throws(() => buildAcceptance({ areaId: 'label:a', reason: '   ', status: STATUS.AT_RISK, accountId: 'u1' }), /reason/i);
  assert.throws(() => buildAcceptance({ areaId: '', reason: 'vendor owns it', status: STATUS.AT_RISK, accountId: 'u1' }), /area/i);
  assert.throws(() => buildAcceptance({ areaId: 'label:a', reason: 'x', status: 'NONSENSE', accountId: 'u1' }), /status/i);

  const r = buildAcceptance({
    areaId: 'label:a',
    reason: '  Vendor maintains it under contract  ',
    period: '90',
    status: STATUS.AT_RISK,
    accountId: 'u1',
    now: T0,
  });
  assert.equal(r.reason, 'Vendor maintains it under contract');
  assert.equal(r.by, 'u1');
  assert.equal(r.statusAtAcceptance, STATUS.AT_RISK);
  assert.equal(Date.parse(r.until) - T0, 90 * DAY);
});

test('a very long reason is cut, and "never" stores no review date', () => {
  const long = buildAcceptance({
    areaId: 'label:a',
    reason: 'x'.repeat(500),
    status: STATUS.THIN,
    accountId: 'u1',
    now: T0,
  });
  assert.equal(long.reason.length, MAX_REASON_LENGTH);

  const forever = buildAcceptance({
    areaId: 'label:a',
    reason: 'one licensed specialist, by policy',
    period: 'never',
    status: STATUS.THIN,
    accountId: 'u1',
    now: T0,
  });
  assert.equal(forever.until, null);
});

test('an unknown review period falls back to 90 days rather than to never', () => {
  const r = buildAcceptance({
    areaId: 'label:a',
    reason: 'vendor',
    period: 'forever-and-ever',
    status: STATUS.AT_RISK,
    accountId: 'u1',
    now: T0,
  });
  assert.equal(Date.parse(r.until) - T0, 90 * DAY);
});

test('an acceptance holds until its review date, then lapses', () => {
  const record = buildAcceptance({
    areaId: 'label:a',
    reason: 'vendor',
    period: '30',
    status: STATUS.AT_RISK,
    accountId: 'u1',
    now: T0,
  });
  const a = area('label:a', STATUS.AT_RISK);

  assert.equal(acceptanceState(record, a, T0 + 10 * DAY).active, true);
  assert.equal(acceptanceState(record, a, T0 + 10 * DAY).daysLeft, 20);

  const after = acceptanceState(record, a, T0 + 31 * DAY);
  assert.equal(after.active, false);
  assert.equal(after.lapse, LAPSE.EXPIRED);
});

test('an acceptance lapses early when the area gets worse than it was', () => {
  const record = buildAcceptance({
    areaId: 'label:a',
    reason: 'two people is fine here',
    period: '90',
    status: STATUS.THIN,
    accountId: 'u1',
    now: T0,
  });

  // Still thin: the risk the person agreed to.
  assert.equal(acceptanceState(record, area('label:a', STATUS.THIN), T0 + DAY).active, true);
  // Improved: still accepted, nothing to warn about.
  assert.equal(acceptanceState(record, area('label:a', STATUS.COVERED), T0 + DAY).active, true);
  // Worse than agreed: back on the map.
  const worse = acceptanceState(record, area('label:a', STATUS.AT_RISK), T0 + DAY);
  assert.equal(worse.active, false);
  assert.equal(worse.lapse, LAPSE.WORSENED);
});

test('accepted areas leave the map and the headline is recounted', () => {
  const areas = [
    area('label:vendor', STATUS.AT_RISK, ['K-1', 'K-2']),
    area('label:payments', STATUS.AT_RISK, ['K-3']),
    area('label:checkout', STATUS.THIN, ['K-4']),
    area('label:search', STATUS.COVERED, ['K-5']),
  ];
  const before = recountSummary(summaryOf(), areas);
  assert.deepEqual(
    { atRisk: before.atRisk, thin: before.thin, covered: before.covered, areaCount: before.areaCount },
    { atRisk: 2, thin: 1, covered: 1, areaCount: 4 },
  );
  assert.equal(before.openIssues, 5);
  assert.equal(before.openInFragileAreas, 4);

  const records = {
    'label:vendor': buildAcceptance({
      areaId: 'label:vendor',
      reason: 'vendor owns it',
      period: '90',
      status: STATUS.AT_RISK,
      accountId: 'u1',
      now: T0,
    }),
  };
  const out = applyAcceptances(areas, before, records, T0 + DAY);

  assert.equal(out.areas.length, 3);
  assert.equal(out.accepted.length, 1);
  assert.equal(out.accepted[0].id, 'label:vendor');
  assert.equal(out.accepted[0].acceptance.daysLeft, 89);
  assert.equal(out.summary.atRisk, 1, 'the accepted at-risk area is no longer counted');
  assert.equal(out.summary.areaCount, 3);
  assert.equal(out.summary.openIssues, 3, 'its open work leaves the exposure figure too');
  assert.equal(out.summary.openInFragileAreas, 2);
  assert.equal(out.summary.issueCount, 40, 'counts not derived from areas are kept');
  assert.equal(out.lapsed.length, 0);
});

test('a lapsed area stays on the map, is reported for tidying, and says why it came back', () => {
  const areas = [area('label:vendor', STATUS.AT_RISK, ['K-1'])];
  const records = {
    'label:vendor': buildAcceptance({
      areaId: 'label:vendor',
      reason: 'vendor owns it',
      period: '30',
      status: STATUS.AT_RISK,
      accountId: 'u1',
      now: T0,
    }),
  };
  const out = applyAcceptances(areas, summaryOf(), records, T0 + 40 * DAY);

  assert.equal(out.accepted.length, 0);
  assert.equal(out.areas.length, 1);
  assert.equal(out.areas[0].lapsedAcceptance.lapse, LAPSE.EXPIRED);
  assert.deepEqual(out.lapsed.map((l) => l.areaId), ['label:vendor']);
  assert.equal(out.summary.atRisk, 1);
});

test('records for areas that no longer exist are ignored, and bad input is survivable', () => {
  const areas = [area('label:payments', STATUS.AT_RISK, ['K-1'])];
  const ghost = { 'label:deleted': { reason: 'gone', by: 'u1', at: '2026-01-01T00:00:00.000Z', until: null } };

  const out = applyAcceptances(areas, summaryOf(), ghost, T0);
  assert.equal(out.areas.length, 1);
  assert.equal(out.accepted.length, 0);

  for (const bad of [null, undefined, 'nonsense', 42]) {
    const r = applyAcceptances(areas, summaryOf(), bad, T0);
    assert.equal(r.areas.length, 1, 'a broken record set must never hide an area');
    assert.equal(r.accepted.length, 0);
  }
});

test('a record with an unreadable review date is treated as having none, not as expired', () => {
  const record = { reason: 'vendor', by: 'u1', at: '2026-01-01T00:00:00.000Z', until: 'not-a-date', statusAtAcceptance: STATUS.AT_RISK };
  const state = acceptanceState(record, area('label:a', STATUS.AT_RISK), T0);
  assert.equal(state.active, true);
  assert.equal(state.daysLeft, null);
});

test('the summary line names the person and the review date', () => {
  const names = { u1: 'Priya Shah' };
  const nameFor = (id) => names[id];

  assert.match(acceptanceLine({ by: 'u1', until: null }, nameFor), /Priya Shah.*no review date/);
  assert.match(acceptanceLine({ by: 'u1', until: 'x', daysLeft: 1 }, nameFor), /in 1 day$/);
  assert.match(acceptanceLine({ by: 'u1', until: 'x', daysLeft: 12 }, nameFor), /in 12 days$/);
  assert.match(acceptanceLine({ by: 'u1', until: 'x', daysLeft: 0 }, nameFor), /today$/);
  assert.match(acceptanceLine({ by: 'unknown', until: null }, nameFor), /someone/);
});
