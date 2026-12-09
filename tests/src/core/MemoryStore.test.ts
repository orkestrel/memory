import { createInMemoryDriver, DatabaseError } from '@orkestrel/database'
import { createMemory } from '@src/core'
import { MemoryStore } from '../../../src/core/MemoryStore.js'
import { describe, expect, it } from 'vitest'
import {
	createMemoryDeepSnapshotFixture,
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
		expect(store.skip(undefined)).toBe(0)
		expect(store.skip(10)).toBe(10)
		await expectMemoryErrorCode(() => store.bound(0), 'LIMIT')
		await expectMemoryErrorCode(() => store.bound(501), 'LIMIT')
		await expectMemoryErrorCode(() => store.skip(-1), 'LIMIT')
		await expectMemoryErrorCode(() => store.skip(1e20), 'LIMIT')
		expect(store.skip(Number.MAX_SAFE_INTEGER)).toBe(Number.MAX_SAFE_INTEGER)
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
})
