import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze, STATUS } from '../src/engine/analyze.js';
import { TEMPLATE, AREA_NOTE, COMMENTS, LINKS, slotPicker } from '../src/actions/demo-data.js';

/** Build the dataset the seed would create, the way Jira would report it back. */
function seeded(teamSize, { reporterSet = true, extra = [] } = {}) {
  const slots = Array.from({ length: teamSize }, (_, i) => (i === 0 ? 'me' : `p${i}`));
  const slot = slotPicker(slots);
  const people = Object.fromEntries(slots.map((s) => [s, { accountId: s, displayName: s, kind: 'atlassian' }]));
  const keyOf = {};
  const issues = TEMPLATE.map(([label, summary, owner, category, reassign, comment], i) => {
    const key = `D-${i + 1}`;
    keyOf[summary] = key;
    const first = slot(owner);
    const last = reassign === undefined ? first : slot(reassign);
    return {
      key,
      id: String(i + 1),
      summary,
      status: category,
      statusCategory: category,
      issueType: 'Task',
      isSubtask: false,
      isEpic: false,
      components: [],
      labels: ['keystone-demo', label],
      parentKey: null,
      parentIsEpic: false,
      reporter: reporterSet ? first : 'me',
      assignee: last,
      assigneeHistory: [...new Set([first, last])],
      commenters: comment ? ['me'] : [],
      links: [],
    };
  });
  const byKey = new Map(issues.map((i) => [i.key, i]));
  for (const [a, b] of LINKS) {
    byKey.get(keyOf[a]).links.push(keyOf[b]);
    byKey.get(keyOf[b]).links.push(keyOf[a]);
  }
  return analyze({ people, issues: [...issues, ...extra] });
}

const area = (r, name) => r.areas.find((a) => a.name === name);

test('demo template is internally consistent', () => {
  const summaries = new Set(TEMPLATE.map((r) => r[1]));
  assert.equal(summaries.size, TEMPLATE.length, 'summaries are unique (they key the follow-up steps)');
  for (const r of TEMPLATE) assert.ok(AREA_NOTE[r[0]], `area note for ${r[0]}`);
  for (const [a, b] of LINKS) assert.ok(summaries.has(a) && summaries.has(b), `link ${a} -> ${b}`);
  for (const s of Object.keys(COMMENTS)) assert.ok(TEMPLATE.find((r) => r[1] === s && r[5]), `comment row ${s}`);
});

test('demo story with four or more people', () => {
  for (const size of [4, 7]) {
    const r = seeded(size);
    assert.equal(area(r, 'payments').status, STATUS.AT_RISK);
    assert.equal(area(r, 'ledger').status, STATUS.AT_RISK);
    const sdk = area(r, 'mobile-sdk');
    assert.equal(sdk.status, STATUS.THIN);
    assert.equal(sdk.contributors.length, 3, 'thin by concentration, not by head count');
    assert.ok(sdk.topShare >= 0.7);
    assert.equal(area(r, 'refunds').status, STATUS.THIN);
    assert.equal(area(r, 'checkout').status, STATUS.COVERED);
    assert.equal(area(r, 'notifications').status, STATUS.COVERED);

    // each fragile area the seeding person owns suggests a different second person
    const cover = ['payments', 'ledger', 'mobile-sdk'].map((n) => area(r, n).suggestion.accountId);
    assert.equal(new Set(cover).size, 3, `distinct suggestions for team of ${size}: ${cover}`);
    assert.match(area(r, 'payments').suggestion.reason, /2 linked issues/);
    assert.match(area(r, 'ledger').suggestion.reason, /1 linked issue/);

    // the comment signal shows up in the working
    const me = area(r, 'refunds').contributors.find((c) => c.accountId === 'me');
    assert.equal(me.breakdown.commenter.count, 1);
    // the reassignment shows up as "assigned at any point"
    const checkout = area(r, 'checkout').contributors.find((c) => c.accountId === 'me');
    assert.ok(checkout && checkout.breakdown.assignee.count >= 1);
  }
});

test('demo still tells a story with two or three people, or without reporters', () => {
  for (const size of [2, 3]) {
    const r = seeded(size);
    assert.equal(area(r, 'payments').status, STATUS.AT_RISK);
    assert.equal(area(r, 'ledger').status, STATUS.AT_RISK);
    assert.ok(area(r, 'payments').suggestion, 'at-risk areas always suggest someone');
  }
  const noReporter = seeded(5, { reporterSet: false });
  assert.equal(area(noReporter, 'payments').status, STATUS.AT_RISK);
  assert.equal(area(noReporter, 'ledger').status, STATUS.AT_RISK);
});

test('demo suggestions do not depend on the existing workload of the site', () => {
  // On a real site the other people already have open work. Give the person in
  // slot 3 a heavy load elsewhere: mobile-sdk must still suggest them, because
  // they have more related work there, not just a lighter queue.
  const busy = Array.from({ length: 6 }, (_, i) => ({
    key: `X-${i + 1}`, id: `x${i + 1}`, summary: 'Existing work', status: 'To Do', statusCategory: 'new',
    issueType: 'Task', isSubtask: false, isEpic: false, components: [], labels: ['platform'], parentKey: null,
    parentIsEpic: false, reporter: 'p3', assignee: 'p3', assigneeHistory: ['p3'], commenters: [], links: [],
  }));
  for (const r of [seeded(4), seeded(4, { extra: busy })]) {
    const sdk = r.areas.find((a) => a.name === 'mobile-sdk');
    assert.equal(sdk.suggestion.accountId, 'p3');
    assert.match(sdk.suggestion.reason, /1 issue in this area and 1 linked issue/);
  }
});
