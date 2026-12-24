import { encodeHashToBase64, type AppClient } from '@holochain/client';
import type { SearchHit, SearchOptions } from '@theweave/api';
import { decode } from '@msgpack/msgpack';
import { getMyDna } from './util';
import { itemMatches, searchCoordinations, type SearchItem, type SearchRole } from './moss-search';

/**
 * Loads the coordinations a Moss search runs over and runs it.
 *
 * - All coordinations come from one `get_all_coordinations` call.
 * - Roles have no list call across coordinations, so they come from one
 *   `get_coordroles_for_coordination` call per coordination, in parallel. Roles can be
 *   neither updated nor deleted, so they are cached per coordination and fetched only
 *   once per coordination in this window.
 * - A coordination with no sponsor left is hidden in the app's lists. Sponsors can change,
 *   so they are fetched on every search, but only for the coordinations whose text matched.
 */

const ROLE_NAME = 'whosin';
const ZOME_NAME = 'coordinator';

const roleCache = new Map<string, SearchRole[]>();

function call<T>(client: AppClient, fn_name: string, payload: unknown): Promise<T> {
  return client.callZome({ role_name: ROLE_NAME, zome_name: ZOME_NAME, fn_name, payload }) as Promise<T>;
}

function decodeEntry(record: any): any {
  const entry = record?.entry?.Present?.entry;
  return entry ? decode(entry) : undefined;
}

/** The action timestamp (µs) of a record, for the 0.7 action shape and the older flat one. */
function timestampOf(record: any): number | undefined {
  const content = record?.signed_action?.hashed?.content;
  const ts = content?.header?.timestamp ?? content?.timestamp;
  return typeof ts === 'number' ? ts : undefined;
}

async function rolesOf(client: AppClient, key: string, item: SearchItem): Promise<SearchRole[]> {
  const cached = roleCache.get(key);
  if (cached) return cached;
  try {
    const outputs = await call<any[]>(client, 'get_coordroles_for_coordination', item.hash);
    const roles = (outputs ?? []).flatMap((o) => {
      const role = decodeEntry(o?.coordrole);
      return role ? [{ title: String(role.title ?? ''), description: String(role.description ?? '') }] : [];
    });
    roleCache.set(key, roles);
    return roles;
  } catch (e) {
    console.warn('Moss search: could not load the roles of a coordination', e);
    return [];
  }
}

export async function loadAndSearchCoordinations(
  client: AppClient,
  query: string,
  options: SearchOptions,
): Promise<SearchHit[]> {
  if (!query.trim()) return [];
  const dnaHash = await getMyDna(ROLE_NAME, client);
  const dnaB64 = encodeHashToBase64(dnaHash);
  const records = await call<any[]>(client, 'get_all_coordinations', null);

  const items: SearchItem[] = (records ?? []).flatMap((record) => {
    const coordination = decodeEntry(record);
    if (!coordination) return [];
    return [{
      hash: record.signed_action.hashed.hash,
      title: String(coordination.title ?? ''),
      description: String(coordination.description ?? ''),
      coordinationType: coordination.coordination_type,
      roles: [],
      timestamp: timestampOf(record),
    }];
  });

  await Promise.all(items.map(async (item) => {
    item.roles = await rolesOf(client, `${dnaB64}/${encodeHashToBase64(item.hash)}`, item);
  }));

  await Promise.all(items.filter((item) => itemMatches(item, query)).map(async (item) => {
    try {
      const sponsors = await call<unknown[]>(client, 'get_sponsors_for_coordination', item.hash);
      item.hidden = !sponsors || sponsors.length < 1;
    } catch (e) {
      console.warn('Moss search: could not load the sponsors of a coordination', e);
    }
  }));

  return searchCoordinations(items, query, options, dnaHash);
}
