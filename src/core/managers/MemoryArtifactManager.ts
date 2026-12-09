import type { Condition, OperationOptions } from '@orkestrel/database'
import type { EmitterInterface } from '@orkestrel/emitter'
import type {
	MemoryArtifact,
	MemoryArtifactInput,
	MemoryArtifactKey,
	MemoryArtifactManagerEventMap,
	MemoryArtifactManagerInterface,
	MemoryArtifactQuery,
	MemoryStoreInterface,
} from '../types.js'
import {
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isSafeInteger,
	optionalOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { cloneMemoryArtifactInput, hydrateMemoryArtifact } from '../cloners.js'
import { MAXIMUM_MEMORY_LIMIT, MEMORY_LINEAGE_LIMIT } from '../constants.js'
import { MemoryError } from '../errors.js'
import { isMemoryArtifactInput, isMemoryArtifactKey } from '../validators.js'

/**
 * Manages versioned artifacts, ancestor lineage traversal, and lifecycle events inside {@link Memory}.
 *
 * @example
 * ```ts
 * import { MemoryArtifactManager, MemoryStore } from '@orkestrel/memory'
 *
 * const store = new MemoryStore()
 * const artifacts = new MemoryArtifactManager(store)
 * await artifacts.artifacts()
 * await store.destroy(() => undefined)
 * ```
 */
export class MemoryArtifactManager implements MemoryArtifactManagerInterface {
	readonly #store: MemoryStoreInterface

	constructor(store: MemoryStoreInterface) {
		this.#store = store
	}

	get emitter(): EmitterInterface<MemoryArtifactManagerEventMap> {
		return this.#store.emitters.artifacts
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
				return row === undefined ? undefined : hydrateMemoryArtifact(row)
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
			return latest === undefined ? undefined : hydrateMemoryArtifact(latest)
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
		const offset = this.#store.offset(resolved?.offset)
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
			return rows.map((row) => hydrateMemoryArtifact(row))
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
			const chain: MemoryArtifact[] = [hydrateMemoryArtifact(start)]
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
				this.#store.check(opOptions?.signal)
				const ancestor = await table.get(current.parent)
				if (ancestor === undefined) break
				visited.add(ancestor.id)
				chain.push(hydrateMemoryArtifact(ancestor))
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
		const copy = cloneMemoryArtifactInput(input)
		return this.#store.transact(
			(tx, defer) => this.#store.artifact(tx, copy, opOptions, defer),
			opOptions,
		)
	}

	async remove(key: MemoryArtifactKey, options?: OperationOptions): Promise<boolean> {
		this.#store.alive()
		if (!isMemoryArtifactKey(key)) {
			throw new MemoryError('Invalid artifact key', { code: 'VALUE', context: { key } })
		}
		const opOptions = this.#store.options(options)
		return this.#store.transact(async (tx, defer) => {
			const table = tx.table('artifacts')
			const target =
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
			if (target === undefined) return false
			const targetId = target.id
			const watermarks = tx.table('watermarks')
			const watermarkId = JSON.stringify([target.category, target.name])
			const watermark = await watermarks.get(watermarkId)
			const highest =
				watermark === undefined && key.version !== undefined
					? ((
							await table.records(
								{
									conditions: [
										{
											column: 'category',
											operator: 'equals',
											values: [target.category],
											connector: 'and',
										},
										{
											column: 'name',
											operator: 'equals',
											values: [target.name],
											connector: 'and',
										},
									],
									order: [{ column: 'version', direction: 'descending' }],
									limit: 1,
								},
								opOptions,
							)
						)[0]?.version ?? target.version)
					: target.version
			const floor = Math.max(target.version, highest)
			if (watermark === undefined || watermark.version < floor) {
				await watermarks.set(
					{
						id: watermarkId,
						category: target.category,
						name: target.name,
						version: floor,
					},
					opOptions,
				)
			}
			const removed = await table.remove(targetId, opOptions)
			if (removed) {
				defer(() => {
					this.#store.emitters.artifacts.emit('remove', targetId)
				})
			}
			return removed
		}, opOptions)
	}
}
