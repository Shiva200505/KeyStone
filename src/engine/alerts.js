/**
 * At-risk alerts: which areas have just come to depend on one person.
 * Pure functions, so the rules are unit-tested without the Forge runtime.
 */
import { STATUS } from './analyze.js';

/**
 * An area is worth an alert when one person holds it, there is open work in it,
 * and there is enough history to trust the status (not "low evidence"). The last
 * rule keeps a brand-new label with one issue from emailing anyone; the alert
 * comes once the area has a few issues and still only one person.
 */
export const alertable = (area) =>
  area.status === STATUS.AT_RISK && area.openIssueKeys.length > 0 && !area.lowEvidence;

export const alertableIds = (analysis) => analysis.areas.filter(alertable).map((a) => a.id);

/** Areas that are alertable now but were not at the last check. */
export function newlyAtRisk(prevIds, analysis) {
  if (!Array.isArray(prevIds)) return []; // first check is the baseline
  const before = new Set(prevIds);
  return analysis.areas.filter((a) => alertable(a) && !before.has(a.id));
}

/** Areas that were alertable at the last check and now have a second person. */
export function recoveredAreas(prevIds, analysis) {
  if (!Array.isArray(prevIds)) return [];
  const before = new Set(prevIds);
  return analysis.areas.filter((a) => before.has(a.id) && a.status !== STATUS.AT_RISK);
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** One feed entry, without issue keys or names, so it is safe to show on the page. */
export function feedEntry(area, change, at) {
  return {
    at,
    change, // 'at-risk' | 'recovered'
    areaId: area.id,
    areaName: area.name,
    kindLabel: area.kindLabel,
    status: area.status,
    issueCount: area.issueKeys.length,
    openCount: area.openIssueKeys.length,
  };
}

const escapeHtml = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

/**
 * The email Jira sends to the people who switched alerts on. It names the area
 * and the second person to involve; it never calls the owner a risk.
 */
export function alertMessage(area, { projectKey, projectName, pageUrl } = {}) {
  const project = projectName ? `${projectName} (${projectKey})` : projectKey;
  const lead = `The ${area.name} ${String(area.kindLabel).toLowerCase()} in ${project} now depends on one person: only ${area.ownerName} has worked on its ${plural(
    area.issueKeys.length,
    'issue',
  )}, and ${area.openIssueKeys.length} ${area.openIssueKeys.length === 1 ? 'is' : 'are'} still open.`;
  const start = area.openIssueKeys[0];
  const lines = [lead];
  if (area.suggestion) {
    lines.push(`Keystone suggests ${area.suggestion.displayName} as a second person (${String(area.suggestion.reason).replace(/\.$/, '')}).`);
  }
  if (start) lines.push(`A good first step: give ${start} to the second person, with ${area.ownerName} reviewing.`);
  if (pageUrl) lines.push(`Coverage map: ${pageUrl}`);
  const footer = 'Keystone measures how widely each area is known. It ranks areas, never people. You get this because you switched on at-risk alerts for this project.';
  return {
    subject: `Keystone: ${area.name} in ${projectKey} now depends on one person`,
    textBody: [...lines, '', footer].join('\n\n'),
    htmlBody: [
      ...lines.map((l) =>
        l.startsWith('Coverage map: ') && pageUrl
          ? `<p><a href="${escapeHtml(pageUrl)}">Open the Keystone coverage map</a></p>`
          : `<p>${escapeHtml(l)}</p>`,
      ),
      `<p style="color:#626F86">${escapeHtml(footer)}</p>`,
    ].join(''),
    issueKey: start || area.issueKeys[0],
  };
}
