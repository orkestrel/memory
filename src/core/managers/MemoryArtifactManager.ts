import type { Condition, OperationOptions, RowOf } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type { MemoryStore } from '../MemoryStore.js'
import type { MEMORY_TABLES } from '../schemas.js'
import type {
	MemoryArtifact,
	MemoryArtifactInput,
	MemoryArtifactKey,
	MemoryArtifactManagerEventMap,
	MemoryArtifactManagerInterface,
	MemoryArtifactManagerOptions,
	MemoryArtifactQuery,
} from '../types.js'
import {
	canonicalStringify,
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
import { MAXIMUM_MEMORY_LIMIT, MEMORY_LINEAGE_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { isMemoryArtifactInput, isMemoryArtifactKey } from '../validators.js'

/**
 * Manages versioned artifacts, ancestor lineage traversal, and lifecycle events inside {@link Memory}.
 *
 * @remarks
 * Kept internal to `Memory` so callers only access artifacts through a shared serialized transaction queue.
 */
export class MemoryArtifactManager implements MemoryArtifactManagerInterface {
	readonly #store: MemoryStore
	readonly #emitter: Emitter<MemoryArtifactManagerEventMap>

	constructor(store: MemoryStore, options?: MemoryArtifactManagerOptions) {
		this.#store = store
		this.#emitter = new Emitter<MemoryArtifactManagerEventMap>(
			pickDefined({ on: options?.on, error: options?.error }),
		)
	}

	get emitter(): EmitterInterface<MemoryArtifactManagerEventMap> {
		return this.#emitter
	}

	async artifact(
		key: MemoryArtifactKey,
		options?: OperationOptions,
	): Promise<MemoryArtifact | undefined> {
		this.#store.alive()
		if (!isMemoryArtifactKey(key)) {
			throw new MemoryError('Invalid artifact key', { code: 'VALUE', context: { key } })
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const table = db.table('artifacts')
			if (key.version !== undefined) {
				const row = await table.get(JSON.stringify([key.category, key.name, key.version]))
				return row === undefined ? undefined : this.#hydrate(row)
			}
			const rows = await table.records(
				{
					conditions: [
						{ column: 'category', operator: 'equals', values: [key.category], connector: 'and' },
						{ column: 'name', operator: 'equals', values: [key.name], connector: 'and' },
					],
					order: [{ column: 'version', direction: 'descending' }],
					limit: 1,
				},
				opOptions,
			)
			const latest = rows[0]
			return latest === undefined ? undefined : this.#hydrate(latest)
		}, opOptions)
	}

	async artifacts(query?: MemoryArtifactQuery): Promise<readonly MemoryArtifact[]> {
		this.#store.alive()
		const resolved =
			query === undefined
				? undefined
				: resolveOptionFields(
						query,
						{
							category: optionalOption(
								(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
							),
							name: optionalOption(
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
						{ door: 'Memory.artifacts.artifacts', refuse: (fault) => this.#store.refuse(fault) },
					)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		const limit = this.#store.bound(resolved?.limit)
		const offset = this.#store.skip(resolved?.offset)
		const conditions: Condition[] = []
		if (resolved?.category !== undefined) {
			conditions.push({
				column: 'category',
				operator: 'equals',
				values: [resolved.category],
				connector: 'and',
			})
		}
		if (resolved?.name !== undefined) {
			conditions.push({
				column: 'name',
				operator: 'equals',
				values: [resolved.name],
				connector: 'and',
			})
		}
		return this.#store.execute(async (db) => {
			const rows = await db.table('artifacts').records(
				{
					...(conditions.length === 0 ? {} : { conditions }),
					order: [
						{ column: 'category', direction: 'ascending' },
						{ column: 'name', direction: 'ascending' },
						{ column: 'version', direction: 'ascending' },
					],
					limit,
					offset,
				},
				opOptions,
			)
			return rows.map((row) => this.#hydrate(row))
		}, opOptions)
	}

	async lineage(
		key: MemoryArtifactKey,
		options?: OperationOptions,
	): Promise<readonly MemoryArtifact[]> {
		this.#store.alive()
		if (!isMemoryArtifactKey(key)) {
			throw new MemoryError('Invalid artifact key', { code: 'VALUE', context: { key } })
		}
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const table = db.table('artifacts')
			const start =
				key.version !== undefined
					? await table.get(JSON.stringify([key.category, key.name, key.version]))
					: (
							await table.records(
								{
									conditions: [
										{
											column: 'category',
											operator: 'equals',
											values: [key.category],
											connector: 'and',
										},
										{ column: 'name', operator: 'equals', values: [key.name], connector: 'and' },
									],
									order: [{ column: 'version', direction: 'descending' }],
									limit: 1,
								},
								opOptions,
							)
						)[0]
			if (start === undefined) return []
			const chain: MemoryArtifact[] = [this.#hydrate(start)]
			const visited = new Set<string>([start.id])
			for (let hop = 0; hop <= MEMORY_LINEAGE_LIMIT; hop += 1) {
				const current = chain.at(-1)
				if (current === undefined || current.parent === undefined) break
				if (visited.has(current.parent)) break
				if (hop === MEMORY_LINEAGE_LIMIT) {
					throw new MemoryError('Artifact lineage exceeded maximum hop limit', {
						code: 'LIMIT',
						context: { limit: MEMORY_LINEAGE_LIMIT, id: current.id },
					})
				}
				this.#store.abort(opOptions?.signal)
				const ancestor = await table.get(current.parent)
				if (ancestor === undefined) break
				visited.add(ancestor.id)
				chain.push(this.#hydrate(ancestor))
			}
			return chain
		}, opOptions)
	}

	async add(input: MemoryArtifactInput, options?: OperationOptions): Promise<MemoryArtifact> {
		this.#store.alive()
		if (!isMemoryArtifactInput(input)) {
			throw new MemoryError('Invalid artifact input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const table = tx.table('artifacts')
			if (input.parent !== undefined && !(await table.has(input.parent))) {
				throw new MemoryError('Artifact parent does not exist', {
					code: 'MISSING',
					context: { parent: input.parent },
				})
			}
			const rows = await table.records(
				{
					conditions: [
						{ column: 'category', operator: 'equals', values: [input.category], connector: 'and' },
						{ column: 'name', operator: 'equals', values: [input.name], connector: 'and' },
					],
					order: [{ column: 'version', direction: 'descending' }],
					limit: 1,
				},
				opOptions,
			)
			const latest = rows[0]
			if (
				latest !== undefined &&
				latest.hash === input.hash &&
				latest.parent === input.parent &&
				canonicalStringify(latest.payload) === canonicalStringify(input.payload)
			) {
				return this.#hydrate(latest)
			}
			if (latest !== undefined && latest.version >= Number.MAX_SAFE_INTEGER) {
				throw new MemoryError('Artifact version exceeded maximum safe integer', {
					code: 'LIMIT',
					context: { category: input.category, name: input.name, version: latest.version },
				})
			}
			const version = latest === undefined ? 1 : latest.version + 1
			const id = JSON.stringify([input.category, input.name, version])
			const row: RowOf<typeof MEMORY_TABLES.artifacts> = {
				id,
				category: input.category,
				name: input.name,
				version,
				hash: input.hash,
				...pickDefined({ parent: input.parent }),
				payload: cloneJSONValue(input.payload),
				time: this.#store.now(),
			}
			await table.add(row, opOptions)
			defer(() => {
				this.#emitter.emit('add', id)
			})
			return this.#hydrate(row)
		}, opOptions)
	}

	async remove(key: MemoryArtifactKey, options?: OperationOptions): Promise<boolean> {
		this.#store.alive()
		if (!isMemoryArtifactKey(key)) {
			throw new MemoryError('Invalid artifact key', { code: 'VALUE', context: { key } })
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const table = tx.table('artifacts')
			const targetId =
				key.version !== undefined
					? JSON.stringify([key.category, key.name, key.version])
					: (
							await table.records(
								{
									conditions: [
										{
											column: 'category',
											operator: 'equals',
											values: [key.category],
											connector: 'and',
										},
										{ column: 'name', operator: 'equals', values: [key.name], connector: 'and' },
									],
									order: [{ column: 'version', direction: 'descending' }],
									limit: 1,
								},
								opOptions,
							)
						)[0]?.id
			if (targetId === undefined) return false
			const removed = await table.remove(targetId, opOptions)
			if (removed) {
				defer(() => {
					this.#emitter.emit('remove', targetId)
				})
			}
			return removed
		}, opOptions)
	}

	#hydrate(row: RowOf<typeof MEMORY_TABLES.artifacts>): MemoryArtifact {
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
}
