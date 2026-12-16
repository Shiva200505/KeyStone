/**
 * Atlassian Document Format body for a knowledge-sharing task. Pure, so it is
 * unit tested without the Forge runtime.
 */

const text = (t, marks) => ({ type: 'text', text: t, ...(marks ? { marks } : {}) });
const mention = (accountId, name) => ({ type: 'mention', attrs: { id: accountId, text: `@${name}` } });
const para = (...content) => ({ type: 'paragraph', content });
const heading = (t) => ({ type: 'heading', attrs: { level: 3 }, content: [text(t)] });
const bullets = (items) => ({
  type: 'bulletList',
  content: items.map((content) => ({ type: 'listItem', content: [para(...content)] })),
});

export function buildDescription(area, suggestion, issues, windowMonths = 12) {
  const owner = mention(area.ownerAccountId, area.ownerName);
  const second = suggestion ? mention(suggestion.accountId, suggestion.displayName) : null;
  const open = area.openIssueKeys.slice(0, 15);

  const content = [
    para(
      text('Keystone found that '),
      text(area.name, [{ type: 'strong' }]),
      text(` is ${area.status === 'AT_RISK' ? 'at risk' : 'thinly covered'}. ${area.statusReason} `),
      text(
        windowMonths
          ? `Based on ${area.issueKeys.length} issues updated in the last ${windowMonths} months.`
          : `Based on ${area.issueKeys.length} issues across the project's history.`,
      ),
    ),
    heading('Why this matters'),
    para(
      text('If '),
      owner,
      text(
        ` were away, ${area.openIssueKeys.length} open ${area.openIssueKeys.length === 1 ? 'issue' : 'issues'} in this area would be waiting on knowledge nobody else has demonstrated yet.`,
      ),
    ),
  ];

  if (second) {
    content.push(heading('Suggested second person'), para(second, text(` - ${suggestion.reason}`)));
  }

  content.push(
    heading('Suggested steps'),
    bullets([
      [text('Pair on the next issue in this area'), ...(second ? [text(' with '), second] : [])],
      [text('Walk through what is not written down: the sequence, thresholds, exceptions and traps')],
      [text('Write or update the runbook for this area and link it to this task')],
      [text('Have the second person take the following issue, with the current owner reviewing')],
    ]),
  );

  if (open.length) {
    content.push(
      heading('Open work in this area'),
      bullets(open.map((k) => [text(`${k}: ${(issues[k] && issues[k].summary) || ''}`)])),
    );
  }

  content.push(
    para(
      text(
        'Created by Keystone. Keystone measures how well areas of work are covered, never individual output.',
        [{ type: 'em' }],
      ),
    ),
  );

  return { type: 'doc', version: 1, content };
}
