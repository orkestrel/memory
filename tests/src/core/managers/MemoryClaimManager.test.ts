import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import { expectMemoryErrorCode } from '../../../setup.js'

describe('memory claim manager', () => {
	it('supersedes conflicting held claims, preserves lineage, and resolves episode sources', async () => {
		const events: string[] = []
		const memory = createMemory({
			claims: {
				on: {
					add: (id) => events.push(`add:${id}`),
					supersede: (id, pred) => events.push(`supersede:${id}:${pred}`),
					retract: (id) => events.push(`retract:${id}`),
				},
			},
		})
		const ep1 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { turn: 1 } })
		const ep2 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { turn: 2 } })
		const c1 = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'silver',
			episode: ep1.id,
		})
		const same = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'silver',
			confidence: 0.9,
			episode: ep2.id,
		})
		expect(same.id).toBe(c1.id)
		expect((await memory.claims.sources(c1.id)).map((entry) => entry.id).sort()).toEqual(
			[ep1.id, ep2.id].sort(),
		)

		const c2 = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'gold',
			episode: ep2.id,
		})
		expect(c2.predecessor).toBe(c1.id)
		expect((await memory.claims.claim(c1.id))?.status).toBe('superseded')
		expect(await memory.claims.retract(c1.id)).toBe(false)
		expect(await memory.claims.retract(c2.id)).toBe(true)
		expect(await memory.claims.retract(c2.id)).toBe(false)
		expect(await memory.claims.claims({ subject: 'alice', status: 'retracted' })).toHaveLength(1)
		expect(events).toEqual([
			`add:${c1.id}`,
			`add:${c2.id}`,
			`supersede:${c2.id}:${c1.id}`,
			`retract:${c2.id}`,
		])
		await memory.destroy()
	})

	it('keeps canonical-equal repeats idempotent when reusing an existing grounding episode', async () => {
		const memory = createMemory()
		const ep = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
		const first = await memory.claims.add({
			subject: 'alice',
			field: ['preferences'],
			value: { b: 2, a: 1 },
			confidence: 0.5,
			episode: ep.id,
		})
		const repeat = await memory.claims.add({
			subject: 'alice',
			field: 'preferences',
			value: { a: 1, b: 2 },
			confidence: 0.9,
			episode: ep.id,
		})
		expect(repeat.id).toBe(first.id)
		expect(repeat.confidence).toBe(0.9)
		expect((await memory.claims.sources(first.id)).map((entry) => entry.id)).toEqual([ep.id])
		await memory.destroy()
	})

	it('rejects missing episodes, invalid claim ids, lone surrogates, and unsafe limits', async () => {
		const memory = createMemory()
		const missing = await expectMemoryErrorCode(
			() => memory.claims.add({ subject: 'a', field: 'b', value: 1, episode: 'absent' }),
			'MISSING',
		)
		const badId = await expectMemoryErrorCode(() => memory.claims.claim(''), 'VALUE')
		const badSurrogate = await expectMemoryErrorCode(
			() => memory.claims.add({ subject: 'alice\uD800', field: 'age', value: 1 }),
			'VALUE',
		)
		const badLimit = await expectMemoryErrorCode(() => memory.claims.claims({ limit: 0 }), 'LIMIT')
		const badOffset = await expectMemoryErrorCode(
			() => memory.claims.claims({ offset: 1e20 }),
			'LIMIT',
		)
		const badSources = await expectMemoryErrorCode(() => memory.claims.sources(''), 'VALUE')
		await memory.destroy()
		expect([
			missing.code,
			badId.code,
			badSurrogate.code,
			badLimit.code,
			badOffset.code,
			badSources.code,
		]).toEqual(['MISSING', 'VALUE', 'VALUE', 'LIMIT', 'LIMIT', 'VALUE'])
	})
})
