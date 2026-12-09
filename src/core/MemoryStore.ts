import type { OptionFault } from '@orkestrel/contract'
import type {
	DatabaseInterface,
	DatabaseStorageInterface,
	DriverInterface,
	OperationOptions,
} from '@orkestrel/database'
import type { EmitterErrorHandler, EmitterHooks } from '@orkestrel/emitter'
import type {
	MemoryArtifactManagerEventMap,
	MemoryArtifactManagerOptions,
	MemoryClaimManagerEventMap,
	MemoryClaimManagerOptions,
	MemoryEdgeManagerEventMap,
	MemoryEdgeManagerOptions,
	MemoryEpisodeManagerEventMap,
	MemoryEpisodeManagerOptions,
	MemoryOptions,
	MemorySnapshot,
} from './types.js'
import {
	cloneJSONValue,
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
import { computeLinkKey } from '@orkestrel/relation'
import { DEFAULT_MEMORY_LIMIT, MAXIMUM_MEMORY_LIMIT } from './constants.js'
import { MemoryError } from './errors.js'
import { encodeMemoryField } from './helpers.js'
import { MEMORY_INDEXES, MEMORY_TABLES } from './schemas.js'
import { isMemorySnapshot } from './validators.js'

/**
 * Coordinates the internal database, FIFO transaction serialization, post-commit
 * event flush deferral, option normalization, and lifecycle teardown for {@link Memory}.
 *
 * @remarks
 * Kept internal to `Memory` and omitted from the public barrel so callers never bypass
 * serialized transaction admission or post-commit event ordering.
 */
export class MemoryStore {
	readonly #database: DatabaseInterface<typeof MEMORY_TABLES>
	readonly #limit: number
	readonly #artifacts: MemoryArtifactManagerOptions | undefined
	readonly #claims: MemoryClaimManagerOptions | undefined
	readonly #edges: MemoryEdgeManagerOptions | undefined
	readonly #episodes: MemoryEpisodeManagerOptions | undefined
	#pendingSnapshot: MemorySnapshot | undefined
	#tail: Promise<void> = Promise.resolve()
	#lastTime = 0
	#destroyed = false
	#destroyPromise: Promise<void> | undefined

	constructor(options?: MemoryOptions) {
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
				snapshot: optionalOption(isMemorySnapshot),
				limit: defaultOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
					DEFAULT_MEMORY_LIMIT,
				),
				artifacts: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryArtifactManagerEventMap> =>
						recordOf({ add: isFunction, remove: isFunction }, ['add', 'remove'])(value),
					),
					error: optionalOption((value): value is EmitterErrorHandler => isFunction(value)),
				}),
				claims: optionalGroupOption({
					on: optionalOption((value): value is EmitterHooks<MemoryClaimManagerEventMap> =>
						recordOf({ add: isFunction, supersede: isFunction, retract: isFunction }, [
							'add',
							'supersede',
							'retract',
						])(value),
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
		this.#artifacts = resolved.artifacts
		this.#claims = resolved.claims
		this.#edges = resolved.edges
		this.#episodes = resolved.episodes
		if (resolved.snapshot !== undefined) {
			this.#pendingSnapshot = this.copy(resolved.snapshot)
		}
		this.#database = createDatabase({
			driver: resolved.driver ?? createInMemoryDriver(),
			tables: MEMORY_TABLES,
			indexes: MEMORY_INDEXES,
		})
	}

	get destroyed(): boolean {
		return this.#destroyed
	}

	get artifacts(): MemoryArtifactManagerOptions | undefined {
		return this.#artifacts
	}

	get claims(): MemoryClaimManagerOptions | undefined {
		return this.#claims
	}

	get edges(): MemoryEdgeManagerOptions | undefined {
		return this.#edges
	}

	get episodes(): MemoryEpisodeManagerOptions | undefined {
		return this.#episodes
	}

	alive(): void {
		if (this.#destroyed) {
			throw new MemoryError('Memory has been destroyed', { code: 'DESTROYED' })
		}
	}

	now(): number {
		const next = Math.max(Date.now(), this.#lastTime)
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

	skip(offset?: number): number {
		if (offset === undefined) return 0
		if (!isSafeInteger(offset) || offset < 0) {
			throw new MemoryError('Offset must be a non-negative safe integer', {
				code: 'LIMIT',
				context: { offset },
			})
		}
		return offset
	}

	copy(snapshot: MemorySnapshot): MemorySnapshot {
		return {
			artifacts: snapshot.artifacts.map((entry) => ({
				id: entry.id,
				category: entry.category,
				name: entry.name,
				version: entry.version,
				hash: entry.hash,
				...pickDefined({ parent: entry.parent }),
				payload: cloneJSONValue(entry.payload),
				time: entry.time,
			})),
			claims: snapshot.claims.map((entry) => ({
				id: entry.id,
				subject: entry.subject,
				field: typeof entry.field === 'string' ? entry.field : [...entry.field],
				value: cloneJSONValue(entry.value),
				confidence: entry.confidence,
				status: entry.status,
				...pickDefined({ predecessor: entry.predecessor, retired: entry.retired }),
				time: entry.time,
			})),
			edges: snapshot.edges.map((entry) => ({
				id: entry.id,
				source: entry.source,
				label: entry.label,
				target: entry.target,
				confidence: entry.confidence,
				status: entry.status,
				...pickDefined({ retired: entry.retired }),
				time: entry.time,
			})),
			episodes: snapshot.episodes.map((entry) => ({
				id: entry.id,
				session: entry.session,
				category: entry.category,
				payload: cloneJSONValue(entry.payload),
				time: entry.time,
			})),
			supports: snapshot.supports.map((entry) => ({
				claim: entry.claim,
				episode: entry.episode,
			})),
			grounds: snapshot.grounds.map((entry) => ({
				edge: entry.edge,
				episode: entry.episode,
			})),
		}
	}

	abort(signal?: AbortSignal): void {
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
		skipSeed = false,
	): Promise<R> {
		const resolved = this.options(options)
		this.alive()
		this.abort(resolved?.signal)
		const previous = this.#tail
		const gate = Promise.withResolvers<void>()
		this.#tail = gate.promise
		await previous
		return this.#invoke(work, gate.resolve, resolved, skipSeed)
	}

	async transact<R>(
		work: (
			storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options?: OperationOptions,
		skipSeed = false,
	): Promise<R> {
		return this.execute(
			(database, defer) => database.transaction((storage) => work(storage, defer), options),
			options,
			skipSeed,
		)
	}

	async seed(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		snapshot: MemorySnapshot,
		options?: OperationOptions,
	): Promise<void> {
		await this.empty(storage)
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
	}

	async empty(storage: DatabaseStorageInterface<typeof MEMORY_TABLES>): Promise<void> {
		await storage.table('grounds').clear()
		await storage.table('supports').clear()
		await storage.table('episodes').clear()
		await storage.table('edges').clear()
		await storage.table('claims').clear()
		await storage.table('artifacts').clear()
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
			this.abort(options?.signal)
			if (!skipSeed) await this.#hydrate(options)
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
			for (const action of pending) action()
		}
	}

	async #hydrate(options: OperationOptions | undefined): Promise<void> {
		const snapshot = this.#pendingSnapshot
		if (snapshot === undefined) return
		await this.#database.transaction((storage) => this.seed(storage, snapshot, options), options)
		this.#pendingSnapshot = undefined
	}

	async #close(previous: Promise<void>, teardown: () => void, release: () => void): Promise<void> {
		await previous
		this.#pendingSnapshot = undefined
		try {
			await this.#database.close()
		} finally {
			teardown()
			release()
		}
	}

	#translate(error: unknown): unknown {
		if (isDatabaseError(error)) {
			if (error.code === 'ABORTED') {
				return new MemoryError(error.message, {
					code: 'ABORT',
					cause: error,
					...pickDefined({ context: error.context }),
				})
			}
			if (error.code === 'CLOSED' && this.#destroyed) {
				return new MemoryError('Memory has been destroyed', {
					code: 'DESTROYED',
					cause: error,
				})
			}
		}
		return error
	}
}
