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
		const same = await memory.artifacts.add({
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			payload: { step: 1 },
		})
		expect(v1.version).toBe(1)
		expect(same.id).toBe(v1.id)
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

	it('never reuses a removed version and leaves the watermark unchanged on a repeat add', async () => {
		const memory = createMemory()
		const pair = { category: 'recipe', name: 'auto' }
		const input = { ...pair, hash: 'h1', payload: { step: 1 } }
		const v1 = await memory.artifacts.add(input)
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 1 }])
		const same = await memory.artifacts.add(input)
		expect(same.id).toBe(v1.id)
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 1 }])

		expect(await memory.artifacts.remove(pair)).toBe(true)
		expect(await memory.artifacts.artifacts()).toEqual([])
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 1 }])
		const again = await memory.artifacts.add(input)
		expect(again.version).toBe(2)

		const v3 = await memory.artifacts.add({ ...pair, hash: 'h3', payload: { step: 3 } })
		expect(v3.version).toBe(3)
		expect(await memory.artifacts.remove({ ...pair, version: 2 })).toBe(true)
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 3 }])
		expect(await memory.artifacts.remove({ ...pair, version: 3 })).toBe(true)
		const v4 = await memory.artifacts.add({ ...pair, hash: 'h4', payload: { step: 4 } })
		expect(v4.version).toBe(4)
		await memory.destroy()
	})

	it('issues the highest version plus one after removing a version that is not the highest', async () => {
		const memory = createMemory()
		const pair = { category: 'recipe', name: 'auto' }
		await memory.artifacts.add({ ...pair, hash: 'h1', payload: { step: 1 } })
		await memory.artifacts.add({ ...pair, hash: 'h2', payload: { step: 2 } })
		const v3 = await memory.artifacts.add({ ...pair, hash: 'h3', payload: { step: 3 } })
		expect(await memory.artifacts.remove({ ...pair, version: 1 })).toBe(true)
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 3 }])
		const next = await memory.artifacts.add({ ...pair, hash: 'h4', payload: { step: 4 } })
		expect(v3.version).toBe(3)
		expect(next.version).toBe(4)
		expect((await memory.artifacts.artifacts()).map((entry) => entry.version)).toEqual([2, 3, 4])
		await memory.destroy()
	})

	it('never reuses the version of a removed highest artifact on the next add', async () => {
		const memory = createMemory()
		const pair = { category: 'recipe', name: 'auto' }
		await memory.artifacts.add({ ...pair, hash: 'h1', payload: { step: 1 } })
		const v2 = await memory.artifacts.add({ ...pair, hash: 'h2', payload: { step: 2 } })
		expect(await memory.artifacts.remove({ ...pair, version: v2.version })).toBe(true)
		expect((await memory.snapshot()).watermarks).toEqual([{ ...pair, version: 2 }])
		const next = await memory.artifacts.add({ ...pair, hash: 'h3', payload: { step: 3 } })
		expect(next.version).toBe(3)
		expect(await memory.artifacts.artifact({ ...pair, version: 2 })).toBeUndefined()
		await memory.destroy()
	})

	it('refuses the next version from a watermark at the maximum safe integer for a pair with no artifacts', async () => {
		const memory = createMemory()
		await memory.restore({
			artifacts: [],
			claims: [],
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
			watermarks: [{ category: 'recipe', name: 'cap', version: Number.MAX_SAFE_INTEGER }],
		})
		const refused = await expectMemoryErrorCode(
			() => memory.artifacts.add({ category: 'recipe', name: 'cap', hash: 'h1', payload: {} }),
			'LIMIT',
		)
		expect(refused.code).toBe('LIMIT')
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
			watermarks: [{ category: 'recipe', name: 'cap', version: Number.MAX_SAFE_INTEGER }],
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
