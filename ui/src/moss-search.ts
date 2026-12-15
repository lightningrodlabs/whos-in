import type { ActionHash, DnaHash } from '@holochain/client';
import type { SearchHit, SearchMatch, SearchOptions, SearchSnippet } from '@theweave/api';
import { coordinationAssetName, coordinationIconSrc } from './coordinationIcons';

/**
 * Moss search over the coordinations (events, agreements, projects) of one Who's In
 * instance, for `AppletServices.searchAssets` and the legacy `search` in `we.ts`.
 *
 * One hit per coordination. The title is the hit's name, so a match only in the title
 * gives a hit without `matches`. The description and the title and description of each
 * role give one match per place the query occurs.
 */

export interface SearchRole {
  title: string;
  description: string;
}

export interface SearchItem {
  /** The action hash of the Coordination entry: the hash in its WAL. */
  hash: ActionHash;
  title: string;
  description: string;
  coordinationType: unknown;
  roles: SearchRole[];
  /** The create action's timestamp in microseconds. Coordinations are never updated. */
  timestamp?: number;
  /** True when the coordination has no sponsor left: the app hides it from its lists. */
  hidden?: boolean;
}

const RADIUS = 40;

/** Every place where `needle` (lower case) occurs in `text`, ignoring case. */
function occurrences(text: string, needle: string): SearchSnippet[] {
  if (!text || !needle) return [];
  const lower = text.toLowerCase();
  const out: SearchSnippet[] = [];
  let at = lower.indexOf(needle);
  while (at !== -1) {
    const end = at + needle.length;
    out.push({
      before: text.slice(Math.max(0, at - RADIUS), at),
      match: text.slice(at, end),
      after: text.slice(end, end + RADIUS),
    });
    at = lower.indexOf(needle, end);
  }
  return out;
}

function normalize(query: string): string {
  return query.trim().toLowerCase();
}

/** The places in the item's content, outside its title, where the query occurs. */
function contentMatches(item: SearchItem, needle: string): SearchMatch[] {
  const matches: SearchMatch[] = [];
  for (const snippet of occurrences(item.description, needle)) {
    matches.push({ snippet, label: 'Description' });
  }
  for (const role of item.roles) {
    for (const snippet of occurrences(role.title, needle)) {
      matches.push({ snippet, label: 'Role' });
    }
    for (const snippet of occurrences(role.description, needle)) {
      matches.push({ snippet, label: role.title ? `Role: ${role.title}` : 'Role' });
    }
  }
  return matches;
}

/** True when the query occurs anywhere in the item: title, description or roles. */
export function itemMatches(item: SearchItem, query: string): boolean {
  const needle = normalize(query);
  if (!needle) return false;
  return item.title.toLowerCase().includes(needle) || contentMatches(item, needle).length > 0;
}

/** Milliseconds since the epoch from a Holochain timestamp in microseconds. */
export function msOf(timestamp: number | undefined): number | undefined {
  return typeof timestamp === 'number' && Number.isFinite(timestamp) ? Math.floor(timestamp / 1000) : undefined;
}

/**
 * The items that contain `query`, as Moss search hits: hidden items left out, most
 * recent first, items without a time last, at most `options.limit` of them.
 */
export function searchCoordinations(
  items: SearchItem[],
  query: string,
  options: SearchOptions,
  dnaHash: DnaHash,
): SearchHit[] {
  const needle = normalize(query);
  if (!needle || options.limit <= 0) return [];

  const found: { hit: SearchHit; order: number }[] = [];
  items.forEach((item, order) => {
    if (item.hidden) return;
    const matches = contentMatches(item, needle);
    if (!matches.length && !item.title.toLowerCase().includes(needle)) return;

    const hit: SearchHit = {
      wal: { hrl: [dnaHash, item.hash] },
      assetInfo: {
        name: coordinationAssetName(item.title, item.coordinationType),
        icon_src: coordinationIconSrc(item.coordinationType),
      },
    };
    const lastModified = msOf(item.timestamp);
    if (lastModified !== undefined) hit.lastModified = lastModified;
    const kept = matches.slice(0, Math.max(0, options.maxMatchesPerHit));
    if (kept.length) hit.matches = kept;
    if (matches.length > kept.length) hit.matchCount = matches.length;
    found.push({ hit, order });
  });

  found.sort((a, b) => {
    const ta = a.hit.lastModified;
    const tb = b.hit.lastModified;
    if (ta === undefined && tb === undefined) return a.order - b.order;
    if (ta === undefined) return 1;
    if (tb === undefined) return -1;
    return tb - ta || a.order - b.order;
  });
  return found.slice(0, options.limit).map((f) => f.hit);
}
