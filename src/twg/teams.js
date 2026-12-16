/**
 * Teamwork Graph enrichment.
 *
 * Keystone's core answer comes from Jira REST. The Teamwork Graph adds which
 * Atlassian Teams each person belongs to, which the suggestion rule uses as a
 * tiebreak ("same team as the current owner") and the UI shows as context.
 *
 * Calls always run as the signed-in user (the API has no asApp mode), so team
 * membership is limited to what that user can see. If the graph is not
 * enabled, the scopes were not granted, or the call is slow, Keystone carries
 * on with REST data only and never surfaces an error.
 */
import api from '@forge/api';

const USER_TEAMS_QUERY = `
query keystone_userTeams($userId: ID!) {
  atlassianUserInTeams(userId: $userId, first: 10) {
    edges {
      node {
        __typename
        ... on AtlassianTeam { id displayName }
      }
    }
  }
}`;

const TIMEOUT_MS = 4000;
const MAX_PEOPLE = 25;

const userAri = (accountId) => `ari:cloud:identity::user/${accountId}`;

function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error('Teamwork Graph timeout')), ms)),
  ]);
}

async function teamsFor(accountId) {
  const res = await api.asUser().requestTeamworkGraph(USER_TEAMS_QUERY, { userId: userAri(accountId) });
  const json = await res.json();
  if (json.errors && json.errors.length && !json.data) throw new Error(json.errors[0].message);
  const edges = (json.data && json.data.atlassianUserInTeams && json.data.atlassianUserInTeams.edges) || [];
  return edges
    .map((e) => e && e.node)
    .filter((n) => n && n.id && n.displayName)
    .map((n) => ({ id: n.id, name: n.displayName }));
}

/**
 * @param {string[]} accountIds people worth enriching (owners and candidates)
 * @returns {Promise<{ status: 'ok'|'unavailable'|'skipped', teams: Object<string, {id,name}[]> }>}
 */
export async function fetchTeams(accountIds) {
  const ids = [...new Set(accountIds)].filter((id) => id && !id.startsWith('sample:')).slice(0, MAX_PEOPLE);
  if (!ids.length) return { status: 'skipped', teams: {} };
  if (!api.asUser().requestTeamworkGraph) return { status: 'unavailable', teams: {} };

  try {
    // Probe with the first person; if the graph is unreachable, stop there.
    const teams = {};
    teams[ids[0]] = await withTimeout(teamsFor(ids[0]), TIMEOUT_MS);
    const rest = await withTimeout(
      Promise.all(ids.slice(1).map((id) => teamsFor(id).then((t) => [id, t]).catch(() => [id, []]))),
      TIMEOUT_MS,
    );
    for (const [id, t] of rest) teams[id] = t;
    return { status: 'ok', teams };
  } catch (e) {
    console.warn(`Keystone: Teamwork Graph unavailable, using Jira REST only (${e.message})`);
    return { status: 'unavailable', teams: {} };
  }
}
