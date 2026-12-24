import { assert, test } from 'vitest';
import { runScenario } from '@holochain-open-dev/tryorama';
import { ActionHash, Record } from '@holochain/client';

import { appletServices } from '../../ui/src/we';
import { expectSearchContract } from './weave-test-kit/expect-search-contract';

// Runs the tool's own Moss search (ui/src/we.ts and its loader) over records that a real
// conductor returns. The unit tests in ui/ give the search hand-built items, so they
// cannot see a loader that reads a wrong field or a time in the wrong unit.
test('Moss search over real records follows the search contract', async () => {
  await runScenario(async (scenario) => {
    const startedAt = Date.now();
    const appSource = { appBundleSource: { type: 'path' as const, value: process.cwd() + '/../workdir/whosin.happ' } };
    const alice = await scenario.addPlayerWithApp(appSource);
    const cell = alice.cells[0];
    const dnaHash = cell.cell_id[0];
    const call = <T>(fn_name: string, payload: unknown): Promise<T> =>
      cell.callZome({ zome_name: 'coordinator', fn_name, payload });

    // The same call that CreateCoordination.svelte makes. The roles go in with the
    // coordination: the UI has no other way to add a role.
    const role = (title: string, description: string) => ({ title, description, minimum: 1, maximum: undefined });
    const coordination = async (
      coordination_type: string,
      title: string,
      description: string,
      coordroles: ReturnType<typeof role>[],
    ): Promise<ActionHash> => {
      const record = await call<Record>('create_coordination', {
        title,
        description,
        coordination_type,
        starts_date: Date.now() * 1000,
        ends_date: undefined,
        signup_deadline: undefined,
        coordroles,
        attachments: [],
      });
      return record.signed_action.hashed.hash;
    };

    // All records are written before the first search: the loader keeps the roles of a
    // coordination after it reads them once.

    // The query word is only in the title: a hit without matches.
    const picnic = await coordination('event', 'Zebra picnic', 'Food in the park', [role('Cook', 'Makes lunch')]);

    // The query word is in the description, a role's title and another role's description.
    const garden = await coordination('agreement', 'Garden rules', 'Care for the zebra', [
      role('Zebra keeper', 'Feeds the animals'),
      role('Guide', 'Shows the zebra to guests'),
    ]);

    // Items that must not match: no query word, and hidden (no sponsor left, as "Hide this
    // post" in CoordinationDetail.svelte does).
    const budget = await coordination('project', 'Budget', 'Money', [role('Treasurer', 'Counts')]);
    const hidden = await coordination('event', 'Zebra hidden', 'A zebra that is gone', [role('Zebra', 'zebra')]);
    await call('remove_sponsor_for_coordination', hidden);

    // The query word is only in a role's description. Written last, so it is the most recent hit.
    const barn = await coordination('project', 'Barn', 'Build it', [role('Painter', 'Paints the Zebra stripes')]);

    const hits = await expectSearchContract({
      services: appletServices,
      client: alice.appWs,
      query: 'zebra',
      dnaHash,
      startedAt,
      expected: [
        { hash: picnic, name: 'Zebra picnic (Event)' },
        { hash: garden, name: 'Garden rules (Agreement)', matches: ['zebra'] },
        { hash: barn, name: 'Barn (Project)', matches: ['Zebra'] },
      ],
      absent: [budget, hidden],
      order: [barn, garden, picnic],
      recordInfoFor: () => ({
        roleName: 'whosin',
        integrityZomeName: 'coordinator_integrity',
        entryType: 'coordination',
      }),
    });

    const labels = (hit: any) => (hit.matches ?? []).map((m: any) => m.label);
    assert.deepEqual(labels(hits[0]), ['Role: Painter'], 'the barn matches in a role description');
    assert.deepEqual(
      [...labels(hits[1])].sort(),
      ['Description', 'Role', 'Role: Guide'],
      'the garden rules match in the description, a role title and a role description',
    );
    assert.equal(labels(hits[1])[0], 'Description', 'the description match is first');
    assert.equal(hits[2].matches ?? undefined, undefined, 'a title-only hit has no matches');
  });
});
