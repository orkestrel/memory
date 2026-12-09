import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	assertMemoryDeeplyFrozen,
	countMemoryDataCalls,
	createMemoryDeepSnapshotFixture,
	createMemoryThrowingProxy,
	expectMemoryErrorCode,
	MEMORY_INTERNAL_CLASSES,
	MEMORY_PUBLIC_EXPORTS,
	runMemoryDriverParityScenario,
} from './setup.js'
import { createInMemoryDriver } from '@orkestrel/database'

describe('base test setup helpers', () => {
	it('captures expected MemoryError codes across synchronous and asynchronous rejections', async () => {
		const error = await expectMemoryErrorCode(async () => {
			const memory = createMemory()
			await memory.destroy()
			await memory.clear()
		}, 'DESTROYED')
		expect(error.code).toBe('DESTROYED')
	})

	it('constructs deep snapshot fixtures, throwing proxies, and deep freeze checks', async () => {
		const snapshot = createMemoryDeepSnapshotFixture()
		expect(snapshot.artifacts).toHaveLength(2)
		expect(snapshot.claims).toHaveLength(3)
		expect(countMemoryDataCalls([{ member: 'plan', keys: 0, rows: 0, scoped: false }])).toBe(0)
		expect(countMemoryDataCalls([{ member: 'records', keys: 1, rows: 1, scoped: false }])).toBe(1)
		const sample = Object.freeze({ nested: Object.freeze([1, 2]) })
		expect(assertMemoryDeeplyFrozen(sample)).toBe(true)
		expect(() => Reflect.get(Object(createMemoryThrowingProxy()), 'a')).toThrow(
			'hostile getter trap',
		)
		expect(MEMORY_PUBLIC_EXPORTS.length).toBeGreaterThan(20)
		expect(MEMORY_INTERNAL_CLASSES).toHaveLength(5)
		expect(await runMemoryDriverParityScenario(() => createInMemoryDriver())).toBe(true)
	})
})
