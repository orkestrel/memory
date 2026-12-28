import { createHostileValues } from '@orkestrel/test'
import {
	isMemoryArtifact,
	isMemoryArtifactInput,
	isMemoryArtifactKey,
	isMemoryClaim,
	isMemoryClaimInput,
	isMemoryClaimStatus,
	isMemoryCommitInput,
	isMemoryCommitResult,
	isMemoryEdge,
	isMemoryEdgeInput,
	isMemoryEdgeStatus,
	isMemoryEpisode,
	isMemoryEpisodeInput,
	isMemoryErrorCode,
	isMemoryFieldPath,
	isMemoryGround,
	isMemoryRecall,
	isMemoryRevisionInput,
	isMemorySearchQuery,
	isMemorySearchTarget,
	isMemorySearchZone,
	isMemorySnapshot,
	isMemorySupport,
	isMemoryWatermark,
	isTextVectorizer,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryDeepSnapshotFixture, createMemoryThrowingProxy } from '../../setup.js'

describe('memory validators', () => {
	it('accepts valid status enums, error codes, and non-empty dense field paths', () => {
		expect(isMemoryErrorCode('ABORT')).toBe(true)
		expect(isMemoryErrorCode('UNKNOWN')).toBe(false)
		expect(isMemoryClaimStatus('contested')).toBe(true)
		expect(isMemoryClaimStatus('superseded')).toBe(true)
		expect(isMemoryClaimStatus('archived')).toBe(false)
		expect(isMemoryEdgeStatus('retracted')).toBe(true)
		expect(isMemoryEdgeStatus('superseded')).toBe(false)

		expect(isMemoryFieldPath('age')).toBe(true)
		expect(isMemoryFieldPath(['applicant', 'age'])).toBe(true)
		expect(isMemoryFieldPath('')).toBe(false)
		expect(isMemoryFieldPath([])).toBe(false)
		expect(isMemoryFieldPath(['applicant', ''])).toBe(false)
		expect(isMemoryFieldPath('age\uD800')).toBe(false)
		expect(isMemoryFieldPath(['applicant', 'age\uDFFF'])).toBe(false)
		expect(isMemoryFieldPath(createMemoryThrowingProxy())).toBe(false)
	})

	it('enforces canonical ids, retired consistency, and provenance invariants on records and snapshots', () => {
		const validSnapshot = createMemoryDeepSnapshotFixture()
		expect(isMemorySnapshot(validSnapshot)).toBe(true)
		expect(isMemoryArtifactKey({ category: 'recipe', name: 'auto', version: 1 })).toBe(true)
		expect(isMemoryArtifactKey({ category: 'recipe', name: 'auto', version: 0 })).toBe(false)
		expect(
			isMemoryArtifactInput({ category: 'recipe', name: 'auto', hash: 'h1', payload: {} }),
		).toBe(true)
		expect(isMemoryArtifact(validSnapshot.artifacts[0])).toBe(true)
		expect(isMemoryArtifact({ ...validSnapshot.artifacts[0], id: 'wrong-id' })).toBe(false)
		expect(isMemoryClaimInput({ subject: 'alice', field: 'age', value: 30, confidence: 1 })).toBe(
			true,
		)
		expect(isMemoryClaimInput({ subject: 'alice', field: 'age', value: 30, confidence: 1.5 })).toBe(
			false,
		)
		expect(isMemoryClaim(validSnapshot.claims[1])).toBe(true)
		expect(isMemoryClaim({ ...validSnapshot.claims[1], status: 'contested' })).toBe(true)
		expect(isMemoryClaim({ ...validSnapshot.claims[1], status: 'contested', retired: 5 })).toBe(
			false,
		)
		expect(isMemoryClaim({ ...validSnapshot.claims[1], retired: 5 })).toBe(false)
		expect(isMemoryClaim({ ...validSnapshot.claims[2], retired: undefined })).toBe(false)
		expect(
			isMemoryRevisionInput({ subject: 'alice', field: 'age', value: 31, episode: 'ep-1' }),
		).toBe(true)
		expect(isMemoryRevisionInput({ subject: 'alice', field: 'age', value: 31 })).toBe(false)
		expect(isMemoryCommitInput({ claims: [{ subject: 'alice', field: 'age', value: 30 }] })).toBe(
			true,
		)
		expect(
			isMemoryCommitResult({
				episodes: [],
				artifacts: [],
				claims: [],
				revisions: [],
				edges: [],
			}),
		).toBe(true)
		expect(isMemoryEdgeInput({ source: 'a', label: 'k', target: 'b' })).toBe(true)
		expect(isMemoryEdge(validSnapshot.edges[0])).toBe(true)
		expect(isMemoryEdge({ ...validSnapshot.edges[0], id: 'wrong' })).toBe(false)
		expect(
			isMemoryEpisodeInput({ id: 'ep-custom', session: 's1', category: 'turn', payload: null }),
		).toBe(true)
		expect(isMemoryEpisodeInput({ id: '', session: 's1', category: 'turn', payload: null })).toBe(
			false,
		)
		expect(isMemoryEpisode(validSnapshot.episodes[0])).toBe(true)
		expect(isMemorySupport(validSnapshot.supports[0])).toBe(true)
		expect(isMemoryGround(validSnapshot.grounds[0])).toBe(true)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [],
				contested: [],
				edges: [],
				partial: [],
				truncated: false,
			}),
		).toBe(true)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [validSnapshot.claims[0]],
				contested: [],
				edges: [],
				partial: [],
				truncated: false,
			}),
		).toBe(false)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [],
				contested: [{ ...validSnapshot.claims[1], status: 'contested' }],
				edges: [],
				partial: [],
				truncated: false,
			}),
		).toBe(true)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [],
				contested: [],
				edges: [],
				partial: ['bob'],
				truncated: true,
			}),
		).toBe(false)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [],
				contested: [],
				edges: [],
				partial: ['alice', 'alice'],
				truncated: true,
			}),
		).toBe(false)
		expect(
			isMemoryRecall({
				subjects: ['alice'],
				claims: [],
				contested: [],
				edges: [],
				partial: ['alice'],
				truncated: false,
			}),
		).toBe(false)
	})

	it('rejects duplicate held claims, dangling references, and proxies in isMemorySnapshot', () => {
		const base = createMemoryDeepSnapshotFixture()
		expect(
			isMemorySnapshot({
				...base,
				claims: [
					...base.claims,
					{
						id: 'claim-dup',
						subject: 'alice',
						field: ['age'],
						value: 31,
						confidence: 1,
						status: 'held',
						time: 105,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				supports: [{ claim: 'missing-claim', episode: 'ep-1' }],
			}),
		).toBe(false)
		expect(isMemorySnapshot(createMemoryThrowingProxy())).toBe(false)
		expect(
			isMemorySnapshot({
				artifacts: [],
				claims: [
					{
						id: 'c-bad',
						subject: 'alice\uD800',
						field: 'age',
						value: 1,
						confidence: 1,
						status: 'held',
						time: 1,
					},
				],
				edges: [],
				episodes: [],
				supports: [],
				grounds: [],
				watermarks: [],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				artifacts: [
					{
						id: JSON.stringify(['recipe', 'cap', Number.MAX_SAFE_INTEGER + 1]),
						category: 'recipe',
						name: 'cap',
						version: Number.MAX_SAFE_INTEGER + 1,
						hash: 'h1',
						payload: {},
						time: 1,
					},
				],
				claims: [],
				edges: [],
				episodes: [],
				supports: [],
				grounds: [],
				watermarks: [{ category: 'recipe', name: 'cap', version: Number.MAX_SAFE_INTEGER }],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				claims: [
					...base.claims,
					{
						id: 'claim-contested-ok',
						subject: 'alice',
						field: ['age'],
						value: 31,
						confidence: 1,
						status: 'contested',
						predecessor: 'claim-2',
						time: 105,
					},
				],
			}),
		).toBe(true)
		expect(
			isMemorySnapshot({
				...base,
				claims: [
					...base.claims,
					{
						id: 'claim-contested-dup-val',
						subject: 'alice',
						field: ['age'],
						value: 30,
						confidence: 1,
						status: 'contested',
						time: 105,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				claims: [
					...base.claims,
					{
						id: 'claim-overlap',
						subject: 'alice',
						field: ['age', 'years'],
						value: 30,
						confidence: 1,
						status: 'held',
						time: 105,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				watermarks: [{ category: 'recipe', name: 'cyc', version: 2 }],
				artifacts: [
					{
						id: '["recipe","cyc",1]',
						category: 'recipe',
						name: 'cyc',
						version: 1,
						hash: 'h1',
						parent: '["recipe","cyc",2]',
						payload: {},
						time: 1,
					},
					{
						id: '["recipe","cyc",2]',
						category: 'recipe',
						name: 'cyc',
						version: 2,
						hash: 'h2',
						parent: '["recipe","cyc",1]',
						payload: {},
						time: 2,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				watermarks: [{ category: 'recipe', name: 'self', version: 1 }],
				artifacts: [
					{
						id: '["recipe","self",1]',
						category: 'recipe',
						name: 'self',
						version: 1,
						hash: 'h1',
						parent: '["recipe","self",1]',
						payload: {},
						time: 1,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				watermarks: [...base.watermarks, { category: 'recipe', name: 'cyc', version: 2 }],
				artifacts: [
					...base.artifacts,
					{
						id: '["recipe","cyc",1]',
						category: 'recipe',
						name: 'cyc',
						version: 1,
						hash: 'h1',
						parent: '["recipe","cyc",2]',
						payload: {},
						time: 1,
					},
					{
						id: '["recipe","cyc",2]',
						category: 'recipe',
						name: 'cyc',
						version: 2,
						hash: 'h2',
						parent: '["recipe","cyc",1]',
						payload: {},
						time: 2,
					},
				],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				artifacts: [],
				claims: [
					{
						id: 'c-self',
						subject: 'alice',
						field: 'role',
						value: 'a',
						confidence: 1,
						status: 'superseded',
						predecessor: 'c-self',
						retired: 2,
						time: 1,
					},
				],
				edges: [],
				episodes: [],
				supports: [],
				grounds: [],
				watermarks: [],
			}),
		).toBe(false)
		expect(
			isMemorySnapshot({
				artifacts: [],
				claims: [
					{
						id: 'c-cyc-1',
						subject: 'alice',
						field: 'role',
						value: 'a',
						confidence: 1,
						status: 'superseded',
						predecessor: 'c-cyc-2',
						retired: 2,
						time: 1,
					},
					{
						id: 'c-cyc-2',
						subject: 'alice',
						field: 'role',
						value: 'b',
						confidence: 1,
						status: 'superseded',
						predecessor: 'c-cyc-1',
						retired: 3,
						time: 2,
					},
				],
				edges: [],
				episodes: [],
				supports: [],
				grounds: [],
				watermarks: [],
			}),
		).toBe(false)
		expect(
			isMemoryClaim({
				id: 'c-unsafe-time',
				subject: 'alice',
				field: 'age',
				value: 30,
				confidence: 1,
				status: 'held',
				time: 1e20,
			}),
		).toBe(false)
	})

	it('validates watermark records and every snapshot watermark rule', () => {
		const base = createMemoryDeepSnapshotFixture()
		const auto = { category: 'recipe', name: 'auto', version: 2 }
		expect(isMemoryWatermark(auto)).toBe(true)
		expect(isMemoryWatermark({ ...auto, version: 0 })).toBe(false)
		expect(isMemoryWatermark({ ...auto, version: 1.5 })).toBe(false)
		expect(isMemoryWatermark({ ...auto, version: Number.MAX_SAFE_INTEGER + 1 })).toBe(false)
		expect(isMemoryWatermark({ ...auto, category: '' })).toBe(false)
		expect(isMemoryWatermark({ ...auto, name: 'auto\uD800' })).toBe(false)
		expect(isMemoryWatermark({ ...auto, id: '["recipe","auto"]' })).toBe(false)
		expect(isMemoryWatermark({ category: 'recipe', name: 'auto' })).toBe(false)
		expect(isMemoryWatermark(createMemoryThrowingProxy())).toBe(false)

		expect(isMemorySnapshot(base)).toBe(true)
		expect(isMemorySnapshot({ ...base, watermarks: undefined })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [auto, auto] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [auto, { ...auto, version: 5 }] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [{ ...auto, version: 1 }] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [{ ...auto, version: 7 }] })).toBe(true)
		expect(isMemorySnapshot({ ...base, watermarks: [{ ...auto, category: '' }] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [{ ...auto, name: 'auto\uDFFF' }] })).toBe(false)
		expect(isMemorySnapshot({ ...base, watermarks: [{ ...auto, version: 0 }] })).toBe(false)
		expect(
			isMemorySnapshot({
				...base,
				watermarks: [auto, { category: 'recipe', name: 'gone', version: 4 }],
			}),
		).toBe(true)
		expect(isMemorySnapshot({ ...base, artifacts: [], watermarks: [auto] })).toBe(true)
		expect(isMemorySnapshot({ ...base, artifacts: [], watermarks: [] })).toBe(true)
	})

	it('validates search targets, zones, vectorizers, and queries with hostile totality', () => {
		expect(isMemorySearchTarget('claim')).toBe(true)
		expect(isMemorySearchTarget('other')).toBe(false)
		expect(isMemorySearchZone('subject')).toBe(true)
		expect(isMemorySearchZone('body')).toBe(false)
		expect(isTextVectorizer({ dimension: 64, encode: () => new Int8Array(64) })).toBe(true)
		expect(
			isTextVectorizer({
				dimension: 64,
				encode: () => new Int8Array(64),
				coverage: () => 0.75,
			}),
		).toBe(true)
		expect(
			isTextVectorizer({
				dimension: 64,
				encode: () => new Int8Array(64),
				coverage: 'bad',
			}),
		).toBe(false)
		expect(isTextVectorizer({ dimension: 0, encode: () => new Int8Array(0) })).toBe(false)
		expect(isTextVectorizer({ dimension: -0, encode: () => new Int8Array(0) })).toBe(false)
		expect(isMemorySearchQuery({ text: 'valve pressure', limit: 10, floor: 0.2 })).toBe(true)
		expect(isMemorySearchQuery({ text: 'valve', zones: ['subject', 'field'] })).toBe(true)
		expect(isMemorySearchQuery({ text: '' })).toBe(false)
		expect(isMemorySearchQuery({ text: 'valve', floor: -0 })).toBe(false)
		expect(isMemorySearchQuery({ text: 'valve', floor: 1.5 })).toBe(false)
		expect(isMemorySearchQuery({ text: 'valve', limit: 0 })).toBe(false)
		for (const [index, value] of createHostileValues().entries()) {
			const outcome = { accepted: true }
			expect(
				() => {
					outcome.accepted =
						isMemorySearchTarget(value) ||
						isMemorySearchZone(value) ||
						isTextVectorizer(value) ||
						isMemorySearchQuery(value)
				},
				`hostile[${String(index)}]`,
			).not.toThrow()
			expect(outcome.accepted, `hostile[${String(index)}]`).toBe(false)
		}
	})
})
