import type { FieldPath, Guard } from '@orkestrel/contract'
import type {
	MemoryArtifact,
	MemoryArtifactInput,
	MemoryArtifactKey,
	MemoryClaim,
	MemoryClaimInput,
	MemoryClaimStatus,
	MemoryEdge,
	MemoryEdgeInput,
	MemoryEdgeStatus,
	MemoryEpisode,
	MemoryEpisodeInput,
	MemoryErrorCode,
	MemoryGround,
	MemoryRecall,
	MemorySnapshot,
	MemorySupport,
} from './types.js'
import {
	arrayOf,
	isBoolean,
	isJSONValue,
	isNonEmptyString,
	isNonNegativeNumber,
	isSafeInteger,
	literalOf,
	recordOf,
	unionOf,
	whereOf,
} from '@orkestrel/contract'
import { MEMORY_CLAIM_STATUSES, MEMORY_EDGE_STATUSES, MEMORY_ERROR_CODES } from './constants.js'

/**
 * Determines whether a value names one of the closed {@link MemoryErrorCode} values.
 *
 * @param value - The value to test
 * @returns True if `value` is a {@link MemoryErrorCode}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryErrorCode } from '@orkestrel/memory'
 *
 * isMemoryErrorCode('SNAPSHOT') // true
 * isMemoryErrorCode('OTHER') // false
 * ```
 */
export const isMemoryErrorCode: Guard<MemoryErrorCode> = literalOf(...MEMORY_ERROR_CODES)

/**
 * Determines whether a value names one of the closed {@link MemoryClaimStatus} values.
 *
 * @param value - The value to test
 * @returns True if `value` is a {@link MemoryClaimStatus}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryClaimStatus } from '@orkestrel/memory'
 *
 * isMemoryClaimStatus('held') // true
 * isMemoryClaimStatus('pending') // false
 * ```
 */
export const isMemoryClaimStatus: Guard<MemoryClaimStatus> = literalOf(...MEMORY_CLAIM_STATUSES)

/**
 * Determines whether a value names one of the closed {@link MemoryEdgeStatus} values.
 *
 * @param value - The value to test
 * @returns True if `value` is a {@link MemoryEdgeStatus}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryEdgeStatus } from '@orkestrel/memory'
 *
 * isMemoryEdgeStatus('held') // true
 * isMemoryEdgeStatus('superseded') // false
 * ```
 */
export const isMemoryEdgeStatus: Guard<MemoryEdgeStatus> = literalOf(...MEMORY_EDGE_STATUSES)

/**
 * Determines whether a value is a non-empty string or dense non-empty array of non-empty segment strings.
 *
 * @param value - The value to test
 * @returns True if `value` is a non-empty {@link FieldPath}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryFieldPath } from '@orkestrel/memory'
 *
 * isMemoryFieldPath(['applicant', 'age']) // true
 * isMemoryFieldPath('') // false
 * ```
 */
export const isMemoryFieldPath: Guard<FieldPath> = unionOf(
	(entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	whereOf(
		arrayOf((entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed()),
		(segments): segments is readonly string[] => segments.length > 0,
	),
)

/**
 * Determines whether a value is an exact {@link MemoryArtifactKey} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryArtifactKey}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryArtifactKey } from '@orkestrel/memory'
 *
 * isMemoryArtifactKey({ category: 'recipe', name: 'auto' }) // true
 * isMemoryArtifactKey({ category: '', name: 'auto' }) // false
 * ```
 */
export const isMemoryArtifactKey: Guard<MemoryArtifactKey> = recordOf(
	{
		category: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		name: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		version: (entry): entry is number => isSafeInteger(entry) && entry >= 1,
	},
	['version'],
)

/**
 * Determines whether a value is an exact {@link MemoryArtifact} record with canonical id.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryArtifact}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryArtifact } from '@orkestrel/memory'
 *
 * isMemoryArtifact({
 * 	id: '["recipe","auto",1]',
 * 	category: 'recipe',
 * 	name: 'auto',
 * 	version: 1,
 * 	hash: 'h1',
 * 	payload: {},
 * 	time: 1,
 * }) // true
 * ```
 */
export const isMemoryArtifact: Guard<MemoryArtifact> = whereOf(
	recordOf(
		{
			id: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			category: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			name: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			version: (entry): entry is number => isSafeInteger(entry) && entry >= 1,
			hash: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			parent: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			payload: isJSONValue,
			time: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
		},
		['parent'],
	),
	(artifact): artifact is MemoryArtifact =>
		artifact.id === JSON.stringify([artifact.category, artifact.name, artifact.version]) &&
		artifact.parent !== artifact.id,
)

/**
 * Determines whether a value is an exact {@link MemoryArtifactInput} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryArtifactInput}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryArtifactInput } from '@orkestrel/memory'
 *
 * isMemoryArtifactInput({ category: 'recipe', name: 'auto', hash: 'h1', payload: {} }) // true
 * ```
 */
export const isMemoryArtifactInput: Guard<MemoryArtifactInput> = recordOf(
	{
		category: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		name: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		hash: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		payload: isJSONValue,
		parent: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	},
	['parent'],
)

/**
 * Determines whether a value is an exact {@link MemoryClaim} record obeying `retired` and predecessor invariants.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryClaim}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryClaim } from '@orkestrel/memory'
 *
 * isMemoryClaim({ id: 'c1', subject: 'alice', field: 'age', value: 30, confidence: 1, status: 'held', time: 1 }) // true
 * ```
 */
export const isMemoryClaim: Guard<MemoryClaim> = whereOf(
	recordOf(
		{
			id: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			subject: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			field: isMemoryFieldPath,
			value: isJSONValue,
			confidence: (entry): entry is number => isNonNegativeNumber(entry) && entry <= 1,
			status: isMemoryClaimStatus,
			predecessor: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			retired: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
			time: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
		},
		['predecessor', 'retired'],
	),
	(claim): claim is MemoryClaim =>
		(claim.status === 'held') === (claim.retired === undefined) && claim.predecessor !== claim.id,
)

/**
 * Determines whether a value is an exact {@link MemoryClaimInput} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryClaimInput}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryClaimInput } from '@orkestrel/memory'
 *
 * isMemoryClaimInput({ subject: 'alice', field: 'age', value: 30 }) // true
 * ```
 */
export const isMemoryClaimInput: Guard<MemoryClaimInput> = recordOf(
	{
		subject: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		field: isMemoryFieldPath,
		value: isJSONValue,
		confidence: (entry): entry is number => isNonNegativeNumber(entry) && entry <= 1,
		episode: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	},
	['confidence', 'episode'],
)

/**
 * Determines whether a value is an exact {@link MemoryEdge} record with canonical id and `retired` invariant.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryEdge}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryEdge } from '@orkestrel/memory'
 *
 * isMemoryEdge({
 * 	id: '["alice","knows","bob"]',
 * 	source: 'alice',
 * 	label: 'knows',
 * 	target: 'bob',
 * 	confidence: 1,
 * 	status: 'held',
 * 	time: 1,
 * }) // true
 * ```
 */
export const isMemoryEdge: Guard<MemoryEdge> = whereOf(
	recordOf(
		{
			id: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			source: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			label: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			target: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
			confidence: (entry): entry is number => isNonNegativeNumber(entry) && entry <= 1,
			status: isMemoryEdgeStatus,
			retired: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
			time: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
		},
		['retired'],
	),
	(edge): edge is MemoryEdge =>
		(edge.status === 'held') === (edge.retired === undefined) &&
		edge.id === JSON.stringify([edge.source, edge.label, edge.target]),
)

/**
 * Determines whether a value is an exact {@link MemoryEdgeInput} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryEdgeInput}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryEdgeInput } from '@orkestrel/memory'
 *
 * isMemoryEdgeInput({ source: 'alice', label: 'knows', target: 'bob' }) // true
 * ```
 */
export const isMemoryEdgeInput: Guard<MemoryEdgeInput> = recordOf(
	{
		source: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		label: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		target: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
		confidence: (entry): entry is number => isNonNegativeNumber(entry) && entry <= 1,
		episode: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	},
	['confidence', 'episode'],
)

/**
 * Determines whether a value is an exact {@link MemoryEpisode} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryEpisode}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryEpisode } from '@orkestrel/memory'
 *
 * isMemoryEpisode({ id: 'ep1', session: 's1', category: 'turn', payload: {}, time: 1 }) // true
 * ```
 */
export const isMemoryEpisode: Guard<MemoryEpisode> = recordOf({
	id: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	session: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	category: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	payload: isJSONValue,
	time: (entry): entry is number => isSafeInteger(entry) && entry >= 0,
})

/**
 * Determines whether a value is an exact {@link MemoryEpisodeInput} record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryEpisodeInput}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryEpisodeInput } from '@orkestrel/memory'
 *
 * isMemoryEpisodeInput({ session: 's1', category: 'turn', payload: {} }) // true
 * ```
 */
export const isMemoryEpisodeInput: Guard<MemoryEpisodeInput> = recordOf({
	session: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	category: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	payload: isJSONValue,
})

/**
 * Determines whether a value is an exact {@link MemorySupport} link record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemorySupport}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemorySupport } from '@orkestrel/memory'
 *
 * isMemorySupport({ claim: 'c1', episode: 'ep1' }) // true
 * ```
 */
export const isMemorySupport: Guard<MemorySupport> = recordOf({
	claim: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	episode: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
})

/**
 * Determines whether a value is an exact {@link MemoryGround} link record.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryGround}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryGround } from '@orkestrel/memory'
 *
 * isMemoryGround({ edge: 'e1', episode: 'ep1' }) // true
 * ```
 */
export const isMemoryGround: Guard<MemoryGround> = recordOf({
	edge: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
	episode: (entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed(),
})

/**
 * Determines whether a value is an exact {@link MemoryRecall} record containing only held claims and edges.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemoryRecall}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryRecall } from '@orkestrel/memory'
 *
 * isMemoryRecall({ subjects: ['alice'], claims: [], edges: [], truncated: false }) // true
 * ```
 */
export const isMemoryRecall: Guard<MemoryRecall> = whereOf(
	recordOf({
		subjects: arrayOf((entry): entry is string => isNonEmptyString(entry) && entry.isWellFormed()),
		claims: arrayOf(isMemoryClaim),
		edges: arrayOf(isMemoryEdge),
		truncated: isBoolean,
	}),
	(recall): recall is MemoryRecall =>
		recall.claims.every((claim) => claim.status === 'held') &&
		recall.edges.every((edge) => edge.status === 'held'),
)

/**
 * Determines whether a value is an exact {@link MemorySnapshot} record satisfying uniqueness, AGM, and referential invariants.
 *
 * @param value - The value to test
 * @returns True if `value` is a valid {@link MemorySnapshot}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemorySnapshot } from '@orkestrel/memory'
 *
 * isMemorySnapshot({ artifacts: [], claims: [], edges: [], episodes: [], supports: [], grounds: [] }) // true
 * ```
 */
export const isMemorySnapshot: Guard<MemorySnapshot> = whereOf(
	recordOf({
		artifacts: arrayOf(isMemoryArtifact),
		claims: arrayOf(isMemoryClaim),
		edges: arrayOf(isMemoryEdge),
		episodes: arrayOf(isMemoryEpisode),
		supports: arrayOf(isMemorySupport),
		grounds: arrayOf(isMemoryGround),
	}),
	(snapshot): snapshot is MemorySnapshot => {
		const artifactIds = new Set(snapshot.artifacts.map((artifact) => artifact.id))
		if (artifactIds.size !== snapshot.artifacts.length) return false
		const artifactTriples = new Set(
			snapshot.artifacts.map((artifact) =>
				JSON.stringify([artifact.category, artifact.name, artifact.version]),
			),
		)
		if (artifactTriples.size !== snapshot.artifacts.length) return false

		const claimIds = new Set(snapshot.claims.map((claim) => claim.id))
		if (claimIds.size !== snapshot.claims.length) return false
		const heldClaims = snapshot.claims.filter((claim) => claim.status === 'held')
		const heldScopes = new Set(
			heldClaims.map((claim) =>
				JSON.stringify([
					claim.subject,
					typeof claim.field === 'string' ? [claim.field] : [...claim.field],
				]),
			),
		)
		if (heldScopes.size !== heldClaims.length) return false
		if (
			!snapshot.claims.every(
				(claim) => claim.predecessor === undefined || claimIds.has(claim.predecessor),
			)
		) {
			return false
		}

		const edgeIds = new Set(snapshot.edges.map((edge) => edge.id))
		if (edgeIds.size !== snapshot.edges.length) return false
		const edgeTriples = new Set(
			snapshot.edges.map((edge) => JSON.stringify([edge.source, edge.label, edge.target])),
		)
		if (edgeTriples.size !== snapshot.edges.length) return false

		const episodeIds = new Set(snapshot.episodes.map((episode) => episode.id))
		if (episodeIds.size !== snapshot.episodes.length) return false

		const supportPairs = new Set(
			snapshot.supports.map((support) => JSON.stringify([support.claim, support.episode])),
		)
		if (supportPairs.size !== snapshot.supports.length) return false
		if (
			!snapshot.supports.every(
				(support) => claimIds.has(support.claim) && episodeIds.has(support.episode),
			)
		) {
			return false
		}

		const groundPairs = new Set(
			snapshot.grounds.map((ground) => JSON.stringify([ground.edge, ground.episode])),
		)
		if (groundPairs.size !== snapshot.grounds.length) return false
		return snapshot.grounds.every(
			(ground) => edgeIds.has(ground.edge) && episodeIds.has(ground.episode),
		)
	},
)
