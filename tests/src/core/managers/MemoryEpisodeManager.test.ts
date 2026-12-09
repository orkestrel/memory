import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	createMemoryEpisodeWindowSnapshot,
	expectMemoryErrorCode,
	listMemoryEpisodeIds,
} from '../../../setup.js'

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

	it('keeps episodes inside an inclusive since/until window at the exact time and yields none when since exceeds until', async () => {
		const memory = createMemory()
		await memory.restore(createMemoryEpisodeWindowSnapshot())
		expect(await listMemoryEpisodeIds(memory, { since: 20 })).toEqual(['b', 'c', 'd'])
		expect(await listMemoryEpisodeIds(memory, { until: 20 })).toEqual(['a', 'b', 'c'])
		expect(await listMemoryEpisodeIds(memory, { since: 20, until: 20 })).toEqual(['b', 'c'])
		expect(await listMemoryEpisodeIds(memory, { since: 11, until: 19 })).toEqual([])
		expect(await listMemoryEpisodeIds(memory, { since: 30, until: 10 })).toEqual([])
		expect(await listMemoryEpisodeIds(memory, { since: 0 })).toEqual(['a', 'b', 'c', 'd'])
		await memory.destroy()
	})

	it('orders descending by time then id and pages from the newest end with offset', async () => {
		const memory = createMemory()
		await memory.restore(createMemoryEpisodeWindowSnapshot())
		expect(await listMemoryEpisodeIds(memory, { direction: 'ascending' })).toEqual([
			'a',
			'b',
			'c',
			'd',
		])
		expect(await listMemoryEpisodeIds(memory, { direction: 'descending' })).toEqual([
			'd',
			'c',
			'b',
			'a',
		])
		expect(
			await listMemoryEpisodeIds(memory, { direction: 'descending', offset: 1, limit: 2 }),
		).toEqual(['c', 'b'])
		expect(
			await listMemoryEpisodeIds(memory, {
				direction: 'descending',
				since: 20,
				until: 30,
				offset: 1,
			}),
		).toEqual(['c', 'b'])
		await memory.destroy()
	})

	it('rejects a non-integer, negative, or unsafe since/until bound and an unknown direction with VALUE', async () => {
		const memory = createMemory()
		const codes: string[] = []
		for (const query of [
			{ since: -1 },
			{ since: 1.5 },
			{ since: Number.NaN },
			{ until: -1 },
			{ until: 1e20 },
			{ until: Number.POSITIVE_INFINITY },
			{ direction: 'sideways' },
			{ since: '5' },
		]) {
			const error = await expectMemoryErrorCode(
				() => Reflect.apply(memory.episodes.episodes, memory.episodes, [query]),
				'VALUE',
			)
			codes.push(error.code)
		}
		expect(codes).toEqual(Array.from({ length: 8 }, () => 'VALUE'))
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
