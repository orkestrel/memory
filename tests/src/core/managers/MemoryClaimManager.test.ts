import { createMemory, recallToSubject } from '@src/core'
import { describe, expect, it } from 'vitest'
import { expectMemoryErrorCode } from '../../../setup.js'

describe('memory claim manager', () => {
	it('preserves conflicts on differing add, corroborates matching values, and supersedes explicitly with lineage', async () => {
		const events: string[] = []
		const memory = createMemory({
			claims: {
				on: {
					add: (id) => events.push(`add:${id}`),
					corroborate: (id) => events.push(`corroborate:${id}`),
					contest: (id, inc) => events.push(`contest:${id}:${inc}`),
					supersede: (id, pred) => events.push(`supersede:${id}:${pred}`),
					retract: (id) => events.push(`retract:${id}`),
				},
			},
		})
		const ep1 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { turn: 1 } })
		const ep2 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { turn: 2 } })
		const ep3 = await memory.episodes.add({ session: 's1', category: 'turn', payload: { turn: 3 } })
		const c1 = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'silver',
			episode: ep1.id,
		})
		const noopRepeat = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'silver',
			episode: ep1.id,
		})
		expect(noopRepeat.id).toBe(c1.id)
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

		const cContested = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'gold',
			episode: ep2.id,
		})
		expect(cContested.status).toBe('contested')
		expect(cContested.predecessor).toBe(c1.id)
		expect((await memory.claims.claim(c1.id))?.status).toBe('held')
		const corroboratedContested = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'gold',
			confidence: 0.85,
			episode: ep3.id,
		})
		expect(corroboratedContested.id).toBe(cContested.id)

		const cThird = await memory.claims.add({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'platinum',
			episode: ep3.id,
		})
		expect(cThird.status).toBe('contested')
		expect(cThird.predecessor).toBe(c1.id)

		const cSuperseded = await memory.claims.supersede({
			subject: 'alice',
			field: ['profile', 'tier'],
			value: 'diamond',
			episode: ep3.id,
		})
		expect(cSuperseded.status).toBe('held')
		expect(cSuperseded.predecessor).toBe(c1.id)
		expect((await memory.claims.claim(c1.id))?.status).toBe('superseded')
		expect((await memory.claims.claim(cContested.id))?.status).toBe('superseded')
		expect((await memory.claims.claim(cThird.id))?.status).toBe('superseded')
		expect(await memory.claims.retract(c1.id)).toBe(false)
		expect(await memory.claims.retract(cSuperseded.id)).toBe(true)
		expect(await memory.claims.retract(cSuperseded.id)).toBe(false)
		expect(await memory.claims.claims({ subject: 'alice', status: 'retracted' })).toHaveLength(1)
		expect(events).toEqual([
			`add:${c1.id}`,
			`corroborate:${c1.id}`,
			`add:${cContested.id}`,
			`contest:${cContested.id}:${c1.id}`,
			`corroborate:${cContested.id}`,
			`add:${cThird.id}`,
			`contest:${cThird.id}:${c1.id}`,
			`add:${cSuperseded.id}`,
			`supersede:${cSuperseded.id}:${c1.id}`,
			`supersede:${cSuperseded.id}:${cContested.id}`,
			`supersede:${cSuperseded.id}:${cThird.id}`,
			`retract:${cSuperseded.id}`,
		])
		await memory.destroy()
	})

	it('resolves conflict on retract and promotes next distinct addition when incumbent was retracted', async () => {
		const events: string[] = []
		const memory = createMemory({
			claims: {
				on: {
					add: (id) => events.push(`add:${id}`),
					contest: (id, inc) => events.push(`contest:${id}:${inc}`),
				},
			},
		})
		const c1 = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'silver' })
		const c2 = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'gold' })
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({})
		expect(await memory.claims.retract(c2.id)).toBe(true)
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({
			tier: 'silver',
		})

		const c3 = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'gold' })
		expect(await memory.claims.retract(c1.id)).toBe(true)
		expect((await memory.claims.claim(c3.id))?.status).toBe('contested')
		const c4 = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'bronze' })
		expect(c4.status).toBe('contested')
		expect(c4.predecessor).toBe(c3.id)
		expect(events).toContain(`contest:${c4.id}:${c3.id}`)
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({})
		const ep = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
		const resolved = await memory.claims.supersede({
			subject: 'alice',
			field: 'tier',
			value: 'platinum',
			episode: ep.id,
		})
		expect(resolved.status).toBe('held')
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({
			tier: 'platinum',
		})
		await memory.destroy()
	})

	it('keeps the incumbent held in recall.claims beside the contested newcomer while recallToSubject drops only the contested field', async () => {
		const memory = createMemory()
		const incumbent = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'silver' })
		const undisputed = await memory.claims.add({ subject: 'alice', field: 'region', value: 'east' })
		const newcomer = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'gold' })
		expect(incumbent.status).toBe('held')
		expect(newcomer.status).toBe('contested')
		expect(newcomer.predecessor).toBe(incumbent.id)
		const recall = await memory.recall({ subjects: ['alice'] })
		expect(recall.claims.map((claim) => claim.id).sort()).toEqual(
			[incumbent.id, undisputed.id].sort(),
		)
		expect(recall.claims.find((claim) => claim.id === incumbent.id)?.status).toBe('held')
		expect(recall.contested.map((claim) => claim.id)).toEqual([newcomer.id])
		expect(recall.contested[0]?.predecessor).toBe(incumbent.id)
		expect(recall.partial).toEqual([])
		expect(recall.truncated).toBe(false)
		expect(recallToSubject(recall, 'alice')).toEqual({ region: 'east' })
		await memory.destroy()
	})

	it('supersedes a seen field, rejects an unseen field with MISSING without mutating the seen field, and establishes the unseen field through add', async () => {
		const memory = createMemory()
		const ep = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
		const seen = await memory.claims.add({ subject: 'alice', field: 'tier', value: 'silver' })
		const revised = await memory.claims.supersede({
			subject: 'alice',
			field: 'tier',
			value: 'gold',
			episode: ep.id,
		})
		expect(revised.status).toBe('held')
		expect(revised.predecessor).toBe(seen.id)
		await expectMemoryErrorCode(
			() =>
				memory.claims.supersede({
					subject: 'alice',
					field: 'region',
					value: 'west',
					episode: ep.id,
				}),
			'MISSING',
		)
		expect((await memory.claims.claim(revised.id))?.status).toBe('held')
		expect(
			(await memory.claims.claims({ subject: 'alice' })).map((claim) => claim.id).sort(),
		).toEqual([seen.id, revised.id].sort())
		const region = await memory.claims.add({ subject: 'alice', field: 'region', value: 'west' })
		expect(region.status).toBe('held')
		expect(recallToSubject(await memory.recall({ subjects: ['alice'] }), 'alice')).toEqual({
			tier: 'gold',
			region: 'west',
		})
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

	it('rejects missing episodes, missing active supersede targets, D1 overlaps, invalid ids, and unsafe limits', async () => {
		const memory = createMemory()
		const ep = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
		const missing = await expectMemoryErrorCode(
			() => memory.claims.add({ subject: 'a', field: 'b', value: 1, episode: 'absent' }),
			'MISSING',
		)
		const missingSupersede = await expectMemoryErrorCode(
			() => memory.claims.supersede({ subject: 'a', field: 'b', value: 2, episode: ep.id }),
			'MISSING',
		)
		const missingSupersedeEp = await expectMemoryErrorCode(
			() => memory.claims.supersede({ subject: 'a', field: 'b', value: 2, episode: 'absent' }),
			'MISSING',
		)
		const badRevision = await expectMemoryErrorCode(
			() =>
				Reflect.apply(memory.claims.supersede, memory.claims, [
					{ subject: 'a', field: 'b', value: 2 },
				]),
			'VALUE',
		)
		await memory.claims.add({ subject: 'a', field: ['profile'], value: { name: 'A' } })
		const overlapSupersede = await expectMemoryErrorCode(
			() =>
				memory.claims.supersede({
					subject: 'a',
					field: ['profile', 'name'],
					value: 'B',
					episode: ep.id,
				}),
			'VALUE',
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
			missingSupersede.code,
			missingSupersedeEp.code,
			badRevision.code,
			overlapSupersede.code,
			badId.code,
			badSurrogate.code,
			badLimit.code,
			badOffset.code,
			badSources.code,
		]).toEqual([
			'MISSING',
			'MISSING',
			'MISSING',
			'VALUE',
			'VALUE',
			'VALUE',
			'VALUE',
			'LIMIT',
			'LIMIT',
			'VALUE',
		])
	})
})
