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

const em = (t) => text(t, [{ type: 'em' }]);
const footer = () =>
  para(em('Created by Keystone. Keystone measures how well areas of work are covered, never individual output.'));

const longDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

/** Body for a pairing task: two sessions on one real issue, roles swapped in between. */
export function buildPairingDescription(plan) {
  const owner = mention(plan.owner.accountId, plan.owner.displayName);
  const partner = mention(plan.partner.accountId, plan.partner.displayName);
  const [first, second] = plan.sessions;
  const content = [
    para(text('Keystone suggests pairing on '), text(plan.areaName, [{ type: 'strong' }]), text(`. ${plan.why}`)),
    heading('Who'),
    para(owner, text(' (knows the area) and '), partner, text(plan.partnerReason ? ` (${plan.partnerReason.replace(/\.$/, '')}).` : '.')),
    heading('Sessions'),
    bullets([
      [text(`${longDate(first.date)}: `, [{ type: 'strong' }]), text(`${first.role}. Talk through why it works the way it does, not just what to type.`)],
      [text(`${longDate(second.date)}: `, [{ type: 'strong' }]), text(`${second.role}. Swap roles so the knowledge is tested, not just heard.`)],
    ]),
    para(em('Keystone cannot see calendars: these are proposed days. Agree a time that works and move the dates if you need to. An hour per session is usually enough.')),
  ];
  if (plan.issueKey) {
    content.push(
      heading('Work on'),
      para(text(`${plan.issueKey}${plan.issueSummary ? `: ${plan.issueSummary}` : ''}`)),
    );
  }
  content.push(
    heading('Afterwards'),
    bullets([
      [text('Note anything surprising as a comment on the issue, so it stays findable')],
      [text('The next issue in this area goes to '), partner, text(', with '), owner, text(' reviewing')],
      [text('Close this task when both sessions have happened')],
    ]),
    footer(),
  );
  return { type: 'doc', version: 1, content };
}

/** Body for a handover-note task: a short, structured brain dump from the only person who knows an area. */
export function buildHandoverDescription(area, fromIssueKey) {
  const owner = mention(area.ownerAccountId, area.ownerName);
  const prompt = (t) => [em(t)];
  return {
    type: 'doc',
    version: 1,
    content: [
      para(
        owner,
        text(' is the only person who has worked on '),
        text(area.name, [{ type: 'strong' }]),
        text(
          fromIssueKey
            ? `, and ${fromIssueKey} is assigned to them again. While it is fresh, a short handover note means the area no longer lives in one head.`
            : '. A short handover note means the area no longer lives in one head.',
        ),
      ),
      para(em('Fifteen minutes is enough. Fill in the sections below here, or link a document or a 5-minute screen recording.')),
      heading('What this area does'),
      bullets([prompt('In two or three sentences, for someone who has never touched it.')]),
      heading('Where things live'),
      bullets([prompt('Repositories, services, dashboards, configuration, credentials (where to request them, not the values).')]),
      heading('How to make a change safely'),
      bullets([prompt('How to run it, test it and release it. What to check afterwards.')]),
      heading('Traps and exceptions'),
      bullets([prompt('The things that are not written down anywhere: odd cases, timings, thresholds, past incidents.')]),
      heading('Ask or read next'),
      bullets([prompt('People outside the team, documents, or past issues worth reading.')]),
      footer(),
    ],
  };
}
