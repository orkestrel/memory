import type { Condition, OperationOptions, RowOf } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type { MemoryStore } from '../MemoryStore.js'
import type { MEMORY_TABLES } from '../schemas.js'
import type {
	MemoryEpisode,
	MemoryEpisodeInput,
	MemoryEpisodeManagerEventMap,
	MemoryEpisodeManagerInterface,
	MemoryEpisodeManagerOptions,
	MemoryEpisodeQuery,
} from '../types.js'
import {
	cloneJSONValue,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isSafeInteger,
	optionalOption,
	pickDefined,
	resolveOptionFields,
} from '@orkestrel/contract'
import { Emitter } from '@orkestrel/emitter'
import { MAXIMUM_MEMORY_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { isMemoryEpisodeInput } from '../validators.js'

/**
 * Manages append-only episodic event records inside {@link Memory}.
 *
 * @remarks
 * Kept internal to `Memory` so episodic writes share the serialized database boundary and post-commit emitter ordering.
 */
export class MemoryEpisodeManager implements MemoryEpisodeManagerInterface {
	readonly #store: MemoryStore
	readonly #emitter: Emitter<MemoryEpisodeManagerEventMap>

	constructor(store: MemoryStore, options?: MemoryEpisodeManagerOptions) {
		this.#store = store
		this.#emitter = new Emitter<MemoryEpisodeManagerEventMap>(
			pickDefined({ on: options?.on, error: options?.error }),
		)
	}

	get emitter(): EmitterInterface<MemoryEpisodeManagerEventMap> {
		return this.#emitter
	}

	async episode(id: string, options?: OperationOptions): Promise<MemoryEpisode | undefined> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Episode id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const row = await db.table('episodes').get(id)
			return row === undefined ? undefined : this.#hydrate(row)
		}, opOptions)
	}

	async episodes(query?: MemoryEpisodeQuery): Promise<readonly MemoryEpisode[]> {
		this.#store.alive()
		const resolved =
			query === undefined
				? undefined
				: resolveOptionFields(
						query,
						{
							session: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							category: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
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
						{ door: 'Memory.episodes.episodes', refuse: (fault) => this.#store.refuse(fault) },
					)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		const limit = this.#store.bound(resolved?.limit)
		const offset = this.#store.skip(resolved?.offset)
		const conditions: Condition[] = []
		if (resolved?.session !== undefined) {
			conditions.push({
				column: 'session',
				operator: 'equals',
				values: [resolved.session],
				connector: 'and',
			})
		}
		if (resolved?.category !== undefined) {
			conditions.push({
				column: 'category',
				operator: 'equals',
				values: [resolved.category],
				connector: 'and',
			})
		}
		return this.#store.execute(async (db) => {
			const rows = await db.table('episodes').records(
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

	async add(input: MemoryEpisodeInput, options?: OperationOptions): Promise<MemoryEpisode> {
		this.#store.alive()
		if (!isMemoryEpisodeInput(input)) {
			throw new MemoryError('Invalid episode input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const id = crypto.randomUUID()
			const row: RowOf<typeof MEMORY_TABLES.episodes> = {
				id,
				session: input.session,
				category: input.category,
				payload: cloneJSONValue(input.payload),
				time: this.#store.now(),
			}
			await tx.table('episodes').add(row, opOptions)
			defer(() => {
				this.#emitter.emit('add', id)
			})
			return this.#hydrate(row)
		}, opOptions)
	}

	#hydrate(row: RowOf<typeof MEMORY_TABLES.episodes>): MemoryEpisode {
		return {
			id: row.id,
			session: row.session,
			category: row.category,
			payload: cloneJSONValue(row.payload),
			time: row.time,
		}
	}
}
