import { isRecord } from '@orkestrel/contract'
import {
	computeMemoryDigest,
	encodeMemoryField,
	recallToSubject,
	renderMemoryClaim,
	renderMemoryEdge,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryDeepSnapshotFixture, expectMemoryErrorCode } from '../../setup.js'

describe('memory helpers', () => {
	it('computes deterministic 16-hex digests regardless of key insertion order', async () => {
		const first = computeMemoryDigest({ b: [2, 1], a: { y: true, x: 'hello' } })
		const second = computeMemoryDigest({ a: { x: 'hello', y: true }, b: [2, 1] })
		expect(first).toBe(second)
		expect(first).toMatch(/^[0-9a-f]{16}$/u)
		expect(first).not.toBe(computeMemoryDigest({ a: 1, b: 2 }))
		await expectMemoryErrorCode(() => computeMemoryDigest(undefined), 'VALUE')
		await expectMemoryErrorCode(() => computeMemoryDigest(() => 'fn'), 'VALUE')
	})

	it('encodes single and multi-segment field paths unambiguously and rejects empty segments', async () => {
		expect(encodeMemoryField('age')).toBe('["age"]')
		expect(encodeMemoryField(['applicant', 'age'])).toBe('["applicant","age"]')
		expect(encodeMemoryField('a.b')).toBe('["a.b"]')
		expect(encodeMemoryField(['a', 'b'])).toBe('["a","b"]')
		await expectMemoryErrorCode(() => encodeMemoryField(''), 'VALUE')
		await expectMemoryErrorCode(() => encodeMemoryField([]), 'VALUE')
		await expectMemoryErrorCode(() => encodeMemoryField(['ok', '']), 'VALUE')
	})

	it('projects held claims onto plain subject records and rejects prototype pollution paths', async () => {
		const status = 'held' as const
		const recall = Object.freeze({
			subjects: ['alice'],
			claims: [
				{
					id: 'c1',
					subject: 'alice',
					field: 'age',
					value: 30,
					confidence: 1,
					status,
					time: 1,
				},
				{
					id: 'c2',
					subject: 'alice',
					field: ['address', 'city'],
					value: 'Boston',
					confidence: 1,
					status,
					time: 2,
				},
			],
			edges: [],
			truncated: false,
		})
		const projected = recallToSubject(recall, 'alice')
		expect(projected).toEqual({ age: 30, address: { city: 'Boston' } })
		expect(recallToSubject(recall, 'bob')).toEqual({})
		const parentClaim = Object.freeze({
			id: 'c-parent',
			subject: 'alice',
			field: 'profile',
			value: Object.freeze({ name: 'Alice', nested: Object.freeze({ role: 'member' }) }),
			confidence: 1,
			status,
			time: 1,
		})
		const childClaim = Object.freeze({
			id: 'c-child',
			subject: 'alice',
			field: ['profile', 'age'],
			value: 30,
			confidence: 1,
			status,
			time: 2,
		})
		const forward = recallToSubject(
			Object.freeze({
				subjects: ['alice'],
				claims: [parentClaim, childClaim],
				edges: [],
				truncated: false,
			}),
			'alice',
		)
		const reverse = recallToSubject(
			Object.freeze({
				subjects: ['alice'],
				claims: [childClaim, parentClaim],
				edges: [],
				truncated: false,
			}),
			'alice',
		)
		expect(forward).toEqual({ profile: { name: 'Alice', nested: { role: 'member' }, age: 30 } })
		expect(reverse).toEqual(forward)
		const profile = Reflect.get(forward, 'profile')
		expect(isRecord(profile) && Object.isExtensible(profile) && !Object.isFrozen(profile)).toBe(
			true,
		)
		expect(isRecord(profile) && Reflect.set(profile, 'name', 'Bob')).toBe(true)
		expect(Reflect.get(parentClaim.value, 'name')).toBe('Alice')
		await expectMemoryErrorCode(() => recallToSubject(recall, 'alice\uD800'), 'VALUE')
		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					{
						subjects: ['alice'],
						claims: [
							{
								id: 'bad',
								subject: 'alice',
								field: ['__proto__', 'polluted'],
								value: true,
								confidence: 1,
								status: 'held',
								time: 1,
							},
						],
						edges: [],
						truncated: false,
					},
					'alice',
				),
			'VALUE',
		)
	})

	it('renders claims and edges into deterministic lines', () => {
		const snapshot = createMemoryDeepSnapshotFixture()
		const heldClaim = snapshot.claims[1]
		const retractedClaim = snapshot.claims[2]
		const heldEdge = snapshot.edges[0]
		if (heldClaim === undefined || retractedClaim === undefined || heldEdge === undefined) {
			throw new Error('Expected deep fixture claims and edges')
		}
		expect(renderMemoryClaim(heldClaim)).toBe('alice.age = 30 (confidence: 0.95)')
		expect(renderMemoryClaim(retractedClaim)).toBe('alice.address.city = "Boston" [retracted]')
		expect(renderMemoryEdge(heldEdge)).toBe('alice -[knows]-> bob (confidence: 0.9)')
	})
})
