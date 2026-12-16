import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  analyze,
  classify,
  choosePrimaryDimension,
  assignAreas,
  issueContributions,
  awayImpact,
  taskSnapshot,
  taskProgress,
  issueNudge,
  STATUS,
} from '../src/engine/analyze.js';
import { buildSampleDataset } from '../src/engine/sample.js';

const person = (id, name = id, kind = 'atlassian') => ({ accountId: id, displayName: name, kind });
let n = 0;
const issue = (over = {}) => {
  n += 1;
  return {
    key: `T-${n}`,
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
const people = (...ids) => Object.fromEntries(ids.map((i) => [i, person(i, i.toUpperCase())]));

test('classify follows the four rules, including top_share', () => {
  assert.equal(classify(0, 0), null);
  assert.equal(classify(1, 1), STATUS.AT_RISK);
  assert.equal(classify(2, 0.5), STATUS.THIN);
  assert.equal(classify(4, 0.85), STATUS.THIN, 'four contributors but one holds 85% is not covered');
  assert.equal(classify(3, 0.7), STATUS.THIN, 'threshold is inclusive');
  assert.equal(classify(3, 0.69), STATUS.COVERED);
});

test('each signal counts once per issue and bots are excluded', () => {
  const p = { ...people('a', 'b'), bot: person('bot', 'Automation', 'app') };
  const c = issueContributions(
    issue({ assignee: 'a', assigneeHistory: ['b', 'a'], reporter: 'a', commenters: ['a', 'bot'] }),
    p,
  );
  assert.deepEqual(c.get('a'), { assignee: true, commenter: true, reporter: true });
  assert.deepEqual(c.get('b'), { assignee: true, commenter: false, reporter: false });
  assert.equal(c.has('bot'), false);
});

test('scenario: component areas, at risk / thin / covered with traceable scores', () => {
  const ds = {
    people: people('a', 'b', 'c', 'd'),
    issues: [
      issue({ components: ['Payments'], assignee: 'a', reporter: 'a' }),
      issue({ components: ['Payments'], assignee: 'a', reporter: 'a', statusCategory: 'done' }),
      issue({ components: ['Search'], assignee: 'a', reporter: 'b' }),
      issue({ components: ['Search'], assignee: 'b', reporter: 'a' }),
      issue({ components: ['UI'], assignee: 'a', reporter: 'b', commenters: ['c'] }),
      issue({ components: ['UI'], assignee: 'c', reporter: 'd', commenters: ['b'] }),
      issue({ components: ['UI'], assignee: 'd', reporter: 'c' }),
    ],
  };
  const r = analyze(ds);
  assert.equal(r.primaryDimension, 'component');
  const byName = Object.fromEntries(r.areas.map((a) => [a.name, a]));

  assert.equal(byName.Payments.status, STATUS.AT_RISK);
  assert.equal(byName.Payments.contributorCount, 1);
  assert.equal(byName.Payments.contributors[0].score, 8); // 2 issues x (3 + 1)
  assert.deepEqual(byName.Payments.openIssueKeys.length, 1);
  assert.equal(byName.Payments.contributors[0].breakdown.assignee.count, 2);

  assert.equal(byName.Search.status, STATUS.THIN);
  assert.equal(byName.UI.status, STATUS.COVERED);

  // Sorted most at risk first.
  assert.equal(r.areas[0].name, 'Payments');
  assert.deepEqual(r.summary, {
    openIssues: 6,
    openInFragileAreas: 3,
    openInAtRiskAreas: 1,
    fragileOpenShare: 0.5,
    atRisk: 1,
    thin: 1,
    covered: 1,
    areaCount: 3,
    issueCount: 7,
    activePeople: 4,
  });

  // Every score is traceable to issues.
  for (const a of r.areas) {
    for (const c of a.contributors) {
      const recomputed =
        c.breakdown.assignee.count * 3 + c.breakdown.commenter.count * 2 + c.breakdown.reporter.count * 1;
      assert.equal(recomputed, c.score, `${a.name}/${c.accountId}`);
      for (const k of c.issueKeys) assert.ok(a.issueKeys.includes(k));
    }
  }
});

test('scenario: concentration makes a four-person area thin', () => {
  const ds = {
    people: people('a', 'b', 'c', 'd'),
    issues: [
      ...Array.from({ length: 8 }, () => issue({ labels: ['sdk'], assignee: 'a', reporter: 'a' })),
      issue({ labels: ['sdk'], assignee: 'a', reporter: 'a', commenters: ['b'] }),
      issue({ labels: ['sdk'], assignee: 'a', reporter: 'a', commenters: ['c'] }),
      issue({ labels: ['sdk'], assignee: 'a', reporter: 'a', commenters: ['d'] }),
    ],
  };
  const r = analyze(ds);
  const sdk = r.areas.find((a) => a.name === 'sdk');
  assert.equal(r.primaryDimension, 'label');
  assert.equal(sdk.contributorCount, 4);
  assert.ok(sdk.topShare >= 0.7);
  assert.equal(sdk.status, STATUS.THIN);
  assert.match(sdk.statusReason, /holds \d+% of the work/);
});

test('scenario: bare site falls back to issue type and is never empty', () => {
  const ds = {
    people: people('a', 'b'),
    issues: [
      issue({ issueType: 'Bug', assignee: 'a', reporter: 'a' }),
      issue({ issueType: 'Bug', assignee: 'b', reporter: 'a' }),
      issue({ issueType: 'Task', assignee: 'a', reporter: 'a' }),
    ],
  };
  const r = analyze(ds);
  assert.equal(r.primaryDimension, 'issueType');
  assert.equal(r.areas.length, 2);
  assert.equal(r.areas.find((a) => a.name === 'Task').status, STATUS.AT_RISK);
});

test('cascade: primary dimension needs 30% coverage; others fall through per issue', () => {
  const issues = [
    issue({ components: ['Core'] }),
    issue({ components: ['Core'] }),
    issue({ parentKey: 'E-1', parentSummary: 'Launch', parentIsEpic: true }),
    issue({ labels: ['infra'] }),
    issue({ labels: ['keystone-demo'] }),
  ];
  assert.equal(choosePrimaryDimension(issues), 'component');
  const areas = assignAreas(issues, 'component');
  assert.deepEqual(areas.get(issues[2].key), [{ kind: 'epic', name: 'Launch', ref: 'E-1' }]);
  assert.deepEqual(areas.get(issues[3].key), [{ kind: 'label', name: 'infra' }]);
  // Keystone's own labels are never areas.
  assert.deepEqual(areas.get(issues[4].key), [{ kind: 'issueType', name: 'Task' }]);
});

test('sub-tasks inherit their parent area', () => {
  const parent = issue({ components: ['Billing'] });
  const sub = issue({ isSubtask: true, parentKey: parent.key, issueType: 'Sub-task' });
  const areas = assignAreas([parent, sub], 'component');
  assert.deepEqual(areas.get(sub.key), [{ kind: 'component', name: 'Billing' }]);
});

test('suggestion prefers overlap, then lighter load, and explains itself', () => {
  const area1 = issue({ components: ['Pay'], assignee: 'a', reporter: 'a' });
  const area2 = issue({ components: ['Pay'], assignee: 'a', reporter: 'a', links: [] });
  const linkedB = issue({ components: ['Refunds'], assignee: 'b', reporter: 'b', links: [area1.key] });
  const linkedC = issue({ components: ['Refunds'], assignee: 'c', reporter: 'c', links: [area2.key] });
  const busyB = issue({ components: ['Other'], assignee: 'b', reporter: 'b' });
  const unrelatedD = issue({ components: ['Other'], assignee: 'd', reporter: 'd', statusCategory: 'done' });
  const r = analyze({ people: people('a', 'b', 'c', 'd'), issues: [area1, area2, linkedB, linkedC, busyB, unrelatedD] });
  const pay = r.areas.find((a) => a.name === 'Pay');
  assert.equal(pay.status, STATUS.AT_RISK);
  // b and c both have one linked issue; c has the lighter load (1 open vs 2).
  assert.equal(pay.suggestion.accountId, 'c');
  assert.match(pay.suggestion.reason, /1 linked issue/);
  assert.match(pay.suggestion.reason, /lightest load/);
  assert.equal(pay.suggestion.candidatesConsidered, 3);
});

test('suggestion skips people already holding 25%+ of the area', () => {
  const ds = {
    people: people('a', 'b', 'c'),
    issues: [
      issue({ labels: ['x'], assignee: 'a', reporter: 'a' }),
      issue({ labels: ['x'], assignee: 'a', reporter: 'a' }),
      issue({ labels: ['x'], assignee: 'b', reporter: 'b' }),
      issue({ labels: ['y'], assignee: 'c', reporter: 'c' }),
    ],
  };
  const x = analyze(ds).areas.find((a) => a.name === 'x');
  assert.equal(x.status, STATUS.THIN);
  assert.equal(x.suggestion.accountId, 'c');
});

test('teams from Teamwork Graph break ties and appear in the reason', () => {
  const ds = {
    people: people('a', 'b', 'c'),
    issues: [
      issue({ labels: ['core'], assignee: 'a', reporter: 'a' }),
      issue({ labels: ['misc'], assignee: 'b', reporter: 'b', statusCategory: 'done' }),
      issue({ labels: ['misc'], assignee: 'c', reporter: 'c', statusCategory: 'done' }),
    ],
  };
  const teams = { a: [{ id: 't1', name: 'Platform' }], c: [{ id: 't1', name: 'Platform' }], b: [] };
  const core = analyze(ds, { teams }).areas.find((a) => a.name === 'core');
  assert.equal(core.suggestion.accountId, 'c');
  assert.match(core.suggestion.reason, /same team as the current owner \(Platform\)/);
});

test('single-person project: at risk, no suggestion', () => {
  const r = analyze({ people: people('a'), issues: [issue({ assignee: 'a', reporter: 'a' })] });
  assert.equal(r.areas[0].status, STATUS.AT_RISK);
  assert.equal(r.areas[0].suggestion, null);
});

test('custom weights change scores', () => {
  const ds = {
    people: people('a', 'b'),
    issues: [issue({ labels: ['z'], assignee: 'a', reporter: 'b' })],
  };
  const noReporter = analyze(ds, { weights: { reporter: 0 } });
  assert.equal(noReporter.areas[0].contributorCount, 1);
  assert.equal(analyze(ds).areas[0].contributorCount, 2);
});

test('sample dataset tells the intended story', () => {
  const r = analyze(buildSampleDataset());
  assert.deepEqual([r.summary.atRisk, r.summary.thin, r.summary.covered], [3, 2, 4]);
  const sdk = r.areas.find((a) => a.name === 'Mobile SDK');
  assert.equal(sdk.status, STATUS.THIN);
  assert.ok(sdk.contributorCount >= 3, 'thin because of concentration, not count');
  const priya = 'sample:PR';
  const { sole } = awayImpact(r, priya);
  assert.deepEqual(sole.map((a) => a.name).sort(), ['Fraud Rules', 'Payments Gateway']);
  for (const a of r.areas.filter((x) => x.status !== STATUS.COVERED)) assert.ok(a.suggestion, a.name);
});

test('an epic issue belongs to its own epic area, merged with its children', () => {
  const epic = issue({ key: 'E-9', issueType: 'Epic', isEpic: true, summary: 'Checkout v2', assignee: 'a', reporter: 'a' });
  const child = issue({ parentKey: 'E-9', parentSummary: 'Checkout v2', parentIsEpic: true, assignee: 'b', reporter: 'b' });
  const r = analyze({ people: people('a', 'b'), issues: [epic, child] });
  assert.equal(r.primaryDimension, 'epic');
  assert.deepEqual(r.areas.map((a) => a.name), ['Checkout v2']);
  assert.equal(r.areas[0].id, 'epic:e-9');
  assert.equal(r.areas[0].issueKeys.length, 2);
  assert.ok(!r.areas.some((a) => a.name === 'Epic'), 'no generic "Epic" issue-type area');
});

test('knowledge-sharing tasks never count toward coverage', () => {
  const r = analyze({
    people: people('a', 'b'),
    issues: [
      issue({ issueType: 'Bug', assignee: 'a', reporter: 'a' }),
      issue({ issueType: 'Task', labels: ['keystone-knowledge-share'], assignee: 'a', reporter: 'b' }),
      issue({ issueType: 'Task', labels: ['keystone-knowledge-share', 'payments'], assignee: 'a', reporter: 'a' }),
    ],
  });
  const names = r.areas.map((a) => a.name).sort();
  assert.deepEqual(names, ['Bug']);
  assert.equal(r.summary.issueCount, 1);
});

test('creating a knowledge task does not make its own area look covered', () => {
  const r = analyze({
    people: people('a', 'b', 'c'),
    issues: [
      issue({ key: 'E-1', issueType: 'Epic', isEpic: true, summary: 'Live calls', assignee: 'a', reporter: 'a' }),
      issue({ key: 'L-1', parentKey: 'E-1', parentIsEpic: true, parentSummary: 'Live calls', assignee: 'a', reporter: 'a', commenters: ['b'] }),
      issue({ key: 'L-2', parentKey: 'E-1', parentIsEpic: true, parentSummary: 'Live calls', assignee: 'a', reporter: 'a' }),
      issue({
        key: 'K-1',
        parentIsEpic: true,
        parentSummary: 'Live calls',
        parentKey: 'E-1',
        labels: ['keystone-knowledge-share'],
        assignee: 'a',
        reporter: 'c',
      }),
    ],
  });
  const area = r.areas.find((a) => a.name === 'Live calls');
  assert.ok(area, 'epic area exists');
  assert.equal(area.contributorCount, 2);
  assert.ok(!area.issueKeys.includes('K-1'));
  assert.notEqual(area.status, 'COVERED');
});

test('task progress shows before and after once the second person joins the area', () => {
  const base = [
    issue({ key: 'P-1', components: ['Payments'], assignee: 'a', reporter: 'a' }),
    issue({ key: 'P-2', components: ['Payments'], assignee: 'a', reporter: 'a' }),
    issue({ key: 'P-3', components: ['Payments'], assignee: 'a', reporter: 'a' }),
    issue({ key: 'O-1', components: ['Other'], assignee: 'b', reporter: 'b' }),
  ];
  const beforeRun = analyze({ people: people('a', 'b'), issues: base });
  const area = beforeRun.areas.find((x) => x.name === 'Payments');
  assert.equal(area.status, STATUS.AT_RISK);
  const record = { issueKey: 'P-9', suggestedAccountId: 'b', snapshot: taskSnapshot(area, 'b') };
  assert.deepEqual(record.snapshot, { status: 'AT_RISK', contributorCount: 1, topShare: 1, suggestedShare: 0, issueCount: 3 });

  const unchanged = taskProgress(record, area);
  assert.equal(unchanged.improved, false);
  assert.equal(unchanged.second.shareNow, 0);

  // b pairs on two payments issues
  const after = analyze({
    people: people('a', 'b'),
    issues: [
      ...base,
      issue({ key: 'P-4', components: ['Payments'], assignee: 'b', assigneeHistory: ['a', 'b'], reporter: 'a' }),
      issue({ key: 'P-5', components: ['Payments'], assignee: 'b', reporter: 'b', commenters: ['a'] }),
    ],
  });
  const progress = taskProgress(record, after.areas.find((x) => x.name === 'Payments'));
  assert.equal(progress.before.status, 'AT_RISK');
  assert.equal(progress.now.status, STATUS.THIN);
  assert.ok(progress.second.grown);
  assert.ok(progress.second.shareNow > 0.2);
  assert.equal(progress.improved, true);
});

test('task progress copes with old records and areas that disappeared', () => {
  assert.deepEqual(taskProgress({ issueKey: 'X-1', statusAtCreation: 'THIN' }, undefined), {
    before: { status: 'THIN' },
    now: null,
    second: null,
    improved: false,
  });
});

test('exposure counts each open issue once and only in fragile areas', () => {
  const r = analyze({
    people: people('a', 'b', 'c'),
    issues: [
      // "solo" area: only a -> at risk, 2 open issues (one also in "shared")
      issue({ key: 'S-1', labels: ['solo', 'shared'], assignee: 'a', reporter: 'a' }),
      issue({ key: 'S-2', labels: ['solo'], assignee: 'a', reporter: 'a' }),
      // "shared" area: a, b and c evenly -> covered
      issue({ key: 'H-1', labels: ['shared'], assignee: 'b', reporter: 'b' }),
      issue({ key: 'H-2', labels: ['shared'], assignee: 'c', reporter: 'c' }),
      issue({ key: 'H-3', labels: ['shared'], assignee: 'b', reporter: 'c', statusCategory: 'done', status: 'Done' }),
    ],
  });
  const byName = Object.fromEntries(r.areas.map((a) => [a.name, a.status]));
  assert.equal(byName.solo, STATUS.AT_RISK);
  assert.equal(byName.shared, STATUS.COVERED);
  assert.equal(r.summary.openIssues, 4, 'S-1 counted once although it is in two areas');
  assert.equal(r.summary.openInFragileAreas, 2);
  assert.equal(r.summary.openInAtRiskAreas, 2);
  assert.equal(r.summary.fragileOpenShare, 0.5);
});

test('people whose only signal has weight 0 are not counted as active', () => {
  const ds = {
    people: people('a', 'b'),
    issues: [issue({ assignee: 'a', reporter: 'b' }), issue({ assignee: 'a', reporter: 'b' })],
  };
  assert.equal(analyze(ds).summary.activePeople, 2);
  assert.equal(analyze(ds, { weights: { reporter: 0 } }).summary.activePeople, 1);
});

test('service-desk customers who only raise requests are not contributors', () => {
  const p = { ...people('agent'), cust: person('cust', 'Customer', 'customer') };
  const r = analyze({ people: p, issues: [issue({ issueType: 'Access', assignee: 'agent', reporter: 'cust' })] });
  assert.equal(r.areas[0].contributorCount, 1);
  assert.equal(r.areas[0].status, STATUS.AT_RISK);
  assert.equal(r.summary.activePeople, 1);
});

test('issue nudge: offers the second person, then recognises the issue spreads knowledge', () => {
  const a1 = issue({ components: ['Pay'], assignee: 'a', reporter: 'a' });
  const a2 = issue({ components: ['Pay'], assignee: 'a', reporter: 'a' });
  const linkedB = issue({ components: ['Refunds'], assignee: 'b', reporter: 'b', links: [a1.key] });
  const shared = [
    issue({ components: ['Shared'], assignee: 'a' }),
    issue({ components: ['Shared'], assignee: 'b' }),
    issue({ components: ['Shared'], assignee: 'c' }),
  ];
  const r = analyze({ people: people('a', 'b', 'c'), issues: [a1, a2, linkedB, ...shared] });

  const toOwner = issueNudge(r, { ...a2 });
  assert.equal(toOwner.state, 'nudge');
  assert.equal(toOwner.area.name, 'Pay');
  assert.equal(toOwner.area.ownerAccountId, 'a');
  assert.equal(toOwner.suggestion.accountId, 'b');

  assert.equal(issueNudge(r, { ...a2, assignee: null }).state, 'nudge');
  const spread = issueNudge(r, { ...a2, assignee: 'b' });
  assert.equal(spread.state, 'spreading');
  assert.equal(spread.assigneeShare, 0);
  assert.equal(issueNudge(r, { ...a2, statusCategory: 'done' }).state, 'done');
  assert.equal(issueNudge(r, { ...shared[0] }).state, 'covered');
});

test('issue nudge: places new issues and sub-tasks, and ignores knowledge tasks', () => {
  const a1 = issue({ components: ['Pay'], assignee: 'a', reporter: 'a' });
  const other = issue({ components: ['Ops'], assignee: 'b', reporter: 'b' });
  const r = analyze({ people: people('a', 'b'), issues: [a1, other] });

  // created after the project was read: placed with the same cascade
  const fresh = issue({ components: ['Pay'] });
  assert.equal(issueNudge(r, fresh).area.name, 'Pay');
  // a sub-task belongs to its parent's area even without its own component
  const sub = issue({ isSubtask: true, parentKey: a1.key, assignee: 'a' });
  assert.equal(issueNudge(r, sub).area.name, 'Pay');
  // nothing to place it by
  assert.equal(issueNudge(r, issue({ components: ['Nowhere'] })).state, 'none');
  assert.equal(issueNudge(r, issue({ labels: ['keystone-knowledge-share'], components: ['Pay'] })).state, 'task');
});
