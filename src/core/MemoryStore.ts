import type { OptionFault } from '@orkestrel/contract'
import type {
	DatabaseInterface,
	DatabaseOperation,
	DatabaseStorageInterface,
	DriverInterface,
	OperationOptions,
	RowOf,
} from '@orkestrel/database'
import type { EmitterErrorHandler, EmitterHooks } from '@orkestrel/emitter'
import type { EmbedderInterface } from '@orkestrel/vector'
import type {
	MemoryArtifact,
	MemoryArtifactInput,
	MemoryArtifactManagerEventMap,
	MemoryClaim,
	MemoryClaimInput,
	MemoryClaimManagerEventMap,
	MemoryClaimStatus,
	MemoryEdge,
	MemoryEdgeInput,
	MemoryEdgeManagerEventMap,
	MemoryEdgeStatus,
	MemoryEpisode,
	MemoryEpisodeInput,
	MemoryEpisodeManagerEventMap,
	MemoryOptions,
	MemoryRevisionInput,
	MemorySnapshot,
	MemoryStoreEmitterMap,
	MemoryStoreInterface,
} from './types.js'
import {
	canonicalStringify,
	cloneJSONValue,
	comparePrimitives,
	defaultOption,
	holds,
	INTRINSICS,
	isFunction,
	isInstance,
	isNonNegativeInteger,
	isObject,
	isSafeInteger,
	optionalGroupOption,
	optionalOption,
	pickDefined,
	recordOf,
	resolveOptionFields,
} from '@orkestrel/contract'
import { createDatabase, createInMemoryDriver, isDatabaseError } from '@orkestrel/database'
import { Emitter } from '@orkestrel/emitter'
import { computeLinkKey, createRelationManager } from '@orkestrel/relation'
import { isEmbedderModel, isVectorDriver } from '@orkestrel/vector'
import {
	captureMemorySnapshot,
	hydrateMemoryArtifact,
	hydrateMemoryClaim,
	hydrateMemoryEdge,
	hydrateMemoryEpisode,
} from './cloners.js'
import { DEFAULT_MEMORY_LIMIT, MAXIMUM_MEMORY_LIMIT } from './constants.js'
import { MemoryError } from './errors.js'
import {
	computeMemoryMaximumTimestamp,
	encodeMemoryField,
	refuseMemoryClaimOverlap,
} from './helpers.js'
import { MEMORY_RELATIONS } from './relations.js'
import { MEMORY_INDEXES, MEMORY_SKETCH_TABLE, MEMORY_TABLES } from './schemas.js'
import { isTextVectorizer } from './validators.js'

/**
 * Coordinates the internal database, FIFO transaction serialization, post-commit
 * event flush deferral, option normalization, shared write primitives, and lifecycle teardown for {@link Memory}.
 *
 * @example
 * ```ts
 * import { MemoryStore } from '@orkestrel/memory'
 *
 * const store = new MemoryStore()
 * await store.execute(async () => 'ready')
 * await store.destroy(() => undefined)
 * ```
 */
export class MemoryStore implements MemoryStoreInterface {
	readonly #database: DatabaseInterface<
		typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE }
	>
	readonly #batchable: boolean
	readonly #limit: number
	readonly #emitters: MemoryStoreEmitterMap
	#pendingSnapshot: MemorySnapshot | undefined
	#clockSynced = false
	#tail: Promise<void> = Promise.resolve()
	#lastTime = 0
	#destroyed = false
	#destroyPromise: Promise<void> | undefined

	constructor(options?: MemoryOptions) {
		const snapshots = new Map<unknown, MemorySnapshot>()
		const resolved = resolveOptionFields(
			options,
			{
				driver: optionalOption((value): value is DriverInterface =>
					holds(
						() =>
							isObject(value) &&
							['open', 'close', 'read', 'write', 'insert', 'delete', 'keys', 'scan', 'clear'].every(
								(method) => isFunction(INTRINSICS.reflect.read(value, method)),
							),
					),
				),
				snapshot: optionalOption((value): value is MemorySnapshot => {
					const owned = captureMemorySnapshot(value)
					if (owned === undefined) return false
					snapshots.set(value, owned)
					return true
				}),
				limit: defaultOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
					DEFAULT_MEMORY_LIMIT,
				),
				vectorizer: optionalOption(isTextVectorizer),
				embedder: optionalOption((value): value is EmbedderInterface<string> =>
					holds(() => {
						if (!isObject(value)) return false
						const model: unknown = INTRINSICS.reflect.read(value, 'model')
						const embed: unknown = INTRINSICS.reflect.read(value, 'embed')
						const coverage: unknown = INTRINSICS.reflect.read(value, 'coverage')
						return (
							isEmbedderModel(model) &&
							isFunction(embed) &&
							(coverage === undefined || isFunction(coverage))
						)
					}),
				),
				vector: optionalGroupOption({
					driver: optionalOption(isVectorDriver),
					threshold: optionalOption(
						(value): value is number =>
							typeof value === 'number' && Number.isFinite(value) && value >= -1 && value <= 1,
					),
				}),
				artifacts: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryArtifactManagerEventMap> =>
						recordOf({ add: isFunction, remove: isFunction }, ['add', 'remove'])(value),
					),
					error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				}),
				claims: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryClaimManagerEventMap> =>
						recordOf(
							{
								add: isFunction,
								corroborate: isFunction,
								contest: isFunction,
								supersede: isFunction,
								retract: isFunction,
							},
							['add', 'corroborate', 'contest', 'supersede', 'retract'],
						)(value),
					),
					error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				}),
				edges: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryEdgeManagerEventMap> =>
						recordOf({ add: isFunction, retract: isFunction }, ['add', 'retract'])(value),
					),
					error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				}),
				episodes: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryEpisodeManagerEventMap> =>
						recordOf({ add: isFunction }, ['add'])(value),
					),
					error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				}),
			},
			{ door: 'Memory', refuse: (fault) => this.refuse(fault) },
		)
		this.#limit = resolved.limit
		this.#emitters = Object.freeze({
			artifacts: new Emitter<MemoryArtifactManagerEventMap>(
				pickDefined({ on: resolved.artifacts?.on, error: resolved.artifacts?.error }),
			),
			claims: new Emitter<MemoryClaimManagerEventMap>(
				pickDefined({ on: resolved.claims?.on, error: resolved.claims?.error }),
			),
			edges: new Emitter<MemoryEdgeManagerEventMap>(
				pickDefined({ on: resolved.edges?.on, error: resolved.edges?.error }),
			),
			episodes: new Emitter<MemoryEpisodeManagerEventMap>(
				pickDefined({ on: resolved.episodes?.on, error: resolved.episodes?.error }),
			),
		})
		if (resolved.snapshot !== undefined) {
			this.#pendingSnapshot =
				snapshots.get(resolved.snapshot) ?? captureMemorySnapshot(resolved.snapshot)
		}
		const driver = resolved.driver ?? createInMemoryDriver()
		this.#batchable = isFunction(driver.batch) || isFunction(driver.transaction)
		this.#database = createDatabase({
			driver,
			tables: { ...MEMORY_TABLES, sketches: MEMORY_SKETCH_TABLE },
			indexes: MEMORY_INDEXES,
		})
	}

	get emitters(): MemoryStoreEmitterMap {
		return this.#emitters
	}

	alive(): void {
		if (this.#destroyed) {
			throw new MemoryError('Memory has been destroyed', { code: 'DESTROYED' })
		}
	}

	now(): number {
		if (this.#lastTime >= Number.MAX_SAFE_INTEGER) {
			throw new MemoryError('Memory store clock exceeded maximum safe integer', {
				code: 'LIMIT',
				context: { time: this.#lastTime },
			})
		}
		const next = Math.max(Date.now(), this.#lastTime + 1)
		this.#lastTime = next
		return next
	}

	bound(limit?: number): number {
		if (limit === undefined) return this.#limit
		if (!isNonNegativeInteger(limit) || limit < 1 || limit > MAXIMUM_MEMORY_LIMIT) {
			throw new MemoryError(`Limit must be an integer between 1 and ${MAXIMUM_MEMORY_LIMIT}`, {
				code: 'LIMIT',
				context: { limit, max: MAXIMUM_MEMORY_LIMIT },
			})
		}
		return limit
	}

	offset(value?: number): number {
		if (value === undefined) return 0
		if (!isSafeInteger(value) || value < 0) {
			throw new MemoryError('Offset must be a non-negative safe integer', {
				code: 'LIMIT',
				context: { offset: value },
			})
		}
		return value
	}

	check(signal?: AbortSignal): void {
		if (signal?.aborted) {
			throw new MemoryError('Memory operation aborted', {
				code: 'ABORT',
				context: { reason: signal.reason },
			})
		}
	}

	refuse(fault: OptionFault): MemoryError {
		const head = typeof fault.path === 'string' ? fault.path : fault.path[0]
		if (fault.reason === 'invalid' && (head === 'limit' || head === 'offset')) {
			return new MemoryError(
				head === 'limit'
					? `Limit must be an integer between 1 and ${MAXIMUM_MEMORY_LIMIT}`
					: 'Offset must be a non-negative safe integer',
				{
					code: 'LIMIT',
					context: pickDefined({ path: fault.path, key: fault.key, received: fault.received }),
				},
			)
		}
		if (fault.reason === 'invalid' && head === 'snapshot') {
			return new MemoryError('Invalid memory snapshot', {
				code: 'SNAPSHOT',
				context: pickDefined({ path: fault.path }),
			})
		}
		const message =
			fault.key === undefined
				? `Invalid Memory option (${fault.reason})`
				: `Invalid Memory option '${fault.key}' (${fault.reason})`
		return new MemoryError(message, {
			code: 'VALUE',
			...(fault.cause === undefined ? {} : { cause: fault.cause }),
			context: pickDefined({ path: fault.path, key: fault.key, reason: fault.reason }),
		})
	}

	options(value?: OperationOptions): OperationOptions | undefined {
		if (value === undefined) return undefined
		const resolved = resolveOptionFields(
			value,
			{
				signal: optionalOption((entry): entry is AbortSignal => isInstance(entry, AbortSignal)),
			},
			{ door: 'Memory', refuse: (fault) => this.refuse(fault) },
		)
		return resolved.signal === undefined ? undefined : { signal: resolved.signal }
	}

	freeze<T>(value: T): T {
		const stack: unknown[] = [value]
		const seen = new Set<object>()
		while (stack.length > 0) {
			const item = stack.pop()
			if (!isObject(item) || seen.has(item)) continue
			seen.add(item)
			Object.freeze(item)
			for (const child of Object.values(item)) stack.push(child)
		}
		return value
	}

	async execute<R>(
		work: (
			database: DatabaseInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options?: OperationOptions,
	): Promise<R> {
		return this.#execute(work, options, false)
	}

	async transact<R>(
		work: (
			storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options?: OperationOptions,
	): Promise<R> {
		return this.#transact(work, options, false)
	}

	async episode(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryEpisodeInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryEpisode> {
		const episodesTable = storage.table('episodes')
		if (input.id !== undefined && (await episodesTable.has(input.id))) {
			throw new MemoryError('Episode id already exists', {
				code: 'VALUE',
				context: { id: input.id },
			})
		}
		const id = input.id ?? crypto.randomUUID()
		const row: RowOf<typeof MEMORY_TABLES.episodes> = {
			id,
			session: input.session,
			category: input.category,
			payload: cloneJSONValue(input.payload),
			time: this.now(),
		}
		await episodesTable.add(row, options)
		defer(() => {
			this.#emitters.episodes.emit('add', id)
		})
		return hydrateMemoryEpisode(row)
	}

	async artifact(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryArtifactInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryArtifact> {
		const table = storage.table('artifacts')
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
			options,
		)
		const latest = rows[0]
		if (
			latest !== undefined &&
			latest.hash === input.hash &&
			latest.parent === input.parent &&
			canonicalStringify(latest.payload) === canonicalStringify(input.payload)
		) {
			return hydrateMemoryArtifact(latest)
		}
		const watermarks = storage.table('watermarks')
		const watermarkId = JSON.stringify([input.category, input.name])
		const issued = Math.max((await watermarks.get(watermarkId))?.version ?? 0, latest?.version ?? 0)
		if (issued >= Number.MAX_SAFE_INTEGER) {
			throw new MemoryError('Artifact version exceeded maximum safe integer', {
				code: 'LIMIT',
				context: { category: input.category, name: input.name, version: issued },
			})
		}
		const version = issued + 1
		const id = JSON.stringify([input.category, input.name, version])
		if (input.parent !== undefined) {
			const seen = new Set<string>()
			const chain: string[] = [input.parent]
			for (const ancestorId of chain) {
				if (ancestorId === id) {
					throw new MemoryError('Artifact parent would create a lineage cycle', {
						code: 'VALUE',
						context: { id, parent: input.parent },
					})
				}
				if (seen.has(ancestorId)) break
				seen.add(ancestorId)
				this.check(options?.signal)
				const ancestor = await table.get(ancestorId)
				if (ancestor?.parent !== undefined) chain.push(ancestor.parent)
			}
		}
		const row: RowOf<typeof MEMORY_TABLES.artifacts> = {
			id,
			category: input.category,
			name: input.name,
			version,
			hash: input.hash,
			...pickDefined({ parent: input.parent }),
			payload: cloneJSONValue(input.payload),
			time: this.now(),
		}
		await table.add(row, options)
		await watermarks.set(
			{ id: watermarkId, category: input.category, name: input.name, version },
			options,
		)
		defer(() => {
			this.#emitters.artifacts.emit('add', id)
		})
		return hydrateMemoryArtifact(row)
	}

	async claim(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryClaimInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryClaim> {
		if (input.episode !== undefined && !(await storage.table('episodes').has(input.episode))) {
			throw new MemoryError('Grounding episode does not exist', {
				code: 'MISSING',
				context: { episode: input.episode },
			})
		}
		const encodedField = encodeMemoryField(input.field)
		const activeRows = await this.#activeClaimsOnSubject(storage, input.subject, options)
		refuseMemoryClaimOverlap(input.subject, input.field, activeRows)
		const sameField = activeRows.filter((row) => row.field === encodedField)
		const canonicalValue = canonicalStringify(input.value)
		const matching = sameField.find((row) => canonicalStringify(row.value) === canonicalValue)
		const repository = createRelationManager({
			storage,
			relations: MEMORY_RELATIONS,
		}).repository('claims')
		if (matching !== undefined) {
			const linked =
				input.episode !== undefined &&
				!(await storage.table('supports').has(computeLinkKey(matching.id, input.episode)))
			if (linked && input.episode !== undefined) {
				await repository.link(matching.id, 'sources', input.episode, options)
			}
			const confidenceChanged =
				input.confidence !== undefined && input.confidence !== matching.confidence
			const nextConfidence = confidenceChanged ? input.confidence : matching.confidence
			if (confidenceChanged && nextConfidence !== undefined) {
				await storage.table('claims').update(matching.id, { confidence: nextConfidence }, options)
			}
			if (linked || confidenceChanged) {
				defer(() => {
					this.#emitters.claims.emit('corroborate', matching.id)
				})
			}
			return hydrateMemoryClaim({ ...matching, confidence: nextConfidence ?? matching.confidence })
		}
		const incumbent = sameField.find((row) => row.status === 'held') ?? sameField[0]
		const id = crypto.randomUUID()
		const status: MemoryClaimStatus = incumbent === undefined ? 'held' : 'contested'
		const row: RowOf<typeof MEMORY_TABLES.claims> = {
			id,
			subject: input.subject,
			field: encodedField,
			value: cloneJSONValue(input.value),
			confidence: input.confidence ?? 1,
			status,
			...pickDefined({ predecessor: incumbent?.id }),
			time: this.now(),
		}
		await storage.table('claims').add(row, options)
		if (input.episode !== undefined) {
			await repository.link(id, 'sources', input.episode, options)
		}
		defer(() => {
			this.#emitters.claims.emit('add', id)
		})
		if (incumbent !== undefined) {
			defer(() => {
				this.#emitters.claims.emit('contest', id, incumbent.id)
			})
		}
		return hydrateMemoryClaim(row)
	}

	async supersede(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryRevisionInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryClaim> {
		if (!(await storage.table('episodes').has(input.episode))) {
			throw new MemoryError('Grounding episode does not exist', {
				code: 'MISSING',
				context: { episode: input.episode },
			})
		}
		const encodedField = encodeMemoryField(input.field)
		const activeRows = await this.#activeClaimsOnSubject(storage, input.subject, options)
		refuseMemoryClaimOverlap(input.subject, input.field, activeRows)
		const sameField = activeRows.filter((row) => row.field === encodedField)
		const held = sameField.find((row) => row.status === 'held') ?? sameField[0]
		if (held === undefined) {
			throw new MemoryError('No active claim exists on target subject and field', {
				code: 'MISSING',
				context: { subject: input.subject, field: input.field },
			})
		}
		const now = this.now()
		const retiredIds = sameField.map((row) => row.id)
		const claimsTable = storage.table('claims')
		await claimsTable.update(retiredIds, { status: 'superseded', retired: now }, options)
		const id = crypto.randomUUID()
		const status: MemoryClaimStatus = 'held'
		const row: RowOf<typeof MEMORY_TABLES.claims> = {
			id,
			subject: input.subject,
			field: encodedField,
			value: cloneJSONValue(input.value),
			confidence: input.confidence ?? 1,
			status,
			predecessor: held.id,
			time: now,
		}
		await claimsTable.add(row, options)
		const repository = createRelationManager({
			storage,
			relations: MEMORY_RELATIONS,
		}).repository('claims')
		await repository.link(id, 'sources', input.episode, options)
		defer(() => {
			this.#emitters.claims.emit('add', id)
		})
		for (const predecessorId of retiredIds) {
			defer(() => {
				this.#emitters.claims.emit('supersede', id, predecessorId)
			})
		}
		return hydrateMemoryClaim(row)
	}

	async edge(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryEdgeInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryEdge> {
		if (input.episode !== undefined && !(await storage.table('episodes').has(input.episode))) {
			throw new MemoryError('Grounding episode does not exist', {
				code: 'MISSING',
				context: { episode: input.episode },
			})
		}
		const id = JSON.stringify([input.source, input.label, input.target])
		const edgesTable = storage.table('edges')
		const repository = createRelationManager({
			storage,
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
				time: this.now(),
			}
			await edgesTable.add(row, options)
			if (input.episode !== undefined) {
				await repository.link(id, 'sources', input.episode, options)
			}
			defer(() => {
				this.#emitters.edges.emit('add', id)
			})
			return hydrateMemoryEdge(row)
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
				time: this.now(),
			}
			await edgesTable.set(row, options)
			if (input.episode !== undefined) {
				await repository.link(id, 'sources', input.episode, options)
			}
			defer(() => {
				this.#emitters.edges.emit('add', id)
			})
			return hydrateMemoryEdge(row)
		}
		if (input.episode !== undefined) {
			await repository.link(id, 'sources', input.episode, options)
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
			await edgesTable.set(row, options)
			return hydrateMemoryEdge(row)
		}
		return hydrateMemoryEdge(existing)
	}

	async seed(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void> {
		this.alive()
		const resolved = this.options(options)
		this.check(resolved?.signal)
		const copy = captureMemorySnapshot(snapshot)
		if (copy === undefined) {
			throw new MemoryError('Invalid memory snapshot', { code: 'SNAPSHOT' })
		}
		if (this.#batchable) {
			await this.#execute(
				async () => {
					const priorTime = this.#lastTime
					const priorSynced = this.#clockSynced
					try {
						this.check(resolved?.signal)
						await this.#database.batch(this.#seedOperations(copy), resolved)
						this.#advanceClock(copy)
						this.#clockSynced = true
					} catch (error) {
						this.#lastTime = priorTime
						this.#clockSynced = priorSynced
						throw error
					}
				},
				resolved,
				true,
			)
			return
		}
		await this.#transact((storage) => this.#seed(storage, copy, resolved), resolved, true)
	}

	async empty(options?: OperationOptions): Promise<void> {
		this.alive()
		const resolved = this.options(options)
		if (this.#batchable) {
			await this.#execute(
				async () => {
					const priorSynced = this.#clockSynced
					try {
						this.check(resolved?.signal)
						await this.#database.batch(this.#clearOperations(), resolved)
						this.#clockSynced = true
					} catch (error) {
						this.#clockSynced = priorSynced
						throw error
					}
				},
				resolved,
				true,
			)
			return
		}
		await this.#transact((storage) => this.#empty(storage, resolved), resolved, true)
	}

	destroy(teardown: () => void): Promise<void> {
		if (this.#destroyPromise !== undefined) return this.#destroyPromise
		this.#destroyed = true
		const previous = this.#tail
		const gate = Promise.withResolvers<void>()
		this.#tail = gate.promise
		const promise = this.#close(previous, teardown, gate.resolve)
		this.#destroyPromise = promise
		return promise
	}

	async #execute<R>(
		work: (
			database: DatabaseInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options: OperationOptions | undefined,
		skipSeed: boolean,
	): Promise<R> {
		const resolved = this.options(options)
		this.alive()
		this.check(resolved?.signal)
		const previous = this.#tail
		const gate = Promise.withResolvers<void>()
		this.#tail = gate.promise
		await previous
		return this.#invoke(work, gate.resolve, resolved, skipSeed)
	}

	async #transact<R>(
		work: (
			storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options: OperationOptions | undefined,
		skipSeed: boolean,
	): Promise<R> {
		return this.#execute(
			async (database, defer) => {
				const priorTime = this.#lastTime
				const priorSynced = this.#clockSynced
				try {
					const result = await database.transaction(async (storage) => {
						if (!this.#clockSynced && !skipSeed) {
							await this.#syncClock(storage, options)
						}
						return work(storage, defer)
					}, options)
					this.#clockSynced = true
					return result
				} catch (error) {
					this.#lastTime = priorTime
					this.#clockSynced = priorSynced
					throw error
				}
			},
			options,
			skipSeed,
		)
	}

	async #seed(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		snapshot: MemorySnapshot,
		options?: OperationOptions,
	): Promise<void> {
		await this.#empty(storage, options)
		if (snapshot.artifacts.length > 0) {
			await storage.table('artifacts').add(
				snapshot.artifacts.map((entry) => ({
					id: entry.id,
					category: entry.category,
					name: entry.name,
					version: entry.version,
					hash: entry.hash,
					...pickDefined({ parent: entry.parent }),
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
				options,
			)
		}
		if (snapshot.claims.length > 0) {
			await storage.table('claims').add(
				snapshot.claims.map((entry) => ({
					id: entry.id,
					subject: entry.subject,
					field: encodeMemoryField(entry.field),
					value: cloneJSONValue(entry.value),
					confidence: entry.confidence,
					status: entry.status,
					...pickDefined({ predecessor: entry.predecessor, retired: entry.retired }),
					time: entry.time,
				})),
				options,
			)
		}
		if (snapshot.edges.length > 0) {
			await storage.table('edges').add(
				snapshot.edges.map((entry) => ({
					id: entry.id,
					source: entry.source,
					label: entry.label,
					target: entry.target,
					confidence: entry.confidence,
					status: entry.status,
					...pickDefined({ retired: entry.retired }),
					time: entry.time,
				})),
				options,
			)
		}
		if (snapshot.episodes.length > 0) {
			await storage.table('episodes').add(
				snapshot.episodes.map((entry) => ({
					id: entry.id,
					session: entry.session,
					category: entry.category,
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
				options,
			)
		}
		if (snapshot.supports.length > 0) {
			await storage.table('supports').add(
				snapshot.supports.map((entry) => ({
					id: computeLinkKey(entry.claim, entry.episode),
					claim: entry.claim,
					episode: entry.episode,
				})),
				options,
			)
		}
		if (snapshot.grounds.length > 0) {
			await storage.table('grounds').add(
				snapshot.grounds.map((entry) => ({
					id: computeLinkKey(entry.edge, entry.episode),
					edge: entry.edge,
					episode: entry.episode,
				})),
				options,
			)
		}
		if (snapshot.watermarks.length > 0) {
			await storage.table('watermarks').add(
				snapshot.watermarks.map((entry) => ({
					id: JSON.stringify([entry.category, entry.name]),
					category: entry.category,
					name: entry.name,
					version: entry.version,
				})),
				options,
			)
		}
		this.#advanceClock(snapshot)
	}

	#clearOperations(): ReadonlyArray<
		DatabaseOperation<typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE }>
	> {
		return [
			{ operation: 'clear', table: 'grounds' },
			{ operation: 'clear', table: 'supports' },
			{ operation: 'clear', table: 'episodes' },
			{ operation: 'clear', table: 'edges' },
			{ operation: 'clear', table: 'claims' },
			{ operation: 'clear', table: 'artifacts' },
			{ operation: 'clear', table: 'watermarks' },
			{ operation: 'clear', table: 'sketches' },
		]
	}

	#seedOperations(
		snapshot: MemorySnapshot,
	): ReadonlyArray<
		DatabaseOperation<typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE }>
	> {
		const operations: Array<
			DatabaseOperation<typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE }>
		> = [...this.#clearOperations()]
		if (snapshot.artifacts.length > 0) {
			operations.push({
				operation: 'add',
				table: 'artifacts',
				rows: snapshot.artifacts.map((entry) => ({
					id: entry.id,
					category: entry.category,
					name: entry.name,
					version: entry.version,
					hash: entry.hash,
					...pickDefined({ parent: entry.parent }),
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
			})
		}
		if (snapshot.claims.length > 0) {
			operations.push({
				operation: 'add',
				table: 'claims',
				rows: snapshot.claims.map((entry) => ({
					id: entry.id,
					subject: entry.subject,
					field: encodeMemoryField(entry.field),
					value: cloneJSONValue(entry.value),
					confidence: entry.confidence,
					status: entry.status,
					...pickDefined({ predecessor: entry.predecessor, retired: entry.retired }),
					time: entry.time,
				})),
			})
		}
		if (snapshot.edges.length > 0) {
			operations.push({
				operation: 'add',
				table: 'edges',
				rows: snapshot.edges.map((entry) => ({
					id: entry.id,
					source: entry.source,
					label: entry.label,
					target: entry.target,
					confidence: entry.confidence,
					status: entry.status,
					...pickDefined({ retired: entry.retired }),
					time: entry.time,
				})),
			})
		}
		if (snapshot.episodes.length > 0) {
			operations.push({
				operation: 'add',
				table: 'episodes',
				rows: snapshot.episodes.map((entry) => ({
					id: entry.id,
					session: entry.session,
					category: entry.category,
					payload: cloneJSONValue(entry.payload),
					time: entry.time,
				})),
			})
		}
		if (snapshot.supports.length > 0) {
			operations.push({
				operation: 'add',
				table: 'supports',
				rows: snapshot.supports.map((entry) => ({
					id: computeLinkKey(entry.claim, entry.episode),
					claim: entry.claim,
					episode: entry.episode,
				})),
			})
		}
		if (snapshot.grounds.length > 0) {
			operations.push({
				operation: 'add',
				table: 'grounds',
				rows: snapshot.grounds.map((entry) => ({
					id: computeLinkKey(entry.edge, entry.episode),
					edge: entry.edge,
					episode: entry.episode,
				})),
			})
		}
		if (snapshot.watermarks.length > 0) {
			operations.push({
				operation: 'add',
				table: 'watermarks',
				rows: snapshot.watermarks.map((entry) => ({
					id: JSON.stringify([entry.category, entry.name]),
					category: entry.category,
					name: entry.name,
					version: entry.version,
				})),
			})
		}
		return operations
	}

	#advanceClock(snapshot: MemorySnapshot): void {
		const maxSeeded = computeMemoryMaximumTimestamp([
			...snapshot.artifacts.map((entry) => entry.time),
			...snapshot.claims.flatMap((entry) => [entry.time, entry.retired]),
			...snapshot.edges.flatMap((entry) => [entry.time, entry.retired]),
			...snapshot.episodes.map((entry) => entry.time),
		])
		if (maxSeeded > this.#lastTime) this.#lastTime = maxSeeded
	}

	async #empty(
		storage: DatabaseStorageInterface<
			typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE }
		>,
		options?: OperationOptions,
	): Promise<void> {
		const tables: ReadonlyArray<
			keyof (typeof MEMORY_TABLES & { readonly sketches: typeof MEMORY_SKETCH_TABLE })
		> = [
			'grounds',
			'supports',
			'episodes',
			'edges',
			'claims',
			'artifacts',
			'watermarks',
			'sketches',
		]
		for (const name of tables) {
			this.check(options?.signal)
			await storage.table(name).clear()
		}
		this.check(options?.signal)
	}

	async #activeClaimsOnSubject(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		subject: string,
		options: OperationOptions | undefined,
	): Promise<ReadonlyArray<RowOf<typeof MEMORY_TABLES.claims>>> {
		const table = storage.table('claims')
		const held = await table.records(
			{
				conditions: [
					{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
					{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
				],
			},
			options,
		)
		const contested = await table.records(
			{
				conditions: [
					{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
					{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
				],
			},
			options,
		)
		return [...held, ...contested].sort(
			(left, right) => left.time - right.time || comparePrimitives(left.id, right.id),
		)
	}

	async #invoke<R>(
		work: (
			database: DatabaseInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		release: () => void,
		options: OperationOptions | undefined,
		skipSeed: boolean,
	): Promise<R> {
		const pending: Array<() => void> = []
		try {
			this.alive()
			this.check(options?.signal)
			if (!skipSeed) {
				await this.#hydrate(options)
				this.alive()
				this.check(options?.signal)
			}
			const result = await work(this.#database, (action) => {
				pending.push(action)
			})
			if (skipSeed) this.#pendingSnapshot = undefined
			return result
		} catch (error) {
			pending.length = 0
			throw this.#translate(error)
		} finally {
			release()
			for (const action of pending) {
				if (this.#destroyed) break
				action()
			}
		}
	}

	async #hydrate(options: OperationOptions | undefined): Promise<void> {
		const snapshot = this.#pendingSnapshot
		if (snapshot === undefined) return
		const priorTime = this.#lastTime
		const priorSynced = this.#clockSynced
		try {
			const tables: ReadonlyArray<keyof typeof MEMORY_TABLES> = [
				'artifacts',
				'claims',
				'edges',
				'episodes',
				'supports',
				'grounds',
				'watermarks',
			]
			if (this.#batchable) {
				for (const name of tables) {
					const existing = await this.#database.table(name).records({ limit: 1 }, options)
					if (existing.length > 0) {
						throw new MemoryError(`Cannot seed non-empty table '${name}' from initial snapshot`, {
							code: 'SNAPSHOT',
							context: { table: name },
						})
					}
				}
				this.check(options?.signal)
				await this.#database.batch(this.#seedOperations(snapshot), options)
				this.#advanceClock(snapshot)
			} else {
				await this.#database.transaction(async (storage) => {
					for (const name of tables) {
						const existing = await storage.table(name).records({ limit: 1 }, options)
						if (existing.length > 0) {
							throw new MemoryError(`Cannot seed non-empty table '${name}' from initial snapshot`, {
								code: 'SNAPSHOT',
								context: { table: name },
							})
						}
					}
					await this.#seed(storage, snapshot, options)
				}, options)
			}
			this.#pendingSnapshot = undefined
			this.#clockSynced = true
		} catch (error) {
			this.#lastTime = priorTime
			this.#clockSynced = priorSynced
			throw error
		}
	}

	async #syncClock(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		options: OperationOptions | undefined,
	): Promise<void> {
		const maxStored = computeMemoryMaximumTimestamp(
			await Promise.all([
				storage.table('artifacts').aggregate('maximum', 'time', undefined, options),
				storage.table('claims').aggregate('maximum', 'time', undefined, options),
				storage.table('claims').aggregate('maximum', 'retired', undefined, options),
				storage.table('edges').aggregate('maximum', 'time', undefined, options),
				storage.table('edges').aggregate('maximum', 'retired', undefined, options),
				storage.table('episodes').aggregate('maximum', 'time', undefined, options),
			]),
		)
		if (maxStored > this.#lastTime) this.#lastTime = maxStored
	}

	async #close(previous: Promise<void>, teardown: () => void, release: () => void): Promise<void> {
		await previous
		this.#pendingSnapshot = undefined
		try {
			await this.#database.close()
		} finally {
			teardown()
			this.#emitters.artifacts.destroy()
			this.#emitters.claims.destroy()
			this.#emitters.edges.destroy()
			this.#emitters.episodes.destroy()
			release()
		}
	}

	#translate(error: unknown): unknown {
		if (isDatabaseError(error)) {
			if (error.code === 'ABORTED') {
				return new MemoryError(error.message, {
					code: 'ABORT',
					...pickDefined({ context: error.context }),
					cause: error,
				})
			}
			if (error.code === 'VALIDATION') {
				return new MemoryError(error.message, {
					code: 'VALUE',
					...pickDefined({ context: error.context }),
					cause: error,
				})
			}
			if (error.code === 'NOT_FOUND') {
				return new MemoryError(error.message, {
					code: 'MISSING',
					...pickDefined({ context: error.context }),
					cause: error,
				})
			}
		}
		return error
	}
}
