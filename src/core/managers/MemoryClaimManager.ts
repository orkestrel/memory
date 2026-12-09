import type { Condition, OperationOptions } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	MemoryClaim,
	MemoryClaimInput,
	MemoryClaimManagerEventMap,
	MemoryClaimManagerInterface,
	MemoryClaimQuery,
	MemoryEpisode,
	MemoryRevisionInput,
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
import {
	cloneMemoryClaimInput,
	cloneMemoryRevisionInput,
	hydrateMemoryClaim,
	hydrateMemoryEpisode,
} from '../cloners.js'
import { MAXIMUM_MEMORY_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { encodeMemoryField } from '../helpers.js'
import { MEMORY_RELATIONS } from '../relations.js'
import {
	isMemoryClaimInput,
	isMemoryClaimStatus,
	isMemoryEpisode,
	isMemoryFieldPath,
	isMemoryRevisionInput,
} from '../validators.js'

/**
 * Manages propositional claims with conflict preservation, AGM supersession, retraction,
 * and episode provenance inside {@link Memory}.
 *
 * @example
 * ```ts
 * import { MemoryClaimManager, MemoryStore } from '@orkestrel/memory'
 *
 * const store = new MemoryStore()
 * const claims = new MemoryClaimManager(store)
 * await claims.claims()
 * await store.destroy(() => undefined)
 * ```
 */
export class MemoryClaimManager implements MemoryClaimManagerInterface {
	readonly #store: MemoryStoreInterface

	constructor(store: MemoryStoreInterface) {
		this.#store = store
	}

	get emitter(): EmitterInterface<MemoryClaimManagerEventMap> {
		return this.#store.emitters.claims
	}

	async claim(id: string, options?: OperationOptions): Promise<MemoryClaim | undefined> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Claim id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const row = await db.table('claims').get(id)
			return row === undefined ? undefined : hydrateMemoryClaim(row)
		}, opOptions)
	}

	async claims(query?: MemoryClaimQuery): Promise<readonly MemoryClaim[]> {
		this.#store.alive()
		const resolved =
			query === undefined
				? undefined
				: resolveOptionFields(
						query,
						{
							subject: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							field: optionalOption(isMemoryFieldPath),
							status: optionalOption(isMemoryClaimStatus),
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
						{ door: 'Memory.claims.claims', refuse: (fault) => this.#store.refuse(fault) },
					)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		const limit = this.#store.bound(resolved?.limit)
		const offset = this.#store.offset(resolved?.offset)
		const conditions: Condition[] = []
		if (resolved?.subject !== undefined) {
			conditions.push({
				column: 'subject',
				operator: 'equals',
				values: [resolved.subject],
				connector: 'and',
			})
		}
		if (resolved?.field !== undefined) {
			conditions.push({
				column: 'field',
				operator: 'equals',
				values: [encodeMemoryField(resolved.field)],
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
			const rows = await db.table('claims').records(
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
			return rows.map((row) => hydrateMemoryClaim(row))
		}, opOptions)
	}

	async add(input: MemoryClaimInput, options?: OperationOptions): Promise<MemoryClaim> {
		this.#store.alive()
		if (!isMemoryClaimInput(input)) {
			throw new MemoryError('Invalid claim input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const copy = cloneMemoryClaimInput(input)
		return this.#store.transact(
			(tx, defer) => this.#store.claim(tx, copy, opOptions, defer),
			opOptions,
		)
	}

	async supersede(input: MemoryRevisionInput, options?: OperationOptions): Promise<MemoryClaim> {
		this.#store.alive()
		if (!isMemoryRevisionInput(input)) {
			throw new MemoryError('Invalid revision input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const copy = cloneMemoryRevisionInput(input)
		return this.#store.transact(
			(tx, defer) => this.#store.supersede(tx, copy, opOptions, defer),
			opOptions,
		)
	}

	async retract(id: string, options?: OperationOptions): Promise<boolean> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Claim id must be a non-empty string', {
				code: 'VALUE',
				context: { id },
			})
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const table = tx.table('claims')
			const row = await table.get(id)
			if (row === undefined || (row.status !== 'held' && row.status !== 'contested')) return false
			await table.update(id, { status: 'retracted', retired: this.#store.now() }, opOptions)
			defer(() => {
				this.#store.emitters.claims.emit('retract', id)
			})
			return true
		}, opOptions)
	}

	async sources(id: string, options?: OperationOptions): Promise<readonly MemoryEpisode[]> {
		this.#store.alive()
		if (!isNonEmptyString(id) || !id.isWellFormed()) {
			throw new MemoryError('Claim id must be a non-empty string', {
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
				.repository('claims')
				.load(id, { sources: true }, opOptions)
			if (loaded === undefined || !isArray(loaded.sources)) return []
			return loaded.sources
				.flatMap((entry) => (isMemoryEpisode(entry) ? [entry] : []))
				.map((episode) => hydrateMemoryEpisode(episode))
				.sort((left, right) => left.time - right.time || comparePrimitives(left.id, right.id))
		}, opOptions)
	}
}
