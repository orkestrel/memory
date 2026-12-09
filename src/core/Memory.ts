import type { OperationOptions, RowOf } from '@orkestrel/database'
import type { MEMORY_TABLES } from './schemas.js'
import type {
	MemoryArtifactManagerInterface,
	MemoryClaim,
	MemoryClaimManagerInterface,
	MemoryEdge,
	MemoryEdgeManagerInterface,
	MemoryEpisodeManagerInterface,
	MemoryInterface,
	MemoryOptions,
	MemoryRecall,
	MemoryRecallQuery,
	MemorySnapshot,
} from './types.js'
import {
	arrayOf,
	cloneJSONValue,
	comparePrimitives,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	optionalOption,
	pickDefined,
	requiredOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { MAXIMUM_MEMORY_LIMIT } from './constants.js'
import { MemoryError } from './errors.js'
import { MemoryArtifactManager } from './managers/MemoryArtifactManager.js'
import { MemoryClaimManager } from './managers/MemoryClaimManager.js'
import { MemoryEdgeManager } from './managers/MemoryEdgeManager.js'
import { MemoryEpisodeManager } from './managers/MemoryEpisodeManager.js'
import { MemoryStore } from './MemoryStore.js'
import { parseMemoryField } from './parsers.js'
import { isMemorySnapshot } from './validators.js'

/**
 * Implements a relational episodic, claim, edge, and artifact memory store with serialized
 * transactions and AGM belief contraction.
 *
 * @example
 * ```ts
 * import { Memory } from '@orkestrel/memory'
 *
 * const memory = new Memory()
 * await memory.destroy()
 * ```
 */
export class Memory implements MemoryInterface {
	readonly #store: MemoryStore
	readonly #artifacts: MemoryArtifactManager
	readonly #claims: MemoryClaimManager
	readonly #edges: MemoryEdgeManager
	readonly #episodes: MemoryEpisodeManager

	constructor(options?: MemoryOptions) {
		this.#store = new MemoryStore(options)
		this.#artifacts = new MemoryArtifactManager(this.#store, this.#store.artifacts)
		this.#claims = new MemoryClaimManager(this.#store, this.#store.claims)
		this.#edges = new MemoryEdgeManager(this.#store, this.#store.edges)
		this.#episodes = new MemoryEpisodeManager(this.#store, this.#store.episodes)
	}

	get artifacts(): MemoryArtifactManagerInterface {
		return this.#artifacts
	}

	get claims(): MemoryClaimManagerInterface {
		return this.#claims
	}

	get edges(): MemoryEdgeManagerInterface {
		return this.#edges
	}

	get episodes(): MemoryEpisodeManagerInterface {
		return this.#episodes
	}

	async recall(query: MemoryRecallQuery): Promise<MemoryRecall> {
		this.#store.alive()
		const resolved = resolveOptionFields(
			query,
			{
				subjects: requiredOption(
					arrayOf((value): value is string => isNonEmptyString(value) && value.isWellFormed()),
				),
				limit: optionalOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
				),
				signal: optionalOption((value): value is AbortSignal => isInstance(value, AbortSignal)),
			},
			{ door: 'Memory.recall', refuse: (fault) => this.#store.refuse(fault) },
		)
		const subjects = [...new Set(resolved.subjects)]
		const cap = this.#store.bound(resolved.limit)
		const opOptions = resolved.signal === undefined ? undefined : { signal: resolved.signal }
		return this.#store.execute(async (db) => {
			if (subjects.length === 0) {
				return this.#store.freeze({ subjects: [], claims: [], edges: [], truncated: false })
			}
			const rawClaims = await db.table('claims').records(
				{
					conditions: [
						{ column: 'subject', operator: 'any', values: subjects, connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [
						{ column: 'subject', direction: 'ascending' },
						{ column: 'field', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
					limit: cap + 1,
				},
				opOptions,
			)
			const outEdges = await db.table('edges').records(
				{
					conditions: [
						{ column: 'source', operator: 'any', values: subjects, connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
					limit: cap + 1,
				},
				opOptions,
			)
			const inEdges = await db.table('edges').records(
				{
					conditions: [
						{ column: 'target', operator: 'any', values: subjects, connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
					limit: cap + 1,
				},
				opOptions,
			)
			const mergedEdges = new Map<string, MemoryEdge>()
			for (const edge of outEdges) mergedEdges.set(edge.id, this.#hydrateEdge(edge))
			for (const edge of inEdges) mergedEdges.set(edge.id, this.#hydrateEdge(edge))
			const sortedEdges = [...mergedEdges.values()].sort((left, right) =>
				comparePrimitives(left.id, right.id),
			)
			const truncated = rawClaims.length > cap || sortedEdges.length > cap
			const claims = rawClaims.slice(0, cap).map((row) => this.#hydrateClaim(row))
			const edges = sortedEdges.slice(0, cap)
			return this.#store.freeze({ subjects, claims, edges, truncated })
		}, opOptions)
	}

	async forget(subject: string, options?: OperationOptions): Promise<void> {
		this.#store.alive()
		if (!isNonEmptyString(subject) || !subject.isWellFormed()) {
			throw new MemoryError('Subject must be a non-empty string', {
				code: 'VALUE',
				context: { subject },
			})
		}
		const opOptions = this.#store.options(options)
		await this.#store.transact(async (tx, defer) => {
			const now = this.#store.now()
			const claimsTable = tx.table('claims')
			const edgesTable = tx.table('edges')
			const heldClaims = await claimsTable.records(
				{
					conditions: [
						{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const outEdges = await edgesTable.records(
				{
					conditions: [
						{ column: 'source', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const inEdges = await edgesTable.records(
				{
					conditions: [
						{ column: 'target', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const claimIds = heldClaims.map((row) => row.id)
			const edgeIds = [...new Set([...outEdges, ...inEdges].map((row) => row.id))].sort(
				comparePrimitives,
			)
			if (claimIds.length > 0) {
				await claimsTable.update(claimIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of claimIds) {
					defer(() => {
						this.#claims.emitter.emit('retract', id)
					})
				}
			}
			if (edgeIds.length > 0) {
				await edgesTable.update(edgeIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of edgeIds) {
					defer(() => {
						this.#edges.emitter.emit('retract', id)
					})
				}
			}
		}, opOptions)
	}

	async snapshot(options?: OperationOptions): Promise<MemorySnapshot> {
		this.#store.alive()
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const artifacts = await db.table('artifacts').records(
				{
					order: [
						{ column: 'category', direction: 'ascending' },
						{ column: 'name', direction: 'ascending' },
						{ column: 'version', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const claims = await db.table('claims').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const edges = await db.table('edges').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const episodes = await db.table('episodes').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const supports = await db.table('supports').records(
				{
					order: [
						{ column: 'claim', direction: 'ascending' },
						{ column: 'episode', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const grounds = await db.table('grounds').records(
				{
					order: [
						{ column: 'edge', direction: 'ascending' },
						{ column: 'episode', direction: 'ascending' },
					],
				},
				opOptions,
			)
			return {
				artifacts: artifacts.map((entry) => ({
					id: entry.id,
					category: entry.category,
					name: entry.name,
					version: entry.version,
					hash: entry.hash,
					...pickDefined({ parent: entry.parent }),
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
				claims: claims.map((entry) => this.#hydrateClaim(entry)),
				edges: edges.map((entry) => this.#hydrateEdge(entry)),
				episodes: episodes.map((entry) => ({
					id: entry.id,
					session: entry.session,
					category: entry.category,
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
				supports: supports.map((entry) => ({ claim: entry.claim, episode: entry.episode })),
				grounds: grounds.map((entry) => ({ edge: entry.edge, episode: entry.episode })),
			}
		}, opOptions)
	}

	async restore(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void> {
		this.#store.alive()
		const opOptions = this.#store.options(options)
		this.#store.abort(opOptions?.signal)
		if (!isMemorySnapshot(snapshot)) {
			throw new MemoryError('Invalid memory snapshot', { code: 'SNAPSHOT' })
		}
		const copy = this.#store.copy(snapshot)
		await this.#store.transact((tx) => this.#store.seed(tx, copy, opOptions), opOptions, true)
	}

	async clear(options?: OperationOptions): Promise<void> {
		this.#store.alive()
		const opOptions = this.#store.options(options)
		await this.#store.transact((tx) => this.#store.empty(tx), opOptions, true)
	}

	destroy(): Promise<void> {
		return this.#store.destroy(() => {
			this.#artifacts.emitter.destroy()
			this.#claims.emitter.destroy()
			this.#edges.emitter.destroy()
			this.#episodes.emitter.destroy()
		})
	}

	#hydrateClaim(row: RowOf<typeof MEMORY_TABLES.claims>): MemoryClaim {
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

	#hydrateEdge(row: RowOf<typeof MEMORY_TABLES.edges>): MemoryEdge {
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
}
