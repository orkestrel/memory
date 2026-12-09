import type { RowOf } from '@orkestrel/database'
import type { MEMORY_TABLES } from './schemas.js'
import type {
	MemoryArtifact,
	MemoryArtifactInput,
	MemoryClaim,
	MemoryClaimInput,
	MemoryEdge,
	MemoryEdgeInput,
	MemoryEpisode,
	MemoryEpisodeInput,
	MemoryRevisionInput,
	MemorySnapshot,
} from './types.js'
import { attempt, cloneJSONRecord, cloneJSONValue, pickDefined } from '@orkestrel/contract'
import { MemoryError } from './errors.js'
import { normalizeMemoryField } from './helpers.js'
import { parseMemoryField } from './parsers.js'
import { isMemorySnapshot } from './validators.js'

/**
 * Clones a caller-supplied artifact input deeply so later mutations cannot perturb queued writes.
 *
 * @param input - Validated artifact input
 * @returns Owned artifact input copy
 *
 * @example
 * ```ts
 * import { cloneMemoryArtifactInput } from '@orkestrel/memory'
 *
 * cloneMemoryArtifactInput({ category: 'recipe', name: 'auto', hash: 'h1', payload: { v: 1 } })
 * ```
 */
export function cloneMemoryArtifactInput(input: MemoryArtifactInput): MemoryArtifactInput {
	return {
		category: input.category,
		name: input.name,
		hash: input.hash,
		payload: cloneJSONValue(input.payload),
		...pickDefined({ parent: input.parent }),
	}
}

/**
 * Clones a caller-supplied claim input deeply and canonicalizes single-segment fields.
 *
 * @param input - Validated claim input
 * @returns Owned claim input copy
 *
 * @example
 * ```ts
 * import { cloneMemoryClaimInput } from '@orkestrel/memory'
 *
 * cloneMemoryClaimInput({ subject: 'alice', field: ['age'], value: 30 })
 * ```
 */
export function cloneMemoryClaimInput(input: MemoryClaimInput): MemoryClaimInput {
	return {
		subject: input.subject,
		field: normalizeMemoryField(input.field),
		value: cloneJSONValue(input.value),
		...pickDefined({ confidence: input.confidence, episode: input.episode }),
	}
}

/**
 * Clones a caller-supplied revision input deeply and canonicalizes single-segment fields.
 *
 * @param input - Validated revision input
 * @returns Owned revision input copy
 *
 * @example
 * ```ts
 * import { cloneMemoryRevisionInput } from '@orkestrel/memory'
 *
 * cloneMemoryRevisionInput({ subject: 'alice', field: 'age', value: 31, episode: 'ep-1' })
 * ```
 */
export function cloneMemoryRevisionInput(input: MemoryRevisionInput): MemoryRevisionInput {
	return {
		subject: input.subject,
		field: normalizeMemoryField(input.field),
		value: cloneJSONValue(input.value),
		...pickDefined({ confidence: input.confidence }),
		episode: input.episode,
	}
}

/**
 * Clones a caller-supplied edge input into an owned record.
 *
 * @param input - Validated edge input
 * @returns Owned edge input copy
 *
 * @example
 * ```ts
 * import { cloneMemoryEdgeInput } from '@orkestrel/memory'
 *
 * cloneMemoryEdgeInput({ source: 'alice', label: 'knows', target: 'bob' })
 * ```
 */
export function cloneMemoryEdgeInput(input: MemoryEdgeInput): MemoryEdgeInput {
	return {
		source: input.source,
		label: input.label,
		target: input.target,
		...pickDefined({ confidence: input.confidence, episode: input.episode }),
	}
}

/**
 * Clones a caller-supplied episode input deeply into an owned record.
 *
 * @param input - Validated episode input
 * @returns Owned episode input copy
 *
 * @example
 * ```ts
 * import { cloneMemoryEpisodeInput } from '@orkestrel/memory'
 *
 * cloneMemoryEpisodeInput({ session: 's1', category: 'turn', payload: { text: 'Hi' } })
 * ```
 */
export function cloneMemoryEpisodeInput(input: MemoryEpisodeInput): MemoryEpisodeInput {
	return {
		...pickDefined({ id: input.id }),
		session: input.session,
		category: input.category,
		payload: cloneJSONValue(input.payload),
	}
}

/**
 * Projects one stored artifact row into an owned {@link MemoryArtifact}.
 *
 * @param row - Stored database artifact row
 * @returns Owned artifact record
 *
 * @example
 * ```ts
 * import { hydrateMemoryArtifact } from '@orkestrel/memory'
 *
 * hydrateMemoryArtifact({ id: '["recipe","auto",1]', category: 'recipe', name: 'auto', version: 1, hash: 'h1', payload: {}, time: 1 })
 * ```
 */
export function hydrateMemoryArtifact(row: RowOf<typeof MEMORY_TABLES.artifacts>): MemoryArtifact {
	return {
		id: row.id,
		category: row.category,
		name: row.name,
		version: row.version,
		hash: row.hash,
		...pickDefined({ parent: row.parent }),
		payload: cloneJSONValue(row.payload),
		time: row.time,
	}
}

/**
 * Projects one stored claim row into an owned {@link MemoryClaim}, validating its stored field key.
 *
 * @param row - Stored database claim row
 * @returns Owned claim record
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when stored `field` is malformed
 *
 * @example
 * ```ts
 * import { hydrateMemoryClaim } from '@orkestrel/memory'
 *
 * hydrateMemoryClaim({ id: 'c1', subject: 'alice', field: '["age"]', value: 30, confidence: 1, status: 'held', time: 1 })
 * ```
 */
export function hydrateMemoryClaim(row: RowOf<typeof MEMORY_TABLES.claims>): MemoryClaim {
	const field = parseMemoryField(row.field)
	if (field === undefined) {
		throw new MemoryError('Stored claim field is malformed', {
			code: 'VALUE',
			context: { id: row.id, field: row.field },
		})
	}
	return {
		id: row.id,
		subject: row.subject,
		field,
		value: cloneJSONValue(row.value),
		confidence: row.confidence,
		status: row.status,
		...pickDefined({ predecessor: row.predecessor, retired: row.retired }),
		time: row.time,
	}
}

/**
 * Projects one stored edge row into an owned {@link MemoryEdge}.
 *
 * @param row - Stored database edge row
 * @returns Owned edge record
 *
 * @example
 * ```ts
 * import { hydrateMemoryEdge } from '@orkestrel/memory'
 *
 * hydrateMemoryEdge({ id: '["alice","knows","bob"]', source: 'alice', label: 'knows', target: 'bob', confidence: 1, status: 'held', time: 1 })
 * ```
 */
export function hydrateMemoryEdge(row: RowOf<typeof MEMORY_TABLES.edges>): MemoryEdge {
	return {
		id: row.id,
		source: row.source,
		label: row.label,
		target: row.target,
		confidence: row.confidence,
		status: row.status,
		...pickDefined({ retired: row.retired }),
		time: row.time,
	}
}

/**
 * Projects one stored episode row into an owned {@link MemoryEpisode}.
 *
 * @param row - Stored database episode row
 * @returns Owned episode record
 *
 * @example
 * ```ts
 * import { hydrateMemoryEpisode } from '@orkestrel/memory'
 *
 * hydrateMemoryEpisode({ id: 'e1', session: 's1', category: 'turn', payload: {}, time: 1 })
 * ```
 */
export function hydrateMemoryEpisode(row: RowOf<typeof MEMORY_TABLES.episodes>): MemoryEpisode {
	return {
		id: row.id,
		session: row.session,
		category: row.category,
		payload: cloneJSONValue(row.payload),
		time: row.time,
	}
}

/**
 * Deep-clones a validated {@link MemorySnapshot} and canonicalizes claim field paths.
 *
 * @param snapshot - Validated memory snapshot
 * @returns Owned canonical {@link MemorySnapshot}
 *
 * @example
 * ```ts
 * import { cloneMemorySnapshot } from '@orkestrel/memory'
 *
 * cloneMemorySnapshot({
 * 	artifacts: [],
 * 	claims: [],
 * 	edges: [],
 * 	episodes: [],
 * 	supports: [],
 * 	grounds: [],
 * 	watermarks: [],
 * })
 * ```
 */
export function cloneMemorySnapshot(snapshot: MemorySnapshot): MemorySnapshot {
	return {
		artifacts: snapshot.artifacts.map((entry) => ({
			id: entry.id,
			category: entry.category,
			name: entry.name,
			version: entry.version,
			hash: entry.hash,
			...pickDefined({ parent: entry.parent }),
			payload: cloneJSONValue(entry.payload),
			time: entry.time,
		})),
		claims: snapshot.claims.map((entry) => ({
			id: entry.id,
			subject: entry.subject,
			field: normalizeMemoryField(entry.field),
			value: cloneJSONValue(entry.value),
			confidence: entry.confidence,
			status: entry.status,
			...pickDefined({ predecessor: entry.predecessor, retired: entry.retired }),
			time: entry.time,
		})),
		edges: snapshot.edges.map((entry) => ({
			id: entry.id,
			source: entry.source,
			label: entry.label,
			target: entry.target,
			confidence: entry.confidence,
			status: entry.status,
			...pickDefined({ retired: entry.retired }),
			time: entry.time,
		})),
		episodes: snapshot.episodes.map((entry) => ({
			id: entry.id,
			session: entry.session,
			category: entry.category,
			payload: cloneJSONValue(entry.payload),
			time: entry.time,
		})),
		supports: snapshot.supports.map((entry) => ({
			claim: entry.claim,
			episode: entry.episode,
		})),
		grounds: snapshot.grounds.map((entry) => ({
			edge: entry.edge,
			episode: entry.episode,
		})),
		watermarks: snapshot.watermarks.map((entry) => ({
			category: entry.category,
			name: entry.name,
			version: entry.version,
		})),
	}
}

/**
 * Snapshots and validates an untrusted snapshot candidate in a single read pass under
 * `@orkestrel/contract` ownership bounds so stateful proxies, accessor getters, and
 * oversized shared graphs cannot corrupt or bypass snapshot validation.
 *
 * @param input - Unknown candidate value
 * @returns Owned validated {@link MemorySnapshot}, or `undefined` when invalid or unreadable
 *
 * @example
 * ```ts
 * import { captureMemorySnapshot } from '@orkestrel/memory'
 *
 * captureMemorySnapshot({
 * 	artifacts: [],
 * 	claims: [],
 * 	edges: [],
 * 	episodes: [],
 * 	supports: [],
 * 	grounds: [],
 * 	watermarks: [],
 * })
 * ```
 */
export function captureMemorySnapshot(input: unknown): MemorySnapshot | undefined {
	const outcome = attempt(() => cloneJSONRecord(input))
	if (!outcome.success || !isMemorySnapshot(outcome.value)) return undefined
	return cloneMemorySnapshot(outcome.value)
}
