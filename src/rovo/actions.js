/**
 * Rovo actions. The same functions back the Keystone Rovo agent and
 * the Keystone MCP server (rovo:mcp exposes these action keys as tools), and
 * they run the exact computation the global page shows.
 */
import { getAnalysis, getProjects, SAMPLE_PROJECT_KEY } from '../service.js';
import { awayImpact } from '../engine/analyze.js';
import { createKnowledgeTask } from '../actions/tasks.js';
import { getIssueCoverage } from '../actions/issue.js';

const pct = (x) => `${Math.round(x * 100)}%`;

function accountIdFrom(payload, context) {
  return (
    (payload && payload.context && payload.context.accountId) ||
    (context && context.principal && context.principal.accountId) ||
    (context && context.accountId) ||
    'anonymous'
  );
}

/** Resolve which project the question is about. */
async function resolveProject(payload) {
  const raw = String((payload && payload.projectKey) || '').trim();
  const fromContext = payload && payload.context && payload.context.jira && payload.context.jira.projectKey;
  if (/^sample/i.test(raw)) return { key: SAMPLE_PROJECT_KEY };
  const { projects } = await getProjects();
  if (raw) {
    const hit =
      projects.find((p) => p.key.toLowerCase() === raw.toLowerCase()) ||
      projects.find((p) => p.name.toLowerCase() === raw.toLowerCase()) ||
      projects.find((p) => p.name.toLowerCase().includes(raw.toLowerCase()));
    if (hit) return { key: hit.key };
    return {
      error: `I could not find a project called "${raw}" that you can browse. Projects available: ${projects
        .slice(0, 10)
        .map((p) => `${p.name} (${p.key})`)
        .join(', ') || 'none'}. You can also ask about "sample" to see the built-in example.`,
    };
  }
  if (fromContext) return { key: fromContext };
  if (projects.length) return { key: projects[0].key, assumed: true };
  return { key: SAMPLE_PROJECT_KEY, assumed: true };
}

/** Match an area by name: exact, then contains, then contained in the question. */
function findArea(analysis, raw, { includeAccepted = false } = {}) {
  const q = String(raw || '').trim().toLowerCase();
  if (!q) return null;
  const areas = includeAccepted ? [...analysis.areas, ...(analysis.accepted || [])] : analysis.areas;
  return (
    areas.find((a) => a.name.toLowerCase() === q) ||
    areas.find((a) => a.name.toLowerCase().includes(q)) ||
    areas.find((a) => q.includes(a.name.toLowerCase())) ||
    null
  );
}

/** Match a person seen in the project by account id, full name or first name. */
function findPerson(analysis, raw) {
  const q = String(raw || '').trim().toLowerCase().replace(/^@/, '');
  if (!q) return null;
  const people = Object.values(analysis.people).filter((p) => p.kind !== 'app');
  return (
    people.find((p) => p.accountId.toLowerCase() === q) ||
    people.find((p) => p.displayName.toLowerCase() === q) ||
    people.find((p) => p.displayName.toLowerCase().split(/\s+/)[0] === q) ||
    people.find((p) => p.displayName.toLowerCase().includes(q)) ||
    null
  );
}

function taskLine(task) {
  if (!task) return null;
  const p = task.progress || {};
  const second = p.second && p.second.shareNow !== undefined ? p.second : null;
  return {
    issueKey: task.issueKey,
    status: task.status || 'unknown',
    createdAt: task.createdAt,
    statusWhenCreated: p.before && p.before.status ? p.before.status.toLowerCase().replace('_', ' ') : null,
    improvedSinceCreated: Boolean(p.improved),
    suggestedPersonShareNow: second ? pct(second.shareNow) : null,
  };
}

const areaLineFor = (analysis) => (a) => ({
  area: a.name,
  groupedBy: a.kindLabel,
  status: a.status === 'AT_RISK' ? 'at risk' : a.status === 'THIN' ? 'thin' : 'covered',
  contributors: a.contributorCount,
  topShare: pct(a.topShare),
  owner: a.ownerName,
  openIssues: a.openIssueKeys.length,
  openIssueKeys: a.openIssueKeys.slice(0, 10),
  why: a.statusReason,
  suggestedCover: a.suggestion ? { person: a.suggestion.displayName, reason: a.suggestion.reason } : null,
  knowledgeSharingTask: taskLine(analysis.tasks && analysis.tasks[a.id]),
  ...(a.acceptance ? { markedAsExpected: { reason: a.acceptance.reason, reviewDate: a.acceptance.until || 'none' } } : {}),
});

function header(analysis, assumed) {
  const s = analysis.summary;
  return {
    project: analysis.isSample ? 'Northwind Payments (fictional sample data)' : analysis.project.key,
    projectAssumed: Boolean(assumed),
    window: analysis.windowLabel,
    groupedBy: analysis.primaryDimensionLabel,
    headline: `${s.atRisk} areas at risk, ${s.thin} thin, ${s.covered} covered (${s.issueCount} issues, ${s.activePeople} people).`,
    exposure: s.openIssues
      ? `${pct(s.fragileOpenShare)} of open work (${s.openInFragileAreas} of ${s.openIssues} open issues) sits in areas only one or two people know.`
      : 'No open work in mapped areas.',
    note:
      'Keystone ranks how well areas are covered, not how people perform. Only issues the asking user can see are included.',
    ...(analysis.verdict.message ? { caveat: analysis.verdict.message } : {}),
    ...(analysis.accepted && analysis.accepted.length
      ? {
          areasMarkedAsExpected: analysis.accepted.map((a) => ({
            area: a.name,
            status: a.status === 'AT_RISK' ? 'at risk' : a.status === 'THIN' ? 'thin' : 'covered',
            owner: a.ownerName,
            reason: a.acceptance.reason,
          })),
          expectedNote:
            'A person marked these areas as expected to have one owner, so they are left out of the counts above until their review date, or sooner if they get worse.',
        }
      : {}),
  };
}

/** "Where are we thinnest in project PAY?" */
export async function thinnestAreas(payload, context) {
  try {
    const project = await resolveProject(payload);
    if (project.error) return { error: project.error };
    const analysis = await getAnalysis(accountIdFrom(payload, context), project.key, { includeIssues: false });
    const needCover = analysis.areas.filter((a) => a.status !== 'COVERED');
    return {
      ...header(analysis, project.assumed),
      areasNeedingCover: needCover.slice(0, 12).map(areaLineFor(analysis)),
      coveredAreas: analysis.areas.filter((a) => a.status === 'COVERED').map((a) => a.name),
    };
  } catch (e) {
    return { error: `Keystone could not analyse the project: ${e.message}` };
  }
}

/** "What happens if [person] is away next week?" */
export async function awayImpactAction(payload, context) {
  try {
    const project = await resolveProject(payload);
    if (project.error) return { error: project.error };
    const accountId = accountIdFrom(payload, context);
    const analysis = await getAnalysis(accountId, project.key, { includeIssues: true });

    const raw = String((payload && payload.person) || '').trim();
    let personId = null;
    if (!raw || /^(me|myself|i)$/i.test(raw)) personId = accountId;
    else {
      const people = Object.values(analysis.people).filter((p) => p.kind !== 'app');
      const hit = findPerson(analysis, raw);
      if (!hit) {
        return {
          ...header(analysis, project.assumed),
          error: `Nobody called "${raw}" has worked in this project in the window. People seen: ${people
            .map((p) => p.displayName)
            .slice(0, 15)
            .join(', ')}.`,
        };
      }
      personId = hit.accountId;
    }

    const name = (analysis.people[personId] && analysis.people[personId].displayName) || 'This person';
    // Areas marked as expected to have one owner still need cover while that owner is away.
    const { sole, concentrated } = awayImpact({ ...analysis, areas: [...analysis.areas, ...(analysis.accepted || [])] }, personId);
    const openDetail = (a) =>
      a.openIssueKeys.slice(0, 8).map((k) => `${k}: ${(analysis.issues[k] && analysis.issues[k].summary) || ''}`);

    return {
      ...header(analysis, project.assumed),
      person: name,
      summary:
        sole.length || concentrated.length
          ? `${name} is the only contributor in ${sole.length} ${sole.length === 1 ? 'area' : 'areas'} and holds most of the work in ${concentrated.length} more.`
          : `${name} is not the single point of knowledge for any area in this project.`,
      areasOnlyTheyKnow: sole.map((a) => ({ ...areaLineFor(analysis)(a), openWork: openDetail(a) })),
      areasWhereTheyHoldMost: concentrated.map((a) => ({ ...areaLineFor(analysis)(a), openWork: openDetail(a) })),
    };
  } catch (e) {
    return { error: `Keystone could not analyse the project: ${e.message}` };
  }
}

/** "Who should cover payments?" */
export async function suggestCoverAction(payload, context) {
  try {
    const project = await resolveProject(payload);
    if (project.error) return { error: project.error };
    const analysis = await getAnalysis(accountIdFrom(payload, context), project.key, { includeIssues: false });
    const area = findArea(analysis, payload && payload.area, { includeAccepted: true });
    if (!area) {
      return {
        ...header(analysis, project.assumed),
        error: `No area matches "${payload && payload.area}". Areas: ${analysis.areas.map((a) => a.name).join(', ')}.`,
      };
    }
    if (!area.suggestion) {
      return {
        ...header(analysis, project.assumed),
        ...areaLineFor(analysis)(area),
        answer:
          area.status === 'COVERED'
            ? `${area.name} is already covered by ${area.contributorCount} people, so no extra cover is needed.`
            : `Nobody else has been active in this project, so there is no one to suggest yet.`,
      };
    }
    return {
      ...header(analysis, project.assumed),
      ...areaLineFor(analysis)(area),
      answer: `${area.suggestion.displayName} is the suggested second person for ${area.name}.`,
      reason: area.suggestion.reason,
      alternatives: area.suggestion.alternatives.map((c) => c.displayName),
      howChosen:
        'Candidates are people active in the project who do not already hold 25% or more of the area. They are ranked by issues worked on in the area, linked to it, or sharing a label or epic with it; ties go to the lighter current load, then to a shared team from Teamwork Graph.',
      nextStep:
        analysis.tasks[area.id] && analysis.tasks[area.id].statusCategory !== 'done'
          ? `A knowledge-sharing task is already open for this area: ${analysis.tasks[area.id].issueKey}.`
          : 'Open Keystone in Jira (Apps > Keystone) and use "Create knowledge-sharing task" on this area.',
    };
  } catch (e) {
    return { error: `Keystone could not analyse the project: ${e.message}` };
  }
}

/**
 * "Create a knowledge-sharing task for payments." Rovo asks the user to
 * confirm before running a CREATE action, so nothing is written unconfirmed.
 */
export async function createTaskAction(payload, context) {
  try {
    const project = await resolveProject(payload);
    if (project.error) return { error: project.error };
    if (project.key === SAMPLE_PROJECT_KEY) {
      return {
        error:
          'The sample project is read-only, so no Jira task was created. Ask about one of your own projects, or seed demo issues from the Keystone page first.',
      };
    }
    const accountId = accountIdFrom(payload, context);
    const analysis = await getAnalysis(accountId, project.key, { includeIssues: false });
    const accepted = findArea({ areas: analysis.accepted || [] }, payload && payload.area);
    if (accepted && !findArea(analysis, payload && payload.area)) {
      return {
        ...header(analysis, project.assumed),
        error: `${accepted.name} is marked as expected to have one owner ("${accepted.acceptance.reason}"), so Keystone did not create a task. Put it back on the map from the Keystone page first if that has changed.`,
      };
    }
    const area = findArea(analysis, payload && payload.area);
    if (!area) {
      return {
        ...header(analysis, project.assumed),
        error: `No area matches "${payload && payload.area}". Areas needing cover: ${
          analysis.areas
            .filter((a) => a.status !== 'COVERED')
            .map((a) => a.name)
            .join(', ') || 'none'
        }.`,
      };
    }
    if (area.status === 'COVERED') {
      return {
        ...header(analysis, project.assumed),
        ...areaLineFor(analysis)(area),
        answer: `${area.name} is already covered by ${area.contributorCount} people, so Keystone did not create a task.`,
      };
    }

    let second = null;
    if (payload && payload.person) {
      second = findPerson(analysis, payload.person);
      if (!second) {
        return {
          ...header(analysis, project.assumed),
          error: `Nobody called "${payload.person}" has worked in this project, so no task was created.`,
        };
      }
      if (second.accountId === area.ownerAccountId) {
        return {
          ...header(analysis, project.assumed),
          error: `${second.displayName} already owns ${area.name}; pick someone else as the second person.`,
        };
      }
    }

    const res = await createKnowledgeTask(accountId, {
      projectKey: project.key,
      areaId: area.id,
      suggestedAccountId: second ? second.accountId : undefined,
    });
    if (!res.ok) return { ...header(analysis, project.assumed), error: res.message };
    const secondName = second ? second.displayName : area.suggestion ? area.suggestion.displayName : null;
    return {
      project: project.key,
      area: area.name,
      issueKey: res.issueKey,
      alreadyExisted: Boolean(res.alreadyExists),
      answer: res.alreadyExists
        ? `A knowledge-sharing task is already open for ${area.name}: ${res.issueKey}. No new task was created.`
        : `Created ${res.issueKey} for ${area.name}, assigned to ${area.ownerName}${
            secondName ? `, with ${secondName} as the second person` : ''
          }.`,
      note: res.message,
      nextStep:
        'Keystone recorded the area as it is now. Open the area in Keystone (Apps > Keystone) to see the before-and-after once the second person starts working there.',
    };
  } catch (e) {
    return { error: `Keystone could not create the task: ${e.message}` };
  }
}

/**
 * "Who should take PAY-123?" / "Is this issue a knowledge risk?"
 * Same answer as the Knowledge cover panel on the issue. Read-only: the
 * assignment itself happens in the panel, where the user sees who and why.
 */
export async function issueCoverAction(payload, context) {
  try {
    const jira = (payload && payload.context && payload.context.jira) || {};
    const raw = String((payload && payload.issue) || jira.issueKey || '').trim().toUpperCase();
    const issueKey = (raw.match(/[A-Z][A-Z0-9_]+-\d+/) || [])[0];
    if (!issueKey) {
      return { error: 'Tell me which issue, for example PAY-123, or ask from the issue itself.' };
    }
    const projectKey = jira.projectKey && issueKey.startsWith(`${jira.projectKey}-`) ? jira.projectKey : issueKey.split('-')[0];
    const res = await getIssueCoverage(accountIdFrom(payload, context), { issueKey, projectKey });
    const base = { issue: issueKey, project: projectKey };
    const area = res.area;
    switch (res.state) {
      case 'accepted':
        return {
          ...base,
          area: area.name,
          status: area.status,
          owner: area.ownerName,
          answer: `${area.name} is marked as expected to have one owner ("${res.acceptance.reason}"), so ${area.ownerName} taking this issue is fine. Keystone raises it again at its review date, or sooner if it gets worse.`,
        };
      case 'nudge':
        return {
          ...base,
          area: area.name,
          status: area.status,
          owner: area.ownerName,
          answer: `${issueKey} is in ${area.name}, which ${
            area.status === 'AT_RISK' ? `only ${area.ownerName} knows` : `depends mostly on ${area.ownerName} (${pct(area.topShare)} of the work)`
          }. ${res.assignee ? `It is assigned to ${area.ownerName}, which keeps it that way.` : 'It is unassigned.'}${
            res.suggestion
              ? ` To spread the knowledge, give it to ${res.suggestion.displayName}, with ${area.ownerName} reviewing.`
              : ''
          }`,
          reason: res.suggestion ? res.suggestion.reason : null,
          alternatives: res.suggestion ? res.suggestion.alternatives.map((c) => c.displayName) : [],
          knowledgeSharingTask: res.task ? `${res.task.issueKey}${res.task.status ? ` (${res.task.status})` : ''}` : null,
          nextStep: `Open ${issueKey}, expand Apps > Knowledge cover, and use "Assign to ${
            res.suggestion ? res.suggestion.displayName : 'the suggested person'
          }". The coverage map updates straight away.`,
        };
      case 'spreading':
        return {
          ...base,
          area: area.name,
          status: area.status,
          owner: area.ownerName,
          answer: `${issueKey} is in ${area.name}, which depends on ${area.ownerName}, but it is assigned to ${res.assigneeName}, so it already spreads the knowledge. A review or pairing session from ${area.ownerName} makes it count.`,
        };
      case 'done':
        return { ...base, area: area.name, status: area.status, answer: `${issueKey} is done. ${area.statusReason} The next open issue in ${area.name} is the chance to involve a second person.` };
      case 'covered':
        return { ...base, area: area.name, status: area.status, answer: `${issueKey} is in ${area.name}, which is covered: ${area.statusReason} Anyone on the team can take it.` };
      case 'task':
        return { ...base, answer: `${issueKey} is a Keystone knowledge-sharing task. It does not count as coverage until the work it describes is done in the area.` };
      default:
        return { ...base, answer: `Keystone has no coverage information for ${issueKey}: nobody has worked on its area in the period it read.` };
    }
  } catch (e) {
    return { error: `Keystone could not check this issue: ${e.message}` };
  }
}
