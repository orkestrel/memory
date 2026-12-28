import { isRecord } from '@orkestrel/contract'
import {
	compareMemoryClaimRow,
	computeMemoryDigest,
	computeMemoryMaximumTimestamp,
	encodeMemoryField,
	extractRecordZones,
	flattenSearchValue,
	hasStrictMemoryFieldPrefix,
	matchesForgottenMemoryField,
	normalizeMemoryField,
	recallToSubject,
	refuseMemoryClaimOverlap,
	renderMemoryClaim,
	renderMemoryEdge,
	splitMemoryField,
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

	it('projects held claims onto plain subject records and rejects absent, partial, overlapping, or prototype paths', async () => {
		const status = 'held' as const
		const contestedStatus = 'contested' as const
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
			contested: [],
			edges: [],
			partial: [],
			truncated: false,
		})
		const projected = recallToSubject(recall, 'alice')
		expect(projected).toEqual({ age: 30, address: { city: 'Boston' } })
		await expectMemoryErrorCode(() => recallToSubject(recall, 'bob'), 'MISSING')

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
		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					Object.freeze({
						subjects: ['alice'],
						claims: [parentClaim, childClaim],
						contested: [],
						edges: [],
						partial: [],
						truncated: false,
					}),
					'alice',
				),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					Object.freeze({
						subjects: ['alice'],
						claims: [childClaim, parentClaim],
						contested: [],
						edges: [],
						partial: [],
						truncated: false,
					}),
					'alice',
				),
			'VALUE',
		)

		const siblingNameClaim = Object.freeze({
			id: 'c-name',
			subject: 'alice',
			field: ['profile', 'name'],
			value: Object.freeze({ first: 'Alice' }),
			confidence: 1,
			status,
			time: 1,
		})
		const siblingProjected = recallToSubject(
			Object.freeze({
				subjects: ['alice'],
				claims: [siblingNameClaim, childClaim],
				contested: [],
				edges: [],
				partial: [],
				truncated: false,
			}),
			'alice',
		)
		expect(siblingProjected).toEqual({ profile: { name: { first: 'Alice' }, age: 30 } })
		const profile = Reflect.get(siblingProjected, 'profile')
		const firstNameRecord = isRecord(profile) ? Reflect.get(profile, 'name') : undefined
		expect(
			isRecord(firstNameRecord) &&
				Object.isExtensible(firstNameRecord) &&
				!Object.isFrozen(firstNameRecord),
		).toBe(true)
		expect(isRecord(firstNameRecord) && Reflect.set(firstNameRecord, 'first', 'Bob')).toBe(true)
		expect(Reflect.get(siblingNameClaim.value, 'first')).toBe('Alice')

		const partialRecall = Object.freeze({
			subjects: ['alice', 'bob'],
			claims: [
				{
					id: 'c-alice',
					subject: 'alice',
					field: 'age',
					value: 30,
					confidence: 1,
					status,
					time: 1,
				},
				{
					id: 'c-bob',
					subject: 'bob',
					field: 'city',
					value: 'Austin',
					confidence: 1,
					status,
					time: 2,
				},
			],
			contested: [],
			edges: [],
			partial: ['alice'],
			truncated: true,
		})
		await expectMemoryErrorCode(() => recallToSubject(partialRecall, 'alice'), 'LIMIT')
		expect(recallToSubject(partialRecall, 'bob')).toEqual({ city: 'Austin' })

		const contestedRecall = Object.freeze({
			subjects: ['alice', 'bob'],
			claims: [
				{
					id: 'c-a-held',
					subject: 'alice',
					field: 'age',
					value: 30,
					confidence: 1,
					status,
					time: 1,
				},
				{
					id: 'c-a-safe',
					subject: 'alice',
					field: 'city',
					value: 'Boston',
					confidence: 1,
					status,
					time: 2,
				},
			],
			contested: [
				{
					id: 'c-a-chal',
					subject: 'alice',
					field: 'age',
					value: 31,
					confidence: 1,
					status: contestedStatus,
					predecessor: 'c-a-held',
					time: 3,
				},
				{
					id: 'c-b-chal',
					subject: 'bob',
					field: 'city',
					value: 'Seattle',
					confidence: 1,
					status: contestedStatus,
					time: 4,
				},
			],
			edges: [],
			partial: [],
			truncated: false,
		})
		expect(recallToSubject(contestedRecall, 'alice')).toEqual({ city: 'Boston' })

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
						contested: [],
						edges: [],
						partial: [],
						truncated: false,
					},
					'alice',
				),
			'VALUE',
		)

		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					{
						subjects: ['alice'],
						claims: [
							{
								id: 'dup-1',
								subject: 'alice',
								field: 'age',
								value: 30,
								confidence: 1,
								status: 'held',
								time: 1,
							},
							{
								id: 'dup-2',
								subject: 'alice',
								field: ['age'],
								value: 31,
								confidence: 1,
								status: 'held',
								time: 2,
							},
						],
						contested: [],
						edges: [],
						partial: [],
						truncated: false,
					},
					'alice',
				),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					{
						subjects: ['alice'],
						claims: [
							{
								id: 'anc-1',
								subject: 'alice',
								field: 'profile',
								value: { age: 29 },
								confidence: 1,
								status: 'held',
								time: 1,
							},
						],
						contested: [
							{
								id: 'desc-c1',
								subject: 'alice',
								field: ['profile', 'age'],
								value: 30,
								confidence: 1,
								status: 'contested',
								time: 2,
							},
						],
						edges: [],
						partial: [],
						truncated: false,
					},
					'alice',
				),
			'VALUE',
		)
		await expectMemoryErrorCode(
			() =>
				recallToSubject(
					{
						subjects: ['alice'],
						claims: [
							{
								id: 'desc-h1',
								subject: 'alice',
								field: ['profile', 'age'],
								value: 29,
								confidence: 1,
								status: 'held',
								time: 1,
							},
						],
						contested: [
							{
								id: 'anc-c1',
								subject: 'alice',
								field: 'profile',
								value: { age: 30 },
								confidence: 1,
								status: 'contested',
								time: 2,
							},
						],
						edges: [],
						partial: [],
						truncated: false,
					},
					'alice',
				),
			'VALUE',
		)
	})

	it('normalizes fields, checks strict prefixes, compares rows, and detects forgotten or overlapping fields', async () => {
		expect(normalizeMemoryField('age')).toBe('age')
		expect(normalizeMemoryField(['age'])).toBe('age')
		expect(normalizeMemoryField(['profile', 'age'])).toEqual(['profile', 'age'])

		expect(splitMemoryField('age')).toEqual(['age'])
		expect(splitMemoryField(['profile', 'age'])).toEqual(['profile', 'age'])

		expect(hasStrictMemoryFieldPrefix(['profile'], ['profile', 'age'])).toBe(true)
		expect(hasStrictMemoryFieldPrefix(['profile'], ['profile'])).toBe(false)
		expect(hasStrictMemoryFieldPrefix(['profile'], ['profiles', 'age'])).toBe(false)

		expect(computeMemoryMaximumTimestamp([])).toBe(0)
		expect(computeMemoryMaximumTimestamp([undefined, 12, 40, 8])).toBe(40)

		expect(matchesForgottenMemoryField('age', [['age']])).toBe(true)
		expect(matchesForgottenMemoryField(['address', 'city'], [['address']])).toBe(true)
		expect(matchesForgottenMemoryField('addressBook', [['address']])).toBe(false)

		expect(
			compareMemoryClaimRow(
				{
					id: 'c1',
					subject: 'a',
					field: '["age"]',
					value: 1,
					confidence: 1,
					status: 'held',
					time: 1,
				},
				{
					id: 'c2',
					subject: 'a',
					field: '["city"]',
					value: 2,
					confidence: 1,
					status: 'held',
					time: 1,
				},
			),
		).toBeLessThan(0)

		await expectMemoryErrorCode(
			() =>
				Promise.resolve(
					refuseMemoryClaimOverlap(
						'alice',
						['profile', 'age'],
						[
							{
								id: 'c-anc',
								subject: 'alice',
								field: '["profile"]',
								value: {},
								confidence: 1,
								status: 'held',
								time: 1,
							},
						],
					),
				),
			'VALUE',
		)
	})

	it('renders held, contested, and retracted claims and edges into deterministic lines', () => {
		const snapshot = createMemoryDeepSnapshotFixture()
		const heldClaim = snapshot.claims[1]
		const retractedClaim = snapshot.claims[2]
		const heldEdge = snapshot.edges[0]
		if (heldClaim === undefined || retractedClaim === undefined || heldEdge === undefined) {
			throw new Error('Expected deep fixture claims and edges')
		}
		expect(renderMemoryClaim(heldClaim)).toBe('alice.age = 30 (confidence: 0.95)')
		expect(
			renderMemoryClaim({
				id: 'c-contested',
				subject: 'alice',
				field: 'age',
				value: 31,
				confidence: 0.5,
				status: 'contested',
				time: 1,
			}),
		).toBe('alice.age = 31 (confidence: 0.5) [contested]')
		expect(renderMemoryClaim(retractedClaim)).toBe('alice.address.city = "Boston" [retracted]')
		expect(renderMemoryEdge(heldEdge)).toBe('alice -[knows]-> bob (confidence: 0.9)')
	})

	it('extracts normalized record zones and flattens nested JSON values iteratively', () => {
		expect(
			extractRecordZones('claim', {
				subject: 'bay-1',
				field: 'pressure',
				value: { reading: 42, unit: 'kPa' },
			}),
		).toEqual({
			subject: 'bay-1',
			field: 'pressure',
			value: flattenSearchValue({ reading: 42, unit: 'kPa' }),
		})
	})
})
