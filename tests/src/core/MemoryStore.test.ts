import type { DriverInterface, StorageOperation } from '@orkestrel/database'
import type { MemoryInterface } from '@src/core'
import { createDatabase, createInMemoryDriver, DatabaseError } from '@orkestrel/database'
import { createMemory, MEMORY_INDEXES, MEMORY_TABLES, MemoryStore } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	createMemoryDeepSnapshotFixture,
	createMemoryFailingInsertDriver,
	createMemoryHookedDriver,
	createMemoryTestEmbedder,
	expectMemoryErrorCode,
	runMemoryReentrantEmitterCheck,
	runMemoryRollbackCheck,
} from '../../setup.js'

describe('memory store coordinator', () => {
	it('serializes concurrent operations in FIFO order over the single transaction slot', async () => {
		const store = new MemoryStore({ driver: createInMemoryDriver() })
		const order: string[] = []
		await Promise.all([
			store.execute(async () => {
				order.push('first-start')
				await Promise.resolve()
				order.push('first-end')
			}),
			store.execute(async () => {
				order.push('second-start')
				order.push('second-end')
			}),
		])
		expect(order).toEqual(['first-start', 'first-end', 'second-start', 'second-end'])
		await store.destroy(() => undefined)
	})

	it('isolates re-entrant emitters and rolls back failing transactions cleanly', async () => {
		expect(await runMemoryReentrantEmitterCheck()).toBe(true)
		expect(await runMemoryRollbackCheck()).toBe(true)
	})

	it('translates database ABORTED errors and validates bounds and offsets', async () => {
		const store = new MemoryStore()
		expect(store.bound(undefined)).toBe(50)
		expect(store.bound(25)).toBe(25)
		expect(store.offset(undefined)).toBe(0)
		expect(store.offset(10)).toBe(10)
		await expectMemoryErrorCode(() => store.bound(0), 'LIMIT')
		await expectMemoryErrorCode(() => store.bound(501), 'LIMIT')
		await expectMemoryErrorCode(() => store.offset(-1), 'LIMIT')
		await expectMemoryErrorCode(() => store.offset(1e20), 'LIMIT')
		expect(store.offset(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER)
		await expectMemoryErrorCode(
			() =>
				store.execute(async () => {
					throw new DatabaseError('ABORTED', 'signal fired')
				}),
			'ABORT',
		)
		const controller = new AbortController()
		controller.abort('stop')
		await expectMemoryErrorCode(
			() => store.execute(async () => undefined, { signal: controller.signal }),
			'ABORT',
		)
		const deferred: string[] = []
		const seeded = createMemory({
			snapshot: createMemoryDeepSnapshotFixture(),
			claims: {
				on: {
					add: (id) => deferred.push(id),
				},
			},
		})
		await expectMemoryErrorCode(
			() =>
				seeded.claims.add(
					{ subject: 'alice', field: 'name', value: 'A' },
					{ signal: controller.signal },
				),
			'ABORT',
		)
		expect(deferred).toEqual([])
		const hydrated = await seeded.recall({ subjects: ['alice'] })
		expect(hydrated.claims[0]?.id).toBe('claim-2')
		await seeded.destroy()
		await store.destroy(() => undefined)
	})

	it('maintains a strictly monotonic clock across bursts and driver reopen, and suppresses emits after destroy', async () => {
		const store = new MemoryStore({ driver: createInMemoryDriver() })
		const stamps = [store.now(), store.now(), store.now(), store.now()]
		expect(stamps[1]).toBeGreaterThan(stamps[0] ?? 0)
		expect(stamps[2]).toBeGreaterThan(stamps[1] ?? 0)
		expect(stamps[3]).toBeGreaterThan(stamps[2] ?? 0)

		const emitted: string[] = []
		await store.transact(async (_tx, defer) => {
			defer(() => emitted.push('should-not-fire'))
			void store.destroy(() => undefined)
		})
		expect(emitted).toEqual([])

		const futureDriver = createInMemoryDriver()
		const futureTime = Date.now() + 1_000_000
		const preDb = createDatabase({
			driver: futureDriver,
			tables: MEMORY_TABLES,
			indexes: MEMORY_INDEXES,
		})
		await preDb.table('claims').add({
			id: 'c-future',
			subject: 'alice',
			field: '["role"]',
			value: 'member',
			confidence: 1,
			status: 'retracted',
			retired: futureTime + 50,
			time: futureTime,
		})
		await preDb.close()

		const reopened = createMemory({ driver: futureDriver })
		const created = await reopened.claims.add({ subject: 'alice', field: 'age', value: 30 })
		expect(created.time).toBeGreaterThan(futureTime + 50)
		await reopened.destroy()

		// Verify clock sync picks up persisted timestamps across artifacts, edges, and episodes too.
		const multiDriver = createInMemoryDriver()
		const multiTime = Date.now() + 2_000_000
		const seedDb = createDatabase({
			driver: multiDriver,
			tables: MEMORY_TABLES,
			indexes: MEMORY_INDEXES,
		})
		await seedDb.table('artifacts').add({
			id: '["recipe","old",1]',
			category: 'recipe',
			name: 'old',
			version: 1,
			hash: 'h1',
			payload: {},
			time: multiTime + 10,
		})
		await seedDb.table('edges').add({
			id: '["alice","knows","bob"]',
			source: 'alice',
			label: 'knows',
			target: 'bob',
			confidence: 1,
			status: 'retracted',
			retired: multiTime + 30,
			time: multiTime + 20,
		})
		await seedDb.table('episodes').add({
			id: 'ep-future',
			session: 's1',
			category: 'turn',
			payload: {},
			time: multiTime + 40,
		})
		await seedDb.close()
		const reopenedMulti = createMemory({ driver: multiDriver })
		const epNext = await reopenedMulti.episodes.add({
			session: 's1',
			category: 'turn',
			payload: {},
		})
		expect(epNext.time).toBeGreaterThan(multiTime + 40)
		await reopenedMulti.destroy()

		// Rollback on restore after empty() must not mark #clockSynced = true prematurely.
		const rollbackTime = Date.now() + 3_000_000
		const inner = createInMemoryDriver()
		const rollbackDb = createDatabase({
			driver: inner,
			tables: MEMORY_TABLES,
			indexes: MEMORY_INDEXES,
		})
		await rollbackDb.table('claims').add({
			id: 'c-future-rb',
			subject: 'alice',
			field: '["role"]',
			value: 'member',
			confidence: 1,
			status: 'held',
			time: rollbackTime,
		})
		await rollbackDb.close()
		const failInsert = { active: true }
		const failingDriver = createMemoryFailingInsertDriver(
			inner,
			'claims',
			() => failInsert.active,
			() => new DatabaseError('DRIVER', 'injected write failure'),
		)
		const rbMemory = createMemory({ driver: failingDriver })
		await expect(rbMemory.restore(createMemoryDeepSnapshotFixture())).rejects.toThrow(
			'injected write failure',
		)
		failInsert.active = false
		const postRollback = await rbMemory.claims.add({ subject: 'bob', field: 'age', value: 25 })
		expect(postRollback.time).toBeGreaterThan(rollbackTime)
		await rbMemory.destroy()

		// Clock overflow past Number.MAX_SAFE_INTEGER refuses with LIMIT instead of losing precision.
		const maxedMemory = createMemory({
			snapshot: {
				...createMemoryDeepSnapshotFixture(),
				artifacts: [
					{
						id: '["recipe","max",1]',
						category: 'recipe',
						name: 'max',
						version: 1,
						hash: 'h1',
						payload: {},
						time: Number.MAX_SAFE_INTEGER,
					},
				],
				watermarks: [{ category: 'recipe', name: 'max', version: 1 }],
			},
		})
		await expectMemoryErrorCode(
			() => maxedMemory.claims.add({ subject: 'alice', field: 'overflow', value: 1 }),
			'LIMIT',
		)
		await maxedMemory.destroy()

		// Direct MemoryStore.transact always syncs clock ahead of persisted maxima, and seed/empty run atomically.
		const directFutureTime = Date.now() + 5_000_000
		const preSeeded = createInMemoryDriver()
		const directSeedDb = createDatabase({
			driver: preSeeded,
			tables: MEMORY_TABLES,
			indexes: MEMORY_INDEXES,
		})
		await directSeedDb.table('claims').add({
			id: 'c-future-direct',
			subject: 'alice',
			field: '["role"]',
			value: 'lead',
			confidence: 1,
			status: 'held',
			time: directFutureTime,
		})
		await directSeedDb.close()
		const directStore = new MemoryStore({ driver: preSeeded })
		const directClaim = await directStore.transact((storage, defer) =>
			directStore.claim(storage, { subject: 'bob', field: 'age', value: 42 }, undefined, defer),
		)
		expect(directClaim.time).toBeGreaterThan(directFutureTime)
		await expectMemoryErrorCode(
			() => directStore.seed(JSON.parse('{"artifacts":"bad"}')),
			'SNAPSHOT',
		)
		await directStore.seed(createMemoryDeepSnapshotFixture())
		expect(
			await directStore.execute(async (db) => (await db.table('claims').records()).length),
		).toBe(3)
		await directStore.empty()
		expect(
			await directStore.execute(async (db) => (await db.table('claims').records()).length),
		).toBe(0)
		await directStore.destroy(() => undefined)
	})

	it('stops flushing remaining deferred events once a listener destroys memory', async () => {
		const seen: string[] = []
		const trigger: { target?: MemoryInterface } = {}
		const memory = createMemory({
			claims: {
				on: {
					retract: (id) => {
						seen.push(`claim:${id}`)
						void trigger.target?.destroy()
					},
				},
			},
			edges: {
				on: {
					retract: (id) => {
						seen.push(`edge:${id}`)
					},
				},
			},
		})
		trigger.target = memory
		await memory.claims.add({ subject: 'alice', field: 'role', value: 'lead' })
		await memory.claims.add({ subject: 'alice', field: 'city', value: 'Boston' })
		await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob' })
		await memory.forget('alice')
		await memory.destroy()
		expect(seen).toHaveLength(1)
	})

	it('rejects with DESTROYED and skips work when destroy fires mid-hydration', async () => {
		const inner = createInMemoryDriver()
		const trigger: { target?: MemoryInterface } = {}
		const driver = createMemoryHookedDriver(inner, {
			insertTable: 'watermarks',
			onInsert: () => {
				void trigger.target?.destroy()
			},
		})
		const memory = createMemory({ driver, snapshot: createMemoryDeepSnapshotFixture() })
		trigger.target = memory
		await expectMemoryErrorCode(
			() => memory.episodes.add({ session: 's-late', category: 'late', payload: {} }),
			'DESTROYED',
		)
		await memory.destroy()
		expect(await inner.keys('episodes')).toHaveLength(1)
	})

	it('rejects with ABORT when the operation signal aborts mid-hydration', async () => {
		const inner = createInMemoryDriver()
		const controller = new AbortController()
		const driver = createMemoryHookedDriver(inner, {
			insertTable: 'watermarks',
			onInsert: () => controller.abort('mid-hydrate'),
		})
		const memory = createMemory({ driver, snapshot: createMemoryDeepSnapshotFixture() })
		const error = await expectMemoryErrorCode(
			() => memory.recall({ subjects: [], signal: controller.signal }),
			'ABORT',
		)
		expect(error.code).toBe('ABORT')
		await memory.destroy()
	})

	it('aborts clear between table clears and rolls back already cleared tables', async () => {
		const inner = createInMemoryDriver()
		const controller = new AbortController()
		const armed = { active: false }
		const driver = createMemoryHookedDriver(inner, {
			clearTable: 'grounds',
			when: () => armed.active,
			onClear: () => controller.abort('mid-clear'),
		})
		const memory = createMemory({ driver })
		await memory.restore(createMemoryDeepSnapshotFixture())
		armed.active = true
		await expectMemoryErrorCode(() => memory.clear({ signal: controller.signal }), 'ABORT')
		armed.active = false
		const preserved = await memory.snapshot()
		expect(preserved.grounds).toHaveLength(1)
		expect(preserved.claims).toHaveLength(3)
		expect(preserved.episodes).toHaveLength(1)
		expect(preserved.watermarks).toHaveLength(1)
		await memory.destroy()
	})

	it('commits restore, clear, and initial snapshot hydration atomically through driver.batch', async () => {
		const inner = createInMemoryDriver()
		const batchSizes: number[] = []
		const batchOps: Array<readonly StorageOperation[]> = []
		const directCalls: string[] = []
		const state = { failBatch: false }
		const baseBatch = inner.batch
		if (baseBatch === undefined) throw new Error('Expected InMemoryDriver to implement batch')
		const spyDriver: DriverInterface = new Proxy(inner, {
			get(target, property) {
				if (property === 'batch') {
					return async (
						operations: readonly StorageOperation[],
						options?: Parameters<NonNullable<DriverInterface['batch']>>[1],
					) => {
						batchSizes.push(operations.length)
						batchOps.push(operations)
						if (state.failBatch) throw new DatabaseError('DRIVER', 'injected batch failure')
						return baseBatch.call(target, operations, options)
					}
				}
				if (property === 'clear' || property === 'insert') {
					const value = Reflect.get(target, property, target)
					if (typeof value === 'function') {
						return (...args: unknown[]) => {
							directCalls.push(String(property))
							return Reflect.apply(value, target, args)
						}
					}
				}
				const value = Reflect.get(target, property, target)
				return typeof value === 'function' ? value.bind(target) : value
			},
		})
		const fixture = createMemoryDeepSnapshotFixture()
		const memory = createMemory({ driver: spyDriver, snapshot: fixture })
		// First read triggers initial snapshot hydration through one atomic batch call.
		expect((await memory.snapshot()).claims).toHaveLength(fixture.claims.length)
		expect(batchSizes).toHaveLength(1)
		expect(batchOps[0]?.slice(0, 8).every((op) => op.operation === 'clear')).toBe(true)
		expect(batchOps[0]?.slice(8).every((op) => op.operation === 'insert')).toBe(true)
		expect(directCalls).toHaveLength(0)

		// restore() uses exactly one batch call with all 7 clears + non-empty inserts.
		await memory.restore(fixture)
		expect(batchSizes).toHaveLength(2)
		expect(directCalls).toHaveLength(0)

		// Rejecting driver.batch leaves stored data intact and rolls back clock/sync state.
		const futureTime = Date.now() + 5_000_000
		const futureFixture = {
			...fixture,
			episodes: fixture.episodes.map((entry) => ({ ...entry, time: futureTime })),
		}
		state.failBatch = true
		await expect(memory.restore(futureFixture)).rejects.toThrow('injected batch failure')
		state.failBatch = false
		expect((await memory.snapshot()).claims).toHaveLength(fixture.claims.length)

		// clear() uses exactly one batch call containing the 7 relational tables plus derived sketches.
		const priorCount = batchSizes.length
		await memory.clear()
		expect(batchSizes).toHaveLength(priorCount + 1)
		expect(batchOps.at(-1)).toHaveLength(8)
		expect(batchOps.at(-1)?.every((op) => op.operation === 'clear')).toBe(true)
		expect(directCalls).toHaveLength(0)
		expect((await memory.snapshot()).claims).toHaveLength(0)
		await memory.destroy()
	})

	it('accepts unused embedder and vector options and rejects malformed shapes with VALUE', async () => {
		const valid = createMemoryTestEmbedder()
		const store = new MemoryStore({
			embedder: valid.embedder,
			vector: { driver: createInMemoryDriver(), threshold: 0.5 },
		})
		expect(store).toBeInstanceOf(MemoryStore)
		await store.destroy(() => undefined)
		await expectMemoryErrorCode(
			() =>
				new MemoryStore({
					vector: { threshold: Number.NaN },
				}),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				new MemoryStore({
					vector: { threshold: 1.5 },
				}),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				new MemoryStore({
					vector: { threshold: -1.5 },
				}),
			'VALUE',
		)
	})
})
