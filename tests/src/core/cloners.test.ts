import {
	captureMemorySnapshot,
	cloneMemoryArtifactInput,
	cloneMemoryClaimInput,
	cloneMemoryEdgeInput,
	cloneMemoryEpisodeInput,
	cloneMemoryRevisionInput,
	cloneMemorySnapshot,
	hydrateMemoryArtifact,
	hydrateMemoryClaim,
	hydrateMemoryEdge,
	hydrateMemoryEpisode,
} from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryDeepSnapshotFixture, expectMemoryErrorCode } from '../../setup.js'

describe('memory cloners', () => {
	it('deep-clones write inputs and canonicalizes single-segment field arrays', () => {
		const artifactPayload = { rules: ['base'] }
		const artifactInput = {
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			parent: 'p0',
			payload: artifactPayload,
		}
		const clonedArtifact = cloneMemoryArtifactInput(artifactInput)
		artifactPayload.rules.push('mutated')
		expect(clonedArtifact).toEqual({
			category: 'recipe',
			name: 'auto',
			hash: 'h1',
			parent: 'p0',
			payload: { rules: ['base'] },
		})

		const claimField = ['age']
		const claimValue = { min: 18 }
		const clonedClaim = cloneMemoryClaimInput({
			subject: 'alice',
			field: claimField,
			value: claimValue,
			confidence: 0.9,
			episode: 'ep-1',
		})
		claimField.push('extra')
		claimValue.min = 99
		expect(clonedClaim).toEqual({
			subject: 'alice',
			field: 'age',
			value: { min: 18 },
			confidence: 0.9,
			episode: 'ep-1',
		})

		const revValue = [1, 2]
		const clonedRev = cloneMemoryRevisionInput({
			subject: 'alice',
			field: ['scores'],
			value: revValue,
			confidence: 0.8,
			episode: 'ep-2',
		})
		revValue.push(3)
		expect(clonedRev).toEqual({
			subject: 'alice',
			field: 'scores',
			value: [1, 2],
			confidence: 0.8,
			episode: 'ep-2',
		})

		expect(
			cloneMemoryEdgeInput({
				source: 'alice',
				label: 'knows',
				target: 'bob',
				confidence: 0.5,
				episode: 'ep-1',
			}),
		).toEqual({
			source: 'alice',
			label: 'knows',
			target: 'bob',
			confidence: 0.5,
			episode: 'ep-1',
		})

		const epPayload = { nested: { ok: true } }
		const clonedEp = cloneMemoryEpisodeInput({
			id: 'ep-x',
			session: 's1',
			category: 'turn',
			payload: epPayload,
		})
		epPayload.nested.ok = false
		expect(clonedEp).toEqual({
			id: 'ep-x',
			session: 's1',
			category: 'turn',
			payload: { nested: { ok: true } },
		})
	})

	it('hydrates stored rows and rejects malformed claim field keys', async () => {
		expect(
			hydrateMemoryArtifact({
				id: 'a1',
				category: 'recipe',
				name: 'auto',
				version: 1,
				hash: 'h1',
				payload: { k: 1 },
				time: 10,
			}),
		).toEqual({
			id: 'a1',
			category: 'recipe',
			name: 'auto',
			version: 1,
			hash: 'h1',
			payload: { k: 1 },
			time: 10,
		})
		expect(
			hydrateMemoryClaim({
				id: 'c1',
				subject: 'alice',
				field: '["profile","age"]',
				value: 30,
				confidence: 1,
				status: 'held',
				time: 11,
			}),
		).toEqual({
			id: 'c1',
			subject: 'alice',
			field: ['profile', 'age'],
			value: 30,
			confidence: 1,
			status: 'held',
			time: 11,
		})
		await expectMemoryErrorCode(
			() =>
				hydrateMemoryClaim({
					id: 'c-bad',
					subject: 'alice',
					field: 'not-json',
					value: 1,
					confidence: 1,
					status: 'held',
					time: 12,
				}),
			'VALUE',
		)
		expect(
			hydrateMemoryEdge({
				id: 'e1',
				source: 'alice',
				label: 'knows',
				target: 'bob',
				confidence: 0.7,
				status: 'held',
				time: 13,
			}),
		).toEqual({
			id: 'e1',
			source: 'alice',
			label: 'knows',
			target: 'bob',
			confidence: 0.7,
			status: 'held',
			time: 13,
		})
		expect(
			hydrateMemoryEpisode({
				id: 'ep1',
				session: 's1',
				category: 'turn',
				payload: { text: 'hi' },
				time: 14,
			}),
		).toEqual({
			id: 'ep1',
			session: 's1',
			category: 'turn',
			payload: { text: 'hi' },
			time: 14,
		})
	})

	it('clones snapshots and captures untrusted proxies in a single read pass', () => {
		const fixture = createMemoryDeepSnapshotFixture()
		const cloned = cloneMemorySnapshot(fixture)
		expect(cloned).toEqual({
			...fixture,
			claims: fixture.claims.map((entry) => ({
				...entry,
				field:
					Array.isArray(entry.field) && entry.field.length === 1 ? entry.field[0] : entry.field,
			})),
		})

		expect(cloned.watermarks).toEqual(fixture.watermarks)
		expect(cloned.watermarks[0]).not.toBe(fixture.watermarks[0])
		expect(captureMemorySnapshot(fixture)?.watermarks).toEqual(fixture.watermarks)
		expect(captureMemorySnapshot({ ...fixture, watermarks: undefined })).toBeUndefined()

		const cycle: Record<string, unknown> = {}
		cycle.self = cycle
		expect(captureMemorySnapshot(cycle)).toBeUndefined()
		const sparse: unknown[] = []
		sparse[2] = 'gap'
		expect(captureMemorySnapshot(sparse)).toBeUndefined()
		expect(captureMemorySnapshot(new Date())).toBeUndefined()

		const sharedDag = Array.from({ length: 28 }).reduce<unknown>((child) => [child, child], {
			ok: true,
		})
		expect(
			captureMemorySnapshot({
				...fixture,
				artifacts: [{ ...fixture.artifacts[0], payload: sharedDag }],
			}),
		).toBeUndefined()

		const getterHits = { count: 0 }
		const accessorTrap = { ...fixture }
		Object.defineProperty(accessorTrap, 'claims', {
			enumerable: true,
			get() {
				getterHits.count += 1
				return fixture.claims
			},
		})
		expect(captureMemorySnapshot(accessorTrap)).toBeUndefined()
		expect(getterHits.count).toBe(0)

		const flips = { reads: 0 }
		const flipping = new Proxy(fixture, {
			getOwnPropertyDescriptor(target, key) {
				if (key !== 'claims') return Reflect.getOwnPropertyDescriptor(target, key)
				flips.reads += 1
				return {
					value: flips.reads === 1 ? target.claims : [{ broken: true }],
					enumerable: true,
					writable: true,
					configurable: true,
				}
			},
		})
		const captured = captureMemorySnapshot(flipping)
		expect(flips.reads).toBe(1)
		expect(captured?.claims).toHaveLength(fixture.claims.length)

		const throwing = new Proxy(fixture, {
			getOwnPropertyDescriptor() {
				throw new TypeError('hostile snapshot descriptor')
			},
		})
		expect(captureMemorySnapshot(throwing)).toBeUndefined()
	})
})
