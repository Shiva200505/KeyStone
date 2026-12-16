import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normaliseIssue, applyAssigneeHistory, packIssue, unpackIssue } from '../src/jira/normalise.js';
import { buildDescription } from '../src/actions/description.js';

const user = (accountId, displayName, accountType = 'atlassian') => ({ accountId, displayName, accountType, active: true });

const raw = {
  id: '10001',
  key: 'PAY-1',
  fields: {
    summary: 'Retry policy',
    status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } },
    issuetype: { name: 'Story', subtask: false },
    components: [{ name: 'Gateway' }],
    labels: ['payments'],
    parent: { key: 'PAY-100', fields: { summary: 'Q1 reliability', issuetype: { name: 'Epic', hierarchyLevel: 1 } } },
    reporter: user('r1', 'Rita'),
    assignee: user('a1', 'Arun'),
    comment: { total: 2, comments: [{ author: user('c1', 'Chen') }, { author: user('bot', 'Automation', 'app') }] },
    issuelinks: [{ outwardIssue: { key: 'PAY-7' } }, { inwardIssue: { key: 'OPS-2' } }],
  },
};

test('normaliseIssue extracts everything the engine needs', () => {
  const people = {};
  const i = normaliseIssue(raw, people);
  assert.equal(i.key, 'PAY-1');
  assert.equal(i.statusCategory, 'indeterminate');
  assert.deepEqual(i.components, ['Gateway']);
  assert.equal(i.parentKey, 'PAY-100');
  assert.equal(i.parentIsEpic, true);
  assert.equal(i.parentSummary, 'Q1 reliability');
  assert.deepEqual(i.commenters, ['c1', 'bot']);
  assert.deepEqual(i.links, ['PAY-7', 'OPS-2']);
  assert.equal(people.bot.kind, 'app');
  assert.equal(people.a1.displayName, 'Arun');
});

test('applyAssigneeHistory reads the bulk changelog shape', () => {
  const people = {};
  const issues = [normaliseIssue(raw, people)];
  applyAssigneeHistory(
    issues,
    [
      {
        issueId: '10001',
        changeHistories: [
          { items: [{ fieldId: 'assignee', from: null, to: 'x1', toString: 'Xia' }] },
          { items: [{ fieldId: 'assignee', from: 'x1', to: 'a1', fromString: 'Xia', toString: 'Arun' }] },
          { items: [{ fieldId: 'status', from: '1', to: '3' }] },
        ],
      },
    ],
    people,
  );
  assert.deepEqual(issues[0].assigneeHistory.sort(), ['a1', 'x1']);
  assert.equal(people.x1.displayName, 'Xia');
});

test('pack/unpack round-trips', () => {
  const i = normaliseIssue(raw, {});
  i.assigneeHistory = ['x1'];
  const { commentTotal, commentsFetched, updated, ...core } = i;
  assert.deepEqual(unpackIssue(packIssue(core)), core);
});

test('knowledge task description is valid ADF with mentions and open work', () => {
  const area = {
    name: 'Payments Gateway',
    status: 'AT_RISK',
    statusReason: 'Only one person has worked on this area.',
    ownerAccountId: 'a1',
    ownerName: 'Arun',
    issueKeys: ['PAY-1', 'PAY-2'],
    openIssueKeys: ['PAY-1'],
  };
  const doc = buildDescription(area, { accountId: 'b2', displayName: 'Bea', reason: 'Worked on 2 linked issues.' }, {
    'PAY-1': { summary: 'Retry policy' },
  });
  assert.equal(doc.type, 'doc');
  assert.equal(doc.version, 1);
  const json = JSON.stringify(doc);
  assert.match(json, /"type":"mention","attrs":\{"id":"a1"/);
  assert.match(json, /"id":"b2"/);
  assert.match(json, /PAY-1: Retry policy/);
  // ADF: every text node must be non-empty.
  const walk = (n) => {
    if (n.type === 'text') assert.ok(n.text.length > 0);
    (n.content || []).forEach(walk);
  };
  walk(doc);
});

test('bot-like service accounts are treated as apps', async () => {
  const { looksLikeBot, personFromJira } = await import('../src/jira/normalise.js');
  for (const n of ['field-demo-bot', 'Deploy Bot', 'Automation for Jira', 'release_bot', 'provision-fy26-5-bot', 'OneAtlassian Bitbucket', 'OneAtlassian Bitbucket0', 'GitHub for Jira', 'Jenkins']) assert.ok(looksLikeBot(n), n);
  for (const n of ['Abbott Lee', 'Bothwell Cruz', 'Mitch Davis', 'Robot Wars Fan Club', 'Ayush Jayatkar', 'Bambi Owens', 'Jenkinson Price']) assert.ok(!looksLikeBot(n), n);
  assert.equal(personFromJira({ accountId: 'x', displayName: 'field-demo-bot', accountType: 'atlassian' }).kind, 'app');
});
