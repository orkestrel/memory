import type { Condition, OperationOptions, OrderDirection } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	MemoryEpisode,
	MemoryEpisodeInput,
	MemoryEpisodeManagerEventMap,
	MemoryEpisodeManagerInterface,
	MemoryEpisodeQuery,
	MemoryStoreInterface,
} from '../types.js'
import {
	defaultOption,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isSafeInteger,
	optionalOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { cloneMemoryEpisodeInput, hydrateMemoryEpisode } from '../cloners.js'
import { MAXIMUM_MEMORY_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { isMemoryEpisodeInput } from '../validators.js'

/**
 * Manages append-only episodic event records inside {@link Memory}.
 *
 * @example
 * ```ts
 * import { MemoryEpisodeManager, MemoryStore } from '@orkestrel/memory'
 *
 * const store = new MemoryStore()
 * const episodes = new MemoryEpisodeManager(store)
 * await episodes.episodes()
 * await store.destroy(() => undefined)
 * ```
 */
export class MemoryEpisodeManager implements MemoryEpisodeManagerInterface {
	readonly #store: MemoryStoreInterface

	constructor(store: MemoryStoreInterface) {
		this.#store = store
	}

	get emitter(): EmitterInterface<MemoryEpisodeManagerEventMap> {
		return this.#store.emitters.episodes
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
			return row === undefined ? undefined : hydrateMemoryEpisode(row)
		}, opOptions)
	}

	async episodes(query?: MemoryEpisodeQuery): Promise<readonly MemoryEpisode[]> {
		this.#store.alive()
		const resolved = resolveOptionFields(
			query === undefined ? {} : query,
			{
				session: optionalOption(
					(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
				),
				category: optionalOption(
					(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
				),
				direction: defaultOption(
					(value): value is OrderDirection => value === 'ascending' || value === 'descending',
					'ascending',
				),
				since: optionalOption((value): value is number => isSafeInteger(value) && value >= 0),
				until: optionalOption((value): value is number => isSafeInteger(value) && value >= 0),
				limit: optionalOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
				),
				offset: optionalOption((value): value is number => isSafeInteger(value) && value >= 0),
				signal: optionalOption((value): value is AbortSignal => isInstance(value, AbortSignal)),
			},
			{ door: 'Memory.episodes.episodes', refuse: (fault) => this.#store.refuse(fault) },
		)
		const opOptions = resolved.signal === undefined ? undefined : { signal: resolved.signal }
		const limit = this.#store.bound(resolved.limit)
		const offset = this.#store.offset(resolved.offset)
		const conditions: Condition[] = []
		if (resolved.session !== undefined) {
			conditions.push({
				column: 'session',
				operator: 'equals',
				values: [resolved.session],
				connector: 'and',
			})
		}
		if (resolved.category !== undefined) {
			conditions.push({
				column: 'category',
				operator: 'equals',
				values: [resolved.category],
				connector: 'and',
			})
		}
		if (resolved.since !== undefined) {
			conditions.push({
				column: 'time',
				operator: 'from',
				values: [resolved.since],
				connector: 'and',
			})
		}
		if (resolved.until !== undefined) {
			conditions.push({
				column: 'time',
				operator: 'to',
				values: [resolved.until],
				connector: 'and',
			})
		}
		const direction = resolved.direction
		return this.#store.execute(async (db) => {
			const rows = await db.table('episodes').records(
				{
					...(conditions.length === 0 ? {} : { conditions }),
					order: [
						{ column: 'time', direction },
						{ column: 'id', direction },
					],
					limit,
					offset,
				},
				opOptions,
			)
			return rows.map((row) => hydrateMemoryEpisode(row))
		}, opOptions)
	}

	async add(input: MemoryEpisodeInput, options?: OperationOptions): Promise<MemoryEpisode> {
		this.#store.alive()
		if (!isMemoryEpisodeInput(input)) {
			throw new MemoryError('Invalid episode input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const copy = cloneMemoryEpisodeInput(input)
		return this.#store.transact(
			(tx, defer) => this.#store.episode(tx, copy, opOptions, defer),
			opOptions,
		)
	}
}
