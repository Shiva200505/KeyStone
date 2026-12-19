/**
 * Forge function entry points.
 *   resolver               -> global page and issue panel (UI Kit) backend
 *   thinnestAreas          -> Rovo action + MCP tool
 *   awayImpact             -> Rovo action + MCP tool
 *   suggestCover           -> Rovo action + MCP tool
 *   createTask             -> Rovo action + MCP tool (CREATE, confirmed by the user in Rovo)
 *   issueCover             -> Rovo action + MCP tool (who should take this issue)
 *   (resolver also serves pairing plans, handover notes and onboarding plans)
 *   alertTrigger           -> Jira issue events: schedules an at-risk check when alerts are on
 *   alertConsumer          -> queue consumer: runs the check and sends alerts
 */
import Resolver from '@forge/resolver';
import { getAnalysis, getProjects, getWeights, setWeights, clearCachedDataset, canEditWeights } from './service.js';
import { createKnowledgeTask } from './actions/tasks.js';
import { acceptArea, unacceptArea } from './actions/accept.js';
import { seedDemo, removeDemo, getDemoState } from './actions/demo.js';
import { getIssueCoverage, assignForCover } from './actions/issue.js';
import { getAlertState, setAlertWatch, onIssueEvent, runCheck } from './alerts.js';
import { growthFor, schedulePairing, createHandover, getOnboarding, assignStarter } from './actions/growth.js';
import {
  thinnestAreas as thinnestAreasAction,
  awayImpactAction,
  suggestCoverAction,
  createTaskAction,
  issueCoverAction,
} from './rovo/actions.js';
import { DEFAULT_WEIGHTS } from './engine/analyze.js';

const resolver = new Resolver();

const who = (context) => (context && context.accountId) || 'anonymous';

/** Wrap a handler so the UI always gets { ok, data | error } and never a raw throw. */
const safe = (fn) => async (req) => {
  try {
    return { ok: true, data: await fn(req.payload || {}, req.context || {}) };
  } catch (e) {
    console.error(`Keystone resolver error: ${e.stack || e.message}`);
    return { ok: false, error: e.message || 'Something went wrong', status: e.status || null };
  }
};

resolver.define('getProjects', safe(() => getProjects()));

resolver.define(
  'getCoverage',
  safe(async ({ projectKey, refresh }, context) => {
    const [analysis, canEdit] = await Promise.all([
      getAnalysis(who(context), projectKey, { refresh: Boolean(refresh) }),
      canEditWeights(),
    ]);
    const [demo, alerts, growth] = await Promise.all([
      analysis.isSample ? { seeded: false } : getDemoState(projectKey),
      analysis.isSample ? null : getAlertState(who(context), projectKey),
      growthFor(analysis, projectKey),
    ]);
    return { ...analysis, demo, alerts, growth, me: who(context), canEditWeights: canEdit };
  }),
);

resolver.define('getSettings', safe(async () => ({ weights: await getWeights(), defaults: DEFAULT_WEIGHTS })));

resolver.define(
  'saveSettings',
  safe(async ({ weights }) => ({ weights: await setWeights(weights) })),
);

resolver.define(
  'createTask',
  safe(({ projectKey, areaId, suggestedAccountId }, context) =>
    createKnowledgeTask(who(context), { projectKey, areaId, suggestedAccountId }),
  ),
);

resolver.define(
  'acceptArea',
  safe(({ projectKey, areaId, reason, period, status }, context) =>
    acceptArea(who(context), { projectKey, areaId, reason, period, status }),
  ),
);
resolver.define(
  'unacceptArea',
  safe(({ projectKey, areaId }, context) => unacceptArea(who(context), { projectKey, areaId })),
);

resolver.define('seedDemo', safe(({ projectKey }, context) => seedDemo(who(context), projectKey)));
resolver.define('removeDemo', safe(({ projectKey }, context) => removeDemo(who(context), projectKey)));
resolver.define(
  'clearCache',
  safe(async ({ projectKey }, context) => {
    await clearCachedDataset(who(context), projectKey);
    return { cleared: true };
  }),
);

resolver.define(
  'getIssueCoverage',
  safe(({ issueKey, projectKey }, context) => getIssueCoverage(who(context), { issueKey, projectKey })),
);
resolver.define(
  'assignForCover',
  safe(({ issueKey, projectKey, assigneeAccountId }, context) =>
    assignForCover(who(context), { issueKey, projectKey, assigneeAccountId }),
  ),
);

resolver.define(
  'schedulePairing',
  safe(({ projectKey, areaId }, context) => schedulePairing(who(context), { projectKey, areaId })),
);
resolver.define(
  'createHandover',
  safe(({ projectKey, areaId, fromIssueKey }, context) => createHandover(who(context), { projectKey, areaId, fromIssueKey })),
);
resolver.define(
  'getOnboarding',
  safe(({ projectKey, personId }, context) => getOnboarding(who(context), { projectKey, personId })),
);
resolver.define(
  'assignStarter',
  safe(({ projectKey, personId, issueKey }, context) => assignStarter(who(context), { projectKey, personId, issueKey })),
);

resolver.define(
  'setAlerts',
  safe(({ projectKey, on, pageUrl, projectName }, context) =>
    setAlertWatch(who(context), projectKey, { on: Boolean(on), pageUrl, projectName }),
  ),
);

export const handler = resolver.getDefinitions();

/** Jira issue events. Returns quickly unless the project has alerts switched on. */
export const alertTrigger = async (event) => {
  try {
    await onIssueEvent(event);
  } catch (e) {
    console.error(`Keystone alert trigger error: ${e.stack || e.message}`);
  }
};

/** Queue consumer for scheduled coverage checks. */
export const alertConsumer = async (event) => {
  const body = (event && (event.body || (event.payload && event.payload.body))) || {};
  if (!body.projectKey) return;
  try {
    await runCheck(body.projectKey);
  } catch (e) {
    console.error(`Keystone alert check error for ${body.projectKey}: ${e.stack || e.message}`);
  }
};

export const thinnestAreas = thinnestAreasAction;
export const awayImpact = awayImpactAction;
export const suggestCover = suggestCoverAction;
export const createTask = createTaskAction;
export const issueCover = issueCoverAction;
