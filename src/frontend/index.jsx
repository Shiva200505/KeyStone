import React, { useEffect, useMemo, useState, useCallback } from 'react';
import ForgeReconciler, {
  Badge,
  Box,
  Button,
  ButtonGroup,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  LinkButton,
  Lozenge,
  Modal,
  ModalBody,
  ModalFooter,
  ModalHeader,
  ModalTitle,
  ModalTransition,
  Pressable,
  ProgressBar,
  SectionMessage,
  SectionMessageAction,
  Select,
  Spinner,
  Stack,
  Strong,
  Tag,
  TagGroup,
  Text,
  Textfield,
  Tooltip,
  User,
  xcss,
  useProductContext,
} from '@forge/react';
import { invoke, showFlag } from '@forge/bridge';

const SAMPLE_KEY = '__SAMPLE__';

// ---------------------------------------------------------------------------
// Presentation helpers
// ---------------------------------------------------------------------------

const STATUS_META = {
  AT_RISK: { label: 'At risk', lozenge: 'removed', accent: 'color.background.danger.bold', filter: 'At risk' },
  THIN: { label: 'Thin', lozenge: 'moved', accent: 'color.background.warning.bold', filter: 'Thin' },
  COVERED: { label: 'Covered', lozenge: 'success', accent: 'color.background.success.bold', filter: 'Covered' },
};

const FILTER_OPTIONS = [
  { label: 'All statuses', value: 'ALL' },
  { label: 'At risk', value: 'AT_RISK' },
  { label: 'Thin', value: 'THIN' },
  { label: 'Covered', value: 'COVERED' },
];

const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const num = (n) => Number(n || 0).toLocaleString('en-US');
const plural = (n, one, many) => `${num(n)} ${n === 1 ? one : many || `${one}s`}`;

function timeAgo(iso) {
  if (!iso) return null;
  const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000));
  if (s < 60) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

async function call(name, payload) {
  const res = /** @type {any} */ (await invoke(name, payload));
  if (!res || !res.ok) throw new Error((res && res.error) || 'Something went wrong');
  return res.data;
}

/** @param {'success'|'info'|'warning'|'error'} type */
function flag(title, description, type = 'success') {
  try {
    // Warnings and errors stay until dismissed so their explanation is not lost.
    showFlag({ id: `ks-${Date.now()}`, title, description, type, isAutoDismiss: type === 'success' || type === 'info' });
  } catch (e) {
    // flags are a nicety
  }
}

// ---------------------------------------------------------------------------
// Styles
// ---------------------------------------------------------------------------

const cardStyle = xcss({
  width: '272px',
  backgroundColor: 'elevation.surface.raised',
  boxShadow: 'elevation.shadow.raised',
  borderRadius: 'border.radius.200',
  overflow: 'hidden',
  ':hover': { backgroundColor: 'elevation.surface.hovered' },
});
const cardBody = xcss({ padding: 'space.200' });
const statTile = xcss({
  minWidth: '140px',
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  backgroundColor: 'elevation.surface',
  ':hover': { backgroundColor: 'elevation.surface.hovered' },
});
const statTileActive = xcss({
  minWidth: '140px',
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  borderWidth: 'border.width.selected',
  borderStyle: 'solid',
  borderColor: 'color.border.selected',
  backgroundColor: 'color.background.selected',
});
const panel = xcss({
  padding: 'space.200',
  borderRadius: 'border.radius.200',
  backgroundColor: 'color.background.neutral.subtle',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
});
const issueRow = xcss({
  paddingBlock: 'space.075',
  borderBottomWidth: 'border.width',
  borderBottomStyle: 'solid',
  borderBottomColor: 'color.border',
});
const acceptedRow = xcss({
  padding: 'space.150',
  borderRadius: 'border.radius.200',
  backgroundColor: 'color.background.neutral.subtle',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderColor: 'color.border',
  ':hover': { backgroundColor: 'color.background.neutral.subtle.hovered' },
});
const toolbarField = xcss({ width: '260px' });
const accentBar = xcss({ height: '4px' });
const weightField90 = xcss({ width: '90px' });
const loadingBox = xcss({ paddingBlock: 'space.600' });
const filterField = xcss({ width: '170px' });

// ---------------------------------------------------------------------------
// Small components
// ---------------------------------------------------------------------------

const StatusLozenge = ({ status, bold = false }) => (
  <Lozenge appearance={STATUS_META[status].lozenge} isBold={bold}>
    {STATUS_META[status].label}
  </Lozenge>
);

const Person = ({ accountId, name, isSample }) =>
  isSample || !accountId || accountId.startsWith('sample:') ? (
    <Text>
      <Strong>{name}</Strong>
    </Text>
  ) : (
    <User accountId={accountId} />
  );

const IssueKey = ({ issueKey, isSample }) =>
  isSample ? (
    <Text>
      <Strong>{issueKey}</Strong>
    </Text>
  ) : (
    <Link href={`/browse/${issueKey}`} openNewTab>
      {issueKey}
    </Link>
  );

const statusCategoryLozenge = (cat, name) => (
  <Lozenge appearance={cat === 'done' ? 'success' : cat === 'indeterminate' ? 'inprogress' : 'default'}>{name}</Lozenge>
);

function IssueList({ keys, issues, people, isSample, empty = 'No issues.' }) {
  if (!keys.length) return <Text color="color.text.subtlest">{empty}</Text>;
  return (
    <Stack space="space.0">
      {keys.map((k) => {
        const i = issues[k] || { summary: '', status: '', statusCategory: 'new' };
        const assignee = i.assignee && people[i.assignee];
        return (
          <Box key={k} xcss={issueRow}>
            <Inline space="space.150" alignBlock="center" spread="space-between">
              <Inline space="space.150" alignBlock="center">
                <IssueKey issueKey={k} isSample={isSample} />
                <Text>{i.summary}</Text>
              </Inline>
              <Inline space="space.100" alignBlock="center">
                {assignee ? <Text color="color.text.subtle">{assignee.displayName}</Text> : null}
                {statusCategoryLozenge(i.statusCategory, i.status)}
              </Inline>
            </Inline>
          </Box>
        );
      })}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// Area card
// ---------------------------------------------------------------------------

function AreaCard({ area, task, onOpen, allTime = false }) {
  const meta = STATUS_META[area.status];
  return (
    <Pressable xcss={cardStyle} onClick={() => onOpen(area.id)}>
      <Box backgroundColor={meta.accent} xcss={accentBar} />
      <Box xcss={cardBody}>
        <Stack space="space.100">
          <Inline spread="space-between" alignBlock="center">
            <StatusLozenge status={area.status} />
            <Text size="small" color="color.text.subtlest">
              {area.kindLabel}
            </Text>
          </Inline>
          <Heading size="small">{area.name}</Heading>
          <Text size="small">
            {plural(area.contributorCount, 'contributor')} · top share {pct(area.topShare)}
          </Text>
          <ProgressBar
            value={area.topShare}
            appearance={area.status === 'COVERED' ? 'success' : 'default'}
            ariaLabel={`Top contributor holds ${pct(area.topShare)} of the work`}
          />
          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small" color="color.text.subtle">
              {plural(area.openIssueKeys.length, 'open issue')} · {plural(area.issueKeys.length, 'issue')} {allTime ? 'in total' : 'in window'}
            </Text>
          </Inline>
          {task ? (
            <Inline space="space.100" alignBlock="center">
              <Lozenge appearance="inprogress">Task {task.issueKey}</Lozenge>
              {task.progress && task.progress.improved ? <Lozenge appearance="success">Improving</Lozenge> : null}
              {task.status ? (
                <Text size="small" color="color.text.subtle">
                  {task.status}
                </Text>
              ) : null}
            </Inline>
          ) : null}
          {area.lowEvidence ? (
            <Text size="small" color="color.text.subtlest">
              Low evidence: fewer than 3 issues
            </Text>
          ) : null}
        </Stack>
      </Box>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Knowledge-sharing task: before and after
// ---------------------------------------------------------------------------

function progressMessage(task, secondName) {
  const p = task.progress || {};
  const done = task.statusCategory === 'done';
  const { before, now, second } = p;
  if (before && now && before.status && STATUS_META[before.status] && before.status !== now.status && p.improved) {
    return `Coverage has improved: this area went from ${STATUS_META[before.status].label.toLowerCase()} to ${STATUS_META[now.status].label.toLowerCase()}.`;
  }
  if (second && second.grown && secondName) {
    return second.shareBefore === null
      ? `${secondName} now holds ${pct(second.shareNow)} of the work in this area.`
      : `${secondName} now holds ${pct(second.shareNow)} of the work in this area, up from ${pct(second.shareBefore)}.`;
  }
  if (done) {
    return `The task is done, but no new shared work shows up in this area yet. Coverage changes when ${
      secondName || 'a second person'
    } works on issues here. Refresh to re-read history.`;
  }
  return `Coverage updates as ${secondName || 'a second person'} picks up issues in this area. Refresh to re-read history.`;
}

function TaskProgress({ task, people }) {
  const p = task.progress || {};
  const before = p.before || {};
  const now = p.now;
  const secondId = (p.second && p.second.accountId) || task.suggestedAccountId;
  const secondName =
    (p.second && p.second.displayName) || (secondId && people[secondId] && people[secondId].displayName) || null;
  const cell = (v) => <Text>{v === undefined || v === null ? '-' : v}</Text>;
  const statusCell = (s) => (s && STATUS_META[s] ? <StatusLozenge status={s} /> : cell(null));

  const head = {
    cells: [
      { key: 'measure', content: '' },
      { key: 'before', content: 'When the task was created' },
      { key: 'now', content: 'Now' },
    ],
  };
  const rows = [
    { key: 'status', cells: [{ key: 'm', content: 'Status' }, { key: 'b', content: statusCell(before.status) }, { key: 'n', content: statusCell(now && now.status) }] },
    {
      key: 'people',
      cells: [
        { key: 'm', content: 'People who have worked on it' },
        { key: 'b', content: cell(before.contributorCount) },
        { key: 'n', content: cell(now && now.contributorCount) },
      ],
    },
    {
      key: 'top',
      cells: [
        { key: 'm', content: 'Top share' },
        { key: 'b', content: cell(typeof before.topShare === 'number' ? pct(before.topShare) : null) },
        { key: 'n', content: cell(now ? pct(now.topShare) : null) },
      ],
    },
  ];
  if (secondName) {
    rows.push({
      key: 'second',
      cells: [
        { key: 'm', content: `${secondName}'s share` },
        { key: 'b', content: cell(p.second && p.second.shareBefore !== null ? pct(p.second.shareBefore) : null) },
        { key: 'n', content: cell(p.second ? pct(p.second.shareNow) : null) },
      ],
    });
  }

  return (
    <SectionMessage
      appearance={p.improved ? 'success' : 'information'}
      title={`Knowledge-sharing task ${task.issueKey}${task.status ? ` · ${task.status}` : ''}`}
    >
      <Stack space="space.100">
        <Text>{`Created ${timeAgo(task.createdAt)}. ${progressMessage(task, secondName)}`}</Text>
        {now ? <DynamicTable head={head} rows={rows} /> : null}
      </Stack>
    </SectionMessage>
  );
}

// ---------------------------------------------------------------------------
// Area detail
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Accepted risk: areas that are single-owner by design
// ---------------------------------------------------------------------------

const REVIEW_OPTIONS = [
  { label: 'Remind me in 30 days', value: '30' },
  { label: 'Remind me in 90 days', value: '90' },
  { label: 'Remind me in 6 months', value: '180' },
  { label: 'No review date', value: 'never' },
];

const LAPSE_TEXT = {
  expired: 'its review date passed',
  worsened: 'fewer people know it now than when it was marked',
};

function reviewLine(acceptance) {
  if (!acceptance.until) return 'No review date';
  const left = acceptance.daysLeft;
  if (left === null || left === undefined) return 'Back on the map soon';
  if (left === 0) return 'Back on the map today';
  return `Back on the map in ${plural(left, 'day')}`;
}

/** The "this is expected" control inside the area detail. */
function AcceptSection({ area, data, onAccept, onUnaccept, busy }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [period, setPeriod] = useState(REVIEW_OPTIONS[1]);
  const [touched, setTouched] = useState(false);

  const nameOf = (id) => (data.people[id] && data.people[id].displayName) || 'someone';
  const invalid = touched && !reason.trim();

  if (area.acceptance) {
    return (
      <Box xcss={panel}>
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Lozenge appearance="default">Expected</Lozenge>
            <Text size="small" color="color.text.subtle">
              {reviewLine(area.acceptance)}
            </Text>
          </Inline>
          <Text>
            <Strong>{`"${area.acceptance.reason}"`}</Strong>
          </Text>
          <Text size="small" color="color.text.subtle">
            {`Marked by ${nameOf(area.acceptance.by)} · ${timeAgo(area.acceptance.at)}`}
          </Text>
          <Inline>
            <Button appearance="subtle" isDisabled={busy} onClick={() => onUnaccept(area)}>
              {busy ? 'Working…' : 'Put back on the map'}
            </Button>
          </Inline>
        </Stack>
      </Box>
    );
  }

  if (!data.canAccept || area.status === 'COVERED') return null;

  if (!open) {
    return (
      <Stack space="space.100">
        <Text size="small" color="color.text.subtle">
          Is one owner expected here? Some areas are held by one person by design: a contractor maintains them, they need a
          licensed specialist, or they see a handful of issues a year.
        </Text>
        <Inline>
          <Button appearance="subtle" onClick={() => setOpen(true)}>
            This is expected
          </Button>
        </Inline>
      </Stack>
    );
  }

  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Text>
          <Strong>Why is one owner expected here?</Strong>
        </Text>
        <Textfield
          placeholder="Maintained by the vendor under contract"
          value={reason}
          maxLength={200}
          onChange={(e) => {
            setReason(e.target.value);
            setTouched(true);
          }}
        />
        {invalid ? (
          <Text size="small" color="color.text.danger">
            Add a short reason, so the next person knows why this is expected.
          </Text>
        ) : (
          <Text size="small" color="color.text.subtlest">
            Everyone who opens Keystone sees this reason.
          </Text>
        )}
        <Select options={REVIEW_OPTIONS} value={period} onChange={setPeriod} spacing="compact" />
        <Text size="small" color="color.text.subtle">
          The area leaves the map and the headline count. It comes back on its review date, or sooner if fewer people know it.
        </Text>
        <Inline space="space.100">
          <Button
            appearance="primary"
            isDisabled={busy || !reason.trim()}
            onClick={() => onAccept(area, reason.trim(), period.value)}
          >
            {busy ? 'Saving…' : 'Mark as expected'}
          </Button>
          <Button appearance="subtle" isDisabled={busy} onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </Inline>
      </Stack>
    </Box>
  );
}

/** Collapsed list of areas marked as expected, under the main grid. */
function AcceptedPanel({ data, onOpen }) {
  const [open, setOpen] = useState(false);
  const accepted = data.accepted || [];
  if (!accepted.length) return null;
  const nameOf = (id) => (data.people[id] && data.people[id].displayName) || 'someone';

  return (
    <Stack space="space.150">
      <Inline space="space.100" alignBlock="center">
        <Button appearance="subtle" iconBefore={open ? 'chevron-down' : 'chevron-right'} onClick={() => setOpen(!open)}>
          {`Expected to have one owner (${accepted.length})`}
        </Button>
        <Text size="small" color="color.text.subtlest">
          not counted in the figures above
        </Text>
      </Inline>
      {open ? (
        <Stack space="space.100">
          {accepted.map((a) => (
            <Pressable key={a.id} xcss={acceptedRow} onClick={() => onOpen(a.id)}>
              <Stack space="space.050">
                <Inline space="space.100" alignBlock="center" shouldWrap>
                  <StatusLozenge status={a.status} />
                  <Text>
                    <Strong>{a.name}</Strong>
                  </Text>
                  <Text size="small" color="color.text.subtlest">
                    {a.kindLabel}
                  </Text>
                </Inline>
                <Text size="small">{`"${a.acceptance.reason}"`}</Text>
                <Text size="small" color="color.text.subtle">
                  {`${nameOf(a.acceptance.by)} · ${timeAgo(a.acceptance.at)} · ${reviewLine(a.acceptance)}`}
                </Text>
              </Stack>
            </Pressable>
          ))}
        </Stack>
      ) : null}
    </Stack>
  );
}

function AreaDetail({ area, data, onClose, onCreateTask, creating, onAccept, onUnaccept, accepting, onCreateHandover, handoverBusy }) {
  const [list, setList] = useState(null); // { title, keys }
  const { issues, people, isSample, tasks } = data;
  const task = tasks[area.id];
  const owner = area.contributors[0];
  const handover = data.growth && data.growth.handovers ? data.growth.handovers[area.id] : null;
  const pairing = data.growth && data.growth.pairing ? data.growth.pairing.find((p) => p.areaId === area.id) : null;

  const showList = (title, keys) => setList({ title, keys });

  const signalButton = (title, count, weight, keys) =>
    count ? (
      <Button appearance="subtle" spacing="compact" onClick={() => showList(title, keys)}>
        {`${count} × ${weight}`}
      </Button>
    ) : (
      <Text color="color.text.subtlest">-</Text>
    );

  const head = {
    cells: [
      { key: 'person', content: 'Person' },
      { key: 'assigned', content: 'Assigned (×w)' },
      { key: 'commented', content: 'Commented (×w)' },
      { key: 'reported', content: 'Reported (×w)' },
      { key: 'score', content: 'Score' },
      { key: 'share', content: 'Share' },
    ],
  };
  const rows = area.contributors.map((c) => ({
    key: c.accountId,
    cells: [
      {
        key: 'person',
        content: (
          <Stack space="space.050">
            <Person accountId={c.accountId} name={c.displayName} isSample={isSample} />
            {c.teams && c.teams.length ? (
              <TagGroup>
                {c.teams.slice(0, 2).map((t) => (
                  <Tag key={t.id} text={t.name} />
                ))}
              </TagGroup>
            ) : null}
          </Stack>
        ),
      },
      {
        key: 'assigned',
        content: signalButton(`${c.displayName}: assigned at some point`, c.breakdown.assignee.count, c.breakdown.assignee.weight, c.breakdown.assignee.issueKeys),
      },
      {
        key: 'commented',
        content: signalButton(`${c.displayName}: commented`, c.breakdown.commenter.count, c.breakdown.commenter.weight, c.breakdown.commenter.issueKeys),
      },
      {
        key: 'reported',
        content: signalButton(`${c.displayName}: reported`, c.breakdown.reporter.count, c.breakdown.reporter.weight, c.breakdown.reporter.issueKeys),
      },
      {
        key: 'score',
        content: (
          <Button appearance="subtle" spacing="compact" onClick={() => showList(`${c.displayName}: all issues in ${area.name}`, c.issueKeys)}>
            {String(c.score)}
          </Button>
        ),
      },
      { key: 'share', content: <Text>{pct(c.share)}</Text> },
    ],
  }));

  const canCreate = area.status !== 'COVERED' && !isSample && !(task && task.statusCategory !== 'done');

  return (
    <Modal onClose={onClose} width="x-large" label={`${area.name} coverage`}>
      <ModalHeader>
        <Inline space="space.150" alignBlock="center">
          <ModalTitle>{area.name}</ModalTitle>
          <StatusLozenge status={area.status} bold />
          <Text color="color.text.subtlest">{area.kindLabel}</Text>
        </Inline>
      </ModalHeader>
      <ModalBody>
        {list ? (
          <Stack space="space.200">
            <Inline space="space.100" alignBlock="center">
              <Button appearance="subtle" iconBefore="arrow-left" onClick={() => setList(null)}>
                Back
              </Button>
              <Heading size="xsmall">{`${list.title} (${list.keys.length})`}</Heading>
            </Inline>
            <IssueList keys={list.keys} issues={issues} people={people} isSample={isSample} />
          </Stack>
        ) : (
          <Stack space="space.300">
            <Stack space="space.100">
              <Text>{area.statusReason}</Text>
              <Inline space="space.050" alignBlock="center">
                <Text color="color.text.subtle">Based on</Text>
                <Button appearance="subtle" spacing="compact" onClick={() => showList(`All issues in ${area.name}`, area.issueKeys)}>
                  {plural(area.issueKeys.length, 'issue')}
                </Button>
                <Text color="color.text.subtle">{data.windowMonths ? `updated in the last ${data.windowMonths} months.` : 'in the project (all time).'}</Text>
              </Inline>
            </Stack>

            <Stack space="space.100">
              <Heading size="xsmall">Who has worked on it</Heading>
              <Text size="small" color="color.text.subtle">
                Each person scores per issue: assigned at any point ×{data.weights.assignee}, commented ×{data.weights.commenter}, reported ×
                {data.weights.reporter}. Click any number to see the issues behind it.
              </Text>
              <DynamicTable head={head} rows={rows} />
            </Stack>

            <Stack space="space.100">
              <Heading size="xsmall">{`Waiting if ${owner.displayName} were away`}</Heading>
              <IssueList
                keys={area.openIssueKeys}
                issues={issues}
                people={people}
                isSample={isSample}
                empty="Nothing is open in this area right now."
              />
            </Stack>

            <Stack space="space.100">
              <Heading size="xsmall">Suggested second person</Heading>
              {area.status === 'COVERED' ? (
                <Text>This area is already shared across several people. No cover needed.</Text>
              ) : area.suggestion ? (
                <Box xcss={panel}>
                  <Stack space="space.100">
                    <Person accountId={area.suggestion.accountId} name={area.suggestion.displayName} isSample={isSample} />
                    <Text>{area.suggestion.reason}</Text>
                    {area.suggestion.alternatives && area.suggestion.alternatives.length ? (
                      <Text size="small" color="color.text.subtle">
                        {`Also considered: ${area.suggestion.alternatives.map((a) => a.displayName).join(', ')} (${
                          area.suggestion.candidatesConsidered
                        } candidates in total).`}
                      </Text>
                    ) : null}
                  </Stack>
                </Box>
              ) : (
                <Text>Nobody else has been active in this project yet, so there is no one to suggest.</Text>
              )}
            </Stack>

            {area.status !== 'COVERED' ? (
              <Stack space="space.100">
                <Heading size="xsmall">Get it written down</Heading>
                {handover ? (
                  <Inline space="space.100" alignBlock="center">
                    <Lozenge appearance={handover.statusCategory === 'done' ? 'success' : 'inprogress'}>
                      {handover.statusCategory === 'done' ? 'Handover note written' : 'Handover note requested'}
                    </Lozenge>
                    <IssueKey issueKey={handover.issueKey} isSample={isSample} />
                    {handover.status ? <Text color="color.text.subtle">{handover.status}</Text> : null}
                  </Inline>
                ) : (
                  <Inline space="space.150" alignBlock="center" shouldWrap>
                    <Text>
                      {`A 15-minute handover note or a short screen recording from ${owner.displayName}: what the area does, where things live, how to change it safely, and the traps.`}
                    </Text>
                    <Button isDisabled={isSample || handoverBusy} onClick={() => onCreateHandover(area)}>
                      {handoverBusy ? 'Creating…' : 'Ask for a handover note'}
                    </Button>
                  </Inline>
                )}
                {pairing ? (
                  <Text size="small" color="color.text.subtle">
                    {pairing.scheduled
                      ? `Pairing is scheduled in ${pairing.scheduled.issueKey}: ${pairing.partner.displayName} with ${pairing.owner.displayName} on ${pairing.sessions.map((x) => shortDate(x.date)).join(' and ')}.`
                      : `Pairing plan: ${pairing.partner.displayName} with ${pairing.owner.displayName}, proposed for ${pairing.sessions.map((x) => shortDate(x.date)).join(' and ')}. Schedule it from the Pairing plan.`}
                  </Text>
                ) : null}
              </Stack>
            ) : null}

            {task ? <TaskProgress task={task} people={people} /> : null}

            {area.lapsedAcceptance ? (
              <SectionMessage appearance="warning" title="Back on the map">
                <Text>
                  {`This area was marked as expected ("${area.lapsedAcceptance.reason}"), but ${
                    LAPSE_TEXT[area.lapsedAcceptance.lapse] || 'the acceptance no longer holds'
                  }, so Keystone is tracking it again.`}
                </Text>
              </SectionMessage>
            ) : null}

            <AcceptSection area={area} data={data} onAccept={onAccept} onUnaccept={onUnaccept} busy={accepting} />

            {isSample && area.status !== 'COVERED' ? (
              <SectionMessage appearance="discovery" title="Sample data is read-only">
                <Text>
                  In a real project this button creates a Jira task assigned to the area owner, naming the suggested second
                  person. Seed demo issues into one of your projects to try it.
                </Text>
              </SectionMessage>
            ) : null}
          </Stack>
        )}
      </ModalBody>
      <ModalFooter>
        <ButtonGroup>
          {task && !isSample ? (
            <LinkButton href={`/browse/${task.issueKey}`} target="_blank" appearance="subtle">
              {`Open ${task.issueKey}`}
            </LinkButton>
          ) : null}
          <Button appearance="subtle" onClick={onClose}>
            Close
          </Button>
          {area.status !== 'COVERED' ? (
            <Button appearance="primary" isDisabled={!canCreate || creating} onClick={() => onCreateTask(area)}>
              {creating ? 'Creating…' : 'Create knowledge-sharing task'}
            </Button>
          ) : null}
        </ButtonGroup>
      </ModalFooter>
    </Modal>
  );
}

// ---------------------------------------------------------------------------
// Plan for an absence: what a leave request uncovers, before it is approved
// ---------------------------------------------------------------------------

function AbsencePanel({ data, isSample, onOpenArea, onClose }) {
  const [personId, setPersonId] = useState(null);
  // Areas marked as expected to have one owner still matter when that owner is away.
  const allAreas = useMemo(() => [...data.areas, ...(data.accepted || [])], [data]);

  // Everyone who has worked in at least one area, alphabetically. Never ranked.
  const options = useMemo(() => {
    const ids = new Set();
    for (const a of allAreas) for (const c of a.contributors) ids.add(c.accountId);
    return [...ids]
      .map((id) => data.people[id])
      .filter((p) => p && p.kind !== 'app')
      .sort((a, b) => a.displayName.localeCompare(b.displayName))
      .map((p) => ({ label: p.displayName, value: p.accountId }));
  }, [data, allAreas]);

  const person = personId ? data.people[personId] : null;
  const held = personId ? allAreas.filter((a) => a.ownerAccountId === personId && a.status !== 'COVERED') : [];
  const stillCovered = personId
    ? allAreas.filter((a) => a.status === 'COVERED' && a.contributors.some((c) => c.accountId === personId))
    : [];
  const waiting = new Set();
  for (const a of held) for (const k of a.openIssueKeys) waiting.add(k);
  const needTask = held.filter((a) => !a.acceptance && !(data.tasks[a.id] && data.tasks[a.id].statusCategory !== 'done'));

  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Plan for an absence</Heading>
          <Button appearance="subtle" spacing="compact" onClick={onClose}>
            Close
          </Button>
        </Inline>
        <Text color="color.text.subtle">
          Before you approve leave, see which areas would be left with little or no cover, what is open there, and who could step
          in. This is about the work, not the person: everyone is listed alphabetically.
        </Text>
        <Box xcss={toolbarField}>
          <Select
            options={options}
            value={options.find((o) => o.value === personId) || null}
            onChange={(o) => setPersonId(o ? o.value : null)}
            placeholder="Who is going to be away?"
            isClearable
          />
        </Box>

        {person ? (
          held.length === 0 ? (
            <SectionMessage appearance="success" title={`${person.displayName} can be away without leaving an area uncovered`}>
              <Text>
                {stillCovered.length
                  ? `They work in ${plural(stillCovered.length, 'area')} that other people also know: ${stillCovered
                      .map((a) => a.name)
                      .join(', ')}.`
                  : 'No area in this project depends mostly on them.'}
              </Text>
            </SectionMessage>
          ) : (
            <Stack space="space.150">
              <SectionMessage
                appearance="warning"
                title={`If ${person.displayName} were away, ${plural(held.length, 'area')} that ${
                  held.length === 1 ? 'depends' : 'depend'
                } mostly on them would have little or no cover, with ${plural(waiting.size, 'open issue')} waiting`}
              >
                <Text>
                  {`${
                    needTask.length
                      ? `${plural(needTask.length, 'area')} ${needTask.length === 1 ? 'has' : 'have'} no knowledge-sharing task yet. Open an area to create one before the leave starts.`
                      : held.some((a) => a.acceptance)
                        ? ''
                        : 'Every one of these areas already has a knowledge-sharing task in progress.'
                  }${
                    held.some((a) => a.acceptance)
                      ? `${needTask.length ? ' ' : ''}Areas marked as expected to have one owner are listed too: agree who covers them while they are away.`
                      : ''
                  }`}
                </Text>
              </SectionMessage>
              <DynamicTable
                head={{
                  cells: [
                    { key: 'area', content: 'Area' },
                    { key: 'status', content: 'Status' },
                    { key: 'share', content: 'Their share' },
                    { key: 'open', content: 'Open work' },
                    { key: 'cover', content: 'Could cover' },
                    { key: 'task', content: 'Task' },
                  ],
                }}
                rows={held.map((a) => {
                  const t = data.tasks[a.id];
                  return {
                    key: a.id,
                    cells: [
                      {
                        key: 'area',
                        content: (
                          <Button appearance="subtle" spacing="compact" onClick={() => onOpenArea(a.id)}>
                            {a.name}
                          </Button>
                        ),
                      },
                      {
                        key: 'status',
                        content: a.acceptance ? (
                          <Inline space="space.050" alignBlock="center">
                            <StatusLozenge status={a.status} />
                            <Tooltip content={`Marked as expected: ${a.acceptance.reason}`}>
                              <Lozenge>Expected</Lozenge>
                            </Tooltip>
                          </Inline>
                        ) : (
                          <StatusLozenge status={a.status} />
                        ),
                      },
                      { key: 'share', content: <Text>{pct(a.topShare)}</Text> },
                      { key: 'open', content: <Text>{plural(a.openIssueKeys.length, 'issue')}</Text> },
                      {
                        key: 'cover',
                        content: a.suggestion ? (
                          <Person accountId={a.suggestion.accountId} name={a.suggestion.displayName} isSample={isSample} />
                        ) : (
                          <Text color="color.text.subtlest">Nobody yet</Text>
                        ),
                      },
                      {
                        key: 'task',
                        content: t ? (
                          <Lozenge appearance={t.statusCategory === 'done' ? 'success' : 'inprogress'}>
                            {`${t.issueKey}${t.status ? ` · ${t.status}` : ''}`}
                          </Lozenge>
                        ) : (
                          <Button appearance="subtle" spacing="compact" onClick={() => onOpenArea(a.id)}>
                            Plan cover
                          </Button>
                        ),
                      },
                    ],
                  };
                })}
              />
              {stillCovered.length ? (
                <Text size="small" color="color.text.subtle">
                  {`Still covered without them: ${stillCovered.map((a) => a.name).join(', ')}.`}
                </Text>
              ) : null}
            </Stack>
          )
        ) : null}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Pairing plan: two sessions on real work, spread so nobody is double-booked
// ---------------------------------------------------------------------------

const shortDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });

function PairingPanel({ data, isSample, onOpenArea, onChanged, onClose }) {
  const [busy, setBusy] = useState(null);
  const plan = (data.growth && data.growth.pairing) || [];

  const schedule = async (p) => {
    setBusy(p.areaId);
    try {
      const r = await call('schedulePairing', { projectKey: data.project.key, areaId: p.areaId });
      flag(r.ok ? (r.alreadyExists ? 'Already scheduled' : 'Pairing scheduled') : 'Not scheduled', r.message, r.ok ? 'success' : 'warning');
      if (r.ok) await onChanged();
    } catch (e) {
      flag('Could not schedule the pairing', e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Pairing plan</Heading>
          <Button appearance="subtle" spacing="compact" onClick={onClose}>
            Close
          </Button>
        </Inline>
        <Text color="color.text.subtle">
          Knowledge spreads fastest through real work done together. For each fragile area, Keystone proposes two sessions on an open
          issue: first the owner drives, then a week later the second person drives with the owner reviewing. Sessions fall on working
          days and nobody is booked twice on one day. Keystone cannot see calendars, so the days are proposals to agree a time on.
        </Text>
        {plan.length === 0 ? (
          <SectionMessage appearance="success" title="No pairing needed right now">
            <Text>
              No area that depends on one or two people has open work and a second person to pair with. Areas with fewer than three
              issues are left out until there is more history.
            </Text>
          </SectionMessage>
        ) : (
          <DynamicTable
            head={{
              cells: [
                { key: 'area', content: 'Area' },
                { key: 'pair', content: 'Pair' },
                { key: 'issue', content: 'Work on' },
                { key: 'sessions', content: 'Proposed sessions' },
                { key: 'action', content: '' },
              ],
            }}
            rows={plan.map((p) => ({
              key: p.areaId,
              cells: [
                {
                  key: 'area',
                  content: (
                    <Stack space="space.050">
                      <Button appearance="subtle" spacing="compact" onClick={() => onOpenArea(p.areaId)}>
                        {p.areaName}
                      </Button>
                      <StatusLozenge status={p.status} />
                    </Stack>
                  ),
                },
                {
                  key: 'pair',
                  content: (
                    <Stack space="space.050">
                      <Person accountId={p.owner.accountId} name={p.owner.displayName} isSample={isSample} />
                      <Text size="small" color="color.text.subtle">
                        with
                      </Text>
                      <Person accountId={p.partner.accountId} name={p.partner.displayName} isSample={isSample} />
                    </Stack>
                  ),
                },
                {
                  key: 'issue',
                  content: p.issueKey ? (
                    <Stack space="space.050">
                      <IssueKey issueKey={p.issueKey} isSample={isSample} />
                      {p.issueSummary ? <Text size="small">{p.issueSummary}</Text> : null}
                    </Stack>
                  ) : (
                    <Text color="color.text.subtlest">-</Text>
                  ),
                },
                {
                  key: 'sessions',
                  content: (
                    <Stack space="space.050">
                      {p.sessions.map((s) => (
                        <Text key={s.date} size="small">
                          <Strong>{shortDate(s.date)}</Strong>
                          {s.role ? ` · ${s.role}` : ''}
                        </Text>
                      ))}
                    </Stack>
                  ),
                },
                {
                  key: 'action',
                  content: p.scheduled ? (
                    <Stack space="space.050">
                      <Lozenge appearance="inprogress">Scheduled</Lozenge>
                      <IssueKey issueKey={p.scheduled.issueKey} isSample={isSample} />
                    </Stack>
                  ) : (
                    <Tooltip content={isSample ? 'Sample data is read-only' : `Creates a Jira task for ${p.partner.displayName}, due on the first session, with ${p.owner.displayName} watching`}>
                      <Button appearance="primary" spacing="compact" isDisabled={isSample || Boolean(busy)} onClick={() => schedule(p)}>
                        {busy === p.areaId ? 'Scheduling…' : 'Schedule'}
                      </Button>
                    </Tooltip>
                  ),
                },
              ],
            }))}
          />
        )}
        {plan.some((p) => !p.scheduled && p.partnerReason) ? (
          <Text size="small" color="color.text.subtlest">
            Partners are each area's suggested second person: the reason is in the area's detail. Open an area to see it.
          </Text>
        ) : null}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Onboarding: where a new person spreads knowledge fastest
// ---------------------------------------------------------------------------

const targetCell = xcss({
  padding: 'space.100',
  borderRadius: 'border.radius.100',
  backgroundColor: 'color.background.accent.green.subtlest',
});
const plainCell = xcss({ padding: 'space.100' });

function OnboardingMatrix({ matrix, onOpenArea }) {
  return (
    <DynamicTable
      head={{
        cells: [
          { key: 'spread', content: 'Knowledge spread' },
          ...matrix[0].cells.map((c) => ({ key: c.band, content: c.label })),
        ],
      }}
      rows={matrix.map((row) => ({
        key: row.status,
        cells: [
          {
            key: 'spread',
            content: (
              <Stack space="space.050">
                <StatusLozenge status={row.status} />
                <Text size="small" color="color.text.subtle">
                  {row.label}
                </Text>
              </Stack>
            ),
          },
          ...row.cells.map((c) => ({
            key: c.band,
            content: (
              <Box xcss={c.target && c.areas.length ? targetCell : plainCell}>
                {c.areas.length ? (
                  <Inline space="space.050" shouldWrap>
                    {c.areas.map((a) => (
                      <Button key={a.id} appearance="subtle" spacing="compact" onClick={() => onOpenArea(a.id)}>
                        {a.name}
                      </Button>
                    ))}
                  </Inline>
                ) : (
                  <Text color="color.text.subtlest">-</Text>
                )}
              </Box>
            ),
          })),
        ],
      }))}
    />
  );
}

function OnboardingPanel({ data, isSample, onOpenArea, onChanged, onClose }) {
  const projectKey = data.project.key;
  const [candidates, setCandidates] = useState(null);
  const [personId, setPersonId] = useState(null);
  const [plan, setPlan] = useState(null);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    let live = true;
    call('getOnboarding', { projectKey })
      .then((r) => live && setCandidates(r.candidates))
      .catch(() => live && setCandidates([]));
    return () => {
      live = false;
    };
  }, [projectKey]);

  const loadPlan = useCallback(
    async (id) => {
      if (!id) return setPlan(null);
      setLoadingPlan(true);
      try {
        setPlan((await call('getOnboarding', { projectKey, personId: id })).plan);
      } catch (e) {
        flag('Could not build the onboarding plan', e.message, 'error');
      } finally {
        setLoadingPlan(false);
      }
    },
    [projectKey],
  );

  const options = (candidates || []).map((c) => ({
    label: c.isNew ? `${c.displayName} · new to this project` : c.displayName,
    value: c.accountId,
  }));
  const person = (candidates || []).find((c) => c.accountId === personId);

  const assign = async (pick) => {
    setBusy(pick.issueKey);
    try {
      const r = await call('assignStarter', { projectKey, personId, issueKey: pick.issueKey });
      flag(r.ok ? 'First issue assigned' : 'Not assigned', r.message, r.ok ? 'success' : 'warning');
      if (r.ok) {
        await onChanged();
        await loadPlan(personId);
      }
    } catch (e) {
      flag('Could not assign the issue', e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Inline spread="space-between" alignBlock="center">
          <Heading size="small">Onboarding risk matrix</Heading>
          <Button appearance="subtle" spacing="compact" onClick={onClose}>
            Close
          </Button>
        </Inline>
        <Text color="color.text.subtle">
          Every new person is a chance to spread knowledge. Areas are placed by how widely they are known and how much open work they
          have. The green cells hold areas that one or two people know and that have real work to learn on: the best first areas for
          someone joining.
        </Text>
        {data.growth && data.growth.matrix ? <OnboardingMatrix matrix={data.growth.matrix} onOpenArea={onOpenArea} /> : null}

        <Stack space="space.100">
          <Heading size="xsmall">Plan someone's first weeks</Heading>
          <Box xcss={toolbarField}>
            <Select
              options={options}
              isLoading={!candidates}
              value={options.find((o) => o.value === personId) || null}
              onChange={(o) => {
                const id = o ? o.value : null;
                setPersonId(id);
                loadPlan(id);
              }}
              placeholder="Who is joining?"
              isClearable
            />
          </Box>
          <Text size="small" color="color.text.subtlest">
            People who can be assigned issues in this project, alphabetically.
          </Text>
        </Stack>

        {loadingPlan ? <Spinner size="small" label="Building the plan" /> : null}
        {plan && person && !loadingPlan ? (
          plan.areas.length === 0 ? (
            <SectionMessage appearance="information" title={`No fragile area has a free first issue for ${person.displayName}`}>
              <Text>
                Either every area that depends on one or two people is one they already know, or its open work is already with someone
                else. Pick an area from the matrix to see its open issues.
              </Text>
            </SectionMessage>
          ) : (
            <Stack space="space.150">
              <Text>
                {`Start ${person.displayName} where it spreads knowledge fastest: ${plan.areas.length === 1 ? 'one area' : `${plan.areas.length} areas`}, each with a first issue and the person who knows it as mentor.`}
                {plan.familiarAreas.length ? ` They have already worked on ${plan.familiarAreas.join(', ')}.` : ''}
              </Text>
              <DynamicTable
                head={{
                  cells: [
                    { key: 'area', content: 'Area' },
                    { key: 'why', content: 'Why here' },
                    { key: 'mentor', content: 'Mentor' },
                    { key: 'issue', content: 'First issue' },
                    { key: 'action', content: '' },
                  ],
                }}
                rows={plan.areas.map((p) => ({
                  key: p.areaId,
                  cells: [
                    {
                      key: 'area',
                      content: (
                        <Stack space="space.050">
                          <Button appearance="subtle" spacing="compact" onClick={() => onOpenArea(p.areaId)}>
                            {p.areaName}
                          </Button>
                          <StatusLozenge status={p.status} />
                        </Stack>
                      ),
                    },
                    { key: 'why', content: <Text size="small">{p.why}</Text> },
                    { key: 'mentor', content: <Person accountId={p.mentor.accountId} name={p.mentor.displayName} isSample={isSample} /> },
                    {
                      key: 'issue',
                      content: (
                        <Stack space="space.050">
                          <IssueKey issueKey={p.issueKey} isSample={isSample} />
                          {p.issueSummary ? <Text size="small">{p.issueSummary}</Text> : null}
                          {p.issueAssignee ? (
                            <Text size="small" color="color.text.subtlest">{`Currently with ${p.mentor.displayName}`}</Text>
                          ) : null}
                        </Stack>
                      ),
                    },
                    {
                      key: 'action',
                      content: (
                        <Tooltip content={isSample ? 'Sample data is read-only' : `Assigns ${p.issueKey} and adds ${p.mentor.displayName} as a watcher`}>
                          <Button appearance="primary" spacing="compact" isDisabled={isSample || Boolean(busy)} onClick={() => assign(p)}>
                            {busy === p.issueKey ? 'Assigning…' : 'Assign'}
                          </Button>
                        </Tooltip>
                      ),
                    },
                  ],
                }))}
              />
            </Stack>
          )
        ) : null}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Method + settings panel ("show the working")
// ---------------------------------------------------------------------------

const WEIGHT_OPTIONS = [0, 1, 2, 3, 4, 5].map((n) => ({ label: String(n), value: n }));

function MethodPanel({ data, onSaved }) {
  const [weights, setWeights] = useState(data.weights);
  const [saving, setSaving] = useState(false);
  useEffect(() => setWeights(data.weights), [data.weights]);
  const dirty = ['assignee', 'commenter', 'reporter'].some((k) => weights[k] !== data.weights[k]);

  const save = async () => {
    setSaving(true);
    try {
      await call('saveSettings', { weights });
      flag('Weights saved', 'Coverage was recalculated with the new weights.');
      onSaved();
    } catch (e) {
      flag('Could not save weights', e.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const weightField = (key, label) => (
    <Stack space="space.050">
      <Text size="small">{label}</Text>
      <Box xcss={weightField90}>
        <Select
          spacing="compact"
          options={WEIGHT_OPTIONS}
          isDisabled={!data.canEditWeights}
          value={WEIGHT_OPTIONS.find((o) => o.value === weights[key])}
          onChange={(o) => setWeights({ ...weights, [key]: o.value })}
        />
      </Box>
    </Stack>
  );

  return (
    <Box xcss={panel}>
      <Stack space="space.200">
        <Heading size="xsmall">How Keystone scores coverage</Heading>
        <Stack space="space.075">
          <Text>
            <Strong>1. Contributions.</Strong> {data.windowMonths ? `For every issue updated in the last ${data.windowMonths} months` : 'For every issue in the project (Keystone reads all history when the last 12 months hold fewer than 30 issues)'}, each person who was
            assigned it at any point (from the changelog), commented on it, or reported it earns that signal's weight once.
          </Text>
          <Text>
            <Strong>2. Areas.</Strong> {`Issues are grouped by the structure the project already uses: component, then epic, then label, then issue type. This project is grouped by ${data.primaryDimensionLabel.toLowerCase()}; issues without one fall through to the next grouping. Sub-tasks belong to their parent's area.`}
          </Text>
          <Text>
            <Strong>3. Coverage.</Strong> One contributor is at risk. Two is thin. Three or more is still thin if the top person
            holds 70% or more of the area's score; otherwise it is covered.
          </Text>
          <Text>
            <Strong>4. Suggested cover.</Strong> People active in the project who do not already hold 25% of the area, ranked by
            issues they worked on in the area, linked to it, or sharing a label or epic with it. Ties go to the lighter current
            load, then to someone on the same team (Teamwork Graph).
          </Text>
          <Text>
            <Strong>5. Knowledge-sharing tasks.</Strong> Tasks Keystone creates are left out of the scores, so creating one never makes an
            area look covered. Each task keeps a snapshot of its area, and the area shows the numbers then and now.
          </Text>
          <Text>
            <Strong>Open work exposure.</Strong> The share of open issues that sit in at-risk or thin areas, each issue counted once.
          </Text>
        </Stack>
        <Inline space="space.200" alignBlock="end">
          {weightField('assignee', 'Assigned')}
          {weightField('commenter', 'Commented')}
          {weightField('reporter', 'Reported')}
          {data.canEditWeights ? (
            <Button appearance="primary" isDisabled={!dirty || saving} onClick={save}>
              {saving ? 'Saving…' : 'Save weights'}
            </Button>
          ) : null}
        </Inline>
        <Text size="small" color="color.text.subtlest">
          {data.canEditWeights
            ? 'Weights apply to everyone using Keystone on this site. Keystone measures how well areas are covered, never individual output.'
            : 'Weights apply to everyone using Keystone on this site, so only a Jira administrator can change them. Keystone measures how well areas are covered, never individual output.'}
        </Text>
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// Demo data panel
// ---------------------------------------------------------------------------

function DemoPanel({ data, projectKey, onChanged, onUseSample }) {
  const [busy, setBusy] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const isSample = projectKey === SAMPLE_KEY;

  const seed = async () => {
    setBusy('seed');
    try {
      const r = await call('seedDemo', { projectKey });
      flag(r.ok ? 'Demo issues created' : 'Demo issues not created', r.message, r.ok ? 'success' : 'warning');
      if (r.ok) onChanged(true);
    } catch (e) {
      flag('Could not create demo issues', e.message, 'error');
    } finally {
      setBusy(null);
    }
  };
  const remove = async () => {
    setConfirm(false);
    setBusy('remove');
    try {
      const r = await call('removeDemo', { projectKey });
      flag(r.ok ? 'Demo issues removed' : 'Some demo issues remain', r.message, r.ok ? 'success' : 'warning');
      onChanged(true);
    } catch (e) {
      flag('Could not remove demo issues', e.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Heading size="xsmall">Demo data</Heading>
        {isSample ? (
          <Text>
            You are viewing fictional sample data, computed by the same engine. Pick one of your projects above to seed real,
            labelled demo issues and try the full loop, including task creation.
          </Text>
        ) : (
          <Text>
            {data.demo && data.demo.seeded
              ? data.demo.canDelete === false
                ? `${plural(data.demo.count, 'demo issue')} labelled keystone-demo exist in ${projectKey}, but you do not have the Delete issues permission here, so Keystone cannot remove them for you. A project admin can delete them (search: labels = keystone-demo).`
                : `${plural(data.demo.count, 'demo issue')} labelled keystone-demo exist in ${projectKey}. Remove them when you are done.`
              : data.demo && (data.demo.canCreate === false || data.demo.canDelete === false)
              ? `Demo data is off for ${projectKey}: you need both the Create issues and Delete issues permissions here so the demo can be removed afterwards. Pick another project or view the sample data.`
              : `Creates 27 issues in ${projectKey}, labelled keystone-demo and prefixed [Keystone demo], spread across you and the people who can be assigned issues here. Remove deletes everything it created.`}
          </Text>
        )}
        <ButtonGroup>
          {!isSample ? (
            <Button
              isDisabled={
                Boolean(busy) ||
                Boolean(data.demo && (data.demo.seeded || data.demo.canCreate === false || data.demo.canDelete === false))
              }
              onClick={seed}
            >
              {busy === 'seed' ? 'Creating demo issues…' : 'Seed demo issues'}
            </Button>
          ) : null}
          {!isSample ? (
            <Button
              appearance="warning"
              isDisabled={Boolean(busy) || !(data.demo && data.demo.seeded) || data.demo.canDelete === false}
              onClick={() => setConfirm(true)}
            >
              {busy === 'remove' ? 'Removing…' : 'Remove demo issues'}
            </Button>
          ) : null}
          {!isSample ? (
            <Button appearance="subtle" onClick={onUseSample}>
              View sample data
            </Button>
          ) : null}
        </ButtonGroup>
      </Stack>
      <ModalTransition>
        {confirm ? (
          <Modal onClose={() => setConfirm(false)} width="small">
            <ModalHeader>
              <ModalTitle appearance="warning">Remove demo issues?</ModalTitle>
            </ModalHeader>
            <ModalBody>
              <Text>
                {`This permanently deletes the ${plural(
                  (data.demo && data.demo.count) || 0,
                  'issue',
                )} Keystone created in ${projectKey} (labelled keystone-demo), plus any knowledge-sharing task created on a demo area. It cannot be undone. Your other issues are not touched.`}
              </Text>
            </ModalBody>
            <ModalFooter>
              <Button appearance="subtle" onClick={() => setConfirm(false)}>
                Cancel
              </Button>
              <Button appearance="danger" onClick={remove}>
                Delete demo issues
              </Button>
            </ModalFooter>
          </Modal>
        ) : null}
      </ModalTransition>
    </Box>
  );
}

const capitalise = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** "The ledger label" / "The Payments Gateway component". */
const areaPhrase = (e) => `The ${e.areaName} ${String(e.kindLabel || 'area').toLowerCase()}`;

function alertLine(e) {
  if (e.change === 'recovered') return `${areaPhrase(e)} has a second person again.`;
  const mail = e.emailed ? ' Emailed.' : e.emailError ? ` Not emailed: ${e.emailError}.` : '';
  return `${areaPhrase(e)} came to depend on one person (${plural(e.issueCount, 'issue')}, ${e.openCount} open).${mail}`;
}

/** Keystone page URL for the alert email, from the extension's own context. */
function pageUrlFrom(context) {
  if (!context || !context.siteUrl) return null;
  const m = String(context.localId || '').match(/extension\/([0-9a-f-]{36})\/([0-9a-f-]{36})\//);
  return m ? `${context.siteUrl}/jira/apps/${m[1]}/${m[2]}` : null;
}

function AlertsPanel({ data, projectKey, onChanged }) {
  const context = useProductContext();
  const [busy, setBusy] = useState(false);
  const alerts = data.alerts;
  if (!alerts) return null;
  const admin = Boolean(data.canEditWeights);

  const toggle = async () => {
    setBusy(true);
    try {
      await call('setAlerts', {
        projectKey,
        on: !alerts.watching,
        pageUrl: pageUrlFrom(context),
        projectName: data.project && data.project.name,
      });
      flag(
        alerts.watching ? 'At-risk alerts off' : 'At-risk alerts on',
        alerts.watching
          ? `You will no longer get emails about ${projectKey}.`
          : `Keystone is recording today's areas in ${projectKey}. From now on you get an email through Jira when an area comes to depend on one person.`,
      );
      onChanged();
    } catch (e) {
      flag('Could not change alerts', e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const status = alerts.watching
    ? `On. Keystone checks ${projectKey} about 20 seconds after an issue is created, changed or commented on, and emails you through Jira as soon as an area comes to depend on one person.${
        alerts.lastCheckedAt ? ` Last check ${timeAgo(alerts.lastCheckedAt)}.` : ' Recording today’s areas now.'
      }`
    : alerts.on
    ? `On for ${projectKey}: ${plural(alerts.subscriberCount, 'person gets', 'people get')} an email when an area comes to depend on one person.`
    : `Get an email through Jira as soon as an area in ${projectKey} comes to depend on one person. Keystone checks about 20 seconds after an issue is created, changed or commented on.`;

  return (
    <Box xcss={panel}>
      <Stack space="space.150">
        <Inline space="space.100" alignBlock="center">
          <Heading size="xsmall">At-risk alerts</Heading>
          {alerts.on ? <Lozenge appearance="success">On</Lozenge> : <Lozenge>Off</Lozenge>}
        </Inline>
        <Text>{status}</Text>
        {!admin ? (
          <Text size="small" color="color.text.subtlest">
            Only Jira administrators can switch alerts on, because the checks read the whole project as the app rather than as you.
          </Text>
        ) : null}
        {alerts.feed && alerts.feed.length ? (
          <Stack space="space.050">
            <Text weight="medium">Recent changes</Text>
            {alerts.feed.map((e, i) => (
              <Text key={`${e.at}-${e.areaId}-${i}`} size="small">
                {`${timeAgo(e.at)} · ${alertLine(e)}`}
              </Text>
            ))}
          </Stack>
        ) : null}
        {admin ? (
          <ButtonGroup>
            <Button appearance={alerts.watching ? 'default' : 'primary'} isDisabled={busy} onClick={toggle}>
              {busy ? 'Saving…' : alerts.watching ? 'Turn off my alerts' : 'Email me when an area becomes at risk'}
            </Button>
          </ButtonGroup>
        ) : null}
      </Stack>
    </Box>
  );
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

function App() {
  const [projects, setProjects] = useState(null);
  const [projectKey, setProjectKey] = useState(null);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('ALL');
  const [openAreaId, setOpenAreaId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const [showMethod, setShowMethod] = useState(false);
  const [showAbsence, setShowAbsence] = useState(false);
  const [showPairing, setShowPairing] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(false);
  const [handoverBusy, setHandoverBusy] = useState(false);

  useEffect(() => {
    (async () => {
      try {
        const r = await call('getProjects');
        const list = r.projects || [];
        setProjects([...list, { key: SAMPLE_KEY, name: r.sample.name, isSample: true }]);
        setProjectKey(list.length ? list[0].key : SAMPLE_KEY);
      } catch (e) {
        setProjects([{ key: SAMPLE_KEY, name: 'Sample: Northwind Payments (fictional)', isSample: true }]);
        setProjectKey(SAMPLE_KEY);
      }
    })();
  }, []);

  const load = useCallback(
    async (refresh = false, quiet = false) => {
      if (!projectKey) return;
      if (refresh) setRefreshing(true);
      else if (!quiet) setLoading(true);
      setError(null);
      try {
        setData(await call('getCoverage', { projectKey, refresh }));
      } catch (e) {
        setError(e.message);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [projectKey],
  );

  useEffect(() => {
    setData(null);
    setFilter('ALL');
    setOpenAreaId(null);
    setShowAbsence(false);
    setShowPairing(false);
    setShowOnboarding(false);
    load(false);
  }, [projectKey]);

  const projectOptions = useMemo(
    () => (projects || []).map((p) => ({ label: p.isSample ? p.name : `${p.name} (${p.key})`, value: p.key })),
    [projects],
  );

  const visibleAreas = useMemo(
    () => (data ? data.areas.filter((a) => filter === 'ALL' || a.status === filter) : []),
    [data, filter],
  );
  // Accepted areas leave the grid but can still be opened from the list below it.
  const openArea =
    data && openAreaId
      ? data.areas.find((a) => a.id === openAreaId) || (data.accepted || []).find((a) => a.id === openAreaId) || null
      : null;
  // Areas whose latest change (the feed is newest first) is an at-risk alert from the
  // last 24 hours and that are still at risk. One line per area, however often it flipped.
  const recentAlerts = [];
  if (data && data.alerts && data.alerts.feed) {
    const seen = new Set();
    for (const e of data.alerts.feed) {
      if (seen.has(e.areaId)) continue;
      seen.add(e.areaId);
      if (
        e.change === 'at-risk' &&
        Date.now() - Date.parse(e.at) < 24 * 60 * 60 * 1000 &&
        data.areas.some((x) => x.id === e.areaId && x.status === 'AT_RISK')
      )
        recentAlerts.push(e);
    }
  }

  const createTask = async (area) => {
    setCreating(true);
    try {
      const r = await call('createTask', {
        projectKey,
        areaId: area.id,
        suggestedAccountId: area.suggestion ? area.suggestion.accountId : null,
      });
      if (r.ok) {
        flag(r.alreadyExists ? 'Task already open' : 'Knowledge-sharing task created', r.message);
        await load(false);
      } else {
        flag('No task created', r.message, 'warning');
      }
    } catch (e) {
      flag('Could not create the task', e.message, 'error');
    } finally {
      setCreating(false);
    }
  };

  const acceptArea = async (area, reason, period) => {
    setAccepting(true);
    try {
      await call('acceptArea', { projectKey, areaId: area.id, reason, period, status: area.status });
      flag(
        `${area.name} marked as expected`,
        'It has left the figures above. Keystone puts it back on its review date, or sooner if fewer people know it.',
      );
      setOpenAreaId(null);
      await load(false);
    } catch (e) {
      flag('Could not mark it as expected', e.message, 'error');
    } finally {
      setAccepting(false);
    }
  };

  const unacceptArea = async (area) => {
    setAccepting(true);
    try {
      await call('unacceptArea', { projectKey, areaId: area.id });
      flag(`${area.name} is back on the map`, 'It counts towards the figures above again.');
      setOpenAreaId(null);
      await load(false);
    } catch (e) {
      flag('Could not put it back', e.message, 'error');
    } finally {
      setAccepting(false);
    }
  };

  const createHandover = async (area) => {
    setHandoverBusy(true);
    try {
      const r = await call('createHandover', { projectKey, areaId: area.id });
      flag(r.ok ? (r.alreadyExists ? 'Already requested' : 'Handover note requested') : 'No task created', r.message, r.ok ? 'success' : 'warning');
      if (r.ok) await load(false, true);
    } catch (e) {
      flag('Could not create the handover task', e.message, 'error');
    } finally {
      setHandoverBusy(false);
    }
  };

  const isSample = projectKey === SAMPLE_KEY;
  const s = data && data.summary;
  const projectLabel = isSample ? 'Northwind Payments (sample)' : projectKey;

  return (
    <Stack space="space.300">
      {/* Header + toolbar */}
      <Inline spread="space-between" alignBlock="center" shouldWrap rowSpace="space.150">
        <Stack space="space.050">
          <Heading size="medium">Which areas of our work does only one person know?</Heading>
          <Text color="color.text.subtle">Coverage is measured from work already done in Jira. Keystone ranks areas, never people.</Text>
        </Stack>
        <Inline space="space.100" alignBlock="center">
          <Box xcss={toolbarField}>
            <Select
              options={projectOptions}
              isLoading={!projects}
              value={projectOptions.find((o) => o.value === projectKey) || null}
              onChange={(o) => o && setProjectKey(o.value)}
              placeholder="Choose a project"
            />
          </Box>
          <Box xcss={filterField}>
            <Select
              options={FILTER_OPTIONS}
              value={FILTER_OPTIONS.find((o) => o.value === filter)}
              onChange={(o) => setFilter(o ? o.value : 'ALL')}
            />
          </Box>
          <Button
            appearance={showAbsence ? 'primary' : 'default'}
            iconBefore="calendar"
            isDisabled={!data || !data.areas.length}
            onClick={() => setShowAbsence(!showAbsence)}
          >
            Plan for an absence
          </Button>
          <Button
            appearance={showPairing ? 'primary' : 'default'}
            iconBefore="people-group"
            isDisabled={!data || !data.areas.length}
            onClick={() => setShowPairing(!showPairing)}
          >
            Pairing plan
          </Button>
          <Button
            appearance={showOnboarding ? 'primary' : 'default'}
            iconBefore="person"
            isDisabled={!data || !data.areas.length}
            onClick={() => setShowOnboarding(!showOnboarding)}
          >
            Onboarding
          </Button>
          <Tooltip content={data && data.computedAt ? `History read ${timeAgo(data.computedAt)}` : 'Re-read project history'}>
            <Button iconBefore="refresh" isDisabled={!data || refreshing || isSample} onClick={() => load(true)}>
              {refreshing ? 'Refreshing…' : 'Refresh'}
            </Button>
          </Tooltip>
        </Inline>
      </Inline>

      {error ? (
        <SectionMessage
          appearance="error"
          title="Keystone could not read this project"
          actions={[
            <SectionMessageAction key="retry" onClick={() => load(false)}>
              Try again
            </SectionMessageAction>,
            <SectionMessageAction key="sample" onClick={() => setProjectKey(SAMPLE_KEY)}>
              View sample data
            </SectionMessageAction>,
          ]}
        >
          <Text>{error}</Text>
        </SectionMessage>
      ) : null}

      {(loading || !projectKey) && !error ? (
        <Box xcss={loadingBox}>
          <Stack space="space.150" alignInline="center">
            <Spinner size="large" label="Loading" />
            <Text color="color.text.subtle">
              {isSample ? 'Loading sample data…' : 'Reading project history: issues, assignee changes and comments…'}
            </Text>
          </Stack>
        </Box>
      ) : null}

      {data && !loading ? (
        <Stack space="space.300">
          {/* Headline */}
          <Stack space="space.150">
            <Text size="large">
              <Strong>{`${projectLabel} project, ${data.windowLabel}.`}</Strong>
              {` ${plural(s.atRisk, 'area')} at risk, ${s.thin} thin, ${s.covered} covered.`}
            </Text>
            {s.openIssues ? (
              <Text>
                <Strong>{`${pct(s.fragileOpenShare)} of open work`}</Strong>
                {` (${num(s.openInFragileAreas)} of ${plural(s.openIssues, 'open issue')}) sits in areas that only one or two people know.`}
              </Text>
            ) : null}
            <Inline space="space.150" shouldWrap>
              {['AT_RISK', 'THIN', 'COVERED'].map((st) => {
                const n = st === 'AT_RISK' ? s.atRisk : st === 'THIN' ? s.thin : s.covered;
                return (
                  <Pressable key={st} xcss={filter === st ? statTileActive : statTile} onClick={() => setFilter(filter === st ? 'ALL' : st)}>
                    <Stack space="space.050">
                      <Inline space="space.100" alignBlock="center">
                        <Heading size="large">{String(n)}</Heading>
                        <StatusLozenge status={st} />
                      </Inline>
                      <Text size="small" color="color.text.subtle">
                        {st === 'AT_RISK' ? 'one person knows it' : st === 'THIN' ? 'two people, or one dominates' : 'knowledge is shared'}
                      </Text>
                    </Stack>
                  </Pressable>
                );
              })}
            </Inline>
            <Text size="small" color="color.text.subtlest">
              {`${plural(s.issueCount, 'issue')} · ${plural(s.activePeople, 'person', 'people')} active · grouped by ${data.primaryDimensionLabel.toLowerCase()}`}
              {data.truncated ? ` · limited to the ${num(data.summary.issueCount)} most recently updated issues` : ''}
              {data.computedAt ? ` · history read ${timeAgo(data.computedAt)}` : ''}
            </Text>
          </Stack>

          {showAbsence ? (
            <AbsencePanel data={data} isSample={isSample} onOpenArea={setOpenAreaId} onClose={() => setShowAbsence(false)} />
          ) : null}

          {showPairing ? (
            <PairingPanel data={data} isSample={isSample} onOpenArea={setOpenAreaId} onChanged={() => load(false, true)} onClose={() => setShowPairing(false)} />
          ) : null}

          {showOnboarding ? (
            <OnboardingPanel data={data} isSample={isSample} onOpenArea={setOpenAreaId} onChanged={() => load(false, true)} onClose={() => setShowOnboarding(false)} />
          ) : null}

          {!isSample && recentAlerts.length ? (
            <SectionMessage appearance="warning" title={`${plural(recentAlerts.length, 'area')} newly at risk`}>
              <Stack space="space.050">
                {recentAlerts.map((e, i) => (
                  <Text key={`${e.at}-${e.areaId}-${i}`}>{`${capitalise(timeAgo(e.at))}: ${alertLine(e)}`}</Text>
                ))}
              </Stack>
            </SectionMessage>
          ) : null}

          {isSample ? (
            <SectionMessage appearance="discovery" title="You are looking at sample data">
              <Text>
                Northwind Payments is a fictional team of eight. Every number below is computed live by the same engine Keystone runs
                on your projects; only the people and issues are invented.
              </Text>
            </SectionMessage>
          ) : null}

          {!isSample && data.verdict.level !== 'ok' && data.areas.length > 0 ? (
            <SectionMessage
              appearance="warning"
              title="Not much history to go on"
              actions={[
                <SectionMessageAction key="sample" onClick={() => setProjectKey(SAMPLE_KEY)}>
                  View sample data
                </SectionMessageAction>,
              ]}
            >
              <Text>{data.verdict.message}</Text>
            </SectionMessage>
          ) : null}

          {/* Grid or empty state */}
          {data.areas.length === 0 && (data.accepted || []).length ? (
            <SectionMessage appearance="success" title="Every area is marked as expected">
              <Text>
                Nothing is being tracked right now. Each area below comes back on its review date, or sooner if fewer people
                know it.
              </Text>
            </SectionMessage>
          ) : data.areas.length === 0 ? (
            <EmptyState
              header="Not enough history to map coverage yet"
              description={`${data.verdict.message || 'No areas could be computed.'} Seed labelled demo issues into this project, or explore the built-in sample data.`}
              primaryAction={
                <Button appearance="primary" onClick={() => setProjectKey(SAMPLE_KEY)}>
                  View sample data
                </Button>
              }
            />
          ) : visibleAreas.length === 0 ? (
            <Text color="color.text.subtle">No areas match this filter.</Text>
          ) : (
            <Inline space="space.200" rowSpace="space.200" shouldWrap>
              {visibleAreas.map((a) => (
                <AreaCard key={a.id} area={a} task={data.tasks[a.id]} onOpen={setOpenAreaId} allTime={!data.windowMonths} />
              ))}
            </Inline>
          )}

          <AcceptedPanel data={data} onOpen={setOpenAreaId} />

          {/* Show the working */}
          <Stack space="space.150">
            <Inline space="space.100">
              <Button appearance="subtle" iconBefore={showMethod ? 'chevron-down' : 'chevron-right'} onClick={() => setShowMethod(!showMethod)}>
                How Keystone scores coverage
              </Button>
            </Inline>
            {showMethod ? <MethodPanel data={data} onSaved={() => load(false)} /> : null}
          </Stack>

          {!isSample ? <AlertsPanel data={data} projectKey={projectKey} onChanged={() => load(false)} /> : null}

          <DemoPanel
            data={data}
            projectKey={projectKey}
            onChanged={() => load(false)}
            onUseSample={() => setProjectKey(SAMPLE_KEY)}
          />

          <Inline space="space.100" alignBlock="center" shouldWrap>
            <Text size="small" color="color.text.subtlest">
              Data sources:
            </Text>
            {isSample ? (
              <Badge>Built-in sample</Badge>
            ) : (
              <Badge appearance="primary">Jira REST (your permissions)</Badge>
            )}
            {data.sources.teamworkGraph === 'ok' ? <Badge appearance="added">Teamwork Graph: teams</Badge> : null}
            <Text size="small" color="color.text.subtlest">
              · Runs on Atlassian: no data leaves your site.
            </Text>
          </Inline>
        </Stack>
      ) : null}

      <ModalTransition>
        {openArea ? (
          <AreaDetail
            area={openArea}
            data={data}
            onClose={() => setOpenAreaId(null)}
            onCreateTask={createTask}
            creating={creating}
            onAccept={acceptArea}
            onUnaccept={unacceptArea}
            accepting={accepting}
            onCreateHandover={createHandover}
            handoverBusy={handoverBusy}
          />
        ) : null}
      </ModalTransition>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
