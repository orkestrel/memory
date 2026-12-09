import type { Condition, OperationOptions, RowOf } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type { MemoryStore } from '../MemoryStore.js'
import type { MEMORY_TABLES } from '../schemas.js'
import type {
	MemoryClaim,
	MemoryClaimInput,
	MemoryClaimManagerEventMap,
	MemoryClaimManagerInterface,
	MemoryClaimManagerOptions,
	MemoryClaimQuery,
	MemoryClaimStatus,
	MemoryEpisode,
} from '../types.js'
import {
	canonicalStringify,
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
import { encodeMemoryField } from '../helpers.js'
import { parseMemoryField } from '../parsers.js'
import { MEMORY_RELATIONS } from '../relations.js'
import {
	isMemoryClaimInput,
	isMemoryClaimStatus,
	isMemoryEpisode,
	isMemoryFieldPath,
} from '../validators.js'

/**
 * Manages propositional claims with AGM belief contraction and episode provenance inside {@link Memory}.
 *
 * @remarks
 * Kept internal to `Memory` so every claim revision and junction write commits atomically inside a serialized transaction.
 */
export class MemoryClaimManager implements MemoryClaimManagerInterface {
	readonly #store: MemoryStore
	readonly #emitter: Emitter<MemoryClaimManagerEventMap>

	constructor(store: MemoryStore, options?: MemoryClaimManagerOptions) {
		this.#store = store
		this.#emitter = new Emitter<MemoryClaimManagerEventMap>(
			pickDefined({ on: options?.on, error: options?.error }),
		)
	}

	get emitter(): EmitterInterface<MemoryClaimManagerEventMap> {
		return this.#emitter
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
			return row === undefined ? undefined : this.#hydrate(row)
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
		const offset = this.#store.skip(resolved?.offset)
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
			return rows.map((row) => this.#hydrate(row))
		}, opOptions)
	}

	async add(input: MemoryClaimInput, options?: OperationOptions): Promise<MemoryClaim> {
		this.#store.alive()
		if (!isMemoryClaimInput(input)) {
			throw new MemoryError('Invalid claim input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const encodedField = encodeMemoryField(input.field)
		return this.#store.transact(async (tx, defer) => {
			if (input.episode !== undefined && !(await tx.table('episodes').has(input.episode))) {
				throw new MemoryError('Grounding episode does not exist', {
					code: 'MISSING',
					context: { episode: input.episode },
				})
			}
			const claimsTable = tx.table('claims')
			const repository = createRelationManager({
				storage: tx,
				relations: MEMORY_RELATIONS,
			}).repository('claims')
			const held = await claimsTable.records(
				{
					conditions: [
						{ column: 'subject', operator: 'equals', values: [input.subject], connector: 'and' },
						{ column: 'field', operator: 'equals', values: [encodedField], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					limit: 1,
				},
				opOptions,
			)
			const existing = held[0]
			if (
				existing !== undefined &&
				canonicalStringify(existing.value) === canonicalStringify(input.value)
			) {
				if (
					input.episode !== undefined &&
					!(await tx.table('supports').has(computeLinkKey(existing.id, input.episode)))
				) {
					await repository.link(existing.id, 'sources', input.episode, opOptions)
				}
				if (input.confidence !== undefined && input.confidence !== existing.confidence) {
					await claimsTable.update(existing.id, { confidence: input.confidence }, opOptions)
					return this.#hydrate({ ...existing, confidence: input.confidence })
				}
				return this.#hydrate(existing)
			}
			const now = this.#store.now()
			if (existing !== undefined) {
				await claimsTable.update(existing.id, { status: 'superseded', retired: now }, opOptions)
			}
			const id = crypto.randomUUID()
			const status: MemoryClaimStatus = 'held'
			const row: RowOf<typeof MEMORY_TABLES.claims> = {
				id,
				subject: input.subject,
				field: encodedField,
				value: cloneJSONValue(input.value),
				confidence: input.confidence ?? 1,
				status,
				...pickDefined({ predecessor: existing?.id }),
				time: now,
			}
			await claimsTable.add(row, opOptions)
			if (input.episode !== undefined) {
				await repository.link(id, 'sources', input.episode, opOptions)
			}
			defer(() => {
				this.#emitter.emit('add', id)
			})
			if (existing !== undefined) {
				defer(() => {
					this.#emitter.emit('supersede', id, existing.id)
				})
			}
			return this.#hydrate(row)
		}, opOptions)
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

	#hydrate(row: RowOf<typeof MEMORY_TABLES.claims>): MemoryClaim {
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
}
