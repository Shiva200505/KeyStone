/**
 * Keystone on a Jira issue (jira:issueContext).
 * Knowledge spreads by doing the work, so the moment an issue in a fragile area
 * is assigned is the cheapest moment to fix coverage. This panel says which
 * area the issue belongs to and offers to give it to the suggested second person.
 */
import React, { useCallback, useEffect, useState } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  Inline,
  Lozenge,
  SectionMessage,
  Spinner,
  Stack,
  Strong,
  Text,
  User,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke, showFlag, view } from '@forge/bridge';

const STATUS_META = {
  AT_RISK: { label: 'At risk', lozenge: 'removed' },
  THIN: { label: 'Thin', lozenge: 'moved' },
  COVERED: { label: 'Covered', lozenge: 'success' },
};
const pct = (x) => `${Math.round((x || 0) * 100)}%`;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many || `${one}s`}`;

const footer = xcss({ paddingTop: 'space.100' });

function AreaLine({ area }) {
  const meta = STATUS_META[area.status];
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge appearance={meta.lozenge}>{meta.label}</Lozenge>
      <Text>
        <Strong>{area.name}</Strong> ({area.kindLabel ? area.kindLabel.toLowerCase() : 'area'})
      </Text>
    </Inline>
  );
}

function TaskLine({ task }) {
  if (!task) return null;
  return <Text>{`Knowledge-sharing task ${task.issueKey}${task.status ? ` · ${task.status}` : ''} is open for this area.`}</Text>;
}

function HandoverLine({ handover }) {
  if (!handover) return null;
  const done = handover.statusCategory === 'done';
  return (
    <Inline space="space.100" alignBlock="center" shouldWrap>
      <Lozenge appearance={done ? 'success' : 'inprogress'}>{done ? 'Handover note written' : 'Handover note requested'}</Lozenge>
      <Text>{`${handover.issueKey}${handover.status ? ` · ${handover.status}` : ''}`}</Text>
    </Inline>
  );
}

/**
 * Asked once per area, only when the only person who knows it has this issue:
 * the cheapest moment to get the knowledge written down is while it is in use.
 */
function HandoverAsk({ data, busy, onHandover }) {
  const { area } = data;
  return (
    <SectionMessage
      appearance="discovery"
      title={data.viewerIsOwner ? `You are the only person who knows ${area.name}` : `Only ${area.ownerName} knows ${area.name}`}
    >
      <Stack space="space.100">
        <Text>
          {data.viewerIsOwner
            ? 'While you work on this, a 15-minute handover note or a short screen recording means it no longer lives only in your head: what it does, where things live, how to change it safely, and the traps.'
            : `While ${area.ownerName} works on this, ask for a 15-minute handover note or a short screen recording: what it does, where things live, how to change it safely, and the traps.`}
        </Text>
        <ButtonGroup>
          <Button isDisabled={Boolean(busy)} onClick={onHandover}>
            {busy === 'handover' ? 'Creating…' : data.viewerIsOwner ? 'Plan my handover note' : `Ask ${area.ownerName} for a handover note`}
          </Button>
        </ButtonGroup>
      </Stack>
    </SectionMessage>
  );
}

function Nudge({ data, busy, onAssign, onHandover }) {
  const { area, suggestion } = data;
  const atRisk = area.status === 'AT_RISK';
  const unassigned = !data.assignee;
  return (
    <Stack space="space.150">
      <AreaLine area={area} />
      <SectionMessage
        appearance="warning"
        title={atRisk ? `Only ${area.ownerName} knows this area` : `${area.ownerName} holds ${pct(area.topShare)} of this area`}
      >
        <Text>
          {unassigned
            ? `This issue is unassigned. If it goes to ${area.ownerName} again, ${area.name} stays a single point of failure.`
            : `This issue is assigned to ${area.ownerName}, which keeps ${area.name} depending on them.`}{' '}
          {area.openCount <= 1
            ? 'This is the only open issue in it right now, so it is the next chance for someone else to learn it.'
            : `${plural(area.openCount, 'open issue')} in this area.`}
        </Text>
      </SectionMessage>
      {suggestion ? (
        <Stack space="space.100">
          <Text>
            <Strong>Spread the knowledge:</Strong> give this issue to a second person, with {area.ownerName} reviewing.
          </Text>
          <Inline space="space.100" alignBlock="center">
            <User accountId={suggestion.accountId} />
          </Inline>
          <Text>{suggestion.reason}</Text>
          <ButtonGroup>
            <Button appearance="primary" isDisabled={Boolean(busy)} onClick={() => onAssign(suggestion)}>
              {busy === suggestion.accountId ? 'Assigning…' : `Assign to ${suggestion.displayName}`}
            </Button>
          </ButtonGroup>
          {suggestion.alternatives.length ? (
            <Stack space="space.050">
              <Text>Or assign to:</Text>
              <ButtonGroup>
                {suggestion.alternatives.map((p) => (
                  <Button key={p.accountId} appearance="subtle" isDisabled={Boolean(busy)} onClick={() => onAssign(p)}>
                    {busy === p.accountId ? 'Assigning…' : p.displayName}
                  </Button>
                ))}
              </ButtonGroup>
            </Stack>
          ) : null}
        </Stack>
      ) : (
        <Text>Nobody else is active in this project yet, so Keystone has no second person to suggest.</Text>
      )}
      {data.askHandover ? <HandoverAsk data={data} busy={busy} onHandover={onHandover} /> : <HandoverLine handover={data.handover} />}
      <TaskLine task={data.task} />
    </Stack>
  );
}

function Body({ data, busy, onAssign, onHandover }) {
  switch (data.state) {
    case 'nudge':
      return <Nudge data={data} busy={busy} onAssign={onAssign} onHandover={onHandover} />;
    case 'spreading': {
      const isSuggested = data.suggestion && data.suggestion.accountId === data.assignee;
      return (
        <Stack space="space.150">
          <AreaLine area={data.area} />
          <SectionMessage appearance="success" title="This issue spreads the knowledge">
            <Text>
              {`${data.assigneeName} has it${isSuggested ? ', and is the suggested second person for this area' : ''}. ${
                data.area.ownerName
              } is ${data.area.status === 'AT_RISK' ? 'the only person who knows' : 'the main person on'} ${
                data.area.name
              }, so a review or a short pairing session from them makes this count.`}
            </Text>
          </SectionMessage>
          <HandoverLine handover={data.handover} />
          <TaskLine task={data.task} />
        </Stack>
      );
    }
    case 'done':
      return (
        <Stack space="space.150">
          <AreaLine area={data.area} />
          <Text>{`${data.area.statusReason} This issue is done; the next open issue in ${data.area.name} is the chance to involve a second person.`}</Text>
          <TaskLine task={data.task} />
        </Stack>
      );
    case 'covered':
      return (
        <Stack space="space.150">
          <AreaLine area={data.area} />
          <Text>{`${data.area.statusReason} Anyone on the team can pick this up.`}</Text>
        </Stack>
      );
    case 'accepted':
      return (
        <Stack space="space.150">
          <AreaLine area={data.area} />
          <Text>{`${data.area.name} is marked as expected to have one owner: ${data.acceptance.reason}${
            /[.!?]$/.test(data.acceptance.reason) ? '' : '.'
          } ${data.area.ownerName} handles it, and Keystone will raise it again ${
            data.acceptance.until ? `on ${new Date(data.acceptance.until).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}` : 'if it gets worse'
          }.`}</Text>
        </Stack>
      );
    case 'task':
      return <Text>This is a Keystone task (knowledge sharing, pairing or a handover note). It does not count towards coverage until the work it describes is done in the area itself.</Text>;
    default:
      return <Text>Keystone has no coverage information for this issue yet: nobody has worked on its area in the period it read.</Text>;
  }
}

function App() {
  const context = useProductContext();
  const issueKey = context && context.extension && context.extension.issue && context.extension.issue.key;
  const projectKey = context && context.extension && context.extension.project && context.extension.project.key;
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    if (!issueKey || !projectKey) return;
    setError(null);
    const res = await invoke('getIssueCoverage', { issueKey, projectKey });
    if (res && res.ok) setData(res.data);
    else setError((res && res.error) || 'Keystone could not read this issue.');
  }, [issueKey, projectKey]);

  useEffect(() => {
    load();
  }, [load]);

  const onAssign = async (person) => {
    setBusy(person.accountId);
    const res = await invoke('assignForCover', { issueKey, projectKey, assigneeAccountId: person.accountId });
    setBusy(null);
    const result = res && res.ok ? res.data : { ok: false, message: (res && res.error) || 'Something went wrong.' };
    showFlag({
      id: `ks-assign-${Date.now()}`,
      title: result.ok ? 'Assigned to spread the knowledge' : 'Not assigned',
      description: result.message,
      type: result.ok ? 'success' : 'warning',
      isAutoDismiss: result.ok,
    });
    if (result.ok) {
      try {
        await view.refresh();
      } catch (e) {
        // some hosts do not support refresh; the panel reloads its own data below
      }
    }
    await load();
  };

  const onHandover = async () => {
    setBusy('handover');
    const res = await invoke('createHandover', { projectKey, areaId: data.area.id, fromIssueKey: issueKey });
    setBusy(null);
    const result = res && res.ok ? res.data : { ok: false, message: (res && res.error) || 'Something went wrong.' };
    showFlag({
      id: `ks-handover-${Date.now()}`,
      title: result.ok ? (result.alreadyExists ? 'Already requested' : 'Handover note requested') : 'No task created',
      description: result.message,
      type: result.ok ? 'success' : 'warning',
      isAutoDismiss: result.ok,
    });
    await load();
  };

  if (error) {
    return (
      <SectionMessage appearance="error" title="Keystone could not check this issue">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!data) {
    return (
      <Inline space="space.100" alignBlock="center">
        <Spinner size="small" />
        <Text>Checking who knows this area…</Text>
      </Inline>
    );
  }
  return (
    <Stack space="space.100">
      <Body data={data} busy={busy} onAssign={onAssign} onHandover={onHandover} />
      <Box xcss={footer}>
        <Text size="small" color="color.text.subtlest">
          Keystone measures how widely each area is known, from work already done in Jira. It ranks areas, never people.
        </Text>
      </Box>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
