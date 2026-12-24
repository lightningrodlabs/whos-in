import { describe, expect, it } from 'vitest';
import { itemMatches, searchCoordinations, type SearchItem } from './moss-search';

const DNA = new Uint8Array(39).fill(1);
const hashOf = (n: number) => new Uint8Array(39).fill(n);
const OPTS = { limit: 10, maxMatchesPerHit: 5 };

function item(n: number, over: Partial<SearchItem> = {}): SearchItem {
  return {
    hash: hashOf(n),
    title: `Item ${n}`,
    description: '',
    coordinationType: 'Event',
    roles: [],
    timestamp: n * 1_000_000,
    ...over,
  };
}

describe('searchCoordinations', () => {
  it('returns [] for an empty or blank query', () => {
    const items = [item(1, { title: 'Picnic' })];
    expect(searchCoordinations(items, '', OPTS, DNA)).toEqual([]);
    expect(searchCoordinations(items, '   ', OPTS, DNA)).toEqual([]);
  });

  it('gives a name-only match no matches', () => {
    const [hit] = searchCoordinations([item(1, { title: 'Summer Picnic' })], 'picnic', OPTS, DNA);
    expect(hit.assetInfo.name).toBe('Summer Picnic (Event)');
    expect(hit.assetInfo.icon_src).toMatch(/^data:image\/svg\+xml;utf8,/);
    expect(hit.wal.hrl[0]).toBe(DNA);
    expect(hit.wal.hrl[1]).toEqual(hashOf(1));
    expect(hit.matches).toBeUndefined();
    expect(hit.matchCount).toBeUndefined();
  });

  it('gives the type name of an enum object', () => {
    const [hit] = searchCoordinations([item(1, { title: 'Pact', coordinationType: { Agreement: null } })], 'pact', OPTS, DNA);
    expect(hit.assetInfo.name).toBe('Pact (Agreement)');
  });

  it('matches description and roles, ignoring case, with labels and snippets', () => {
    const it1 = item(1, {
      description: 'Bring FOOD to the park.',
      roles: [{ title: 'Food runner', description: 'Buys food and drinks' }],
    });
    const [hit] = searchCoordinations([it1], 'food', OPTS, DNA);
    expect(hit.matches).toHaveLength(3);
    expect(hit.matches![0]).toEqual({
      snippet: { before: 'Bring ', match: 'FOOD', after: ' to the park.' },
      label: 'Description',
    });
    expect(hit.matches![1].label).toBe('Role');
    expect(hit.matches![2].label).toBe('Role: Food runner');
    expect(hit.matchCount).toBeUndefined();
  });

  it('cuts matches to maxMatchesPerHit and sets matchCount', () => {
    const it1 = item(1, { description: 'tea tea tea tea' });
    const [hit] = searchCoordinations([it1], 'tea', { limit: 10, maxMatchesPerHit: 2 }, DNA);
    expect(hit.matches).toHaveLength(2);
    expect(hit.matchCount).toBe(4);
  });

  it('gives no matches but a matchCount when maxMatchesPerHit is 0', () => {
    const [hit] = searchCoordinations([item(1, { description: 'tea' })], 'tea', { limit: 10, maxMatchesPerHit: 0 }, DNA);
    expect(hit.matches).toBeUndefined();
    expect(hit.matchCount).toBe(1);
  });

  it('sorts by lastModified, most recent first, items without time last, then cuts to limit', () => {
    const items = [
      item(1, { title: 'x one' }),
      item(2, { title: 'x two', timestamp: undefined }),
      item(3, { title: 'x three' }),
      item(4, { title: 'x four' }),
    ];
    const all = searchCoordinations(items, 'x', OPTS, DNA);
    expect(all.map((h) => h.assetInfo.name)).toEqual([
      'x four (Event)',
      'x three (Event)',
      'x one (Event)',
      'x two (Event)',
    ]);
    expect(all[0].lastModified).toBe(4000);
    expect(all[3].lastModified).toBeUndefined();

    const two = searchCoordinations(items, 'x', { limit: 2, maxMatchesPerHit: 5 }, DNA);
    expect(two.map((h) => h.assetInfo.name)).toEqual(['x four (Event)', 'x three (Event)']);
  });

  it('leaves hidden (unsponsored) coordinations out', () => {
    const items = [item(1, { title: 'Picnic', hidden: true }), item(2, { title: 'Picnic two' })];
    const hits = searchCoordinations(items, 'picnic', OPTS, DNA);
    expect(hits.map((h) => h.assetInfo.name)).toEqual(['Picnic two (Event)']);
  });

  it('leaves items that do not match out', () => {
    expect(searchCoordinations([item(1, { title: 'Picnic' })], 'concert', OPTS, DNA)).toEqual([]);
  });
});

describe('itemMatches', () => {
  it('finds title, description and role text', () => {
    const it1 = item(1, { title: 'A', description: 'B', roles: [{ title: 'C', description: 'Dee' }] });
    expect(itemMatches(it1, 'a')).toBe(true);
    expect(itemMatches(it1, 'dee')).toBe(true);
    expect(itemMatches(it1, 'zzz')).toBe(false);
    expect(itemMatches(it1, ' ')).toBe(false);
  });
});
