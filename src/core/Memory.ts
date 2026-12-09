import type { OperationOptions, RowOf } from '@orkestrel/database'
import type { MEMORY_TABLES } from './schemas.js'
import type {
	MemoryArtifact,
	MemoryArtifactManagerInterface,
	MemoryClaim,
	MemoryClaimManagerInterface,
	MemoryCommitInput,
	MemoryCommitResult,
	MemoryEdge,
	MemoryEdgeManagerInterface,
	MemoryEpisode,
	MemoryEpisodeManagerInterface,
	MemoryForgetOptions,
	MemoryInterface,
	MemoryOptions,
	MemoryRecall,
	MemoryRecallQuery,
	MemorySnapshot,
	MemoryStoreInterface,
	MemoryWatermark,
} from './types.js'
import {
	arrayOf,
	comparePrimitives,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	optionalOption,
	requiredOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import {
	cloneMemoryArtifactInput,
	cloneMemoryClaimInput,
	cloneMemoryEdgeInput,
	cloneMemoryEpisodeInput,
	cloneMemoryRevisionInput,
	hydrateMemoryArtifact,
	hydrateMemoryClaim,
	hydrateMemoryEdge,
	hydrateMemoryEpisode,
} from './cloners.js'
import { MAXIMUM_MEMORY_LIMIT } from './constants.js'
import { MemoryError } from './errors.js'
import { compareMemoryClaimRow, matchesForgottenMemoryField } from './helpers.js'
import { MemoryArtifactManager } from './managers/MemoryArtifactManager.js'
import { MemoryClaimManager } from './managers/MemoryClaimManager.js'
import { MemoryEdgeManager } from './managers/MemoryEdgeManager.js'
import { MemoryEpisodeManager } from './managers/MemoryEpisodeManager.js'
import { MemoryStore } from './MemoryStore.js'
import { parseMemoryField } from './parsers.js'
import { isMemoryCommitInput, isMemoryFieldPath } from './validators.js'

/**
 * Implements a relational episodic, claim, edge, and artifact memory store with serialized
 * transactions and conflict-aware AGM belief tracking.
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
	readonly #store: MemoryStoreInterface
	readonly #artifacts: MemoryArtifactManagerInterface
	readonly #claims: MemoryClaimManagerInterface
	readonly #edges: MemoryEdgeManagerInterface
	readonly #episodes: MemoryEpisodeManagerInterface

	constructor(options?: MemoryOptions) {
		this.#store = new MemoryStore(options)
		this.#artifacts = new MemoryArtifactManager(this.#store)
		this.#claims = new MemoryClaimManager(this.#store)
		this.#edges = new MemoryEdgeManager(this.#store)
		this.#episodes = new MemoryEpisodeManager(this.#store)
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
				return this.#store.freeze({
					subjects: [],
					claims: [],
					contested: [],
					edges: [],
					partial: [],
					truncated: false,
				})
			}
			const claimsTable = db.table('claims')
			const edgesTable = db.table('edges')
			const rawClaims: Array<RowOf<typeof MEMORY_TABLES.claims>> = []
			const rawContested: Array<RowOf<typeof MEMORY_TABLES.claims>> = []
			const mergedEdges = new Map<string, MemoryEdge>()
			const partial: string[] = []
			for (const subject of subjects) {
				const heldRows = await claimsTable.records(
					{
						conditions: [
							{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
						],
						order: [
							{ column: 'field', direction: 'ascending' },
							{ column: 'id', direction: 'ascending' },
						],
						limit: cap + 1,
					},
					opOptions,
				)
				const contestedRows = await claimsTable.records(
					{
						conditions: [
							{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
						],
						order: [
							{ column: 'field', direction: 'ascending' },
							{ column: 'id', direction: 'ascending' },
						],
						limit: cap + 1,
					},
					opOptions,
				)
				if (heldRows.length > cap || contestedRows.length > cap) partial.push(subject)
				rawClaims.push(...heldRows.slice(0, cap))
				rawContested.push(...contestedRows.slice(0, cap))
				const outEdges = await edgesTable.records(
					{
						conditions: [
							{ column: 'source', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
						],
						order: [{ column: 'id', direction: 'ascending' }],
						limit: cap + 1,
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
						limit: cap + 1,
					},
					opOptions,
				)
				for (const edge of outEdges) mergedEdges.set(edge.id, hydrateMemoryEdge(edge))
				for (const edge of inEdges) mergedEdges.set(edge.id, hydrateMemoryEdge(edge))
			}
			const claims = rawClaims
				.sort((left, right) => compareMemoryClaimRow(left, right))
				.map((row) => hydrateMemoryClaim(row))
			const contested = rawContested
				.sort((left, right) => compareMemoryClaimRow(left, right))
				.map((row) => hydrateMemoryClaim(row))
			const sortedEdges = [...mergedEdges.values()].sort((left, right) =>
				comparePrimitives(left.id, right.id),
			)
			const truncated = partial.length > 0 || sortedEdges.length > cap
			const edges = sortedEdges.slice(0, cap)
			return this.#store.freeze({ subjects, claims, contested, edges, partial, truncated })
		}, opOptions)
	}

	async forget(subject: string, options?: MemoryForgetOptions): Promise<void> {
		this.#store.alive()
		if (!isNonEmptyString(subject) || !subject.isWellFormed()) {
			throw new MemoryError('Subject must be a non-empty string', {
				code: 'VALUE',
				context: { subject },
			})
		}
		const resolved =
			options === undefined
				? undefined
				: resolveOptionFields(
						options,
						{
							fields: optionalOption(arrayOf(isMemoryFieldPath)),
							signal: optionalOption((value): value is AbortSignal =>
								isInstance(value, AbortSignal),
							),
						},
						{ door: 'Memory.forget', refuse: (fault) => this.#store.refuse(fault) },
					)
		const targetSegments = resolved?.fields?.map((field) =>
			typeof field === 'string' ? [field] : [...field],
		)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		await this.#store.transact(async (tx, defer) => {
			if (targetSegments !== undefined && targetSegments.length === 0) return
			const now = this.#store.now()
			const claimsTable = tx.table('claims')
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
			const contestedClaims = await claimsTable.records(
				{
					conditions: [
						{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const matchedClaims = [...heldClaims, ...contestedClaims].filter((row) => {
				if (targetSegments === undefined) return true
				const parsed = parseMemoryField(row.field)
				return parsed !== undefined && matchesForgottenMemoryField(parsed, targetSegments)
			})
			const claimIds = matchedClaims.map((row) => row.id).sort(comparePrimitives)
			if (claimIds.length > 0) {
				await claimsTable.update(claimIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of claimIds) {
					defer(() => {
						this.#store.emitters.claims.emit('retract', id)
					})
				}
			}
			if (targetSegments !== undefined) return
			const edgesTable = tx.table('edges')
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
			const edgeIds = [...new Set([...outEdges, ...inEdges].map((row) => row.id))].sort(
				comparePrimitives,
			)
			if (edgeIds.length > 0) {
				await edgesTable.update(edgeIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of edgeIds) {
					defer(() => {
						this.#store.emitters.edges.emit('retract', id)
					})
				}
			}
		}, opOptions)
	}

	async commit(input: MemoryCommitInput, options?: OperationOptions): Promise<MemoryCommitResult> {
		this.#store.alive()
		if (!isMemoryCommitInput(input)) {
			throw new MemoryError('Invalid commit input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const episodesInput = (input.episodes ?? []).map((entry) => cloneMemoryEpisodeInput(entry))
		const artifactsInput = (input.artifacts ?? []).map((entry) => cloneMemoryArtifactInput(entry))
		const claimsInput = (input.claims ?? []).map((entry) => cloneMemoryClaimInput(entry))
		const revisionsInput = (input.revisions ?? []).map((entry) => cloneMemoryRevisionInput(entry))
		const edgesInput = (input.edges ?? []).map((entry) => cloneMemoryEdgeInput(entry))
		return this.#store.transact(async (tx, defer) => {
			const episodes: MemoryEpisode[] = []
			for (const entry of episodesInput) {
				episodes.push(await this.#store.episode(tx, entry, opOptions, defer))
			}
			const artifacts: MemoryArtifact[] = []
			for (const entry of artifactsInput) {
				artifacts.push(await this.#store.artifact(tx, entry, opOptions, defer))
			}
			const claims: MemoryClaim[] = []
			for (const entry of claimsInput) {
				claims.push(await this.#store.claim(tx, entry, opOptions, defer))
			}
			const revisions: MemoryClaim[] = []
			for (const entry of revisionsInput) {
				revisions.push(await this.#store.supersede(tx, entry, opOptions, defer))
			}
			const edges: MemoryEdge[] = []
			for (const entry of edgesInput) {
				edges.push(await this.#store.edge(tx, entry, opOptions, defer))
			}
			return { episodes, artifacts, claims, revisions, edges }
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
			const watermarks = await db.table('watermarks').records(
				{
					order: [
						{ column: 'category', direction: 'ascending' },
						{ column: 'name', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const effective = new Map<string, MemoryWatermark>()
			for (const entry of watermarks) {
				effective.set(JSON.stringify([entry.category, entry.name]), {
					category: entry.category,
					name: entry.name,
					version: entry.version,
				})
			}
			for (const entry of artifacts) {
				const key = JSON.stringify([entry.category, entry.name])
				const held = effective.get(key)
				if (held === undefined || held.version < entry.version) {
					effective.set(key, {
						category: entry.category,
						name: entry.name,
						version: entry.version,
					})
				}
			}
			return {
				artifacts: artifacts.map((entry) => hydrateMemoryArtifact(entry)),
				claims: claims.map((entry) => hydrateMemoryClaim(entry)),
				edges: edges.map((entry) => hydrateMemoryEdge(entry)),
				episodes: episodes.map((entry) => hydrateMemoryEpisode(entry)),
				supports: supports.map((entry) => ({ claim: entry.claim, episode: entry.episode })),
				grounds: grounds.map((entry) => ({ edge: entry.edge, episode: entry.episode })),
				watermarks: [...effective.values()].sort(
					(left, right) =>
						comparePrimitives(left.category, right.category) ||
						comparePrimitives(left.name, right.name),
				),
			}
		}, opOptions)
	}

	restore(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void> {
		return this.#store.seed(snapshot, options)
	}

	clear(options?: OperationOptions): Promise<void> {
		return this.#store.empty(options)
	}

	destroy(): Promise<void> {
		return this.#store.destroy(() => undefined)
	}
}
