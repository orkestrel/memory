import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import { expectMemoryErrorCode } from '../../../setup.js'

describe('memory episode manager', () => {
	it('records append-only episodes, filters by session and category, and emits add events', async () => {
		const added: string[] = []
		const memory = createMemory({
			episodes: { on: { add: (id) => added.push(id) } },
		})
		const ep1 = await memory.episodes.add({
			session: 's1',
			category: 'user',
			payload: { text: 'hello' },
		})
		const ep2 = await memory.episodes.add({
			session: 's1',
			category: 'tool',
			payload: { ok: true },
		})
		expect(await memory.episodes.episode(ep1.id)).toEqual(ep1)
		expect(await memory.episodes.episodes({ session: 's1', category: 'user' })).toEqual([ep1])
		expect(await memory.episodes.episodes({ session: 's1', limit: 1, offset: 1 })).toEqual([ep2])
		expect(added).toEqual([ep1.id, ep2.id])
		await memory.destroy()
	})

	it('accepts caller-assigned episode ids and rejects duplicates with VALUE', async () => {
		const memory = createMemory()
		const assigned = await memory.episodes.add({
			id: 'custom-ep-1',
			session: 's1',
			category: 'user',
			payload: { text: 'assigned' },
		})
		expect(assigned.id).toBe('custom-ep-1')
		expect(await memory.episodes.episode('custom-ep-1')).toEqual(assigned)
		await expectMemoryErrorCode(
			() =>
				memory.episodes.add({
					id: 'custom-ep-1',
					session: 's1',
					category: 'user',
					payload: { text: 'duplicate' },
				}),
			'VALUE',
		)
		await memory.destroy()
	})

	it('rejects malformed episode ids, inputs, and invalid page limits', async () => {
		const memory = createMemory()
		const badId = await expectMemoryErrorCode(() => memory.episodes.episode(''), 'VALUE')
		const badLimit = await expectMemoryErrorCode(
			() => memory.episodes.episodes({ limit: 501 }),
			'LIMIT',
		)
		const badInput = await expectMemoryErrorCode(
			() => memory.episodes.add({ session: '', category: 'turn', payload: {} }),
			'VALUE',
		)
		await memory.destroy()
		expect([badId.code, badLimit.code, badInput.code]).toEqual(['VALUE', 'LIMIT', 'VALUE'])
	})
})
