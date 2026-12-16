import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyze } from '../src/engine/analyze.js';
import { alertable, alertableIds, newlyAtRisk, recoveredAreas, feedEntry, alertMessage } from '../src/engine/alerts.js';

let n = 0;
const issue = (over = {}) => {
  n += 1;
  return {
    key: `MP-${n}`,
    id: String(n),
    summary: `Issue ${n}`,
    status: 'To Do',
    statusCategory: 'new',
    issueType: 'Task',
    isSubtask: false,
    isEpic: false,
    components: [],
    labels: [],
    parentKey: null,
    parentSummary: null,
    parentIsEpic: false,
    reporter: null,
    assignee: null,
    assigneeHistory: [],
    commenters: [],
    links: [],
    ...over,
  };
};
const people = Object.fromEntries(
  ['ana', 'ben', 'cai', 'dee'].map((id) => [id, { accountId: id, displayName: id.toUpperCase(), kind: 'atlassian' }]),
);
const done = { status: 'Done', statusCategory: 'done' };

/** checkout is shared; refunds has two people; ledger grows from nothing. */
function project(ledgerIssues = []) {
  return {
    project: { key: 'MP' },
    people,
    issues: [
      issue({ labels: ['checkout'], assignee: 'ana' }),
      issue({ labels: ['checkout'], assignee: 'ben' }),
      issue({ labels: ['checkout'], assignee: 'cai', ...done }),
      issue({ labels: ['checkout'], assignee: 'dee' }),
      issue({ labels: ['refunds'], assignee: 'ana' }),
      issue({ labels: ['refunds'], assignee: 'ben', ...done }),
      issue({ labels: ['refunds'], assignee: 'ana' }),
      ...ledgerIssues,
    ],
  };
}

test('a new area alerts once it has enough history and still one person', () => {
  const base = analyze(project());
  const prev = alertableIds(base);
  assert.deepEqual(prev, [], 'nothing alertable at the start');

  const two = analyze(project([issue({ labels: ['ledger'], assignee: 'cai' }), issue({ labels: ['ledger'], assignee: 'cai' })]));
  const ledger2 = two.areas.find((a) => a.name === 'ledger');
  assert.equal(ledger2.status, 'AT_RISK');
  assert.equal(alertable(ledger2), false, 'two issues is low evidence: no email yet');
  assert.deepEqual(newlyAtRisk(prev, two), []);

  const ledger = [
    issue({ labels: ['ledger'], assignee: 'cai' }),
    issue({ labels: ['ledger'], assignee: 'cai' }),
    issue({ labels: ['ledger'], assignee: 'cai', reporter: 'cai' }),
  ];
  const three = analyze(project(ledger));
  const fresh = newlyAtRisk(prev, three);
  assert.deepEqual(
    fresh.map((a) => a.name),
    ['ledger'],
  );
  // The same state again does not alert twice.
  assert.deepEqual(newlyAtRisk(alertableIds(three), three), []);
});

test('the first check is a baseline and never alerts', () => {
  const ledger = [1, 2, 3].map(() => issue({ labels: ['ledger'], assignee: 'cai' }));
  const a = analyze(project(ledger));
  assert.equal(alertableIds(a).length, 1);
  assert.deepEqual(newlyAtRisk(null, a), []);
  assert.deepEqual(recoveredAreas(undefined, a), []);
});

test('an at-risk area with no open work does not alert', () => {
  const ledger = [1, 2, 3].map(() => issue({ labels: ['ledger'], assignee: 'cai', ...done }));
  const a = analyze(project(ledger));
  const area = a.areas.find((x) => x.name === 'ledger');
  assert.equal(area.status, 'AT_RISK');
  assert.equal(alertable(area), false);
  assert.deepEqual(newlyAtRisk([], a), []);
});

test('a second person working in the area is recorded as recovered', () => {
  const ledger = [1, 2, 3].map(() => issue({ labels: ['ledger'], assignee: 'cai' }));
  const before = analyze(project(ledger));
  const prev = alertableIds(before);
  const after = analyze(project([...ledger, issue({ labels: ['ledger'], assignee: 'dee' })]));
  assert.deepEqual(
    recoveredAreas(prev, after).map((a) => a.name),
    ['ledger'],
  );
  assert.deepEqual(newlyAtRisk(prev, after), []);
});

test('feed entries and emails name the area, not a culprit', () => {
  const ledger = [1, 2, 3].map(() => issue({ labels: ['ledger'], assignee: 'cai' }));
  const a = analyze(project(ledger));
  const area = a.areas.find((x) => x.name === 'ledger');

  const e = feedEntry(area, 'at-risk', '2026-12-16T10:00:00.000Z');
  assert.equal(e.areaName, 'ledger');
  assert.equal(e.openCount, 3);
  assert.equal(JSON.stringify(e).includes('CAI'), false, 'the feed carries no names');

  const m = alertMessage(area, { projectKey: 'MP', projectName: 'Mobile Program', pageUrl: 'https://x.atlassian.net/jira/apps/a/b' });
  assert.equal(m.subject, 'Keystone: ledger in MP now depends on one person');
  assert.match(m.textBody, /^The ledger label in Mobile Program \(MP\) now depends on one person: only CAI has worked on its 3 issues, and 3 are still open\./);
  assert.match(m.textBody, /as a second person \([^)]*[^.]\)\./, 'reason in brackets, no double full stop');
  assert.match(m.htmlBody, /<a href="https:\/\/x\.atlassian\.net\/jira\/apps\/a\/b">/);
  assert.ok(ledger.some((i) => i.key === m.issueKey), 'sent from an open issue in the area');
  assert.equal(/bottleneck|risk to|is a risk/i.test(m.textBody), false);
});
