import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import { expectMemoryErrorCode, runMemoryLongLineageCheck } from '../../../setup.js'

describe('memory artifact manager', () => {
	it('appends monotonically versioned artifacts, deduplicates identical latest inputs, and emits events', async () => {
		const events: string[] = []
		const memory = createMemory({
			artifacts: {
				on: {
					add: (id) => events.push(`add:${id}`),
					remove: (id) => events.push(`remove:${id}`),
				},
			},
		})
		const v1 = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			payload: { step: 1 },
		})
		const dup = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			payload: { step: 1 },
		})
		expect(v1.version).toBe(1)
		expect(dup.id).toBe(v1.id)
		const v2 = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h2',
			parent: v1.id,
			payload: { step: 2 },
		})
		expect(v2.version).toBe(2)
		expect(v2.parent).toBe(v1.id)
		expect((await memory.artifacts.artifact({ category: 'recipe', name: 'auto' }))?.version).toBe(2)
		expect(
			(await memory.artifacts.artifact({ category: 'recipe', name: 'auto', version: 1 }))?.version,
		).toBe(1)
		expect(
			await memory.artifacts.artifacts({ category: 'recipe', limit: 1, offset: 1 }),
		).toHaveLength(1)
		expect(await memory.artifacts.remove({ category: 'recipe', name: 'auto' })).toBe(true)
		expect(await memory.artifacts.remove({ category: 'recipe', name: 'auto', version: 99 })).toBe(
			false,
		)
		expect(events).toEqual([`add:${v1.id}`, `add:${v2.id}`, `remove:${v2.id}`])
		await memory.destroy()
	})

	it('rejects missing artifact parents, lone surrogates, unsafe version or offset, and overflowing lineage chains', async () => {
		const memory = createMemory()
		const missing = await expectMemoryErrorCode(
			() =>
				memory.artifacts.add({
					category: 'recipe',
					name: 'auto',
					hash: 'h1',
					parent: 'missing',
					payload: {},
				}),
			'MISSING',
		)
		const badKey = await expectMemoryErrorCode(
			() => memory.artifacts.artifact({ category: '', name: 'x' }),
			'VALUE',
		)
		const badSurrogate = await expectMemoryErrorCode(
			() =>
				memory.artifacts.add({
					category: 'recipe\uD800',
					name: 'auto',
					hash: 'h1',
					payload: {},
				}),
			'VALUE',
		)
		const badOffset = await expectMemoryErrorCode(
			() => memory.artifacts.artifacts({ offset: 1e20 }),
			'LIMIT',
		)
		await memory.restore({
			artifacts: [
				{
					id: JSON.stringify(['recipe', 'cap', Number.MAX_SAFE_INTEGER]),
					category: 'recipe',
					name: 'cap',
					version: Number.MAX_SAFE_INTEGER,
					hash: 'h1',
					payload: { ok: true },
					time: 1,
				},
			],
			claims: [],
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
		})
		const badVersionOverflow = await expectMemoryErrorCode(
			() =>
				memory.artifacts.add({
					category: 'recipe',
					name: 'cap',
					hash: 'h2',
					payload: { next: true },
				}),
			'LIMIT',
		)
		await memory.destroy()
		expect([
			missing.code,
			badKey.code,
			badSurrogate.code,
			badOffset.code,
			badVersionOverflow.code,
		]).toEqual(['MISSING', 'VALUE', 'VALUE', 'LIMIT', 'LIMIT'])
		expect(await runMemoryLongLineageCheck()).toBe(true)
	})
})
