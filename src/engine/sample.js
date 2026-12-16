/**
 * Built-in sample dataset.
 *
 * A fictional payments team, used when a site has too little history (for
 * example a judge's fresh demo site with a single user). It runs through the
 * exact same engine as live data; nothing about the computation is faked.
 * Every person and issue here is invented and clearly labelled as sample data.
 */

export const SAMPLE_PROJECT_KEY = '__SAMPLE__';
export const SAMPLE_PROJECT = {
  key: SAMPLE_PROJECT_KEY,
  name: 'Sample: Northwind Payments (fictional)',
  isSample: true,
};

const PEOPLE = {
  PR: 'Priya Raman',
  TK: 'Tomasz Kowalski',
  AO: 'Amara Okafor',
  DL: 'Daniel Lindqvist',
  MS: 'Mei Suzuki',
  JC: 'Jonas Carvalho',
  SH: 'Sofia Haddad',
  RB: 'Rahul Bhatt',
};

const id = (code) => `sample:${code}`;

// Each area: [component, [summary, status, assignee, reporter, commenters, previousAssignees, linksTo]]
// status: t = to do, p = in progress, d = done
const AREAS = [
  ['Payments Gateway', [
    ['Retry policy for card network timeouts', 'p', 'PR', 'PR', [], [], ['NWP-31']],
    ['3-D Secure challenge fallback', 't', 'PR', 'PR', [], [], []],
    ['Gateway TLS certificate rotation', 'd', 'PR', 'PR', [], [], []],
    ['Idempotency keys on capture endpoint', 'd', 'PR', 'PR', [], [], ['NWP-32']],
    ['Settlement batch cutoff moves to 22:00 UTC', 't', 'PR', 'PR', [], [], []],
    ['Acquirer response code mapping', 'p', 'PR', 'PR', [], [], []],
  ]],
  ['Ledger Reconciliation', [
    ['Nightly ledger diff job misses FX rows', 'p', 'TK', 'TK', [], [], []],
    ['Reconcile partial refunds against ledger', 't', 'TK', 'TK', [], [], ['NWP-33']],
    ['Ledger export for finance close', 'd', 'TK', 'TK', [], [], []],
    ['Backfill ledger entries for March outage', 'd', 'TK', 'TK', [], [], []],
  ]],
  ['Fraud Rules', [
    ['Velocity rule for new cards', 'p', 'PR', 'PR', [], [], ['NWP-40']],
    ['Tune false positives on travel merchants', 't', 'PR', 'PR', [], [], ['NWP-41']],
    ['Fraud score threshold config', 'd', 'PR', 'PR', [], [], []],
  ]],
  ['Refunds', [
    ['Partial refund UI rounding', 'p', 'DL', 'DL', ['PR'], [], []],
    ['Refund webhook retries', 'd', 'DL', 'DL', [], [], []],
    ['Refund to expired card', 't', 'DL', 'PR', [], [], []],
    ['Refund reason codes', 'd', 'PR', 'DL', ['DL'], [], []],
  ]],
  ['Mobile SDK', [
    ['SDK 4.0 migration guide', 'p', 'MS', 'MS', [], [], []],
    ['Apple Pay sheet on iPad', 't', 'MS', 'MS', [], [], []],
    ['Card scanner crash on Android 15', 'd', 'MS', 'MS', [], [], []],
    ['SDK telemetry opt-out', 'd', 'MS', 'MS', [], [], []],
    ['Tokenisation error messages', 'p', 'MS', 'MS', ['JC'], [], []],
    ['Biometric confirmation flow', 't', 'MS', 'SH', [], [], []],
    ['Offline queue for payments', 'd', 'MS', 'MS', ['AO'], [], []],
  ]],
  ['Checkout UI', [
    ['Saved cards list redesign', 'd', 'AO', 'SH', ['JC'], [], []],
    ['Address autocomplete', 'p', 'JC', 'SH', ['AO'], ['AO'], []],
    ['Checkout error states', 't', 'AO', 'SH', [], [], []],
    ['Order summary accessibility', 'd', 'RB', 'SH', ['AO'], [], []],
    ['Coupon field validation', 'd', 'JC', 'AO', [], [], []],
  ]],
  ['Notifications', [
    ['Payment receipt email template', 'd', 'RB', 'SH', ['DL'], [], []],
    ['SMS for failed payments', 'p', 'DL', 'RB', [], [], []],
    ['Push notification deduplication', 't', 'RB', 'RB', ['MS'], ['MS'], []],
    ['Unsubscribe link audit', 'd', 'SH', 'SH', ['RB'], [], []],
  ]],
  ['Reporting', [
    ['Daily volume dashboard', 'd', 'JC', 'SH', ['TK'], [], []],
    ['Chargeback rate report', 'p', 'RB', 'TK', ['JC'], [], []],
    ['Export to CSV for finance', 'd', 'TK', 'SH', ['RB', 'JC'], ['JC'], []],
    ['Merchant-level drilldown', 't', 'JC', 'RB', [], [], []],
  ]],
  ['Search', [
    ['Transaction search by last four digits', 'd', 'AO', 'SH', ['RB'], [], []],
    ['Search index rebuild runbook', 'p', 'RB', 'AO', ['AO', 'JC'], [], []],
    ['Fuzzy merchant name match', 't', 'JC', 'SH', [], ['AO'], []],
  ]],
];

// Cross-area links give the suggestion rule real overlap to work with.
// NWP-31..33 and NWP-40/41 are fixed below so the links above resolve.

/** Build the normalised sample dataset. */
export function buildSampleDataset() {
  const people = {};
  for (const [code, name] of Object.entries(PEOPLE)) {
    people[id(code)] = { accountId: id(code), displayName: name, avatarUrl: null, kind: 'sample' };
  }

  const statusMap = {
    t: { status: 'To Do', statusCategory: 'new' },
    p: { status: 'In Progress', statusCategory: 'indeterminate' },
    d: { status: 'Done', statusCategory: 'done' },
  };

  const issues = [];
  let n = 1;
  for (const [component, rows] of AREAS) {
    for (const [summary, s, a, r, commenters, history, links] of rows) {
      issues.push({
        key: `NWP-${n}`,
        id: `sample-${n}`,
        summary,
        ...statusMap[s],
        issueType: 'Task',
        isSubtask: false,
        components: [component],
        labels: [],
        parentKey: null,
        parentSummary: null,
        parentIsEpic: false,
        reporter: id(r),
        assignee: id(a),
        assigneeHistory: history.map(id),
        commenters: commenters.map(id),
        links: links.slice(),
      });
      n += 1;
    }
  }

  // Remap the illustrative link targets onto real keys in other areas:
  //  Payments Gateway  -> Refunds (Daniel), Fraud Rules -> Checkout UI (Amara)
  const firstKeyOf = (component, offset = 0) =>
    issues.filter((i) => i.components[0] === component)[offset].key;
  const remap = {
    'NWP-31': firstKeyOf('Refunds', 0),
    'NWP-32': firstKeyOf('Refunds', 1),
    'NWP-33': firstKeyOf('Refunds', 2),
    'NWP-40': firstKeyOf('Checkout UI', 0),
    'NWP-41': firstKeyOf('Checkout UI', 2),
  };
  for (const issue of issues) issue.links = issue.links.map((k) => remap[k] || k);

  return {
    project: SAMPLE_PROJECT,
    issues,
    people,
    fetchedAt: null,
    truncated: false,
    windowMonths: 12,
    isSample: true,
  };
}
