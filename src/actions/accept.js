/**
 * Storage for accepted risk. One record per project, keyed by area id.
 *
 * Every read falls back to {} so a storage problem can only mean "nothing is
 * accepted": the page then behaves exactly as it did before this feature, and
 * never hides an area because a read failed.
 */
import { kvs } from '@forge/kvs';
import { buildAcceptance } from '../engine/accept.js';
import { SAMPLE_PROJECT_KEY } from '../engine/sample.js';

const acceptKey = (projectKey) => `accept:${projectKey}`;

/** @returns {Promise<object>} { [areaId]: record } — never throws. */
export async function getAcceptances(projectKey) {
  if (!projectKey || projectKey === SAMPLE_PROJECT_KEY) return {};
  const stored = await kvs.get(acceptKey(projectKey)).catch((e) => {
    console.warn(`Keystone: could not read accepted areas for ${projectKey} (${e.message})`);
    return null;
  });
  return stored && typeof stored === 'object' ? stored : {};
}

async function writeAcceptances(projectKey, records) {
  await kvs.set(acceptKey(projectKey), records);
}

/** Mark one area as expected. Returns the stored record. */
export async function acceptArea(accountId, { projectKey, areaId, reason, period, status }) {
  if (!projectKey || projectKey === SAMPLE_PROJECT_KEY) {
    throw new Error('Pick one of your own projects to mark an area as expected.');
  }
  const record = buildAcceptance({ areaId, reason, period, status, accountId });
  const records = await getAcceptances(projectKey);
  await writeAcceptances(projectKey, { ...records, [areaId]: record });
  return { areaId, record };
}

/** Put an area back on the map. */
export async function unacceptArea(accountId, { projectKey, areaId }) {
  if (!projectKey || !areaId) throw new Error('Which area is this?');
  const records = await getAcceptances(projectKey);
  if (!records[areaId]) return { areaId, removed: false };
  const next = { ...records };
  delete next[areaId];
  await writeAcceptances(projectKey, next);
  return { areaId, removed: true };
}

/**
 * Drop records whose acceptance has lapsed (expired, or the area got worse).
 * Best effort and never throws: the area is already back on the map, this
 * only stops the record being re-checked for ever.
 */
export async function pruneLapsed(projectKey, lapsed) {
  if (!projectKey || projectKey === SAMPLE_PROJECT_KEY || !lapsed || !lapsed.length) return;
  try {
    const records = await getAcceptances(projectKey);
    let changed = false;
    for (const { areaId } of lapsed) {
      if (records[areaId]) {
        delete records[areaId];
        changed = true;
      }
    }
    if (changed) await writeAcceptances(projectKey, records);
  } catch (e) {
    console.warn(`Keystone: could not prune lapsed acceptances for ${projectKey} (${e.message})`);
  }
}
