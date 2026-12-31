import { decodeBase64, encodeBase64 } from '@orkestrel/codec'
import { comparePrimitives } from '@orkestrel/contract'
import { createInMemoryDriver } from '@orkestrel/database'
import { computeSearchCoverage, createStaticVectorizer } from '@orkestrel/intake'
import { createSignal } from '@orkestrel/test'
import {
	compareVectorMatches,
	computeInt8SlabDot,
	computeReciprocalRank,
	computeVectorNorm,
	isVectorError,
	VECTOR_MAX_INT8_DIMENSION,
} from '@orkestrel/vector'
import { createMemory, isMemorySnapshot, MEMORY_SEARCH_ALPHA, recallToSubject } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	assertMemoryDeeplyFrozen,
	buildMemoryVectorErrorFixture,
	buildStaticVectorizerBytes,
	createMemoryDeepSnapshotFixture,
	createMemoryTableSpyDriver,
	createMemoryTestEmbedder,
	expectMemoryErrorCode,
	runMemorySearchBenchmark,
} from '../../setup.js'

describe('memory facade', () => {
	it('recalls held claims and incident held edges deeply frozen in deterministic order', async () => {
		const memory = createMemory({ snapshot: createMemoryDeepSnapshotFixture() })
		const recall = await memory.recall({ subjects: ['bob', 'bob'] })
		expect(recall.subjects).toEqual(['bob'])
		expect(recall.claims).toEqual([])
		expect(recall.edges.map((entry) => entry.id)).toEqual(['["alice","knows","bob"]'])
		expect(recall.truncated).toBe(false)
		assertMemoryDeeplyFrozen(recall)

		const emptyRecall = await memory.recall({ subjects: [] })
		expect(emptyRecall).toEqual({
			subjects: [],
			claims: [],
			contested: [],
			edges: [],
			partial: [],
			truncated: false,
		})
		assertMemoryDeeplyFrozen(emptyRecall)
		await memory.destroy()
	})

	it('marks partial subjects and truncated when held claims, contested claims, or edges exceed limit without starving other subjects', async () => {
		const memory = createMemory()
		await memory.claims.add({ subject: 'alice', field: 'a', value: 1 })
		await memory.claims.add({ subject: 'alice', field: 'b', value: 2 })
		await memory.claims.add({ subject: 'alice', field: 'c', value: 3 })
		await memory.claims.add({ subject: 'bob', field: 'role', value: 'admin' })
		const capped = await memory.recall({ subjects: ['alice', 'bob'], limit: 2 })
		expect(capped.claims.filter((claim) => claim.subject === 'alice')).toHaveLength(2)
		expect(capped.claims.filter((claim) => claim.subject === 'bob')).toHaveLength(1)
		expect(capped.partial).toEqual(['alice'])
		expect(capped.truncated).toBe(true)

		await memory.claims.add({ subject: 'carol', field: 'tier', value: 'v1' })
		await memory.claims.add({ subject: 'carol', field: 'tier', value: 'v2' })
		await memory.claims.add({ subject: 'carol', field: 'tier', value: 'v3' })
		await memory.claims.add({ subject: 'carol', field: 'tier', value: 'v4' })
		const contestedOverflow = await memory.recall({ subjects: ['carol', 'bob'], limit: 2 })
		expect(contestedOverflow.contested.filter((claim) => claim.subject === 'carol')).toHaveLength(2)
		expect(contestedOverflow.partial).toEqual(['carol'])
		expect(contestedOverflow.truncated).toBe(true)
		expect(recallToSubject(contestedOverflow, 'bob')).toEqual({ role: 'admin' })
		await expectMemoryErrorCode(() => recallToSubject(contestedOverflow, 'carol'), 'LIMIT')

		await memory.edges.add({ source: 'dave', label: 'l1', target: 'x' })
		await memory.edges.add({ source: 'dave', label: 'l2', target: 'y' })
		await memory.edges.add({ source: 'dave', label: 'l3', target: 'z' })
		const edgeOverflow = await memory.recall({ subjects: ['dave'], limit: 2 })
		expect(edgeOverflow.edges).toHaveLength(2)
		expect(edgeOverflow.partial).toEqual([])
		expect(edgeOverflow.truncated).toBe(true)
		await memory.destroy()
	})

	it('forgets full subjects or scoped field subtrees while keeping history, episodes, and artifacts', async () => {
		const retractedClaims: string[] = []
		const retractedEdges: string[] = []
		const memory = createMemory({
			snapshot: createMemoryDeepSnapshotFixture(),
			claims: { on: { retract: (id) => retractedClaims.push(id) } },
			edges: { on: { retract: (id) => retractedEdges.push(id) } },
		})
		await memory.forget('alice', { fields: [] })
		expect(retractedClaims).toEqual([])
		expect(retractedEdges).toEqual([])

		await memory.claims.add({ subject: 'alice', field: 'age', value: 31 })
		await memory.claims.add({ subject: 'alice', field: ['address', 'zip'], value: '02101' })
		await memory.claims.add({ subject: 'alice', field: 'nickname', value: 'Ali' })
		await memory.forget('alice', { fields: ['age', ['address']] })
		expect(retractedClaims).toHaveLength(3)
		expect(retractedEdges).toEqual([])
		const afterScoped = await memory.recall({ subjects: ['alice'] })
		expect(afterScoped.claims.map((claim) => claim.field)).toEqual(['nickname'])
		expect(afterScoped.contested).toEqual([])
		expect(afterScoped.edges.map((edge) => edge.id)).toEqual(['["alice","knows","bob"]'])

		retractedClaims.length = 0
		await memory.forget('alice')
		expect(retractedClaims).toHaveLength(1)
		expect(retractedEdges).toEqual(['["alice","knows","bob"]'])
		expect(await memory.recall({ subjects: ['alice'] })).toEqual({
			subjects: ['alice'],
			claims: [],
			contested: [],
			edges: [],
			partial: [],
			truncated: false,
		})
		expect((await memory.claims.claim('claim-2'))?.status).toBe('retracted')
		expect(await memory.episodes.episode('ep-1')).toBeDefined()
		expect(
			await memory.artifacts.artifact({ category: 'recipe', name: 'auto', version: 2 }),
		).toBeDefined()
		await memory.destroy()
	})

	it('captures snapshots, validates restores before mutating, clears tables, and enforces destroyed teardown', async () => {
		const fixture = createMemoryDeepSnapshotFixture()
		const memory = createMemory({ snapshot: fixture })
		const captured = await memory.snapshot()
		expect(captured.artifacts.map((entry) => entry.id)).toEqual(
			fixture.artifacts.map((entry) => entry.id),
		)
		expect(captured.claims.map((entry) => entry.id)).toEqual(['claim-1', 'claim-3', 'claim-2'])
		expect(captured.supports).toEqual(fixture.supports)
		expect(captured.grounds).toEqual(fixture.grounds)
		expect(captured.watermarks).toEqual(fixture.watermarks)

		await expectMemoryErrorCode(
			() => Reflect.apply(memory.restore, memory, [{ bad: true }]),
			'SNAPSHOT',
		)
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		await memory.clear()
		expect(await memory.snapshot()).toEqual({
			artifacts: [],
			claims: [],
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
			watermarks: [],
		})
		await memory.restore(fixture)
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		await memory.restore(new Proxy(fixture, {}))
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		await expectMemoryErrorCode(
			() =>
				Reflect.apply(memory.restore, memory, [
					{
						artifacts: [],
						claims: [
							{
								id: 'c-bad',
								subject: 'alice\uD800',
								field: 'age',
								value: 30,
								confidence: 1,
								status: 'held',
								time: 1,
							},
						],
						edges: [],
						episodes: [],
						supports: [],
						grounds: [],
						watermarks: [],
					},
				]),
			'SNAPSHOT',
		)
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		const proxiedSeeded = createMemory({ snapshot: new Proxy(fixture, {}) })
		expect((await proxiedSeeded.recall({ subjects: ['alice'] })).claims).toHaveLength(1)
		await proxiedSeeded.destroy()

		// O-1 round-trip: removing a parent artifact preserves snapshot restore compatibility.
		const parented = createMemory()
		const artV1 = await parented.artifacts.add({
			category: 'recipe',
			name: 'chain',
			hash: 'h1',
			payload: { step: 1 },
		})
		await parented.artifacts.add({
			category: 'recipe',
			name: 'chain',
			hash: 'h2',
			parent: artV1.id,
			payload: { step: 2 },
		})
		expect(await parented.artifacts.remove({ category: 'recipe', name: 'chain', version: 1 })).toBe(
			true,
		)
		const removedParentSnap = await parented.snapshot()
		expect(isMemorySnapshot(removedParentSnap)).toBe(true)
		const restoredParented = createMemory()
		await restoredParented.restore(removedParentSnap)
		expect(
			await restoredParented.artifacts.lineage({ category: 'recipe', name: 'chain', version: 2 }),
		).toHaveLength(1)
		await parented.destroy()
		await restoredParented.destroy()

		// R1-M5: removing a parent then re-adding the deleted name issues a fresh version, so no cyclic parent link forms.
		const cyclicCheck = createMemory()
		const cycX1 = await cyclicCheck.artifacts.add({
			category: 'c',
			name: 'x',
			hash: 'h1',
			payload: {},
		})
		const cycY1 = await cyclicCheck.artifacts.add({
			category: 'c',
			name: 'y',
			hash: 'h1',
			parent: cycX1.id,
			payload: {},
		})
		expect(await cyclicCheck.artifacts.remove({ category: 'c', name: 'x' })).toBe(true)
		const cycX2 = await cyclicCheck.artifacts.add({
			category: 'c',
			name: 'x',
			hash: 'h2',
			parent: cycY1.id,
			payload: {},
		})
		expect(cycX2.version).toBe(2)
		const cycSnap = await cyclicCheck.snapshot()
		expect(isMemorySnapshot(cycSnap)).toBe(true)
		const cycRestored = createMemory()
		await cycRestored.restore(cycSnap)
		await cyclicCheck.destroy()
		await cycRestored.destroy()

		// A dangling parent that names the id the next add would issue still refuses a cyclic lineage.
		const chainCycle = createMemory()
		await chainCycle.restore({
			artifacts: [
				{
					id: '["c","b",1]',
					category: 'c',
					name: 'b',
					version: 1,
					hash: 'h1',
					parent: '["c","a",1]',
					payload: {},
					time: 1,
				},
				{
					id: '["c","d",1]',
					category: 'c',
					name: 'd',
					version: 1,
					hash: 'h1',
					parent: '["c","b",1]',
					payload: {},
					time: 2,
				},
			],
			claims: [],
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
			watermarks: [
				{ category: 'c', name: 'b', version: 1 },
				{ category: 'c', name: 'd', version: 1 },
			],
		})
		await expectMemoryErrorCode(
			() =>
				chainCycle.artifacts.add({
					category: 'c',
					name: 'a',
					hash: 'h2',
					parent: '["c","d",1]',
					payload: {},
				}),
			'VALUE',
		)
		await chainCycle.destroy()

		// OF-2: stateful flipping & descriptor-trapped proxies are captured once or rejected with SNAPSHOT.
		const restoreFlips = { reads: 0 }
		const flippingRestoreProxy = new Proxy(fixture, {
			getOwnPropertyDescriptor(target, key) {
				if (key !== 'claims') return Reflect.getOwnPropertyDescriptor(target, key)
				restoreFlips.reads += 1
				return {
					value: restoreFlips.reads === 1 ? target.claims : [{ bad: true }],
					enumerable: true,
					writable: true,
					configurable: true,
				}
			},
		})
		await memory.clear()
		await memory.restore(flippingRestoreProxy)
		expect(restoreFlips.reads).toBe(1)
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		const initFlips = { reads: 0 }
		const flippingInitProxy = new Proxy(fixture, {
			getOwnPropertyDescriptor(target, key) {
				if (key !== 'claims') return Reflect.getOwnPropertyDescriptor(target, key)
				initFlips.reads += 1
				return {
					value: initFlips.reads === 1 ? target.claims : [{ bad: true }],
					enumerable: true,
					writable: true,
					configurable: true,
				}
			},
		})
		const initFlipMemory = createMemory({ snapshot: flippingInitProxy })
		expect((await initFlipMemory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)
		expect(initFlips.reads).toBe(1)
		await initFlipMemory.destroy()

		const badGetterSnap = { ...fixture }
		Object.defineProperty(badGetterSnap, 'claims', {
			enumerable: true,
			get() {
				return fixture.claims
			},
		})
		await expectMemoryErrorCode(
			() => Reflect.apply(memory.restore, memory, [badGetterSnap]),
			'SNAPSHOT',
		)
		const badThrowProxy = new Proxy(fixture, {
			getOwnPropertyDescriptor() {
				throw new TypeError('hostile trap')
			},
		})
		await expectMemoryErrorCode(
			() => Reflect.apply(memory.restore, memory, [badThrowProxy]),
			'SNAPSHOT',
		)

		await memory.claims.add({
			subject: 'alice',
			field: 'profile',
			value: { name: 'Alice' },
		})
		await expectMemoryErrorCode(
			() =>
				memory.claims.add({
					subject: 'alice',
					field: ['profile', 'age'],
					value: 30,
				}),
			'VALUE',
		)
		await memory.claims.add({
			subject: 'alice',
			field: ['address', 'city'],
			value: 'Boston',
		})
		await expectMemoryErrorCode(
			() =>
				memory.claims.add({
					subject: 'alice',
					field: 'address',
					value: { city: 'Boston' },
				}),
			'VALUE',
		)
		await memory.claims.add({
			subject: 'alice',
			field: ['contact', 'email'],
			value: 'a@example.com',
		})
		await memory.claims.add({
			subject: 'alice',
			field: ['contact', 'phone'],
			value: '555-0100',
		})
		const siblingRecall = await memory.recall({ subjects: ['alice'] })
		expect(recallToSubject(siblingRecall, 'alice')).toEqual({
			age: 30,
			profile: { name: 'Alice' },
			address: { city: 'Boston' },
			contact: { email: 'a@example.com', phone: '555-0100' },
		})

		await memory.destroy()
		await memory.destroy()
		await expectMemoryErrorCode(() => memory.recall({ subjects: ['alice'] }), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.forget('alice'), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.commit({}), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.snapshot(), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.restore(fixture), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.clear(), 'DESTROYED')
	})

	it('commits batches atomically, supports intra-batch episode references, and rolls back on failure', async () => {
		const emitted: string[] = []
		const memory = createMemory({
			episodes: { on: { add: (id) => emitted.push(`ep:${id}`) } },
			artifacts: { on: { add: (id) => emitted.push(`art:${id}`) } },
			claims: {
				on: {
					add: (id) => emitted.push(`claim:add:${id}`),
					supersede: (id, pred) => emitted.push(`claim:sup:${id}:${pred}`),
				},
			},
			edges: { on: { add: (id) => emitted.push(`edge:${id}`) } },
		})
		const initial = await memory.commit({
			episodes: [{ id: 'ep-batch-1', session: 's1', category: 'intake', payload: { turn: 1 } }],
			artifacts: [{ category: 'recipe', name: 'plan', hash: 'h1', payload: { step: 1 } }],
			claims: [{ subject: 'alice', field: 'age', value: 29, episode: 'ep-batch-1' }],
			edges: [{ source: 'alice', label: 'knows', target: 'bob', episode: 'ep-batch-1' }],
		})
		expect(initial.episodes.map((entry) => entry.id)).toEqual(['ep-batch-1'])
		expect(initial.artifacts).toHaveLength(1)
		expect(initial.claims).toHaveLength(1)
		expect(initial.revisions).toEqual([])
		expect(initial.edges).toHaveLength(1)
		expect(emitted).toHaveLength(4)

		emitted.length = 0
		const revised = await memory.commit({
			episodes: [{ id: 'ep-batch-2', session: 's1', category: 'intake', payload: { turn: 2 } }],
			revisions: [{ subject: 'alice', field: 'age', value: 30, episode: 'ep-batch-2' }],
		})
		expect(revised.revisions[0]?.status).toBe('held')
		expect(revised.revisions[0]?.predecessor).toBe(initial.claims[0]?.id)

		emitted.length = 0
		await expectMemoryErrorCode(
			() =>
				memory.commit({
					episodes: [{ id: 'ep-batch-3', session: 's1', category: 'intake', payload: {} }],
					claims: [{ subject: 'bob', field: 'role', value: 'user', episode: 'ep-batch-3' }],
					edges: [{ source: 'bob', label: 'knows', target: 'carol', episode: 'missing-ep' }],
				}),
			'MISSING',
		)
		await expectMemoryErrorCode(
			() =>
				memory.commit({
					episodes: [{ id: 'ep-batch-1', session: 's1', category: 'intake', payload: {} }],
				}),
			'VALUE',
		)
		expect(emitted).toEqual([])
		expect(await memory.episodes.episode('ep-batch-3')).toBeUndefined()
		expect((await memory.recall({ subjects: ['bob'] })).claims).toEqual([])
		await memory.destroy()
	})

	it('rejects a commit revision on an unseen field with MISSING and rolls back every write in the batch', async () => {
		const emitted: string[] = []
		const memory = createMemory({
			episodes: { on: { add: (id) => emitted.push(`ep:${id}`) } },
			artifacts: { on: { add: (id) => emitted.push(`art:${id}`) } },
			claims: {
				on: {
					add: (id) => emitted.push(`claim:${id}`),
					supersede: (id, pred) => emitted.push(`claim:sup:${id}:${pred}`),
				},
			},
		})
		const seen = await memory.claims.add({ subject: 'alice', field: 'age', value: 29 })
		emitted.length = 0
		await expectMemoryErrorCode(
			() =>
				memory.commit({
					episodes: [{ id: 'ep-guard', session: 's1', category: 'intake', payload: { turn: 1 } }],
					artifacts: [{ category: 'recipe', name: 'plan', hash: 'h1', payload: { step: 1 } }],
					claims: [{ subject: 'alice', field: 'tier', value: 'gold' }],
					revisions: [
						{ subject: 'alice', field: 'age', value: 30, episode: 'ep-guard' },
						{ subject: 'alice', field: 'region', value: 'west', episode: 'ep-guard' },
					],
				}),
			'MISSING',
		)
		expect(emitted).toEqual([])
		expect(await memory.episodes.episode('ep-guard')).toBeUndefined()
		expect(await memory.episodes.episodes()).toEqual([])
		expect(await memory.artifacts.artifacts()).toEqual([])
		expect((await memory.claims.claims({ subject: 'alice' })).map((claim) => claim.id)).toEqual([
			seen.id,
		])
		expect((await memory.claims.claim(seen.id))?.status).toBe('held')
		expect((await memory.claims.claim(seen.id))?.value).toBe(29)
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({
			age: 29,
		})
		await memory.destroy()
	})

	it('refuses non-empty constructor snapshot hydration cleanly and clones inputs synchronously before queuing', async () => {
		const fixture = createMemoryDeepSnapshotFixture()
		const sharedDriver = createInMemoryDriver()
		const first = createMemory({ driver: sharedDriver, snapshot: fixture })
		expect((await first.recall({ subjects: ['alice'] })).claims).toHaveLength(1)
		await first.destroy()

		const secondSnapshot: typeof fixture = {
			...fixture,
			claims: [
				{
					id: 'claim-other',
					subject: 'bob',
					field: 'role',
					value: 'guest',
					confidence: 1,
					status: 'held',
					time: 300,
				},
			],
			supports: [],
		}
		const blocked = createMemory({ driver: sharedDriver, snapshot: secondSnapshot })
		await expectMemoryErrorCode(() => blocked.recall({ subjects: ['alice'] }), 'SNAPSHOT')
		await blocked.clear()
		expect((await blocked.recall({ subjects: ['alice'] })).claims).toEqual([])

		const mutableField = ['profile', 'meta']
		const mutableValue = { note: 'initial' }
		const pendingClaim = blocked.claims.add({
			subject: 'alice',
			field: mutableField,
			value: mutableValue,
		})
		mutableField.push('mutated')
		mutableValue.note = 'mutated'
		const committedClaim = await pendingClaim
		expect(committedClaim.field).toEqual(['profile', 'meta'])
		expect(committedClaim.value).toEqual({ note: 'initial' })
		await blocked.destroy()
	})

	it('emits watermarks sorted by category then name and keeps a pair whose artifacts were all removed', async () => {
		const memory = createMemory()
		await memory.artifacts.add({ category: 'b', name: 'z', hash: 'h1', payload: {} })
		await memory.artifacts.add({ category: 'a', name: 'y', hash: 'h1', payload: {} })
		await memory.artifacts.add({ category: 'a', name: 'x', hash: 'h1', payload: {} })
		await memory.artifacts.add({ category: 'a', name: 'x', hash: 'h2', payload: {} })
		await memory.artifacts.remove({ category: 'a', name: 'y' })
		const snapshot = await memory.snapshot()
		expect(snapshot.watermarks).toEqual([
			{ category: 'a', name: 'x', version: 2 },
			{ category: 'a', name: 'y', version: 1 },
			{ category: 'b', name: 'z', version: 1 },
		])
		expect(snapshot.artifacts.map((entry) => entry.id)).toEqual([
			'["a","x",1]',
			'["a","x",2]',
			'["b","z",1]',
		])
		expect(isMemorySnapshot(snapshot)).toBe(true)
		expect(snapshot.watermarks.every((entry) => !('id' in entry))).toBe(true)

		const restored = createMemory()
		await restored.restore(snapshot)
		expect(await restored.snapshot()).toEqual(snapshot)
		const next = await restored.artifacts.add({ category: 'a', name: 'y', hash: 'h9', payload: {} })
		expect(next.version).toBe(2)
		await memory.destroy()
		await restored.destroy()
	})

	it('matches a fresh store snapshot after clear and restarts versions at one', async () => {
		const fresh = createMemory()
		const freshSnapshot = await fresh.snapshot()
		const memory = createMemory({ snapshot: createMemoryDeepSnapshotFixture() })
		await memory.artifacts.add({ category: 'recipe', name: 'auto', hash: 'h3', payload: { n: 3 } })
		await memory.artifacts.remove({ category: 'recipe', name: 'auto' })
		expect((await memory.snapshot()).watermarks).toEqual([
			{ category: 'recipe', name: 'auto', version: 3 },
		])
		await memory.clear()
		expect(await memory.snapshot()).toEqual(freshSnapshot)
		const restarted = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			payload: {},
		})
		expect(restarted.version).toBe(1)
		await fresh.destroy()
		await memory.destroy()
	})

	it('replaces watermarks on restore so an older snapshot can issue earlier version numbers again', async () => {
		const memory = createMemory()
		await memory.artifacts.add({ category: 'recipe', name: 'auto', hash: 'h1', payload: { n: 1 } })
		const older = await memory.snapshot()
		await memory.artifacts.add({ category: 'recipe', name: 'auto', hash: 'h2', payload: { n: 2 } })
		await memory.restore(older)
		expect((await memory.snapshot()).watermarks).toEqual(older.watermarks)
		const reissued = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h2',
			payload: { n: 2 },
		})
		expect(reissued.version).toBe(2)
		await memory.destroy()
	})

	it('searches claims, edges, episodes, and artifacts with BM25F, lexical gate, vectorizer, abort hygiene, and sketch persistence', async () => {
		const sharedDriver = createInMemoryDriver()
		const memory = createMemory({ driver: sharedDriver })
		try {
			await memory.episodes.add({
				session: 'ops-1',
				category: 'telemetry',
				payload: { note: 'coolant pump inspected' },
			})
			await memory.claims.add({
				subject: 'valve-17',
				field: 'pressure',
				value: '84 kPa nominal',
			})
			await memory.claims.add({
				subject: 'valve-17',
				field: 'temperature',
				value: '31 C nominal',
			})
			await memory.edges.add({
				source: 'valve-17',
				label: 'feeds',
				target: 'manifold-2',
			})
			await memory.artifacts.add({
				category: 'manual',
				name: 'valve-guide',
				hash: 'h-vg',
				payload: { text: 'calibrate relief spring' },
			})

			const exact = await memory.search({ text: 'valve-17 pressure', limit: 5 })
			expect(exact.matches[0]?.target).toBe('claim')
			expect(exact.matches[0]?.subject).toBe('valve-17')
			expect(exact.matches[0]?.coverage).toBeGreaterThan(0)
			assertMemoryDeeplyFrozen(exact)

			const typo = await memory.search({ text: 'valve-17 pressre', limit: 5 })
			expect(typo.matches[0]?.target).toBe('claim')
			expect(typo.matches[0]?.subject).toBe('valve-17')

			const fielded = await memory.search({ text: 'pressure', zones: ['field'] })
			expect(fielded.matches.length).toBeGreaterThan(0)
			expect(fielded.matches.every((hit) => hit.target === 'claim')).toBe(true)

			const miss = await memory.search({ text: 'xyzzyunmatchedtoken' })
			expect(miss.matches).toEqual([])
			expect(miss.coverage).toBe(0)

			const stopwordOnly = await memory.search({ text: 'the and of' })
			expect(stopwordOnly.matches).toEqual([])

			const sig = createSignal()
			const withSignal = await memory.search({ text: 'manifold-2', signal: sig.signal })
			expect(withSignal.matches[0]?.target).toBe('edge')
			expect(sig.count).toBe(0)

			const aborted = createSignal()
			aborted.controller.abort('stop')
			await expectMemoryErrorCode(
				() => memory.search({ text: 'valve-17', signal: aborted.signal }),
				'ABORT',
			)
			expect(aborted.count).toBe(0)

			const persistedRows: unknown[] = []
			for await (const row of sharedDriver.scan('sketches')) {
				persistedRows.push(row)
			}
			expect(persistedRows.length).toBe(5)

			await memory.forget('valve-17')
			const afterForget = await memory.search({ text: 'valve-17 pressure' })
			expect(afterForget.matches.every((hit) => hit.subject !== 'valve-17')).toBe(true)

			const snap = await memory.snapshot()
			await memory.restore(snap)
			const afterRestore = await memory.search({ text: 'relief spring' })
			expect(afterRestore.matches[0]?.target).toBe('artifact')
		} finally {
			await memory.destroy()
		}

		const customMem = createMemory({
			vectorizer: {
				dimension: 8,
				encode: (text) => {
					const out = new Int8Array(8)
					out[0] = text.includes('pressure') ? 120 : 10
					return out
				},
			},
		})
		try {
			await customMem.claims.add({ subject: 'bay-a', field: 'pressure', value: 42 })
			const hit = await customMem.search({ text: 'bay-a pressure' })
			expect(hit.matches[0]?.subject).toBe('bay-a')
		} finally {
			await customMem.destroy()
		}

		const badVecMem = createMemory({
			vectorizer: {
				dimension: 8,
				encode: () => new Int8Array(4),
			},
		})
		try {
			await badVecMem.claims.add({ subject: 'bay-b', field: 'flow', value: 7 })
			await expectMemoryErrorCode(() => badVecMem.search({ text: 'bay-b' }), 'VALUE')
		} finally {
			await badVecMem.destroy()
		}
	})

	it(
		'clears the A1 500-query / 10,000-claim Tier-0 hybrid search kill gate with paired bootstrap CI',
		{ timeout: 30_000 },
		async () => {
			const report = await runMemorySearchBenchmark()
			console.log('[A1-BENCH]', JSON.stringify(report))
			expect(report.exactPct).toBeGreaterThanOrEqual(98)
			expect(report.typoPct).toBeGreaterThanOrEqual(90)
			expect(report.numericPct).toBeGreaterThanOrEqual(98)
			expect(report.distractorFP).toBe(0)
			expect(report.p99Ms).toBeLessThanOrEqual(5)
			expect(report.bytesPerClaim).toBeLessThanOrEqual(350)
			expect(report.bootstrapCI95[0]).toBeGreaterThan(0)
			expect(computeSearchCoverage(['alpha', 'beta'], new Set(['alpha']))).toBe(0.5)
		},
	)

	it('retrieves pure synonym hits via coverage-gated StaticVectorizer and blocks distractors', async () => {
		const bytes = buildStaticVectorizerBytes(
			[
				{ word: 'velocity', weight: 1, vector: [127, 0, 0, 0, 0, 0, 0, 0] },
				{ word: 'speed', weight: 1, vector: [127, 0, 0, 0, 0, 0, 0, 0] },
				{ word: 'orchard', weight: 1, vector: [0, 127, 0, 0, 0, 0, 0, 0] },
			],
			8,
		)
		const vectorizer = createStaticVectorizer(bytes)
		const memory = createMemory({ vectorizer })
		try {
			await memory.claims.add({ subject: 'bay-1', field: 'velocity', value: 'fast flow' })
			await memory.claims.add({ subject: 'bay-2', field: 'apple', value: 'fresh crop' })
			const synonymHit = await memory.search({ text: 'speed' })
			expect(synonymHit.matches[0]?.subject).toBe('bay-1')
			expect(synonymHit.matches[0]?.score).toBeCloseTo(0.5, 5)
			expect(synonymHit.coverage).toBe(0)

			const oovTypo = await memory.search({ text: 'velocty' })
			expect(oovTypo.matches).toEqual([])
			const distractor = await memory.search({ text: 'orchard' })
			expect(distractor.matches).toEqual([])
			const unknown = await memory.search({ text: 'quasartoken' })
			expect(unknown.matches).toEqual([])
		} finally {
			await memory.destroy()
		}
	})

	it('gates low-coverage typo queries to pure BM25F and clamps non-finite coverage()', async () => {
		const lowCovMem = createMemory({
			vectorizer: {
				dimension: 4,
				encode: (text) => new Int8Array(text.includes('high') ? [127, 0, 0, 0] : [0, 127, 0, 0]),
				coverage: () => 0.4,
			},
		})
		try {
			await lowCovMem.claims.add({ subject: 'bay-1', field: 'pressure', value: 'high' })
			await lowCovMem.claims.add({ subject: 'bay-2', field: 'pressure', value: 'low' })
			const hit = await lowCovMem.search({ text: 'bay-1 pressure' })
			expect(hit.matches[0]?.subject).toBe('bay-1')
			expect(hit.matches[0]?.score).toBeCloseTo(1, 5)
			const zeroLex = await lowCovMem.search({ text: 'unrelated' })
			expect(zeroLex.matches).toEqual([])
		} finally {
			await lowCovMem.destroy()
		}

		const nanCovMem = createMemory({
			vectorizer: {
				dimension: 4,
				encode: (text) => new Int8Array(text.includes('ok') ? [127, 0, 0, 0] : [0, 127, 0, 0]),
				coverage: () => Number.NaN,
			},
		})
		try {
			await nanCovMem.claims.add({ subject: 'bay-3', field: 'flow', value: 'ok' })
			expect((await nanCovMem.search({ text: 'nomatch' })).matches).toEqual([])
			const lex = await nanCovMem.search({ text: 'bay-3 flow' })
			expect(lex.matches[0]?.score).toBeCloseTo(1, 5)
		} finally {
			await nanCovMem.destroy()
		}

		const plainMem = createMemory({
			vectorizer: {
				dimension: 4,
				encode: (text) => new Int8Array(text.includes('temp') ? [127, 0, 0, 0] : [0, 127, 0, 0]),
			},
		})
		try {
			await plainMem.claims.add({ subject: 'bay-4', field: 'temp', value: 'warm' })
			const plainHit = await plainMem.search({ text: 'bay-4' })
			expect(plainHit.matches[0]?.score).toBeCloseTo(1 - MEMORY_SEARCH_ALPHA, 5)
			expect((await plainMem.search({ text: 'absentword' })).matches).toEqual([])
		} finally {
			await plainMem.destroy()
		}
	})

	it('matches prior inline cosine and tie-break ordering bit-for-bit under Object.is', () => {
		const cases: ReadonlyArray<{
			readonly name: string
			readonly left: Int8Array
			readonly right: Int8Array
		}> = [
			{
				name: 'positive',
				left: new Int8Array([127, -63, 18, 0, 44, -127, 7, 91, 3]),
				right: new Int8Array([120, -50, 22, 5, 40, -100, 11, 88, 2]),
			},
			{
				name: 'negative-clamped',
				left: new Int8Array([127, 64, -32, 16]),
				right: new Int8Array([-127, -64, 32, -16]),
			},
			{
				name: 'zero-left',
				left: new Int8Array([0, 0, 0, 0]),
				right: new Int8Array([12, -34, 56, -78]),
			},
			{
				name: 'zero-right',
				left: new Int8Array([12, -34, 56, -78]),
				right: new Int8Array([0, 0, 0, 0]),
			},
			{
				name: 'orthogonal-minus-zero',
				left: new Int8Array([127, 0, 0, 0]),
				right: new Int8Array([0, -127, 0, 0]),
			},
		]
		for (const sample of cases) {
			const dim = sample.left.length
			const slab = new Int8Array(dim * 2)
			slab.set(sample.right, dim)
			const acc = { queryNormSq: 0, dot: 0, rightNormSq: 0 }
			for (let k = 0; k < dim; k += 1) {
				const a = sample.left[k] ?? 0
				const b = slab[dim + k] ?? 0
				acc.queryNormSq += a * a
				acc.dot += a * b
				acc.rightNormSq += b * b
			}
			const oldCosine =
				acc.queryNormSq === 0 || acc.rightNormSq === 0
					? 0
					: Math.max(0, acc.dot / (Math.sqrt(acc.queryNormSq) * Math.sqrt(acc.rightNormSq)))
			const newQueryNorm = computeVectorNorm(sample.left)
			const newDot = newQueryNorm === 0 ? 0 : computeInt8SlabDot(sample.left, 0, slab, dim, dim)
			const newRightNormSq = newQueryNorm === 0 ? 0 : computeInt8SlabDot(slab, dim, slab, dim, dim)
			const newCosine =
				newQueryNorm === 0 || newRightNormSq === 0
					? 0
					: Math.max(0, newDot / (newQueryNorm * Math.sqrt(newRightNormSq)))
			expect(Object.is(newDot === 0 ? 0 : newDot, newDot)).toBe(true)
			expect(Object.is(newCosine, oldCosine)).toBe(true)
			expect(Object.is(newCosine, 0) || newCosine > 0).toBe(true)
		}
		const matchFixtures = [
			{ id: 'c', score: 0.5, coverage: 0.5 },
			{ id: 'a', score: 0.5, coverage: 1 },
			{ id: 'b', score: 0.5, coverage: 0.5 },
			{ id: 'd', score: 0.9, coverage: 0 },
		]
		const inlineSorted = [...matchFixtures].sort(
			(left, right) =>
				right.score - left.score ||
				right.coverage - left.coverage ||
				comparePrimitives(left.id, right.id),
		)
		const vectorSorted = [...matchFixtures].sort(compareVectorMatches)
		expect(vectorSorted.map((entry) => entry.id)).toEqual(inlineSorted.map((entry) => entry.id))
		expect(vectorSorted.map((entry) => entry.id)).toEqual(['d', 'a', 'b', 'c'])
	})

	it('rejects -128 and oversized dimensions with MemoryError(VALUE) and re-encodes corrupt persisted sketches', async () => {
		const neg128Mem = createMemory({
			vectorizer: {
				dimension: 4,
				encode: () => new Int8Array([-128, 0, 0, 0]),
			},
		})
		try {
			await neg128Mem.claims.add({ subject: 'bay-neg', field: 'pressure', value: 10 })
			await expectMemoryErrorCode(() => neg128Mem.search({ text: 'bay-neg' }), 'VALUE')
		} finally {
			await neg128Mem.destroy()
		}

		const oversizedDim = VECTOR_MAX_INT8_DIMENSION + 1
		const oversizedMem = createMemory({
			vectorizer: {
				dimension: oversizedDim,
				encode: () => new Int8Array(oversizedDim),
			},
		})
		try {
			await oversizedMem.claims.add({ subject: 'bay-big', field: 'pressure', value: 10 })
			await expectMemoryErrorCode(() => oversizedMem.search({ text: 'bay-big' }), 'VALUE')
		} finally {
			await oversizedMem.destroy()
		}

		const sharedDriver = createInMemoryDriver()
		const encodeCalls = { count: 0 }
		const healthyMem = createMemory({
			driver: sharedDriver,
			vectorizer: {
				dimension: 4,
				encode: (text) => {
					encodeCalls.count += 1
					return new Int8Array(text.includes('valve') ? [100, 0, 0, 0] : [0, 100, 0, 0])
				},
			},
		})
		try {
			await healthyMem.claims.add({ subject: 'valve-1', field: 'status', value: 'ok' })
			const initial = await healthyMem.search({ text: 'valve-1' })
			expect(initial.matches[0]?.subject).toBe('valve-1')
			const corruptKeys: string[] = []
			const corruptRows: Array<Record<string, string | number>> = []
			const badBytes = new Int8Array([-128, 0, 0, 0])
			const encodedBad = encodeBase64(
				new Uint8Array(badBytes.buffer, badBytes.byteOffset, badBytes.byteLength),
			)
			for await (const row of sharedDriver.scan('sketches')) {
				const id = row['id']
				const target = row['target']
				const subject = row['subject']
				const field = row['field']
				const value = row['value']
				if (
					typeof id !== 'string' ||
					typeof target !== 'string' ||
					typeof subject !== 'string' ||
					typeof field !== 'string' ||
					typeof value !== 'string'
				) {
					throw new Error('Unexpected sketch row shape while planting -128 corruption')
				}
				corruptKeys.push(id)
				corruptRows.push({
					id,
					target,
					subject,
					field,
					value,
					simhashLo: 0,
					simhashHi: 0,
					vector: encodedBad,
				})
			}
			expect(corruptKeys.length).toBe(1)
			await sharedDriver.write('sketches', corruptKeys, corruptRows)
		} finally {
			await healthyMem.destroy()
		}

		const reloaded = createMemory({
			driver: sharedDriver,
			vectorizer: {
				dimension: 4,
				encode: (text) => {
					encodeCalls.count += 1
					return new Int8Array(text.includes('valve') ? [100, 0, 0, 0] : [0, 100, 0, 0])
				},
			},
		})
		try {
			const callsBefore = encodeCalls.count
			const repaired = await reloaded.search({ text: 'valve-1' })
			expect(repaired.matches[0]?.subject).toBe('valve-1')
			expect(encodeCalls.count).toBeGreaterThan(callsBefore)
			const counts = { remainingNeg128: 0 }
			for await (const row of sharedDriver.scan('sketches')) {
				const vecText = row['vector']
				if (typeof vecText !== 'string') {
					throw new Error('Expected persisted sketch vector string')
				}
				const bytes = decodeBase64(vecText)
				if (bytes === undefined) {
					throw new Error('Expected valid base64 in persisted sketch vector')
				}
				const vec = new Int8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
				counts.remainingNeg128 += vec.some((value) => value < -127) ? 1 : 0
			}
			expect(counts.remainingNeg128).toBe(0)
		} finally {
			await reloaded.destroy()
		}
	})

	it('refuses conflicting embedder and vector options and canonicalizes -0 threshold', async () => {
		const sharedDriver = createInMemoryDriver()
		const fixture = createMemoryTestEmbedder()
		await expectMemoryErrorCode(
			() =>
				createMemory({
					vectorizer: { dimension: 4, encode: () => new Int8Array([1, 0, 0, 0]) },
					embedder: fixture.embedder,
				}),
			'VALUE',
		)
		await expectMemoryErrorCode(() => createMemory({ vector: {} }), 'VALUE')
		await expectMemoryErrorCode(() => createMemory({ vector: { threshold: 0.5 } }), 'VALUE')
		await expectMemoryErrorCode(
			() =>
				createMemory({
					driver: sharedDriver,
					embedder: fixture.embedder,
					vector: { driver: sharedDriver },
				}),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() => createMemory({ embedder: fixture.embedder, vector: { threshold: Number.NaN } }),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				createMemory({
					embedder: fixture.embedder,
					vector: { threshold: Number.POSITIVE_INFINITY },
				}),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() => createMemory({ embedder: fixture.embedder, vector: { threshold: 1.01 } }),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() => createMemory({ embedder: fixture.embedder, vector: { threshold: -1.01 } }),
			'VALUE',
		)

		const zeroThreshold = createMemory({
			embedder: createMemoryTestEmbedder({
				encode: (text) =>
					text.includes('unmatched')
						? new Float32Array([1, 0, 0, 0])
						: text.includes('pump-1')
							? new Float32Array([0, 1, 0, 0])
							: new Float32Array([-0.2, Math.sqrt(0.96), 0, 0]),
			}).embedder,
			vector: { threshold: -0 },
		})
		try {
			await zeroThreshold.claims.add({ subject: 'pump-1', field: 'status', value: 'ok' })
			await zeroThreshold.claims.add({ subject: 'pump-2', field: 'status', value: 'ok' })
			const hit = await zeroThreshold.search({ text: 'unmatched' })
			expect(hit.matches.map((entry) => entry.subject)).toEqual(['pump-1'])
			expect(hit.matches[0]?.score).toBe(computeReciprocalRank([0, 1]))
		} finally {
			await zeroThreshold.destroy()
		}
	})

	it('fuses with fixed-arity RRF, skips sketches, gates zero-lex and coverage, and filters post-RRF floor', async () => {
		const memSpy = createMemoryTableSpyDriver(createInMemoryDriver())
		const fixture = createMemoryTestEmbedder({
			encode: (text) => {
				if (text.includes('zephyr')) return new Float32Array([1, 0, 0, 0])
				if (text.includes('turbine')) return new Float32Array([0.5, Math.sqrt(0.75), 0, 0])
				if (text.includes('boiler')) return new Float32Array([0.4, Math.sqrt(0.84), 0, 0])
				return new Float32Array([0, 1, 0, 0])
			},
		})
		const memory = createMemory({
			driver: memSpy.driver,
			embedder: fixture.embedder,
			vector: { threshold: 0.5 },
		})
		try {
			await memory.claims.add({ subject: 'turbine', field: 'state', value: 'running' })
			await memory.claims.add({ subject: 'boiler', field: 'state', value: 'idle' })

			const zeroLex = await memory.search({ text: 'zephyr' })
			expect(zeroLex.matches.map((entry) => entry.subject)).toEqual(['turbine'])
			expect(zeroLex.matches[0]?.score).toBe(computeReciprocalRank([0, 1]))
			expect(zeroLex.matches[0]?.coverage).toBe(0)

			const fused = await memory.search({ text: 'boiler', zones: ['subject'] })
			expect(fused.matches[0]?.subject).toBe('boiler')
			expect(fused.matches[0]?.score).toBe(computeReciprocalRank([1, 1]))
			expect(fused.matches[1]?.subject).toBe('turbine')
			expect(fused.matches[1]?.score).toBe(computeReciprocalRank([0, 2]))
			expect(fused.matches[0]?.margin).toBe(
				computeReciprocalRank([1, 1]) - computeReciprocalRank([0, 2]),
			)

			const floored = await memory.search({ text: 'boiler', floor: computeReciprocalRank([1, 1]) })
			expect(floored.matches.map((entry) => entry.subject)).toEqual(['boiler'])

			expect(memSpy.ops.filter((entry) => entry.table === 'sketches')).toEqual([])
		} finally {
			await memory.destroy()
		}

		const noThresholdFixture = createMemoryTestEmbedder()
		const noThreshold = createMemory({ embedder: noThresholdFixture.embedder })
		try {
			await noThreshold.claims.add({ subject: 'valve-1', field: 'state', value: 'open' })
			const empty = await noThreshold.search({ text: 'zephyr' })
			expect(empty.matches).toEqual([])
			expect(noThresholdFixture.embedCount()).toBe(0)
		} finally {
			await noThreshold.destroy()
		}

		const lowCovFixture = createMemoryTestEmbedder({ coverage: () => 0.25 })
		const lowCov = createMemory({
			embedder: lowCovFixture.embedder,
			vector: { threshold: 0.1 },
		})
		try {
			await lowCov.claims.add({ subject: 'valve-2', field: 'state', value: 'open' })
			const miss = await lowCov.search({ text: 'zephyr' })
			expect(miss.matches).toEqual([])
			const hit = await lowCov.search({ text: 'valve' })
			expect(hit.matches).toHaveLength(1)
			expect(hit.matches[0]?.score).toBe(computeReciprocalRank([1, 0]))
			expect(lowCovFixture.embedCount()).toBe(0)
		} finally {
			await lowCov.destroy()
		}

		const nanCov = createMemory({
			embedder: createMemoryTestEmbedder({ coverage: () => Number.NaN }).embedder,
			vector: { threshold: 0.1 },
		})
		try {
			await nanCov.claims.add({ subject: 'valve-3', field: 'state', value: 'open' })
			expect((await nanCov.search({ text: 'zephyr' })).matches).toEqual([])
		} finally {
			await nanCov.destroy()
		}

		const throwingCov = createMemory({
			embedder: createMemoryTestEmbedder({
				coverage: () => {
					throw new Error('coverage exploded')
				},
			}).embedder,
		})
		try {
			await throwingCov.claims.add({ subject: 'valve-4', field: 'state', value: 'open' })
			const fault = await expectMemoryErrorCode(
				() => throwingCov.search({ text: 'valve' }),
				'VALUE',
			)
			expect(fault.cause).toBeInstanceOf(Error)
		} finally {
			await throwingCov.destroy()
		}
	})

	it('reuses persisted vectors on reopen, skips corroborate re-embed, and preserves batch progress on abort', async () => {
		const memDriver = createInMemoryDriver()
		const vecDriver = createInMemoryDriver()
		const first = createMemoryTestEmbedder()
		const writer = createMemory({
			driver: memDriver,
			embedder: first.embedder,
			vector: { driver: vecDriver, threshold: 0 },
		})
		try {
			const ep1 = await writer.episodes.add({
				session: 's1',
				category: 'note',
				payload: { text: 'alpha' },
			})
			await writer.claims.add({ subject: 'valve', field: 'pressure', value: 100, episode: ep1.id })
			const initial = await writer.search({ text: 'valve' })
			expect(initial.matches.length).toBeGreaterThan(0)
			const afterInitial = first.embedCount()
			await writer.claims.add({ subject: 'valve', field: 'pressure', value: 100, confidence: 0.9 })
			await writer.search({ text: 'valve' })
			expect(first.embedCount()).toBe(afterInitial + 1)
		} finally {
			await writer.destroy()
		}

		const second = createMemoryTestEmbedder()
		const reopened = createMemory({
			driver: memDriver,
			embedder: second.embedder,
			vector: { driver: vecDriver, threshold: 0 },
		})
		try {
			const hit = await reopened.search({ text: 'valve' })
			expect(hit.matches.length).toBeGreaterThan(0)
			expect(second.embedCount()).toBe(1)
		} finally {
			await reopened.destroy()
		}

		const controller = new AbortController()
		const batchState = { batches: 0 }
		const batchEmbedder = createMemoryTestEmbedder({
			onEmbed: (inputs) => {
				batchState.batches += 1
				if (batchState.batches === 2 && inputs.length === 4) controller.abort('stop-batch-2')
			},
		})
		const batched = createMemory({
			embedder: batchEmbedder.embedder,
			vector: { threshold: 0 },
		})
		try {
			for (let index = 0; index < 20; index += 1) {
				await batched.claims.add({
					subject: `unit-${String(index).padStart(2, '0')}`,
					field: 'state',
					value: 'ok',
				})
			}
			await expectMemoryErrorCode(
				() => batched.search({ text: 'unit', signal: controller.signal }),
				'ABORT',
			)
			expect(batchEmbedder.calls[0]?.length).toBe(16)
			expect(batchEmbedder.calls[1]?.length).toBe(4)
			const resumed = await batched.search({ text: 'unit' })
			expect(resumed.matches.length).toBe(20)
			expect(batchEmbedder.calls[2]?.length).toBe(4)
		} finally {
			await batched.destroy()
		}
	})

	it('removes artifact vectors best-effort without aborting removal and prevents same-tick reset races', async () => {
		const memDriver = createInMemoryDriver()
		const vecDriver = createInMemoryDriver()
		const spy = createMemoryTableSpyDriver(vecDriver)
		const first = createMemoryTestEmbedder()
		const writer = createMemory({
			driver: memDriver,
			embedder: first.embedder,
			vector: { driver: spy.driver, threshold: 0 },
		})
		try {
			const art = await writer.artifacts.add({
				category: 'doc',
				name: 'spec',
				hash: 'h1',
				payload: { secret: 'token-123' },
			})
			await writer.search({ text: 'token' })
			const removed = await writer.artifacts.remove({ category: 'doc', name: 'spec' })
			expect(removed).toBe(true)
			expect(
				spy.ops.some(
					(entry) =>
						(entry.op === 'delete' || entry.op === 'batch:delete') &&
						entry.table === 'vector_records',
				),
			).toBe(true)
			const afterRemove = await writer.search({ text: 'token' })
			expect(afterRemove.matches.some((entry) => entry.id === art.id)).toBe(false)
		} finally {
			await writer.destroy()
		}

		const failingVec = createMemoryTableSpyDriver(createInMemoryDriver(), {
			failTable: 'vector_records',
			failOps: ['delete'],
		})
		const resilient = createMemory({
			embedder: createMemoryTestEmbedder().embedder,
			vector: { driver: failingVec.driver, threshold: 0 },
		})
		try {
			const art = await resilient.artifacts.add({
				category: 'doc',
				name: 'ephemeral',
				hash: 'h2',
				payload: { secret: 'bye' },
			})
			await resilient.search({ text: 'ephemeral' })
			const removed = await resilient.artifacts.remove({ category: 'doc', name: 'ephemeral' })
			expect(removed).toBe(true)
			const after = await resilient.search({ text: 'ephemeral' })
			expect(after.matches.some((entry) => entry.id === art.id)).toBe(false)
		} finally {
			await resilient.destroy()
		}

		const lexicalRace = createMemory()
		try {
			await lexicalRace.claims.add({ subject: 'pre-restore', field: 'state', value: 'old' })
			const emptySnap = {
				artifacts: [],
				claims: [],
				edges: [],
				episodes: [],
				supports: [],
				grounds: [],
				watermarks: [],
			}
			await Promise.all([
				lexicalRace.search({ text: 'pre-restore' }),
				lexicalRace.restore(emptySnap),
			])
			const post = await lexicalRace.search({ text: 'pre-restore' })
			expect(post.matches).toEqual([])
		} finally {
			await lexicalRace.destroy()
		}

		const neuralRace = createMemory({
			embedder: createMemoryTestEmbedder().embedder,
			vector: { threshold: 0 },
		})
		try {
			await neuralRace.claims.add({ subject: 'pre-clear', field: 'state', value: 'old' })
			await Promise.all([neuralRace.search({ text: 'pre-clear' }), neuralRace.clear()])
			const post = await neuralRace.search({ text: 'pre-clear' })
			expect(post.matches).toEqual([])
		} finally {
			await neuralRace.destroy()
		}
	})

	it('maps all 8 VectorError codes accurately and keeps destroy non-async and parallel', async () => {
		const codes = [
			['ABORT', 'ABORT'],
			['DESTROYED', 'DESTROYED'],
			['ARGUMENT', 'VALUE'],
			['CONTENT', 'VALUE'],
			['DRIVER', 'VALUE'],
			['EMBED', 'VALUE'],
			['MISMATCH', 'VALUE'],
			['RERANK', 'VALUE'],
		] as const
		for (const [vectorCode, expectedCode] of codes) {
			const fault = buildMemoryVectorErrorFixture(vectorCode)
			const memory = createMemory({
				embedder: createMemoryTestEmbedder({ failWith: () => fault }).embedder,
				vector: { threshold: 0 },
			})
			try {
				await memory.claims.add({ subject: 'valve', field: 'state', value: 'ok' })
				const caught = await expectMemoryErrorCode(
					() => memory.search({ text: 'valve' }),
					expectedCode,
				)
				expect(caught.context?.['vectorCode']).toBe(vectorCode)
				expect(isVectorError(caught.cause)).toBe(true)
			} finally {
				await memory.destroy()
			}
		}

		const vecDriver = createInMemoryDriver()
		const modelA = createMemory({
			embedder: createMemoryTestEmbedder({ id: 'model-a' }).embedder,
			vector: { driver: vecDriver, threshold: 0 },
		})
		try {
			await modelA.claims.add({ subject: 'valve', field: 'state', value: 'ok' })
			await modelA.search({ text: 'valve' })
		} finally {
			await modelA.destroy()
		}

		const modelB = createMemory({
			embedder: createMemoryTestEmbedder({ id: 'model-b' }).embedder,
			vector: { driver: vecDriver, threshold: 0 },
		})
		try {
			await modelB.claims.add({ subject: 'valve', field: 'state', value: 'ok' })
			const mismatch = await expectMemoryErrorCode(() => modelB.search({ text: 'valve' }), 'VALUE')
			expect(mismatch.context?.['vectorCode']).toBe('MISMATCH')
		} finally {
			await modelB.destroy()
		}

		const order: string[] = []
		const storeCloseGate = Promise.withResolvers<void>()
		const plainStoreDriver = new Proxy(createInMemoryDriver(), {
			get(target, property) {
				if (property === 'close') {
					return async () => {
						order.push('store-close-start')
						await storeCloseGate.promise
						order.push('store-close-end')
						return target.close()
					}
				}
				const value = Reflect.get(target, property, target)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		const abortState = { abortedDuringDestroy: false }
		const parallel = createMemory({
			driver: plainStoreDriver,
			embedder: createMemoryTestEmbedder({
				onEmbed: (_inputs, signal) => {
					if (signal?.aborted) abortState.abortedDuringDestroy = true
				},
			}).embedder,
			vector: { threshold: 0 },
		})
		await parallel.claims.add({ subject: 'valve', field: 'state', value: 'ok' })
		await parallel.search({ text: 'valve' })
		const destroying = parallel.destroy()
		await Promise.resolve()
		storeCloseGate.resolve()
		await destroying
		expect(order).toEqual(['store-close-start', 'store-close-end'])
		expect(abortState.abortedDuringDestroy).toBe(false)

		const plainMemory = createMemory()
		const firstDestroy = plainMemory.destroy()
		const secondDestroy = plainMemory.destroy()
		expect(secondDestroy).toBe(firstDestroy)
		await firstDestroy
	})
})

describe('Memory.recall multi-hop BFS', () => {
	it('expands outgoing held edges deterministically across hops, terminates cycles, and excludes retracted bridges', async () => {
		const forward = createMemory()
		const reverse = createMemory()
		const edges: ReadonlyArray<readonly [string, string, string]> = [
			['person:alice', 'owns', 'service:billing'],
			['service:billing', 'dependsOn', 'db:ledger'],
			['db:ledger', 'hostedIn', 'region:us-east-1'],
			['person:bob', 'owns', 'service:auth'],
			['service:auth', 'dependsOn', 'db:sessions'],
			['db:sessions', 'hostedIn', 'region:eu-west-1'],
			['service:billing', 'calls', 'service:auth'],
			['service:auth', 'calls', 'service:billing'],
		]
		for (const [source, label, target] of edges) {
			await forward.edges.add({ source, label, target })
		}
		for (const [source, label, target] of [...edges].reverse()) {
			await reverse.edges.add({ source, label, target })
		}
		const deadForward = await forward.edges.add({
			source: 'person:alice',
			label: 'owns',
			target: 'service:legacy',
		})
		await forward.edges.add({ source: 'service:legacy', label: 'dependsOn', target: 'db:legacy' })
		await forward.edges.retract(deadForward.id)
		await forward.claims.add({ subject: 'region:us-east-1', field: 'compliance', value: 'fedramp' })
		await forward.claims.add({ subject: 'db:ledger', field: 'engine', value: 'postgres-16' })
		await forward.claims.add({ subject: 'db:legacy', field: 'engine', value: 'mysql-5' })
		await reverse.claims.add({ subject: 'region:us-east-1', field: 'compliance', value: 'fedramp' })
		await reverse.claims.add({ subject: 'db:ledger', field: 'engine', value: 'postgres-16' })

		const hop0 = await forward.recall({ subjects: ['person:alice'], hops: 0 })
		expect(hop0.subjects).toEqual(['person:alice'])
		expect(hop0.claims).toEqual([])
		expect(hop0.truncated).toBe(false)

		const hop1 = await forward.recall({ subjects: ['person:alice'], hops: 1 })
		expect(hop1.subjects).toEqual(['person:alice', 'service:billing'])
		expect(hop1.claims).toEqual([])
		expect(hop1.truncated).toBe(false)

		const hop2 = await forward.recall({ subjects: ['person:alice'], hops: 2 })
		expect(hop2.subjects).toEqual(['person:alice', 'service:billing', 'db:ledger', 'service:auth'])
		expect(
			hop2.claims.map((claim) => `${claim.subject}.${claim.field}=${String(claim.value)}`),
		).toEqual(['db:ledger.engine=postgres-16'])
		expect(hop2.truncated).toBe(false)

		const hop3 = await forward.recall({ subjects: ['person:alice'], hops: 3 })
		expect(hop3.subjects).toEqual([
			'person:alice',
			'service:billing',
			'db:ledger',
			'service:auth',
			'db:sessions',
			'region:us-east-1',
		])
		expect(
			hop3.claims.map((claim) => `${claim.subject}.${claim.field}=${String(claim.value)}`),
		).toEqual(['db:ledger.engine=postgres-16', 'region:us-east-1.compliance=fedramp'])
		expect(hop3.subjects).not.toContain('service:legacy')
		expect(hop3.subjects).not.toContain('db:legacy')
		expect(hop3.truncated).toBe(false)

		const hop3Reverse = await reverse.recall({ subjects: ['person:alice'], hops: 3 })
		expect(hop3Reverse.subjects).toEqual(hop3.subjects)
		expect(hop3Reverse.claims.map((claim) => claim.value)).toEqual(
			hop3.claims.map((claim) => claim.value),
		)

		await forward.destroy()
		await reverse.destroy()
	})

	it('sets truncated only when the subject cap drops an unvisited target, marks partial on out-edge overflow, validates hops, and honors abort', async () => {
		const memory = createMemory()
		await memory.edges.add({ source: 's1', label: 'to', target: 's2' })
		const exactCap = await memory.recall({ subjects: ['s1'], limit: 2, hops: 2 })
		expect(exactCap.subjects).toEqual(['s1', 's2'])
		expect(exactCap.truncated).toBe(false)

		const zeroBudgetDrop = await memory.recall({ subjects: ['s1'], limit: 1, hops: 1 })
		expect(zeroBudgetDrop.subjects).toEqual(['s1'])
		expect(zeroBudgetDrop.truncated).toBe(true)

		await memory.edges.add({ source: 's1', label: 'to', target: 's3' })
		await memory.edges.add({ source: 's1', label: 'to', target: 's4' })
		const edgeOverflow = await memory.recall({ subjects: ['s1'], limit: 2, hops: 1 })
		expect(edgeOverflow.partial).toContain('s1')
		expect(edgeOverflow.truncated).toBe(true)

		for (const bad of [-1, 1.5, 9, -0, Number.NaN, '2']) {
			await expectMemoryErrorCode(
				() => Reflect.apply(memory.recall, memory, [{ subjects: ['s1'], hops: bad }]),
				'VALUE',
			)
		}
		const controller = createSignal()
		controller.controller.abort('stop')
		await expectMemoryErrorCode(
			() => memory.recall({ subjects: ['s1'], hops: 2, signal: controller.signal }),
			'ABORT',
		)
		await memory.destroy()
	})

	it('keeps multi-hop recall atomic relative to a queued edge retraction inside one Memory instance', async () => {
		const memory = createMemory()
		const first = await memory.edges.add({ source: 'a', label: 'go', target: 'b' })
		await memory.edges.add({ source: 'b', label: 'go', target: 'c' })
		await memory.claims.add({ subject: 'c', field: 'state', value: 'reached' })

		const [atomicRecall] = await Promise.all([
			memory.recall({ subjects: ['a'], hops: 2 }),
			memory.edges.retract(first.id),
		])
		expect(atomicRecall.subjects).toEqual(['a', 'b', 'c'])
		expect(atomicRecall.claims.map((claim) => claim.value)).toEqual(['reached'])

		const afterRetract = await memory.recall({ subjects: ['a'], hops: 2 })
		expect(afterRetract.subjects).toEqual(['a'])
		expect(afterRetract.claims).toEqual([])
		await memory.destroy()
	})
})
