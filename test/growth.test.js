import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, issueNudge, STATUS } from '../src/engine/analyze.js';
import {
  pairingPlan,
  needsHandover,
  onboardingMatrix,
  onboardingPlan,
  PAIRING_GAP_DAYS,
  addWorkdays,
  reservedIssueKeys,
} from '../src/engine/growth.js';
import { buildSampleDataset } from '../src/engine/sample.js';
import { buildPairingDescription, buildHandoverDescription } from '../src/actions/description.js';

const person = (id) => ({ accountId: id, displayName: id.toUpperCase(), kind: 'atlassian' });
let n = 0;
const issue = (over = {}) => {
  n += 1;
  return {
    key: `G-${n}`, id: String(n), summary: `Issue ${n}`, status: 'To Do', statusCategory: 'new', issueType: 'Task',
    isSubtask: false, isEpic: false, components: [], labels: [], parentKey: null, parentSummary: null,
    parentIsEpic: false, reporter: null, assignee: null, assigneeHistory: [], commenters: [], links: [], ...over,
  };
};

/**
 * Owner "a" is the only person on two components (billing, ledger); "b" knows
 * search with "c"; "d" is new and has done nothing yet.
 */
function dataset() {
  const issues = [];
  for (const comp of ['billing', 'ledger']) {
    issues.push(issue({ components: [comp], assignee: 'a', assigneeHistory: ['a'], reporter: 'a', statusCategory: 'done' }));
    issues.push(issue({ components: [comp], assignee: 'a', assigneeHistory: ['a'], reporter: 'a' }));
    issues.push(issue({ components: [comp], reporter: 'a' }));
  }
  for (let i = 0; i < 3; i += 1) {
    issues.push(issue({ components: ['search'], assignee: 'b', assigneeHistory: ['b'], reporter: 'b', commenters: ['c'] }));
  }
  issues.push(issue({ components: ['search'], assignee: 'c', assigneeHistory: ['c'], reporter: 'c', commenters: ['b'] }));
  const people = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, person(id)]));
  return { issues, people };
}
const details = (ds) =>
  Object.fromEntries(ds.issues.map((i) => [i.key, { summary: i.summary, statusCategory: i.statusCategory, assignee: i.assignee }]));

test('pairing plan: two sessions a week apart on working days, never double-booking a person', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  // 2026-12-18 is a Friday, so the first slot is Monday 21 December.
  const plan = pairingPlan(analysis, { today: '2026-12-18', issues: details(ds) });
  const fragile = plan.filter((p) => p.status === STATUS.AT_RISK);
  assert.equal(fragile.length, 2, 'billing and ledger both need pairing');
  for (const p of plan) {
    assert.equal(p.sessions.length, 2);
    for (const s of p.sessions) {
      const day = new Date(`${s.date}T00:00:00Z`).getUTCDay();
      assert.ok(day !== 0 && day !== 6, `${s.date} is a working day`);
    }
    const gap = (Date.parse(p.sessions[1].date) - Date.parse(p.sessions[0].date)) / 86400000;
    assert.ok(gap >= PAIRING_GAP_DAYS, 'second session is at least a week later');
    assert.ok(p.issueKey, 'there is a real issue to pair on');
  }
  // "a" owns both areas, so their sessions land on different days.
  const aDays = fragile.flatMap((p) => p.sessions.map((s) => s.date));
  assert.equal(new Set(aDays).size, aDays.length, 'the owner is never booked twice on one day');
  assert.equal(fragile[0].sessions[0].date, '2026-12-21');
  assert.equal(fragile[1].sessions[0].date, '2026-12-22');
});

test('pairing plan prefers the owner’s own open issue to learn on', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const plan = pairingPlan(analysis, { today: '2026-12-18', issues: details(ds) });
  const billing = plan.find((p) => p.areaName === 'billing');
  const area = analysis.areas.find((a) => a.name === 'billing');
  assert.equal(billing.issueKey, area.ownerOpenIssueKeys[0]);
});

test('scheduled pairings are listed as scheduled and block those dates', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const billing = analysis.areas.find((a) => a.name === 'billing');
  const scheduled = {
    [billing.id]: {
      issueKey: 'G-99', statusCategory: 'new', ownerAccountId: 'a', partnerAccountId: billing.suggestion.accountId,
      partnerName: billing.suggestion.displayName, sessions: [{ date: '2026-12-21' }, { date: '2026-12-28' }],
    },
  };
  const plan = pairingPlan(analysis, { today: '2026-12-18', scheduled, issues: details(ds) });
  const b = plan.find((p) => p.areaName === 'billing');
  assert.equal(b.scheduled.issueKey, 'G-99');
  const ledger = plan.find((p) => p.areaName === 'ledger');
  assert.notEqual(ledger.sessions[0].date, '2026-12-21', 'the owner is already pairing on the 21st');

  // A finished pairing no longer blocks anything, and the area can be planned again.
  scheduled[billing.id].statusCategory = 'done';
  const again = pairingPlan(analysis, { today: '2026-12-18', scheduled, issues: details(ds) });
  assert.equal(again.find((p) => p.areaName === 'billing').scheduled, null);
});

test('covered and low-evidence areas get no pairing', () => {
  const plan = pairingPlan(analyze(dataset()), { today: '2026-12-18' });
  assert.ok(plan.every((p) => p.status !== STATUS.COVERED));
  assert.ok(!plan.some((p) => p.areaName === 'search' && p.status === STATUS.COVERED));
});

test('handover is asked for once, only when the sole owner holds an open issue', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const ownersIssue = ds.issues.find((i) => i.components[0] === 'billing' && i.assignee === 'a' && i.statusCategory === 'new');
  const unassigned = ds.issues.find((i) => i.components[0] === 'billing' && !i.assignee);
  const nudge = issueNudge(analysis, ownersIssue);
  assert.equal(needsHandover(nudge, null), true);
  assert.equal(needsHandover(nudge, { issueKey: 'G-50', statusCategory: 'new' }), false, 'already asked');
  assert.equal(needsHandover(issueNudge(analysis, unassigned), null), false, 'not assigned to the owner');
  const searchIssue = ds.issues.find((i) => i.components[0] === 'search');
  assert.equal(needsHandover(issueNudge(analysis, searchIssue), null), false, 'not an at-risk area');
});

test('onboarding matrix puts fragile areas with open work in the target cells', () => {
  const m = onboardingMatrix(analyze(dataset()));
  assert.equal(m.length, 3);
  const atRisk = m.find((r) => r.status === STATUS.AT_RISK);
  const some = atRisk.cells.find((c) => c.band === 'some');
  assert.deepEqual(some.areas.map((a) => a.name).sort(), ['billing', 'ledger']);
  assert.equal(some.target, true);
  assert.equal(m.find((r) => r.status === STATUS.COVERED).cells.every((c) => !c.target), true);
});

test('onboarding plan sends a newcomer to fragile areas, with a free first issue and the owner as mentor', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const plan = onboardingPlan(analysis, 'd', { issues: details(ds) });
  assert.ok(plan.areas.length >= 2);
  assert.ok(plan.areas.length <= 3);
  for (const p of plan.areas) {
    assert.notEqual(p.status, STATUS.COVERED);
    assert.equal(p.mentor.accountId, analysis.areas.find((a) => a.id === p.areaId).ownerAccountId, 'the owner mentors');
    const i = ds.issues.find((x) => x.key === p.issueKey);
    assert.ok(!i.assignee || i.assignee === p.mentor.accountId, 'never takes work from someone other than the owner');
    assert.notEqual(i.statusCategory, 'done');
  }
  assert.ok(
    plan.areas.filter((p) => ['billing', 'ledger'].includes(p.areaName)).every((p) => !p.issueAssignee),
    'where an area has unassigned work, that is offered first',
  );
  assert.equal(plan.areas[0].status, STATUS.AT_RISK, 'the most fragile areas come first');
  assert.deepEqual(plan.familiarAreas, []);

  // The owner gets nothing in their own areas.
  const owner = onboardingPlan(analysis, 'a', { issues: details(ds) });
  assert.ok(owner.areas.every((p) => p.mentor.accountId !== 'a'));
});

test('the sample project produces a pairing plan and an onboarding plan', () => {
  const ds = buildSampleDataset();
  const analysis = analyze(ds);
  const plan = pairingPlan(analysis, { today: '2026-12-18', issues: details(ds) });
  assert.ok(plan.length >= 2);
  const newcomer = onboardingPlan(analysis, 'sample:NEW', { issues: details(ds) });
  assert.ok(newcomer.areas.length >= 1);
});

test('pairing and handover task bodies are valid ADF that name the people', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const p = pairingPlan(analysis, { today: '2026-12-18', issues: details(ds) })[0];
  const doc = buildPairingDescription(p);
  assert.equal(doc.type, 'doc');
  const json = JSON.stringify(doc);
  assert.ok(json.includes('Monday 21 December'), 'the first session date is spelled out');
  assert.ok(json.includes(p.partner.accountId));
  const area = analysis.areas.find((a) => a.name === 'billing');
  const h = buildHandoverDescription(area, 'G-2');
  assert.ok(JSON.stringify(h).includes('Traps and exceptions'));
});

test('onboarding spreads mentors before asking one owner to mentor twice', () => {
  const ds = dataset();
  // "b" alone on a fourth area, so there is a fragile area with a different owner.
  for (let i = 0; i < 3; i += 1) ds.issues.push(issue({ components: ['payouts'], reporter: 'b', assignee: i ? null : 'b', assigneeHistory: i ? [] : ['b'] }));
  const analysis = analyze(ds);
  const plan = onboardingPlan(analysis, 'd', { issues: details(ds), maxAreas: 2 });
  const mentors = plan.areas.map((p) => p.mentor.accountId);
  assert.equal(new Set(mentors).size, 2, `two areas, two different mentors (got ${mentors.join(', ')})`);
  // With room for three, the owner of billing and ledger is asked again rather than leaving a slot empty.
  assert.equal(onboardingPlan(analysis, 'd', { issues: details(ds), maxAreas: 3 }).areas.length, 3);
});

test('onboarding never offers the issue a scheduled pairing is working on', () => {
  const ds = dataset();
  const analysis = analyze(ds);
  const first = onboardingPlan(analysis, 'd', { issues: details(ds) }).areas[0];
  const scheduled = { [first.areaId]: { issueKey: 'G-99', statusCategory: 'new', pairIssueKey: first.issueKey } };
  const reserved = reservedIssueKeys(scheduled);
  const again = onboardingPlan(analysis, 'd', { issues: details(ds), reserved });
  assert.ok(again.areas.every((p) => p.issueKey !== first.issueKey));
  scheduled[first.areaId].statusCategory = 'done';
  assert.equal(reservedIssueKeys(scheduled).size, 0, 'a finished pairing frees its issue');
});

test('handover due dates count working days', () => {
  assert.equal(addWorkdays('2026-12-18', 5), '2026-12-25', 'Friday + 5 working days');
  assert.equal(addWorkdays('2026-12-19', 1), '2026-12-21', 'Saturday + 1 is Monday');
  assert.equal(addWorkdays('2026-12-21', 5), '2026-12-28');
});

test('onboarding prefers areas with enough history over a new mentor on a thin-evidence area', () => {
  const ds = dataset();
  // "c" alone on one issue: at risk, but low evidence.
  ds.issues.push(issue({ components: ['pilot'], reporter: 'c' }));
  const analysis = analyze(ds);
  const plan = onboardingPlan(analysis, 'd', { issues: details(ds), maxAreas: 3 });
  assert.ok(!plan.areas.some((p) => p.areaName === 'pilot'), 'billing, ledger and search come before a one-issue area');
  const wide = onboardingPlan(analysis, 'd', { issues: details(ds), maxAreas: 4 });
  assert.equal(wide.areas[wide.areas.length - 1].areaName, 'pilot', 'it is still offered when there is room');
});

test('onboarding avoids issues a proposed pairing would use, when the area has another', () => {
  const ds = buildSampleDataset();
  const analysis = analyze(ds);
  const issues = details(ds);
  const proposed = pairingPlan(analysis, { today: '2026-12-18', issues }).map((p) => p.issueKey);
  const avoid = new Set(proposed);
  const plan = onboardingPlan(analysis, 'sample:NEW', { issues, avoid });
  assert.ok(plan.areas.length > 0);
  for (const pick of plan.areas) {
    const area = analysis.areas.find((a) => a.id === pick.areaId);
    const alternatives = area.openIssueKeys.filter(
      (k) => !avoid.has(k) && (!issues[k].assignee || issues[k].assignee === area.ownerAccountId),
    );
    if (alternatives.length) assert.ok(!avoid.has(pick.issueKey), `${pick.areaName} offered ${pick.issueKey}`);
  }
  // with nothing else to offer, a proposed issue is still better than no first issue
  const only = onboardingPlan(analysis, 'sample:NEW', { issues, avoid: new Set(analysis.areas.flatMap((a) => a.openIssueKeys)) });
  assert.equal(only.areas.length, plan.areas.length);
});

test('onboarding does not send someone back to an area they have already started', () => {
  const ds = dataset();
  const first = onboardingPlan(analyze(ds), 'd', { issues: details(ds) }).areas[0];
  // give "d" the suggested first issue, as Assign does
  const given = ds.issues.find((i) => i.key === first.issueKey);
  given.assignee = 'd';
  given.assigneeHistory = [...(given.assigneeHistory || []), 'd'];
  const again = onboardingPlan(analyze(ds), 'd', { issues: details(ds) });
  assert.ok(again.areas.every((p) => p.areaId !== first.areaId), `${first.areaName} offered again`);
  assert.ok(again.familiarAreas.includes(first.areaName));
});
