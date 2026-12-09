import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import { expectMemoryErrorCode } from '../../../setup.js'

describe('memory edge manager', () => {
	it('upserts edges idempotently, retracts held edges, reactivates without retired, and links episodes', async () => {
		const events: string[] = []
		const memory = createMemory({
			edges: {
				on: {
					add: (id) => events.push(`add:${id}`),
					retract: (id) => events.push(`retract:${id}`),
				},
			},
		})
		const ep1 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { n: 1 } })
		const ep2 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { n: 2 } })
		const created = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			episode: ep1.id,
		})
		expect(Object.hasOwn(created, 'retired')).toBe(false)
		const idempotent = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			episode: ep2.id,
		})
		expect(idempotent.id).toBe(created.id)
		expect((await memory.edges.sources(created.id)).map((entry) => entry.id).sort()).toEqual(
			[ep1.id, ep2.id].sort(),
		)

		expect(await memory.edges.retract(created.id)).toBe(true)
		expect(await memory.edges.retract(created.id)).toBe(false)
		expect((await memory.edges.edge(created.id))?.status).toBe('retracted')

		const reactivated = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			confidence: 0.75,
		})
		expect(reactivated.status).toBe('held')
		expect(Object.hasOwn(reactivated, 'retired')).toBe(false)
		expect(
			await memory.edges.edges({ source: 'alice', label: 'trusts', status: 'held' }),
		).toHaveLength(1)
		expect(events).toEqual([`add:${created.id}`, `retract:${created.id}`, `add:${created.id}`])
		await memory.destroy()
	})

	it('keeps repeated held and reactivated edge episodes idempotent without conflict', async () => {
		const memory = createMemory()
		const ep = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
		const created = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			confidence: 0.4,
			episode: ep.id,
		})
		const sameHeld = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			confidence: 0.6,
			episode: ep.id,
		})
		expect(sameHeld.id).toBe(created.id)
		expect(sameHeld.confidence).toBe(0.6)
		await memory.edges.retract(created.id)
		const reactivatedSameEp = await memory.edges.add({
			source: 'alice',
			label: 'trusts',
			target: 'bob',
			confidence: 0.9,
			episode: ep.id,
		})
		expect(reactivatedSameEp.status).toBe('held')
		expect(Object.hasOwn(reactivatedSameEp, 'retired')).toBe(false)
		expect((await memory.edges.sources(created.id)).map((entry) => entry.id)).toEqual([ep.id])
		await memory.destroy()
	})

	it('rejects missing grounding episodes, lone surrogates, and invalid edge queries', async () => {
		const memory = createMemory()
		const missing = await expectMemoryErrorCode(
			() => memory.edges.add({ source: 'a', label: 'l', target: 'b', episode: 'missing' }),
			'MISSING',
		)
		const badId = await expectMemoryErrorCode(() => memory.edges.edge(''), 'VALUE')
		const badSurrogate = await expectMemoryErrorCode(
			() => memory.edges.add({ source: 'alice\uD800', label: 'knows', target: 'bob' }),
			'VALUE',
		)
		const badOffset = await expectMemoryErrorCode(() => memory.edges.edges({ offset: -1 }), 'LIMIT')
		const unsafeOffset = await expectMemoryErrorCode(
			() => memory.edges.edges({ offset: 1e20 }),
			'LIMIT',
		)
		await memory.destroy()
		expect([
			missing.code,
			badId.code,
			badSurrogate.code,
			badOffset.code,
			unsafeOffset.code,
		]).toEqual(['MISSING', 'VALUE', 'VALUE', 'LIMIT', 'LIMIT'])
	})
})
