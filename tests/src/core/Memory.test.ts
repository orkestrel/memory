import { createMemory, recallToSubject } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	assertMemoryDeeplyFrozen,
	createMemoryDeepSnapshotFixture,
	expectMemoryErrorCode,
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
		expect(emptyRecall).toEqual({ subjects: [], claims: [], edges: [], truncated: false })
		assertMemoryDeeplyFrozen(emptyRecall)
		await memory.destroy()
	})

	it('marks truncated when held claims or incident edges exceed query limit', async () => {
		const memory = createMemory()
		await memory.claims.add({ subject: 'alice', field: 'a', value: 1 })
		await memory.claims.add({ subject: 'alice', field: 'b', value: 2 })
		await memory.claims.add({ subject: 'alice', field: 'c', value: 3 })
		const capped = await memory.recall({ subjects: ['alice'], limit: 2 })
		expect(capped.claims).toHaveLength(2)
		expect(capped.truncated).toBe(true)
		await memory.destroy()
	})

	it('forgets all held claims and incident edges for a subject while keeping history, episodes, and artifacts', async () => {
		const retractedClaims: string[] = []
		const retractedEdges: string[] = []
		const memory = createMemory({
			snapshot: createMemoryDeepSnapshotFixture(),
			claims: { on: { retract: (id) => retractedClaims.push(id) } },
			edges: { on: { retract: (id) => retractedEdges.push(id) } },
		})
		await memory.forget('alice')
		expect(retractedClaims).toEqual(['claim-2'])
		expect(retractedEdges).toEqual(['["alice","knows","bob"]'])
		expect(await memory.recall({ subjects: ['alice'] })).toEqual({
			subjects: ['alice'],
			claims: [],
			edges: [],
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
					},
				]),
			'SNAPSHOT',
		)
		expect((await memory.recall({ subjects: ['alice'] })).claims).toHaveLength(1)

		const proxiedSeeded = createMemory({ snapshot: new Proxy(fixture, {}) })
		expect((await proxiedSeeded.recall({ subjects: ['alice'] })).claims).toHaveLength(1)
		await proxiedSeeded.destroy()

		await memory.claims.add({
			subject: 'alice',
			field: 'profile',
			value: { name: 'Alice' },
		})
		await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'age'],
			value: 30,
		})
		const nestedRecall = await memory.recall({ subjects: ['alice'] })
		expect(recallToSubject(nestedRecall, 'alice')).toEqual({
			age: 30,
			profile: { name: 'Alice', age: 30 },
		})

		await memory.destroy()
		await memory.destroy()
		await expectMemoryErrorCode(() => memory.recall({ subjects: ['alice'] }), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.forget('alice'), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.snapshot(), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.restore(fixture), 'DESTROYED')
		await expectMemoryErrorCode(() => memory.clear(), 'DESTROYED')
	})
})
