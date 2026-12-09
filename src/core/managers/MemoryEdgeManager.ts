import type { Condition, OperationOptions, RowOf } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type { MemoryStore } from '../MemoryStore.js'
import type { MEMORY_TABLES } from '../schemas.js'
import type {
	MemoryEdge,
	MemoryEdgeInput,
	MemoryEdgeManagerEventMap,
	MemoryEdgeManagerInterface,
	MemoryEdgeManagerOptions,
	MemoryEdgeQuery,
	MemoryEdgeStatus,
	MemoryEpisode,
} from '../types.js'
import {
	cloneJSONValue,
	comparePrimitives,
	isArray,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isSafeInteger,
	optionalOption,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import { Emitter } from '@orkestrel/emitter'
import { computeLinkKey, createRelationManager } from '@orkestrel/relation'
import { MAXIMUM_MEMORY_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { MEMORY_RELATIONS } from '../relations.js'
import { isMemoryEdgeInput, isMemoryEdgeStatus, isMemoryEpisode } from '../validators.js'

/**
 * Manages directed relational subject edges and episode provenance inside {@link Memory}.
 *
 * @remarks
 * Kept internal to `Memory` so edge upserts, reactivations, retractions, and junction writes execute through a serialized transaction boundary.
 */
export class MemoryEdgeManager implements MemoryEdgeManagerInterface {
	readonly #store: MemoryStore
	readonly #emitter: Emitter<MemoryEdgeManagerEventMap>

	constructor(store: MemoryStore, options?: MemoryEdgeManagerOptions) {
		this.#store = store
		this.#emitter = new Emitter<MemoryEdgeManagerEventMap>(
			pickDefined({ on: options?.on, error: options?.error }),
		)
	}

	get emitter(): EmitterInterface<MemoryEdgeManagerEventMap> {
		return this.#emitter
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
			return row === undefined ? undefined : this.#hydrate(row)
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
		const offset = this.#store.skip(resolved?.offset)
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
			return rows.map((row) => this.#hydrate(row))
		}, opOptions)
	}

	async add(input: MemoryEdgeInput, options?: OperationOptions): Promise<MemoryEdge> {
		this.#store.alive()
		if (!isMemoryEdgeInput(input)) {
			throw new MemoryError('Invalid edge input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const id = JSON.stringify([input.source, input.label, input.target])
		return this.#store.transact(async (tx, defer) => {
			if (input.episode !== undefined && !(await tx.table('episodes').has(input.episode))) {
				throw new MemoryError('Grounding episode does not exist', {
					code: 'MISSING',
					context: { episode: input.episode },
				})
			}
			const edgesTable = tx.table('edges')
			const repository = createRelationManager({
				storage: tx,
				relations: MEMORY_RELATIONS,
			}).repository('edges')
			const existing = await edgesTable.get(id)
			if (existing === undefined) {
				const status: MemoryEdgeStatus = 'held'
				const row: RowOf<typeof MEMORY_TABLES.edges> = {
					id,
					source: input.source,
					label: input.label,
					target: input.target,
					confidence: input.confidence ?? 1,
					status,
					time: this.#store.now(),
				}
				await edgesTable.add(row, opOptions)
				if (input.episode !== undefined) {
					await repository.link(id, 'sources', input.episode, opOptions)
				}
				defer(() => {
					this.#emitter.emit('add', id)
				})
				return this.#hydrate(row)
			}
			if (existing.status === 'retracted') {
				const status: MemoryEdgeStatus = 'held'
				// Use set without retired so the optional property stays absent across every driver.
				const row: RowOf<typeof MEMORY_TABLES.edges> = {
					id,
					source: input.source,
					label: input.label,
					target: input.target,
					confidence: input.confidence ?? existing.confidence,
					status,
					time: this.#store.now(),
				}
				await edgesTable.set(row, opOptions)
				if (
					input.episode !== undefined &&
					!(await tx.table('grounds').has(computeLinkKey(id, input.episode)))
				) {
					await repository.link(id, 'sources', input.episode, opOptions)
				}
				defer(() => {
					this.#emitter.emit('add', id)
				})
				return this.#hydrate(row)
			}
			if (
				input.episode !== undefined &&
				!(await tx.table('grounds').has(computeLinkKey(id, input.episode)))
			) {
				await repository.link(id, 'sources', input.episode, opOptions)
			}
			if (input.confidence !== undefined && input.confidence !== existing.confidence) {
				const row: RowOf<typeof MEMORY_TABLES.edges> = {
					id: existing.id,
					source: existing.source,
					label: existing.label,
					target: existing.target,
					confidence: input.confidence,
					status: 'held',
					time: existing.time,
				}
				await edgesTable.set(row, opOptions)
				return this.#hydrate(row)
			}
			return this.#hydrate(existing)
		}, opOptions)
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
				this.#emitter.emit('retract', id)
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
				.map((episode) => ({
					id: episode.id,
					session: episode.session,
					category: episode.category,
					payload: cloneJSONValue(episode.payload),
					time: episode.time,
				}))
				.sort((left, right) => left.time - right.time || comparePrimitives(left.id, right.id))
		}, opOptions)
	}

	#hydrate(row: RowOf<typeof MEMORY_TABLES.edges>): MemoryEdge {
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
