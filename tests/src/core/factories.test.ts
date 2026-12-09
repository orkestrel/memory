import { createMemory, Memory } from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryDeepSnapshotFixture, expectMemoryErrorCode } from '../../setup.js'

describe('memory factories', () => {
	it('constructs a working Memory instance with lazy snapshot and limit defaults', async () => {
		const snapshot = createMemoryDeepSnapshotFixture()
		const memory = createMemory({ snapshot, limit: 10 })
		expect(memory).toBeInstanceOf(Memory)
		const recall = await memory.recall({ subjects: ['alice'] })
		expect(recall.claims.map((entry) => entry.id)).toEqual(['claim-2'])
		expect(recall.edges.map((entry) => entry.id)).toEqual(['["alice","knows","bob"]'])
		await memory.destroy()
	})

	it('rejects invalid constructor options with machine-readable LIMIT and SNAPSHOT codes', async () => {
		const lowLimit = await expectMemoryErrorCode(() => createMemory({ limit: 0 }), 'LIMIT')
		const highLimit = await expectMemoryErrorCode(() => createMemory({ limit: 501 }), 'LIMIT')
		const badSnapshot = await expectMemoryErrorCode(
			() => Reflect.construct(Memory, [{ snapshot: { broken: true } }]),
			'SNAPSHOT',
		)
		expect([lowLimit.code, highLimit.code, badSnapshot.code]).toEqual([
			'LIMIT',
			'LIMIT',
			'SNAPSHOT',
		])
	})
})
