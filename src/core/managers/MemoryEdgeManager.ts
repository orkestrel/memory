import type { Condition, OperationOptions } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	MemoryEdge,
	MemoryEdgeInput,
	MemoryEdgeManagerEventMap,
	MemoryEdgeManagerInterface,
	MemoryEdgeQuery,
	MemoryEpisode,
	MemoryStoreInterface,
} from '../types.js'
import {
	comparePrimitives,
	isArray,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isSafeInteger,
	optionalOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { createRelationManager } from '@orkestrel/relation'
import { cloneMemoryEdgeInput, hydrateMemoryEdge, hydrateMemoryEpisode } from '../cloners.js'
import { MAXIMUM_MEMORY_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { MEMORY_RELATIONS } from '../relations.js'
import { isMemoryEdgeInput, isMemoryEdgeStatus, isMemoryEpisode } from '../validators.js'

/**
 * Manages directed relational subject edges and episode provenance inside {@link Memory}.
 *
 * @example
 * ```ts
 * import { MemoryEdgeManager, MemoryStore } from '@orkestrel/memory'
 *
 * const store = new MemoryStore()
 * const edges = new MemoryEdgeManager(store)
 * await edges.edges()
 * await store.destroy(() => undefined)
 * ```
 */
export class MemoryEdgeManager implements MemoryEdgeManagerInterface {
	readonly #store: MemoryStoreInterface

	constructor(store: MemoryStoreInterface) {
		this.#store = store
	}

	get emitter(): EmitterInterface<MemoryEdgeManagerEventMap> {
		return this.#store.emitters.edges
	}

	async edge(id: string, options?: OperationOptions): Promise<MemoryEdge | undefined> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Edge id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const row = await db.table('edges').get(id)
			return row === undefined ? undefined : hydrateMemoryEdge(row)
		}, opOptions)
	}

	async edges(query?: MemoryEdgeQuery): Promise<readonly MemoryEdge[]> {
		this.#store.alive()
		const resolved =
			query === undefined
				? undefined
				: resolveOptionFields(
						query,
						{
							source: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							target: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							label: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							status: optionalOption(isMemoryEdgeStatus),
							limit: optionalOption(
								(value): value is number =>
									isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
							),
							offset: optionalOption(
								(value): value is number => isSafeInteger(value) && value >= 0,
							),
							signal: optionalOption((value): value is AbortSignal =>
								isInstance(value, AbortSignal),
							),
						},
						{ door: 'Memory.edges.edges', refuse: (fault) => this.#store.refuse(fault) },
					)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		const limit = this.#store.bound(resolved?.limit)
		const offset = this.#store.offset(resolved?.offset)
		const conditions: Condition[] = []
		if (resolved?.source !== undefined) {
			conditions.push({
				column: 'source',
				operator: 'equals',
				values: [resolved.source],
				connector: 'and',
			})
		}
		if (resolved?.target !== undefined) {
			conditions.push({
				column: 'target',
				operator: 'equals',
				values: [resolved.target],
				connector: 'and',
			})
		}
		if (resolved?.label !== undefined) {
			conditions.push({
				column: 'label',
				operator: 'equals',
				values: [resolved.label],
				connector: 'and',
			})
		}
		if (resolved?.status !== undefined) {
			conditions.push({
				column: 'status',
				operator: 'equals',
				values: [resolved.status],
				connector: 'and',
			})
		}
		return this.#store.execute(async (db) => {
			const rows = await db.table('edges').records(
				{
					...(conditions.length === 0 ? {} : { conditions }),
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
					limit,
					offset,
				},
				opOptions,
			)
			return rows.map((row) => hydrateMemoryEdge(row))
		}, opOptions)
	}

	async add(input: MemoryEdgeInput, options?: OperationOptions): Promise<MemoryEdge> {
		this.#store.alive()
		if (!isMemoryEdgeInput(input)) {
			throw new MemoryError('Invalid edge input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const copy = cloneMemoryEdgeInput(input)
		return this.#store.transact(
			(tx, defer) => this.#store.edge(tx, copy, opOptions, defer),
			opOptions,
		)
	}

	async retract(id: string, options?: OperationOptions): Promise<boolean> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Edge id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const table = tx.table('edges')
			const row = await table.get(id)
			if (row === undefined || row.status !== 'held') return false
			await table.update(id, { status: 'retracted', retired: this.#store.now() }, opOptions)
			defer(() => {
				this.#store.emitters.edges.emit('retract', id)
			})
			return true
		}, opOptions)
	}

	async sources(id: string, options?: OperationOptions): Promise<readonly MemoryEpisode[]> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Edge id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const loaded = await createRelationManager({
				storage: db,
				relations: MEMORY_RELATIONS,
			})
				.repository('edges')
				.load(id, { sources: true }, opOptions)
			if (loaded === undefined || !isArray(loaded.sources)) return []
			return loaded.sources
				.flatMap((entry) => (isMemoryEpisode(entry) ? [entry] : []))
				.map((episode) => hydrateMemoryEpisode(episode))
				.sort((left, right) => left.time - right.time || comparePrimitives(left.id, right.id))
		}, opOptions)
	}
}
