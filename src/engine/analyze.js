/**
 * Keystone coverage engine.
 *
 * Pure functions only: no Forge or network imports, so the whole computation
 * can be unit tested and reused by the global page, the Rovo actions and the
 * MCP tools.
 *
 * Input is a normalised dataset (see src/jira/normalise.js):
 *   issues: [{ key, id, summary, status, statusCategory, issueType, isSubtask,
 *              components[], labels[], parentKey, parentSummary, parentIsEpic,
 *              reporter, assignee, assigneeHistory[], commenters[], links[] }]
 *   people: { [accountId]: { accountId, displayName, avatarUrl, kind } }
 */

export const DEFAULT_WEIGHTS = Object.freeze({ assignee: 3, commenter: 2, reporter: 1 });

export const STATUS = Object.freeze({
  AT_RISK: 'AT_RISK',
  THIN: 'THIN',
  COVERED: 'COVERED',
});

export const STATUS_ORDER = { AT_RISK: 0, THIN: 1, COVERED: 2 };

/** top_share at or above this makes an area THIN even with 3+ contributors. */
export const CONCENTRATION_THRESHOLD = 0.7;

/** Areas backed by fewer issues than this are flagged as low evidence. */
export const LOW_EVIDENCE_ISSUES = 3;

/** Contributors already holding this share of an area are cover, not candidates. */
export const EXISTING_COVER_SHARE = 0.25;

/** Share of issues a grouping must cover to be chosen as the primary dimension. */
const PRIMARY_DIMENSION_MIN_COVERAGE = 0.3;

/** Labels Keystone itself writes; never treated as areas of work. */
export const isInternalLabel = (label) => /^keystone-/i.test(label);

/** Label on knowledge-sharing tasks Keystone creates. */
export const KNOWLEDGE_TASK_LABEL = 'keystone-knowledge-share';

export const DIMENSIONS = ['component', 'epic', 'label', 'issueType'];

export const DIMENSION_LABEL = {
  component: 'Component',
  epic: 'Epic',
  label: 'Label',
  issueType: 'Issue type',
};

// ---------------------------------------------------------------------------
// Step 1: contributions
// ---------------------------------------------------------------------------

/**
 * For one issue, return Map<accountId, { assignee, commenter, reporter }>
 * (booleans). Each signal counts once per issue so a chatty thread does not
 * outweigh hands-on work.
 */
export function issueContributions(issue, people = {}) {
  const out = new Map();
  const mark = (accountId, signal) => {
    if (!accountId) return;
    const kind = people[accountId] && people[accountId].kind;
    // Bots and automation do not hold knowledge; nor do service-desk customers,
    // who raise requests but never work them.
    if (kind === 'app' || kind === 'customer') return;
    if (!out.has(accountId)) out.set(accountId, { assignee: false, commenter: false, reporter: false });
    out.get(accountId)[signal] = true;
  };
  const assignees = new Set([...(issue.assigneeHistory || []), issue.assignee].filter(Boolean));
  assignees.forEach((a) => mark(a, 'assignee'));
  (issue.commenters || []).forEach((c) => mark(c, 'commenter'));
  mark(issue.reporter, 'reporter');
  return out;
}

export function signalScore(signals, weights) {
  return (
    (signals.assignee ? weights.assignee : 0) +
    (signals.commenter ? weights.commenter : 0) +
    (signals.reporter ? weights.reporter : 0)
  );
}

// ---------------------------------------------------------------------------
// Step 2: areas (the grouping cascade)
// ---------------------------------------------------------------------------

function rawAreasFor(issue, dimension) {
  switch (dimension) {
    case 'component':
      return (issue.components || []).map((name) => ({ kind: 'component', name }));
    case 'epic':
      // An epic is part of its own area; its children join it through parentKey.
      if (issue.isEpic) return [{ kind: 'epic', name: issue.summary || issue.key, ref: issue.key }];
      return issue.parentKey && issue.parentIsEpic
        ? [{ kind: 'epic', name: issue.parentSummary || issue.parentKey, ref: issue.parentKey }]
        : [];
    case 'label':
      return (issue.labels || []).filter((l) => !isInternalLabel(l)).map((name) => ({ kind: 'label', name }));
    case 'issueType':
      return issue.issueType ? [{ kind: 'issueType', name: issue.issueType }] : [];
    default:
      return [];
  }
}

export const areaId = (a) => `${a.kind}:${(a.ref || a.name).toLowerCase()}`;

/**
 * Choose the primary grouping: the first dimension in the cascade that covers
 * at least 30% of issues. Issues without a value for it fall through the rest
 * of the cascade individually, so no issue is ever dropped.
 */
export function choosePrimaryDimension(issues) {
  const candidates = issues.filter((i) => !i.isSubtask);
  const base = candidates.length || 1;
  for (const dim of DIMENSIONS) {
    const covered = candidates.filter((i) => rawAreasFor(i, dim).length > 0).length;
    if (dim === 'issueType' || covered / base >= PRIMARY_DIMENSION_MIN_COVERAGE) return dim;
  }
  return 'issueType';
}

/** Return Map<issueKey, area[]> using the cascade starting at `primary`. */
export function assignAreas(issues, primary) {
  const start = DIMENSIONS.indexOf(primary);
  const order = [...DIMENSIONS.slice(start), ...DIMENSIONS.slice(0, start)];
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const result = new Map();

  const resolve = (issue) => {
    for (const dim of order) {
      const areas = rawAreasFor(issue, dim);
      if (!areas.length) continue;
      return areas;
    }
    return [];
  };

  for (const issue of issues) {
    if (issue.isSubtask && issue.parentKey && byKey.has(issue.parentKey)) continue;
    result.set(issue.key, resolve(issue));
  }
  // Sub-tasks inherit their parent's areas: the work belongs to the same place.
  for (const issue of issues) {
    if (result.has(issue.key)) continue;
    const parentAreas = result.get(issue.parentKey);
    result.set(issue.key, parentAreas && parentAreas.length ? parentAreas : resolve(issue));
  }
  return result;
}

// ---------------------------------------------------------------------------
// Step 3: coverage
// ---------------------------------------------------------------------------

export function classify(contributorCount, topShare) {
  if (contributorCount <= 0) return null;
  if (contributorCount === 1) return STATUS.AT_RISK;
  if (contributorCount === 2) return STATUS.THIN;
  if (topShare >= CONCENTRATION_THRESHOLD) return STATUS.THIN;
  return STATUS.COVERED;
}

const isOpen = (issue) => issue.statusCategory !== 'done';

// ---------------------------------------------------------------------------
// Step 4: suggest a second person
// ---------------------------------------------------------------------------

/**
 * Deterministic cover suggestion for an area.
 *  1. candidates: people active in the project who are not the owner and do
 *     not already hold a meaningful share (25%+) of the area
 *  2. overlap: distinct issues they worked on that are in the area, linked to
 *     an area issue, or share a label / epic with an area issue
 *  3. ties: lower current load (open assigned issues), then shared team with
 *     the owner (Teamwork Graph, when available), then name
 */
export function suggestCover(area, ctx) {
  const { issues, personIssues, people, load, teams } = ctx;
  const owner = area.ownerAccountId;
  const areaKeys = new Set(area.issueKeys);
  const areaIssues = issues.filter((i) => areaKeys.has(i.key));

  const linkedKeys = new Set();
  const sharedLabels = new Set();
  const sharedEpics = new Set();
  for (const i of areaIssues) {
    (i.links || []).forEach((k) => linkedKeys.add(k));
    (i.labels || []).filter((l) => !isInternalLabel(l)).forEach((l) => sharedLabels.add(l));
    if (i.parentKey && i.parentIsEpic) sharedEpics.add(i.parentKey);
  }
  // Issues linking *to* area issues count too.
  for (const i of issues) {
    if ((i.links || []).some((k) => areaKeys.has(k))) linkedKeys.add(i.key);
  }
  if (area.kind === 'label') sharedLabels.delete(area.name);

  const candidates = [];
  const alreadyCovering = new Set(
    (area.contributors || []).filter((c) => c.share >= EXISTING_COVER_SHARE).map((c) => c.accountId),
  );
  alreadyCovering.add(owner);

  for (const [accountId, keys] of personIssues) {
    if (alreadyCovering.has(accountId)) continue;
    let direct = 0;
    let linked = 0;
    let related = 0;
    for (const key of keys) {
      const issue = ctx.byKey.get(key);
      if (!issue) continue;
      if (areaKeys.has(key)) direct += 1;
      else if (linkedKeys.has(key)) linked += 1;
      else if (
        (issue.labels || []).some((l) => sharedLabels.has(l)) ||
        (issue.parentKey && sharedEpics.has(issue.parentKey))
      )
        related += 1;
    }
    const ownerTeams = (teams && teams[owner]) || [];
    const theirTeams = (teams && teams[accountId]) || [];
    const sharedTeam = theirTeams.find((t) => ownerTeams.some((o) => o.id === t.id)) || null;
    candidates.push({
      accountId,
      displayName: (people[accountId] && people[accountId].displayName) || 'Unknown person',
      overlap: direct + linked + related,
      direct,
      linked,
      related,
      load: load.get(accountId) || 0,
      sharedTeam,
    });
  }

  if (!candidates.length) return null;

  candidates.sort(
    (a, b) =>
      b.overlap - a.overlap ||
      a.load - b.load ||
      (b.sharedTeam ? 1 : 0) - (a.sharedTeam ? 1 : 0) ||
      a.displayName.localeCompare(b.displayName),
  );

  const best = candidates[0];
  const tiedOnOverlap = candidates.filter((c) => c.overlap === best.overlap);
  const parts = [];
  if (best.overlap > 0) {
    const bits = [];
    if (best.direct) bits.push(`${best.direct} ${plural(best.direct, 'issue')} in this area`);
    if (best.linked) bits.push(`${best.linked} linked ${plural(best.linked, 'issue')}`);
    if (best.related) bits.push(`${best.related} ${plural(best.related, 'issue')} sharing a label or epic`);
    parts.push(`Worked on ${joinList(bits)}`);
  } else {
    parts.push('No related history yet, so this is a fresh pair of hands');
  }
  if (tiedOnOverlap.length > 1) {
    const lightest = tiedOnOverlap.every((c) => c === best || c.load >= best.load);
    if (lightest) {
      parts.push(
        `currently the lightest load of the ${tiedOnOverlap.length} equally related candidates (${best.load} open ${plural(best.load, 'issue')})`,
      );
    }
  } else {
    parts.push(`${best.load} open ${plural(best.load, 'issue')} assigned right now`);
  }
  if (best.sharedTeam) parts.push(`same team as the current owner (${best.sharedTeam.name})`);

  return {
    ...best,
    reason: `${parts.join('; ')}.`,
    candidatesConsidered: candidates.length,
    alternatives: candidates.slice(1, 4).map((c) => ({
      accountId: c.accountId,
      displayName: c.displayName,
      overlap: c.overlap,
      load: c.load,
    })),
  };
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * Run the full computation over a dataset.
 * @returns {{ primaryDimension: string, primaryDimensionLabel: string, weights: object, areas: any[], summary: object, load: object }}
 */
export function analyze(dataset, options = {}) {
  const weights = { ...DEFAULT_WEIGHTS, ...(options.weights || {}) };
  const teams = options.teams || null;
  // Keystone's own knowledge-sharing tasks (and their sub-tasks) are a
  // response to thin coverage, not evidence of it. Counting them would let
  // creating a task make its own area look covered before anyone has learned.
  const allIssues = dataset.issues || [];
  const taskKeys = new Set(
    allIssues.filter((i) => (i.labels || []).includes(KNOWLEDGE_TASK_LABEL)).map((i) => i.key),
  );
  const issues = allIssues.filter((i) => !taskKeys.has(i.key) && !(i.parentKey && taskKeys.has(i.parentKey)));
  const people = dataset.people || {};
  const byKey = new Map(issues.map((i) => [i.key, i]));

  // Step 1: per-issue contributions, plus each person's issue set and load.
  const contributionsByIssue = new Map();
  const personIssues = new Map();
  const scoring = new Set(); // people whose signals carry weight under the current settings
  const load = new Map();
  for (const issue of issues) {
    const contrib = issueContributions(issue, people);
    contributionsByIssue.set(issue.key, contrib);
    for (const [accountId, signals] of contrib) {
      if (!personIssues.has(accountId)) personIssues.set(accountId, new Set());
      personIssues.get(accountId).add(issue.key);
      if (signalScore(signals, weights) > 0) scoring.add(accountId);
    }
    if (issue.assignee && isOpen(issue)) load.set(issue.assignee, (load.get(issue.assignee) || 0) + 1);
  }

  // Step 2: roll up to areas.
  const primaryDimension = choosePrimaryDimension(issues);
  const areaMap = assignAreas(issues, primaryDimension);
  const areas = new Map();
  for (const issue of issues) {
    for (const a of areaMap.get(issue.key) || []) {
      const id = areaId(a);
      if (!areas.has(id)) {
        areas.set(id, { id, kind: a.kind, name: a.name, ref: a.ref || null, issueKeys: [], scores: new Map() });
      }
      const area = areas.get(id);
      area.issueKeys.push(issue.key);
      for (const [accountId, signals] of contributionsByIssue.get(issue.key)) {
        const score = signalScore(signals, weights);
        if (score <= 0) continue;
        if (!area.scores.has(accountId)) {
          area.scores.set(accountId, { score: 0, assignee: [], commenter: [], reporter: [], issueKeys: [] });
        }
        const entry = area.scores.get(accountId);
        entry.score += score;
        entry.issueKeys.push(issue.key);
        if (signals.assignee && weights.assignee) entry.assignee.push(issue.key);
        if (signals.commenter && weights.commenter) entry.commenter.push(issue.key);
        if (signals.reporter && weights.reporter) entry.reporter.push(issue.key);
      }
    }
  }

  // Step 3: score coverage.
  const result = [];
  for (const area of areas.values()) {
    const total = [...area.scores.values()].reduce((s, e) => s + e.score, 0);
    const contributors = [...area.scores.entries()]
      .map(([accountId, e]) => ({
        accountId,
        displayName: (people[accountId] && people[accountId].displayName) || 'Unknown person',
        score: e.score,
        share: total ? e.score / total : 0,
        breakdown: {
          assignee: { count: e.assignee.length, weight: weights.assignee, issueKeys: e.assignee },
          commenter: { count: e.commenter.length, weight: weights.commenter, issueKeys: e.commenter },
          reporter: { count: e.reporter.length, weight: weights.reporter, issueKeys: e.reporter },
        },
        issueKeys: e.issueKeys,
        teams: (teams && teams[accountId]) || [],
      }))
      .sort((a, b) => b.score - a.score || a.displayName.localeCompare(b.displayName));

    const topShare = contributors.length ? contributors[0].share : 0;
    const status = classify(contributors.length, topShare);
    if (!status) continue; // nobody demonstrably worked on it; nothing to say

    const openIssueKeys = area.issueKeys.filter((k) => isOpen(byKey.get(k)));
    const owner = contributors[0];
    result.push({
      id: area.id,
      kind: area.kind,
      kindLabel: DIMENSION_LABEL[area.kind],
      name: area.name,
      ref: area.ref,
      status,
      contributorCount: contributors.length,
      topShare,
      totalScore: total,
      ownerAccountId: owner.accountId,
      ownerName: owner.displayName,
      issueKeys: area.issueKeys,
      openIssueKeys,
      ownerOpenIssueKeys: openIssueKeys.filter((k) => byKey.get(k).assignee === owner.accountId),
      lowEvidence: area.issueKeys.length < LOW_EVIDENCE_ISSUES,
      contributors,
      statusReason: explainStatus(status, contributors.length, topShare),
    });
  }

  // Step 4: suggestions for areas that need cover.
  const ctx = { issues, byKey, personIssues, people, load, teams };
  for (const area of result) {
    area.suggestion = area.status === STATUS.COVERED ? null : suggestCover(area, ctx);
  }

  result.sort(
    (a, b) =>
      STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
      b.topShare - a.topShare ||
      b.openIssueKeys.length - a.openIssueKeys.length ||
      a.name.localeCompare(b.name),
  );

  // Exposure: how much of the open work sits in areas one or two people know.
  // Counted per issue, so an issue in two label areas is counted once.
  const openAll = new Set();
  const openFragile = new Set();
  const openAtRisk = new Set();
  for (const a of result) {
    for (const k of a.openIssueKeys) {
      openAll.add(k);
      if (a.status !== STATUS.COVERED) openFragile.add(k);
      if (a.status === STATUS.AT_RISK) openAtRisk.add(k);
    }
  }

  const summary = {
    openIssues: openAll.size,
    openInFragileAreas: openFragile.size,
    openInAtRiskAreas: openAtRisk.size,
    fragileOpenShare: openAll.size ? openFragile.size / openAll.size : 0,
    atRisk: result.filter((a) => a.status === STATUS.AT_RISK).length,
    thin: result.filter((a) => a.status === STATUS.THIN).length,
    covered: result.filter((a) => a.status === STATUS.COVERED).length,
    areaCount: result.length,
    issueCount: issues.length,
    activePeople: scoring.size,
  };

  return {
    primaryDimension,
    primaryDimensionLabel: DIMENSION_LABEL[primaryDimension],
    weights,
    areas: result,
    summary,
    load: Object.fromEntries(load),
  };
}

export function explainStatus(status, count, topShare) {
  const pct = Math.round(topShare * 100);
  if (status === STATUS.AT_RISK) return 'Only one person has worked on this area.';
  if (status === STATUS.THIN && count === 2) return `Only two people have worked on this area; the top one holds ${pct}% of the work.`;
  if (status === STATUS.THIN) {
    return `${count} people have touched this area, but one of them holds ${pct}% of the work (threshold ${Math.round(
      CONCENTRATION_THRESHOLD * 100,
    )}%).`;
  }
  return `${count} people share this area and nobody holds more than ${pct}% of the work.`;
}

/** What Keystone records about an area when it creates a knowledge-sharing task. */
export function taskSnapshot(area, suggestedAccountId) {
  const second = suggestedAccountId ? area.contributors.find((c) => c.accountId === suggestedAccountId) : null;
  return {
    status: area.status,
    contributorCount: area.contributorCount,
    topShare: area.topShare,
    suggestedShare: second ? second.share : 0,
    issueCount: area.issueKeys.length,
  };
}

/**
 * Before and after for a knowledge-sharing task: the area as it was when the
 * task was created, the area now, and whether the suggested second person has
 * started to build a share of it. Records from before snapshots existed only
 * carry the status at creation.
 */
export function taskProgress(record, area) {
  const before = record.snapshot || (record.statusAtCreation ? { status: record.statusAtCreation } : null);
  if (!area) return { before, now: null, second: null, improved: false };
  const now = { status: area.status, contributorCount: area.contributorCount, topShare: area.topShare };

  let second = null;
  if (record.suggestedAccountId) {
    const c = area.contributors.find((x) => x.accountId === record.suggestedAccountId);
    const shareBefore = before && typeof before.suggestedShare === 'number' ? before.suggestedShare : null;
    const shareNow = c ? c.share : 0;
    second = {
      accountId: record.suggestedAccountId,
      displayName: c ? c.displayName : null,
      shareBefore,
      shareNow,
      grown: shareBefore === null ? shareNow > 0 : shareNow > shareBefore + 0.005,
    };
  }

  const statusUp = before && before.status ? STATUS_ORDER[now.status] > STATUS_ORDER[before.status] : false;
  const concentrationDown =
    before && typeof before.topShare === 'number' ? now.topShare < before.topShare - 0.005 : false;
  return { before, now, second, improved: statusUp || concentrationDown || Boolean(second && second.grown) };
}

/** Areas where this person is the single owner, or holds a concentrated share. */
export function awayImpact(analysis, accountId) {
  const sole = analysis.areas.filter((a) => a.status === STATUS.AT_RISK && a.ownerAccountId === accountId);
  const concentrated = analysis.areas.filter(
    (a) => a.status === STATUS.THIN && a.ownerAccountId === accountId,
  );
  return { sole, concentrated };
}

export function plural(n, word) {
  return n === 1 ? word : `${word}s`;
}

function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

// ---------------------------------------------------------------------------
// In-issue nudge: knowledge spreads when the next issue goes to someone new
// ---------------------------------------------------------------------------

const isDone = (issue) => issue && issue.statusCategory === 'done';

/**
 * What Keystone has to say on one issue: which area it belongs to, how well
 * that area is covered, and whether the current assignee deepens the single
 * point of failure or spreads the knowledge.
 *
 * `analysis` is the output of analyze(); `issue` is the live, normalised issue.
 * Returns { state, area, ... } where state is one of:
 *   'task'      Keystone's own knowledge-sharing task
 *   'none'      the issue is in no area Keystone can see
 *   'covered'   every area it belongs to is covered
 *   'nudge'     open, fragile area, assigned to the owner or nobody: offer the second person
 *   'spreading' open, fragile area, assigned to someone other than the owner
 *   'done'      fragile area, but this issue is already done
 */
export function issueNudge(analysis, issue) {
  if (!issue) return { state: 'none' };
  if ((issue.labels || []).includes(KNOWLEDGE_TASK_LABEL)) return { state: 'task' };

  const areas = analysis.areas || [];
  const lookupKey = issue.isSubtask && issue.parentKey ? issue.parentKey : issue.key;
  let mine = areas.filter((a) => a.issueKeys.includes(lookupKey) || a.issueKeys.includes(issue.key));
  if (!mine.length) {
    // A new issue, or one outside the window that was read: place it with the same cascade.
    const ids = new Set(
      (assignAreas([issue], analysis.primaryDimension || 'issueType').get(issue.key) || []).map(areaId),
    );
    mine = areas.filter((a) => ids.has(a.id));
  }
  if (!mine.length) return { state: 'none' };

  // areas are already sorted most fragile first
  const area = mine[0];
  const brief = {
    id: area.id,
    name: area.name,
    kindLabel: area.kindLabel,
    status: area.status,
    contributorCount: area.contributors.length,
    topShare: area.topShare,
    ownerAccountId: area.ownerAccountId,
    ownerName: area.ownerName,
    openCount: area.openIssueKeys.length,
    statusReason: area.statusReason,
  };
  const others = mine.slice(1).map((a) => ({ id: a.id, name: a.name, status: a.status }));
  if (area.status === STATUS.COVERED) return { state: 'covered', area: brief, others };

  const suggestion = area.suggestion
    ? {
        accountId: area.suggestion.accountId,
        displayName: area.suggestion.displayName,
        reason: area.suggestion.reason,
        alternatives: (area.suggestion.alternatives || []).map((c) => ({
          accountId: c.accountId,
          displayName: c.displayName,
        })),
      }
    : null;
  const assignee = issue.assignee || null;
  const share = (accountId) => {
    const c = area.contributors.find((x) => x.accountId === accountId);
    return c ? c.share : 0;
  };
  const base = { area: brief, others, suggestion, assignee, assigneeShare: assignee ? share(assignee) : 0 };

  if (isDone(issue)) return { state: 'done', ...base };
  if (assignee && assignee !== area.ownerAccountId) return { state: 'spreading', ...base };
  return { state: 'nudge', ...base };
}
