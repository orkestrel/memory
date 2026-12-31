import type { DriverInterface, OperationOptions, RowOf } from '@orkestrel/database'
import type { TextVectorizerInterface } from '@orkestrel/intake'
import type {
	EmbedderInterface,
	VectorDocument,
	VectorMatch,
	VectorSearchOptions,
	VectorStoreInterface,
} from '@orkestrel/vector'
import type { MEMORY_TABLES } from './schemas.js'
import type {
	MemoryArtifact,
	MemoryArtifactManagerInterface,
	MemoryArtifactManagerOptions,
	MemoryClaim,
	MemoryClaimManagerInterface,
	MemoryClaimManagerOptions,
	MemoryCommitInput,
	MemoryCommitResult,
	MemoryEdge,
	MemoryEdgeManagerInterface,
	MemoryEdgeManagerOptions,
	MemoryEpisode,
	MemoryEpisodeManagerInterface,
	MemoryEpisodeManagerOptions,
	MemoryForgetOptions,
	MemoryInterface,
	MemoryOptions,
	MemoryRecall,
	MemoryRecallQuery,
	MemorySearchMatch,
	MemorySearchQuery,
	MemorySearchResult,
	MemorySearchTarget,
	MemorySearchZone,
	MemorySnapshot,
	MemoryStoreInterface,
	MemoryWatermark,
} from './types.js'
import { decodeBase64, encodeBase64 } from '@orkestrel/codec'
import {
	arrayOf,
	comparePrimitives,
	holds,
	INTRINSICS,
	isFunction,
	isInstance,
	isNonEmptyString,
	isNonNegativeInteger,
	isNonNegativeNumber,
	isObject,
	optionalGroupOption,
	optionalOption,
	pickDefined,
	requiredOption,
	resolveOptionFields,
} from '@orkestrel/contract'
import { createInMemoryDriver } from '@orkestrel/database'
import {
	computeCharHashSketch,
	computeSimHashWords,
	extractSearchGrams,
	hashText,
	TEXT_SEARCH_DIMENSION,
	TEXT_SEARCH_STOPWORDS,
	TEXT_SEARCH_ZONE_WEIGHTS,
	tokenizeSearchText,
} from '@orkestrel/intake'
import {
	compareVectorMatches,
	computeInt8SlabDot,
	computeReciprocalRank,
	computeVectorNorm,
	createVectorStore,
	isEmbedderModel,
	isVectorDriver,
	isVectorError,
	VECTOR_FUSE_DEPTH,
	VECTOR_INT8_MAX,
	VECTOR_MAX_INT8_DIMENSION,
} from '@orkestrel/vector'
import {
	captureMemorySnapshot,
	cloneMemoryArtifactInput,
	cloneMemoryClaimInput,
	cloneMemoryEdgeInput,
	cloneMemoryEpisodeInput,
	cloneMemoryRevisionInput,
	hydrateMemoryArtifact,
	hydrateMemoryClaim,
	hydrateMemoryEdge,
	hydrateMemoryEpisode,
} from './cloners.js'
import {
	MAXIMUM_MEMORY_HOPS,
	MAXIMUM_MEMORY_LIMIT,
	MEMORY_SEARCH_ALPHA,
	MEMORY_SEARCH_COVERAGE_FLOOR,
	MEMORY_SEARCH_SEMANTIC_FLOOR,
	MEMORY_SEARCH_SEMANTIC_WEIGHT,
	MEMORY_SEARCH_ZONES,
} from './constants.js'
import { MemoryError } from './errors.js'
import {
	compareMemoryClaimRow,
	extractRecordZones,
	matchesForgottenMemoryField,
} from './helpers.js'
import { MemoryArtifactManager } from './managers/MemoryArtifactManager.js'
import { MemoryClaimManager } from './managers/MemoryClaimManager.js'
import { MemoryEdgeManager } from './managers/MemoryEdgeManager.js'
import { MemoryEpisodeManager } from './managers/MemoryEpisodeManager.js'
import { MemoryStore } from './MemoryStore.js'
import { parseMemoryField } from './parsers.js'
import {
	isMemoryCommitInput,
	isMemoryFieldPath,
	isMemorySearchZone,
	isTextVectorizer,
} from './validators.js'

/**
 * Implements a relational episodic, claim, edge, and artifact memory store with serialized
 * transactions and conflict-aware AGM belief tracking.
 *
 * @example
 * ```ts
 * import { Memory } from '@orkestrel/memory'
 *
 * const memory = new Memory()
 * await memory.destroy()
 * ```
 */
export class Memory implements MemoryInterface {
	readonly #store: MemoryStoreInterface
	readonly #driver: DriverInterface
	readonly #vectorizer: TextVectorizerInterface | undefined
	readonly #embedder: EmbedderInterface<string> | undefined
	readonly #vectorDriver: DriverInterface | undefined
	readonly #vectorThreshold: number | undefined
	readonly #vectorStore: VectorStoreInterface | undefined
	readonly #artifacts: MemoryArtifactManagerInterface
	readonly #claims: MemoryClaimManagerInterface
	readonly #edges: MemoryEdgeManagerInterface
	readonly #episodes: MemoryEpisodeManagerInterface
	readonly #neuralTexts = new Map<string, string>()
	#vectorOpened = false
	#neuralReset = true
	#neuralDirty = true
	#inFlightResets = 0
	#resetEpoch = 0
	#indexDirty = true
	#searchIndex:
		| {
				readonly dimension: number
				readonly docs: ReadonlyArray<{
					readonly key: string
					readonly id: string
					readonly target: MemorySearchTarget
					readonly subject: string
					readonly fullText: string
				}>
				readonly docByKey: ReadonlyMap<
					string,
					{
						readonly key: string
						readonly id: string
						readonly target: MemorySearchTarget
						readonly subject: string
						readonly fullText: string
						readonly docIdx: number
					}
				>
				readonly vectors: Int8Array
				readonly vectorNorms: Float64Array
				readonly simhashLo: Uint32Array
				readonly simhashHi: Uint32Array
				readonly gramIdf: ReadonlyMap<string, number>
				readonly docNorms: Readonly<{
					readonly subject: Float32Array
					readonly field: Float32Array
					readonly value: Float32Array
				}>
				readonly postings: ReadonlyMap<
					string,
					Readonly<{
						readonly idf: number
						readonly docIdx: Int32Array
						readonly sTf: Float32Array
						readonly fTf: Float32Array
						readonly vTf: Float32Array
					}>
				>
				readonly bands: ReadonlyArray<ReadonlyMap<number, Int32Array>>
				readonly scratch: {
					readonly scores: Float64Array
					readonly hits: Uint16Array
					readonly marks: Uint32Array
					readonly touched: Int32Array
					readonly candMarks: Uint32Array
					readonly candList: Int32Array
					stamp: number
					candStamp: number
				}
		  }
		| undefined

	constructor(options?: MemoryOptions) {
		const snapshots = new Map<unknown, MemorySnapshot>()
		const resolved =
			options === undefined
				? undefined
				: resolveOptionFields(
						options,
						{
							driver: optionalOption((value): value is DriverInterface =>
								holds(
									() =>
										isObject(value) &&
										[
											'open',
											'close',
											'read',
											'write',
											'insert',
											'delete',
											'keys',
											'scan',
											'clear',
										].every((method) => isFunction(INTRINSICS.reflect.read(value, method))),
								),
							),
							snapshot: optionalOption((value): value is MemorySnapshot => {
								const owned = captureMemorySnapshot(value)
								if (owned === undefined) return false
								snapshots.set(value, owned)
								return true
							}),
							limit: optionalOption(
								(value): value is number =>
									isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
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
										typeof value === 'number' &&
										Number.isFinite(value) &&
										value >= -1 &&
										value <= 1,
								),
							}),
							artifacts: optionalOption((value): value is MemoryArtifactManagerOptions =>
								isObject(value),
							),
							claims: optionalOption((value): value is MemoryClaimManagerOptions =>
								isObject(value),
							),
							edges: optionalOption((value): value is MemoryEdgeManagerOptions => isObject(value)),
							episodes: optionalOption((value): value is MemoryEpisodeManagerOptions =>
								isObject(value),
							),
						},
						{
							door: 'Memory',
							refuse: (fault) => {
								const head = typeof fault.path === 'string' ? fault.path : fault.path[0]
								if (fault.reason === 'invalid' && (head === 'limit' || head === 'offset')) {
									return new MemoryError(
										head === 'limit'
											? `Limit must be an integer between 1 and ${MAXIMUM_MEMORY_LIMIT}`
											: 'Offset must be a non-negative safe integer',
										{ code: 'LIMIT', context: { fault } },
									)
								}
								if (fault.reason === 'invalid' && head === 'snapshot') {
									return new MemoryError('Invalid memory snapshot', {
										code: 'SNAPSHOT',
										context: { fault },
									})
								}
								return new MemoryError(
									`Invalid Memory option at ${Array.isArray(fault.path) ? fault.path.join('.') : String(fault.path)}`,
									{ code: 'VALUE', context: { fault } },
								)
							},
						},
					)
		const driver = resolved?.driver ?? createInMemoryDriver()
		const vectorizer = resolved?.vectorizer
		const embedder = resolved?.embedder
		const vectorOption = resolved?.vector
		if (vectorizer !== undefined && embedder !== undefined) {
			throw new MemoryError('Cannot supply both vectorizer and embedder', {
				code: 'VALUE',
				context: { option: 'embedder' },
			})
		}
		if (vectorOption !== undefined && embedder === undefined) {
			throw new MemoryError('Cannot supply vector options without embedder', {
				code: 'VALUE',
				context: { option: 'vector' },
			})
		}
		if (vectorOption?.driver !== undefined && vectorOption.driver === driver) {
			throw new MemoryError('Vector driver must be distinct from the memory driver', {
				code: 'VALUE',
				context: { option: 'vector.driver' },
			})
		}
		const snapshot =
			resolved?.snapshot !== undefined
				? (snapshots.get(resolved.snapshot) ?? resolved.snapshot)
				: undefined
		const rawThreshold = vectorOption?.threshold
		const threshold =
			rawThreshold === undefined ? undefined : Object.is(rawThreshold, -0) ? 0 : rawThreshold
		this.#driver = driver
		this.#vectorizer = vectorizer
		this.#embedder = embedder
		this.#vectorDriver = vectorOption?.driver
		this.#vectorThreshold = threshold
		if (embedder !== undefined) {
			try {
				this.#vectorStore = createVectorStore(
					embedder,
					vectorOption?.driver === undefined
						? { metric: 'cosine' }
						: { driver: vectorOption.driver, metric: 'cosine' },
				)
			} catch (error) {
				throw this.#translateVectorError(error)
			}
		} else {
			this.#vectorStore = undefined
		}
		this.#store = new MemoryStore(
			pickDefined({
				driver,
				snapshot,
				limit: resolved?.limit,
				vectorizer: resolved?.vectorizer,
				embedder: resolved?.embedder,
				vector: resolved?.vector,
				artifacts: resolved?.artifacts,
				claims: resolved?.claims,
				edges: resolved?.edges,
				episodes: resolved?.episodes,
			}),
		)
		this.#artifacts = new MemoryArtifactManager(
			this.#store,
			this.#vectorStore === undefined ? undefined : this.#removeArtifactVector.bind(this),
		)
		this.#claims = new MemoryClaimManager(this.#store)
		this.#edges = new MemoryEdgeManager(this.#store)
		this.#episodes = new MemoryEpisodeManager(this.#store)
		this.#store.emitters.claims.on('add', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.claims.on('corroborate', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.claims.on('contest', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.claims.on('supersede', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.claims.on('retract', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.edges.on('add', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.edges.on('retract', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.episodes.on('add', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.artifacts.on('add', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
		this.#store.emitters.artifacts.on('remove', () => {
			this.#indexDirty = true
			this.#neuralDirty = true
		})
	}

	get artifacts(): MemoryArtifactManagerInterface {
		return this.#artifacts
	}

	get claims(): MemoryClaimManagerInterface {
		return this.#claims
	}

	get edges(): MemoryEdgeManagerInterface {
		return this.#edges
	}

	get episodes(): MemoryEpisodeManagerInterface {
		return this.#episodes
	}

	async recall(query: MemoryRecallQuery): Promise<MemoryRecall> {
		this.#store.alive()
		const resolved = resolveOptionFields(
			query,
			{
				subjects: requiredOption(
					arrayOf((value): value is string => isNonEmptyString(value) && value.isWellFormed()),
				),
				limit: optionalOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
				),
				hops: optionalOption(
					(value): value is number =>
						isNonNegativeInteger(value) && !Object.is(value, -0) && value <= MAXIMUM_MEMORY_HOPS,
				),
				signal: optionalOption((value): value is AbortSignal => isInstance(value, AbortSignal)),
			},
			{ door: 'Memory.recall', refuse: (fault) => this.#store.refuse(fault) },
		)
		const seeds = [...new Set(resolved.subjects)]
		const hops = resolved.hops ?? 0
		const cap = this.#store.bound(resolved.limit)
		const opOptions = resolved.signal === undefined ? undefined : { signal: resolved.signal }
		return this.#store.execute(async (db) => {
			if (seeds.length === 0) {
				return this.#store.freeze({
					subjects: [],
					claims: [],
					contested: [],
					edges: [],
					partial: [],
					truncated: false,
				})
			}
			const claimsTable = db.table('claims')
			const edgesTable = db.table('edges')
			const subjects: string[] = [...seeds]
			const visitedSet = new Set<string>(seeds)
			const cachedOutEdges = new Map<string, Array<RowOf<typeof MEMORY_TABLES.edges>>>()
			const overflowedOut = new Set<string>()
			const hopTruncated = { value: false }
			if (hops > 0) {
				const subjectCap = Math.max(seeds.length, cap)
				const state = { depth: 0, frontier: [...seeds] }
				while (state.depth < hops && state.frontier.length > 0) {
					this.#store.check(resolved.signal)
					const candidates = new Set<string>()
					for (const source of state.frontier) {
						const outRows = await edgesTable.records(
							{
								conditions: [
									{ column: 'source', operator: 'equals', values: [source], connector: 'and' },
									{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
								],
								order: [
									{ column: 'target', direction: 'ascending' },
									{ column: 'label', direction: 'ascending' },
									{ column: 'id', direction: 'ascending' },
								],
								limit: cap + 1,
							},
							opOptions,
						)
						if (outRows.length > cap) overflowedOut.add(source)
						const kept = outRows.slice(0, cap)
						cachedOutEdges.set(source, kept)
						for (const edge of kept) {
							if (!visitedSet.has(edge.target)) candidates.add(edge.target)
						}
					}
					const sortedTargets = [...candidates].sort((left, right) =>
						comparePrimitives(left, right),
					)
					const nextFrontier: string[] = []
					for (const target of sortedTargets) {
						if (visitedSet.size < subjectCap) {
							visitedSet.add(target)
							subjects.push(target)
							nextFrontier.push(target)
						} else {
							hopTruncated.value = true
						}
					}
					state.frontier = nextFrontier
					state.depth += 1
				}
			}
			const rawClaims: Array<RowOf<typeof MEMORY_TABLES.claims>> = []
			const rawContested: Array<RowOf<typeof MEMORY_TABLES.claims>> = []
			const mergedEdges = new Map<string, MemoryEdge>()
			const partial: string[] = []
			for (const subject of subjects) {
				const heldRows = await claimsTable.records(
					{
						conditions: [
							{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
						],
						order: [
							{ column: 'field', direction: 'ascending' },
							{ column: 'id', direction: 'ascending' },
						],
						limit: cap + 1,
					},
					opOptions,
				)
				const contestedRows = await claimsTable.records(
					{
						conditions: [
							{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
						],
						order: [
							{ column: 'field', direction: 'ascending' },
							{ column: 'id', direction: 'ascending' },
						],
						limit: cap + 1,
					},
					opOptions,
				)
				if (heldRows.length > cap || contestedRows.length > cap || overflowedOut.has(subject)) {
					partial.push(subject)
				}
				rawClaims.push(...heldRows.slice(0, cap))
				rawContested.push(...contestedRows.slice(0, cap))
				const cachedOut = hops > 0 ? cachedOutEdges.get(subject) : undefined
				const outEdges =
					cachedOut ??
					(await edgesTable.records(
						{
							conditions: [
								{ column: 'source', operator: 'equals', values: [subject], connector: 'and' },
								{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
							],
							order: [{ column: 'id', direction: 'ascending' }],
							limit: cap + 1,
						},
						opOptions,
					))
				const inEdges = await edgesTable.records(
					{
						conditions: [
							{ column: 'target', operator: 'equals', values: [subject], connector: 'and' },
							{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
						],
						order: [{ column: 'id', direction: 'ascending' }],
						limit: cap + 1,
					},
					opOptions,
				)
				for (const edge of outEdges) mergedEdges.set(edge.id, hydrateMemoryEdge(edge))
				for (const edge of inEdges) mergedEdges.set(edge.id, hydrateMemoryEdge(edge))
			}
			const claims = rawClaims
				.sort((left, right) => compareMemoryClaimRow(left, right))
				.map((row) => hydrateMemoryClaim(row))
			const contested = rawContested
				.sort((left, right) => compareMemoryClaimRow(left, right))
				.map((row) => hydrateMemoryClaim(row))
			const sortedEdges = [...mergedEdges.values()].sort((left, right) =>
				comparePrimitives(left.id, right.id),
			)
			const truncated = partial.length > 0 || sortedEdges.length > cap || hopTruncated.value
			const edges = sortedEdges.slice(0, cap)
			return this.#store.freeze({ subjects, claims, contested, edges, partial, truncated })
		}, opOptions)
	}

	async search(query: MemorySearchQuery): Promise<MemorySearchResult> {
		this.#store.alive()
		const resolved = resolveOptionFields(
			query,
			{
				text: requiredOption(
					(value): value is string => isNonEmptyString(value) && value.isWellFormed(),
				),
				limit: optionalOption(
					(value): value is number =>
						isNonNegativeInteger(value) && value >= 1 && value <= MAXIMUM_MEMORY_LIMIT,
				),
				floor: optionalOption((value): value is number => isNonNegativeNumber(value) && value <= 1),
				zones: optionalOption(arrayOf(isMemorySearchZone)),
				signal: optionalOption((value): value is AbortSignal => isInstance(value, AbortSignal)),
			},
			{ door: 'Memory.search', refuse: (fault) => this.#store.refuse(fault) },
		)
		const cap = this.#store.bound(resolved.limit)
		const floor = resolved.floor ?? 0
		const zones =
			resolved.zones !== undefined && resolved.zones.length > 0
				? [...new Set(resolved.zones)]
				: [...MEMORY_SEARCH_ZONES]
		const opOptions = resolved.signal === undefined ? undefined : { signal: resolved.signal }
		return this.#store.execute(async (db) => {
			const queryTerms = tokenizeSearchText(resolved.text)
			if (queryTerms.length === 0) {
				return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
			}
			const index = await this.#ensureSearchIndex(db, opOptions)
			if (index.docs.length === 0) {
				return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
			}
			const uniqueTerms = [...new Set(queryTerms)]
			const content = uniqueTerms.filter((term) => !TEXT_SEARCH_STOPWORDS.includes(term))
			const activeTerms = content.length > 0 ? content : uniqueTerms
			const activeSet = new Set(activeTerms)
			const useSubject = zones.includes('subject')
			const useField = zones.includes('field')
			const useValue = zones.includes('value')
			const wSub = TEXT_SEARCH_ZONE_WEIGHTS['subject'] ?? 3
			const wFld = TEXT_SEARCH_ZONE_WEIGHTS['field'] ?? 2
			const wVal = TEXT_SEARCH_ZONE_WEIGHTS['value'] ?? 1
			const k1 = 1.2
			const { scratch, docNorms } = index
			if (scratch.stamp === 0xffffffff) {
				scratch.marks.fill(0)
				scratch.stamp = 0
			}
			scratch.stamp += 1
			const stamp = scratch.stamp
			const { scores, hits, marks, touched } = scratch
			const state = { hasLexicalHit: false, touchedCount: 0, maxBm25: 0, candCount: 0 }
			for (let t = 0; t < uniqueTerms.length; t += 1) {
				const term = uniqueTerms[t]
				if (term === undefined) continue
				const posting = index.postings.get(term)
				if (posting === undefined) continue
				const isContent = activeSet.has(term)
				const { idf, docIdx: pDocs, sTf, fTf, vTf } = posting
				for (let p = 0; p < pDocs.length; p += 1) {
					const docIdx = pDocs[p]
					if (docIdx === undefined) continue
					const ps = useSubject ? (sTf[p] ?? 0) : 0
					const pf = useField ? (fTf[p] ?? 0) : 0
					const pv = useValue ? (vTf[p] ?? 0) : 0
					if (ps === 0 && pf === 0 && pv === 0) continue
					const pseudoTf =
						(ps > 0 ? (wSub * ps) / (docNorms.subject[docIdx] ?? 1) : 0) +
						(pf > 0 ? (wFld * pf) / (docNorms.field[docIdx] ?? 1) : 0) +
						(pv > 0 ? (wVal * pv) / (docNorms.value[docIdx] ?? 1) : 0)
					if (pseudoTf === 0) continue
					if (isContent) state.hasLexicalHit = true
					if (marks[docIdx] !== stamp) {
						marks[docIdx] = stamp
						scores[docIdx] = 0
						hits[docIdx] = 0
						touched[state.touchedCount] = docIdx
						state.touchedCount += 1
					}
					scores[docIdx] = (scores[docIdx] ?? 0) + (idf * (pseudoTf * (k1 + 1))) / (pseudoTf + k1)
					if (isContent) hits[docIdx] = (hits[docIdx] ?? 0) + 1
				}
			}
			const hasLexical = state.hasLexicalHit && state.touchedCount > 0
			if (this.#embedder !== undefined && this.#vectorStore !== undefined) {
				const coverageAware = this.#embedder.coverage !== undefined
				const rawCov = this.#readEmbedderCoverage(resolved.text)
				const queryCov =
					coverageAware && Number.isFinite(rawCov) ? Math.max(0, Math.min(1, rawCov)) : 0
				const lowCoverage = coverageAware && queryCov < MEMORY_SEARCH_COVERAGE_FLOOR
				const activeLen = activeTerms.length
				const lexRanks = new Map<string, number>()
				const lexCap = Math.max(cap, VECTOR_FUSE_DEPTH)
				if (hasLexical) {
					const bm25Order = Array.from({ length: state.touchedCount }, (_, i) => touched[i] ?? 0)
					for (let i = 0; i < bm25Order.length; i += 1) {
						const docIdx = bm25Order[i] ?? 0
						const val = scores[docIdx] ?? 0
						if (val > state.maxBm25) state.maxBm25 = val
					}
					if (state.maxBm25 > 0) {
						bm25Order.sort(
							(left, right) => (scores[right] ?? 0) - (scores[left] ?? 0) || left - right,
						)
						for (let i = 0; i < bm25Order.length && i < lexCap; i += 1) {
							const docIdx = bm25Order[i]
							if (docIdx === undefined || (scores[docIdx] ?? 0) <= 0) break
							const doc = index.docs[docIdx]
							if (doc !== undefined) lexRanks.set(doc.key, i + 1)
						}
					}
				}
				const lexicalHit = lexRanks.size > 0
				if (!lexicalHit && lowCoverage) {
					return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
				}
				if (!lexicalHit && this.#vectorThreshold === undefined) {
					return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
				}
				const vecRanks = new Map<string, number>()
				if (!lowCoverage) {
					await this.#syncNeuralVectors(index, opOptions)
					const searchOptions: VectorSearchOptions = {
						mode: 'vector',
						limit: lexCap,
						...(lexicalHit || this.#vectorThreshold === undefined
							? {}
							: { threshold: this.#vectorThreshold }),
						...(opOptions?.signal === undefined ? {} : { signal: opOptions.signal }),
					}
					const vecMatches = await this.#searchVectorStore(resolved.text, searchOptions)
					for (const match of vecMatches) {
						if (!index.docByKey.has(match.id)) continue
						vecRanks.set(match.id, vecRanks.size + 1)
					}
				}
				const unionKeys = new Set<string>([...lexRanks.keys(), ...vecRanks.keys()])
				const scored: Array<{
					readonly id: string
					readonly target: MemorySearchTarget
					readonly subject: string
					readonly score: number
					readonly coverage: number
				}> = []
				for (const key of unionKeys) {
					const doc = index.docByKey.get(key)
					if (doc === undefined) continue
					const score = computeReciprocalRank([lexRanks.get(key) ?? 0, vecRanks.get(key) ?? 0])
					if (score <= 0 || score < floor) continue
					const coverage = marks[doc.docIdx] === stamp ? (hits[doc.docIdx] ?? 0) / activeLen : 0
					scored.push({
						id: doc.id,
						target: doc.target,
						subject: doc.subject,
						score,
						coverage,
					})
				}
				scored.sort(compareVectorMatches)
				const top = scored.slice(0, cap)
				const matches: MemorySearchMatch[] = top.map((entry, idx) => ({
					id: entry.id,
					target: entry.target,
					subject: entry.subject,
					score: entry.score,
					margin: entry.score - (top[idx + 1]?.score ?? 0),
					coverage: entry.coverage,
				}))
				const coverage =
					matches.length > 0 ? Math.max(...matches.map((entry) => entry.coverage)) : 0
				return this.#store.freeze({ query: resolved.text, matches, coverage })
			}
			const coverageAware =
				this.#vectorizer !== undefined && this.#vectorizer.coverage !== undefined
			const rawCov =
				coverageAware && this.#vectorizer?.coverage !== undefined
					? this.#vectorizer.coverage(resolved.text)
					: 0
			const queryCov =
				coverageAware && Number.isFinite(rawCov) ? Math.max(0, Math.min(1, rawCov)) : 0
			const semanticWeight = coverageAware
				? queryCov >= MEMORY_SEARCH_COVERAGE_FLOOR
					? MEMORY_SEARCH_SEMANTIC_WEIGHT * queryCov
					: 0
				: MEMORY_SEARCH_ALPHA
			const semanticOnly = coverageAware && semanticWeight > 0 && !hasLexical
			if (!hasLexical && !semanticOnly) {
				return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
			}
			if (scratch.candStamp === 0xffffffff) {
				scratch.candMarks.fill(0)
				scratch.candStamp = 0
			}
			scratch.candStamp += 1
			const candStamp = scratch.candStamp
			const { candMarks, candList } = scratch
			if (hasLexical) {
				const bm25Order = Array.from({ length: state.touchedCount }, (_, i) => touched[i] ?? 0)
				for (let i = 0; i < bm25Order.length; i += 1) {
					const docIdx = bm25Order[i] ?? 0
					const val = scores[docIdx] ?? 0
					if (val > state.maxBm25) state.maxBm25 = val
				}
				if (state.maxBm25 === 0 && !semanticOnly) {
					return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
				}
				bm25Order.sort((left, right) => (scores[right] ?? 0) - (scores[left] ?? 0) || left - right)
				for (let i = 0; i < bm25Order.length && i < 256; i += 1) {
					const docIdx = bm25Order[i]
					if (docIdx === undefined) continue
					if ((scores[docIdx] ?? 0) <= 0) break
					candMarks[docIdx] = candStamp
					candList[state.candCount] = docIdx
					state.candCount += 1
				}
			}
			if (state.maxBm25 === 0 && !semanticOnly) {
				return this.#store.freeze({ query: resolved.text, matches: [], coverage: 0 })
			}
			const queryVec = this.#encodeVector(resolved.text, index.dimension, index.gramIdf)
			const [qLo, qHi] = computeSimHashWords(queryVec)
			const qBands = [qLo & 0xffff, qLo >>> 16, qHi & 0xffff, qHi >>> 16]
			const extraLimit = state.candCount + 128
			for (let b = 0; b < 4 && state.candCount < extraLimit; b += 1) {
				const bucket = index.bands[b]?.get(qBands[b] ?? 0)
				if (bucket === undefined) continue
				for (let j = 0; j < bucket.length && state.candCount < extraLimit; j += 1) {
					const docIdx = bucket[j]
					if (docIdx === undefined || candMarks[docIdx] === candStamp) continue
					candMarks[docIdx] = candStamp
					candList[state.candCount] = docIdx
					state.candCount += 1
				}
			}
			const dim = index.dimension
			const queryNorm = computeVectorNorm(queryVec)
			const scored: Array<{
				readonly id: string
				readonly target: MemorySearchTarget
				readonly subject: string
				readonly score: number
				readonly coverage: number
			}> = []
			const activeLen = activeTerms.length
			const { vectors, vectorNorms } = index
			const bm25Weight = 1 - semanticWeight
			const minScore = semanticOnly ? Math.max(floor, MEMORY_SEARCH_SEMANTIC_FLOOR) : floor
			for (let i = 0; i < state.candCount; i += 1) {
				const docIdx = candList[i]
				if (docIdx === undefined) continue
				const doc = index.docs[docIdx]
				if (doc === undefined) continue
				const rawBm25 = marks[docIdx] === stamp ? (scores[docIdx] ?? 0) : 0
				const normBm25 = state.maxBm25 > 0 ? rawBm25 / state.maxBm25 : 0
				const baseOffset = docIdx * dim
				const docNorm = vectorNorms[docIdx] ?? 0
				const dot =
					queryNorm === 0 || docNorm === 0
						? 0
						: computeInt8SlabDot(queryVec, 0, vectors, baseOffset, dim)
				const cosine = dot <= 0 ? 0 : dot / (queryNorm * docNorm)
				const score = semanticOnly
					? semanticWeight * cosine
					: bm25Weight * normBm25 + semanticWeight * cosine
				if (score <= 0 || score < minScore) continue
				const coverage = marks[docIdx] === stamp ? (hits[docIdx] ?? 0) / activeLen : 0
				scored.push({
					id: doc.id,
					target: doc.target,
					subject: doc.subject,
					score,
					coverage,
				})
			}
			scored.sort(compareVectorMatches)
			const top = scored.slice(0, cap)
			const matches: MemorySearchMatch[] = top.map((entry, idx) => ({
				id: entry.id,
				target: entry.target,
				subject: entry.subject,
				score: entry.score,
				margin: entry.score - (top[idx + 1]?.score ?? 0),
				coverage: entry.coverage,
			}))
			const coverage = matches.length > 0 ? Math.max(...matches.map((entry) => entry.coverage)) : 0
			return this.#store.freeze({ query: resolved.text, matches, coverage })
		}, opOptions)
	}

	async forget(subject: string, options?: MemoryForgetOptions): Promise<void> {
		this.#store.alive()
		if (!isNonEmptyString(subject) || !subject.isWellFormed()) {
			throw new MemoryError('Subject must be a non-empty string', {
				code: 'VALUE',
				context: { subject },
			})
		}
		const resolved =
			options === undefined
				? undefined
				: resolveOptionFields(
						options,
						{
							fields: optionalOption(arrayOf(isMemoryFieldPath)),
							signal: optionalOption((value): value is AbortSignal =>
								isInstance(value, AbortSignal),
							),
						},
						{ door: 'Memory.forget', refuse: (fault) => this.#store.refuse(fault) },
					)
		const targetSegments = resolved?.fields?.map((field) =>
			typeof field === 'string' ? [field] : [...field],
		)
		const opOptions = resolved?.signal === undefined ? undefined : { signal: resolved.signal }
		await this.#store.transact(async (tx, defer) => {
			if (targetSegments !== undefined && targetSegments.length === 0) return
			const now = this.#store.now()
			const claimsTable = tx.table('claims')
			const heldClaims = await claimsTable.records(
				{
					conditions: [
						{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const contestedClaims = await claimsTable.records(
				{
					conditions: [
						{ column: 'subject', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const matchedClaims = [...heldClaims, ...contestedClaims].filter((row) => {
				if (targetSegments === undefined) return true
				const parsed = parseMemoryField(row.field)
				return parsed !== undefined && matchesForgottenMemoryField(parsed, targetSegments)
			})
			const claimIds = matchedClaims.map((row) => row.id).sort(comparePrimitives)
			if (claimIds.length > 0) {
				await claimsTable.update(claimIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of claimIds) {
					defer(() => {
						this.#store.emitters.claims.emit('retract', id)
					})
				}
			}
			if (targetSegments !== undefined) return
			const edgesTable = tx.table('edges')
			const outEdges = await edgesTable.records(
				{
					conditions: [
						{ column: 'source', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const inEdges = await edgesTable.records(
				{
					conditions: [
						{ column: 'target', operator: 'equals', values: [subject], connector: 'and' },
						{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' },
					],
					order: [{ column: 'id', direction: 'ascending' }],
				},
				opOptions,
			)
			const edgeIds = [...new Set([...outEdges, ...inEdges].map((row) => row.id))].sort(
				comparePrimitives,
			)
			if (edgeIds.length > 0) {
				await edgesTable.update(edgeIds, { status: 'retracted', retired: now }, opOptions)
				for (const id of edgeIds) {
					defer(() => {
						this.#store.emitters.edges.emit('retract', id)
					})
				}
			}
		}, opOptions)
	}

	async commit(input: MemoryCommitInput, options?: OperationOptions): Promise<MemoryCommitResult> {
		this.#store.alive()
		if (!isMemoryCommitInput(input)) {
			throw new MemoryError('Invalid commit input', { code: 'VALUE' })
		}
		const opOptions = this.#store.options(options)
		const episodesInput = (input.episodes ?? []).map((entry) => cloneMemoryEpisodeInput(entry))
		const artifactsInput = (input.artifacts ?? []).map((entry) => cloneMemoryArtifactInput(entry))
		const claimsInput = (input.claims ?? []).map((entry) => cloneMemoryClaimInput(entry))
		const revisionsInput = (input.revisions ?? []).map((entry) => cloneMemoryRevisionInput(entry))
		const edgesInput = (input.edges ?? []).map((entry) => cloneMemoryEdgeInput(entry))
		return this.#store.transact(async (tx, defer) => {
			const episodes: MemoryEpisode[] = []
			for (const entry of episodesInput) {
				episodes.push(await this.#store.episode(tx, entry, opOptions, defer))
			}
			const artifacts: MemoryArtifact[] = []
			for (const entry of artifactsInput) {
				artifacts.push(await this.#store.artifact(tx, entry, opOptions, defer))
			}
			const claims: MemoryClaim[] = []
			for (const entry of claimsInput) {
				claims.push(await this.#store.claim(tx, entry, opOptions, defer))
			}
			const revisions: MemoryClaim[] = []
			for (const entry of revisionsInput) {
				revisions.push(await this.#store.supersede(tx, entry, opOptions, defer))
			}
			const edges: MemoryEdge[] = []
			for (const entry of edgesInput) {
				edges.push(await this.#store.edge(tx, entry, opOptions, defer))
			}
			return { episodes, artifacts, claims, revisions, edges }
		}, opOptions)
	}

	async snapshot(options?: OperationOptions): Promise<MemorySnapshot> {
		this.#store.alive()
		const opOptions = this.#store.options(options)
		return this.#store.execute(async (db) => {
			const artifacts = await db.table('artifacts').records(
				{
					order: [
						{ column: 'category', direction: 'ascending' },
						{ column: 'name', direction: 'ascending' },
						{ column: 'version', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const claims = await db.table('claims').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const edges = await db.table('edges').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const episodes = await db.table('episodes').records(
				{
					order: [
						{ column: 'time', direction: 'ascending' },
						{ column: 'id', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const supports = await db.table('supports').records(
				{
					order: [
						{ column: 'claim', direction: 'ascending' },
						{ column: 'episode', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const grounds = await db.table('grounds').records(
				{
					order: [
						{ column: 'edge', direction: 'ascending' },
						{ column: 'episode', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const watermarks = await db.table('watermarks').records(
				{
					order: [
						{ column: 'category', direction: 'ascending' },
						{ column: 'name', direction: 'ascending' },
					],
				},
				opOptions,
			)
			const effective = new Map<string, MemoryWatermark>()
			for (const entry of watermarks) {
				effective.set(JSON.stringify([entry.category, entry.name]), {
					category: entry.category,
					name: entry.name,
					version: entry.version,
				})
			}
			for (const entry of artifacts) {
				const key = JSON.stringify([entry.category, entry.name])
				const held = effective.get(key)
				if (held === undefined || held.version < entry.version) {
					effective.set(key, {
						category: entry.category,
						name: entry.name,
						version: entry.version,
					})
				}
			}
			return {
				artifacts: artifacts.map((entry) => hydrateMemoryArtifact(entry)),
				claims: claims.map((entry) => hydrateMemoryClaim(entry)),
				edges: edges.map((entry) => hydrateMemoryEdge(entry)),
				episodes: episodes.map((entry) => hydrateMemoryEpisode(entry)),
				supports: supports.map((entry) => ({ claim: entry.claim, episode: entry.episode })),
				grounds: grounds.map((entry) => ({ edge: entry.edge, episode: entry.episode })),
				watermarks: [...effective.values()].sort(
					(left, right) =>
						comparePrimitives(left.category, right.category) ||
						comparePrimitives(left.name, right.name),
				),
			}
		}, opOptions)
	}

	async restore(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void> {
		this.#store.alive()
		const resolved = this.#store.options(options)
		this.#store.check(resolved?.signal)
		const copy = captureMemorySnapshot(snapshot)
		if (copy === undefined) {
			throw new MemoryError('Invalid memory snapshot', { code: 'SNAPSHOT' })
		}
		this.#inFlightResets += 1
		this.#resetEpoch += 1
		this.#searchIndex = undefined
		this.#indexDirty = true
		this.#neuralReset = true
		this.#neuralDirty = true
		this.#neuralTexts.clear()
		try {
			await this.#store.seed(copy, resolved)
		} finally {
			this.#inFlightResets -= 1
			this.#searchIndex = undefined
			this.#indexDirty = true
			this.#neuralReset = true
			this.#neuralDirty = true
			this.#neuralTexts.clear()
		}
	}

	async clear(options?: OperationOptions): Promise<void> {
		this.#store.alive()
		const resolved = this.#store.options(options)
		this.#store.check(resolved?.signal)
		this.#inFlightResets += 1
		this.#resetEpoch += 1
		this.#searchIndex = undefined
		this.#indexDirty = true
		this.#neuralReset = true
		this.#neuralDirty = true
		this.#neuralTexts.clear()
		try {
			await this.#store.empty(resolved)
		} finally {
			this.#inFlightResets -= 1
			this.#searchIndex = undefined
			this.#indexDirty = true
			this.#neuralReset = true
			this.#neuralDirty = true
			this.#neuralTexts.clear()
		}
	}

	destroy(): Promise<void> {
		if (this.#vectorStore === undefined) {
			return this.#store.destroy(() => {
				this.#searchIndex = undefined
				this.#indexDirty = true
				this.#neuralReset = true
				this.#neuralDirty = true
				this.#neuralTexts.clear()
			})
		}
		const vectorDestroy = this.#vectorStore.destroy()
		const storeDestroy = this.#store.destroy(() => {
			this.#searchIndex = undefined
			this.#indexDirty = true
			this.#neuralReset = true
			this.#neuralDirty = true
			this.#neuralTexts.clear()
		})
		return Promise.allSettled([storeDestroy, vectorDestroy]).then((results) => {
			const storeResult = results[0]
			const vectorResult = results[1]
			if (storeResult.status === 'rejected') throw storeResult.reason
			if (vectorResult.status === 'rejected') throw this.#translateVectorError(vectorResult.reason)
		})
	}

	#readEmbedderCoverage(text: string): number {
		const coverage = this.#embedder?.coverage
		if (coverage === undefined) return 0
		try {
			return coverage(text)
		} catch (cause) {
			throw new MemoryError('Embedder coverage failed', { code: 'VALUE', cause })
		}
	}

	#translateVectorError(error: unknown): unknown {
		if (!isVectorError(error)) return error
		const code =
			error.code === 'ABORT' ? 'ABORT' : error.code === 'DESTROYED' ? 'DESTROYED' : 'VALUE'
		return new MemoryError(error.message, {
			code,
			cause: error,
			context: {
				...(error.context === undefined ? {} : error.context),
				vectorCode: error.code,
			},
		})
	}

	async #removeArtifactVector(key: string, opOptions?: OperationOptions): Promise<void> {
		if (this.#vectorStore === undefined) return
		if (this.#vectorDriver === undefined && !this.#vectorOpened) return
		try {
			if (!this.#vectorOpened) {
				await this.#vectorStore.open(opOptions)
				this.#vectorOpened = true
			}
			await this.#vectorStore.remove(key, opOptions)
			this.#neuralTexts.delete(key)
		} catch {
			// Best-effort deletion; any remaining key is pruned on the next search sync.
		}
	}

	async #syncNeuralVectors(
		index: {
			readonly docs: ReadonlyArray<{
				readonly key: string
				readonly fullText: string
			}>
			readonly docByKey: ReadonlyMap<string, { readonly key: string }>
		},
		opOptions: OperationOptions | undefined,
	): Promise<void> {
		const vectorStore = this.#vectorStore
		if (vectorStore === undefined) return
		if (!this.#neuralReset && !this.#neuralDirty && this.#vectorOpened) return
		const epoch = this.#resetEpoch
		const syncBatch = 16
		try {
			if (!this.#vectorOpened) {
				await vectorStore.open(opOptions)
				this.#vectorOpened = true
			}
			if (this.#neuralReset) {
				const existing = await vectorStore.all(opOptions)
				this.#neuralTexts.clear()
				for (const record of existing) {
					this.#neuralTexts.set(record.id, record.content ?? '')
				}
			}
			const toRemove: string[] = []
			for (const key of this.#neuralTexts.keys()) {
				if (!index.docByKey.has(key)) toRemove.push(key)
			}
			const toUpsert: VectorDocument[] = []
			for (const doc of index.docs) {
				if (this.#neuralTexts.get(doc.key) !== doc.fullText) {
					toUpsert.push({ id: doc.key, content: doc.fullText })
				}
			}
			for (let offset = 0; offset < toRemove.length; offset += syncBatch) {
				const batch = toRemove.slice(offset, offset + syncBatch)
				await vectorStore.remove(batch, opOptions)
				for (const key of batch) this.#neuralTexts.delete(key)
			}
			for (let offset = 0; offset < toUpsert.length; offset += syncBatch) {
				const batch = toUpsert.slice(offset, offset + syncBatch)
				await vectorStore.set(batch, opOptions)
				for (const doc of batch) this.#neuralTexts.set(doc.id, doc.content ?? '')
			}
			if (this.#inFlightResets === 0 && epoch === this.#resetEpoch) {
				this.#neuralReset = false
				this.#neuralDirty = false
			}
		} catch (error) {
			throw this.#translateVectorError(error)
		}
	}

	async #searchVectorStore(
		text: string,
		options: VectorSearchOptions,
	): Promise<readonly VectorMatch[]> {
		const vectorStore = this.#vectorStore
		if (vectorStore === undefined) return []
		try {
			return await vectorStore.search({ text }, options)
		} catch (error) {
			throw this.#translateVectorError(error)
		}
	}

	#encodeVector(text: string, dimension: number, idf: ReadonlyMap<string, number>): Int8Array {
		if (dimension > VECTOR_MAX_INT8_DIMENSION) {
			throw new MemoryError(
				`Search vector dimension ${String(dimension)} exceeds maximum ${String(VECTOR_MAX_INT8_DIMENSION)}`,
				{ code: 'VALUE', context: { dimension, maximum: VECTOR_MAX_INT8_DIMENSION } },
			)
		}
		if (this.#vectorizer !== undefined) {
			const encoded = this.#vectorizer.encode(text)
			if (!(encoded instanceof Int8Array) || encoded.length !== dimension) {
				throw new MemoryError(`Vectorizer must return Int8Array of length ${String(dimension)}`, {
					code: 'VALUE',
					context: { dimension, actual: encoded instanceof Int8Array ? encoded.length : undefined },
				})
			}
			if (encoded.some((value) => value < -VECTOR_INT8_MAX)) {
				throw new MemoryError('Vectorizer must return symmetric Int8Array values in -127..127', {
					code: 'VALUE',
					context: { dimension, minimum: -VECTOR_INT8_MAX },
				})
			}
			return encoded
		}
		return computeCharHashSketch(text, dimension, idf)
	}

	#encodeRecordSketch(
		zones: Readonly<Record<MemorySearchZone, string>>,
		dimension: number,
		idf: ReadonlyMap<string, number>,
	): Int8Array {
		const vector = new Int8Array(dimension)
		if (dimension <= 0) return vector
		const accum = new Float64Array(dimension)
		for (let z = 0; z < MEMORY_SEARCH_ZONES.length; z += 1) {
			const zone = MEMORY_SEARCH_ZONES[z]
			if (zone === undefined) continue
			const text = zones[zone]
			if (text.length === 0) continue
			const tokens = tokenizeSearchText(text)
			if (tokens.length === 0) continue
			const zoneWeight = TEXT_SEARCH_ZONE_WEIGHTS[zone] ?? 1
			const counts = new Map<string, number>()
			for (const gram of extractSearchGrams(tokens)) {
				counts.set(gram, (counts.get(gram) ?? 0) + 1)
			}
			for (const [gram, tf] of counts.entries()) {
				const slot = hashText(gram, 0x811c9dc5) % dimension
				const sign = (hashText(gram, 0x9e3779b9) & 1) === 0 ? 1 : -1
				const weight = zoneWeight * (1 + Math.log(tf)) * (idf.get(gram) ?? 1)
				accum[slot] = (accum[slot] ?? 0) + sign * weight
			}
		}
		let peak = 0
		for (let index = 0; index < dimension; index += 1) {
			const abs = Math.abs(accum[index] ?? 0)
			if (abs > peak) peak = abs
		}
		if (peak === 0) return vector
		const scale = 127 / peak
		for (let index = 0; index < dimension; index += 1) {
			const rounded = Math.round((accum[index] ?? 0) * scale)
			vector[index] = Math.max(-127, Math.min(127, rounded))
		}
		return vector
	}

	async #ensureSearchIndex(
		db: Parameters<Parameters<MemoryStoreInterface['execute']>[0]>[0],
		opOptions: OperationOptions | undefined,
	): Promise<{
		readonly dimension: number
		readonly docs: ReadonlyArray<{
			readonly key: string
			readonly id: string
			readonly target: MemorySearchTarget
			readonly subject: string
			readonly fullText: string
		}>
		readonly docByKey: ReadonlyMap<
			string,
			{
				readonly key: string
				readonly id: string
				readonly target: MemorySearchTarget
				readonly subject: string
				readonly fullText: string
				readonly docIdx: number
			}
		>
		readonly vectors: Int8Array
		readonly vectorNorms: Float64Array
		readonly simhashLo: Uint32Array
		readonly simhashHi: Uint32Array
		readonly gramIdf: ReadonlyMap<string, number>
		readonly docNorms: Readonly<{
			readonly subject: Float32Array
			readonly field: Float32Array
			readonly value: Float32Array
		}>
		readonly postings: ReadonlyMap<
			string,
			Readonly<{
				readonly idf: number
				readonly docIdx: Int32Array
				readonly sTf: Float32Array
				readonly fTf: Float32Array
				readonly vTf: Float32Array
			}>
		>
		readonly bands: ReadonlyArray<ReadonlyMap<number, Int32Array>>
		readonly scratch: {
			readonly scores: Float64Array
			readonly hits: Uint16Array
			readonly marks: Uint32Array
			readonly touched: Int32Array
			readonly candMarks: Uint32Array
			readonly candList: Int32Array
			stamp: number
			candStamp: number
		}
	}> {
		const epoch = this.#resetEpoch
		if (this.#searchIndex !== undefined && !this.#indexDirty) return this.#searchIndex
		const useNeural = this.#embedder !== undefined
		const dimension = this.#vectorizer?.dimension ?? TEXT_SEARCH_DIMENSION
		const heldClaims = await db.table('claims').records(
			{
				conditions: [{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' }],
			},
			opOptions,
		)
		const contestedClaims = await db.table('claims').records(
			{
				conditions: [
					{ column: 'status', operator: 'equals', values: ['contested'], connector: 'and' },
				],
			},
			opOptions,
		)
		const heldEdges = await db.table('edges').records(
			{
				conditions: [{ column: 'status', operator: 'equals', values: ['held'], connector: 'and' }],
			},
			opOptions,
		)
		const episodes = await db.table('episodes').records({}, opOptions)
		const artifacts = await db.table('artifacts').records({}, opOptions)
		const rawDocs: Array<{
			readonly key: string
			readonly id: string
			readonly target: MemorySearchTarget
			readonly subject: string
			readonly zones: Readonly<Record<MemorySearchZone, string>>
			readonly fullText: string
		}> = []
		for (const row of [...heldClaims, ...contestedClaims]) {
			const fieldParts = parseMemoryField(row.field)
			const fieldText =
				fieldParts === undefined
					? row.field
					: typeof fieldParts === 'string'
						? fieldParts
						: fieldParts.join(' ')
			const zones = extractRecordZones('claim', {
				subject: row.subject,
				field: fieldText,
				value: row.value,
			})
			rawDocs.push({
				key: `claim:${row.id}`,
				id: row.id,
				target: 'claim',
				subject: row.subject,
				zones,
				fullText: `${zones.subject} ${zones.field} ${zones.value}`,
			})
		}
		for (const row of heldEdges) {
			const zones = extractRecordZones('edge', {
				subject: `${row.source} ${row.target}`,
				field: row.label,
				value: '',
			})
			rawDocs.push({
				key: `edge:${row.id}`,
				id: row.id,
				target: 'edge',
				subject: row.source,
				zones,
				fullText: `${zones.subject} ${zones.field}`,
			})
		}
		for (const row of episodes) {
			const zones = extractRecordZones('episode', {
				subject: row.session,
				field: row.category,
				value: row.payload,
			})
			rawDocs.push({
				key: `episode:${row.id}`,
				id: row.id,
				target: 'episode',
				subject: row.session,
				zones,
				fullText: `${zones.subject} ${zones.field} ${zones.value}`,
			})
		}
		for (const row of artifacts) {
			const zones = extractRecordZones('artifact', {
				subject: `${row.category} ${row.name}`,
				field: row.category,
				value: row.payload,
			})
			rawDocs.push({
				key: `artifact:${row.id}`,
				id: row.id,
				target: 'artifact',
				subject: row.name,
				zones,
				fullText: `${zones.subject} ${zones.field} ${zones.value}`,
			})
		}
		const n = rawDocs.length
		const gramDf = new Map<string, number>()
		const rawPostings = new Map<
			string,
			{
				readonly docs: number[]
				readonly sTf: number[]
				readonly fTf: number[]
				readonly vTf: number[]
			}
		>()
		const docLenSub = new Float32Array(n)
		const docLenFld = new Float32Array(n)
		const docLenVal = new Float32Array(n)
		const docs: Array<{
			readonly key: string
			readonly id: string
			readonly target: MemorySearchTarget
			readonly subject: string
			readonly fullText: string
		}> = []
		const docByKey = new Map<
			string,
			{
				readonly key: string
				readonly id: string
				readonly target: MemorySearchTarget
				readonly subject: string
				readonly fullText: string
				readonly docIdx: number
			}
		>()
		const totalLen = { subject: 0, field: 0, value: 0 }
		for (let docIdx = 0; docIdx < n; docIdx += 1) {
			const raw = rawDocs[docIdx]
			if (raw === undefined) continue
			const subTokens = tokenizeSearchText(raw.zones.subject)
			const fldTokens = tokenizeSearchText(raw.zones.field)
			const valTokens = tokenizeSearchText(raw.zones.value)
			const subMap = new Map<string, number>()
			const fldMap = new Map<string, number>()
			const valMap = new Map<string, number>()
			for (const tok of subTokens) subMap.set(tok, (subMap.get(tok) ?? 0) + 1)
			for (const tok of fldTokens) fldMap.set(tok, (fldMap.get(tok) ?? 0) + 1)
			for (const tok of valTokens) valMap.set(tok, (valMap.get(tok) ?? 0) + 1)
			docLenSub[docIdx] = subTokens.length
			docLenFld[docIdx] = fldTokens.length
			docLenVal[docIdx] = valTokens.length
			totalLen.subject += subTokens.length
			totalLen.field += fldTokens.length
			totalLen.value += valTokens.length
			const docTerms = new Set<string>([...subMap.keys(), ...fldMap.keys(), ...valMap.keys()])
			for (const term of docTerms) {
				const bucket = rawPostings.get(term)
				if (bucket === undefined) {
					rawPostings.set(term, {
						docs: [docIdx],
						sTf: [subMap.get(term) ?? 0],
						fTf: [fldMap.get(term) ?? 0],
						vTf: [valMap.get(term) ?? 0],
					})
				} else {
					bucket.docs.push(docIdx)
					bucket.sTf.push(subMap.get(term) ?? 0)
					bucket.fTf.push(fldMap.get(term) ?? 0)
					bucket.vTf.push(valMap.get(term) ?? 0)
				}
			}
			if (this.#vectorizer === undefined && !useNeural) {
				const docGrams = new Set<string>(extractSearchGrams([...docTerms]))
				for (const gram of docGrams) gramDf.set(gram, (gramDf.get(gram) ?? 0) + 1)
			}
			const docEntry = {
				key: raw.key,
				id: raw.id,
				target: raw.target,
				subject: raw.subject,
				fullText: raw.fullText,
			}
			docs.push(docEntry)
			if (useNeural) docByKey.set(raw.key, { ...docEntry, docIdx })
		}
		const bParam = 0.75
		const avgSub = n > 0 && totalLen.subject > 0 ? totalLen.subject / n : 1
		const avgFld = n > 0 && totalLen.field > 0 ? totalLen.field / n : 1
		const avgVal = n > 0 && totalLen.value > 0 ? totalLen.value / n : 1
		const docNormSub = new Float32Array(n)
		const docNormFld = new Float32Array(n)
		const docNormVal = new Float32Array(n)
		for (let docIdx = 0; docIdx < n; docIdx += 1) {
			docNormSub[docIdx] = 1 - bParam + bParam * ((docLenSub[docIdx] ?? 0) / avgSub)
			docNormFld[docIdx] = 1 - bParam + bParam * ((docLenFld[docIdx] ?? 0) / avgFld)
			docNormVal[docIdx] = 1 - bParam + bParam * ((docLenVal[docIdx] ?? 0) / avgVal)
		}
		const postings = new Map<
			string,
			Readonly<{
				readonly idf: number
				readonly docIdx: Int32Array
				readonly sTf: Float32Array
				readonly fTf: Float32Array
				readonly vTf: Float32Array
			}>
		>()
		for (const [term, bucket] of rawPostings.entries()) {
			const df = bucket.docs.length
			postings.set(term, {
				idf: Math.log(1 + (n - df + 0.5) / (df + 0.5)),
				docIdx: Int32Array.from(bucket.docs),
				sTf: Float32Array.from(bucket.sTf),
				fTf: Float32Array.from(bucket.fTf),
				vTf: Float32Array.from(bucket.vTf),
			})
		}
		const gramIdf = new Map<string, number>()
		if (useNeural) {
			const built = {
				dimension: 0,
				docs,
				docByKey,
				vectors: new Int8Array(0),
				vectorNorms: new Float64Array(0),
				simhashLo: new Uint32Array(0),
				simhashHi: new Uint32Array(0),
				gramIdf,
				docNorms: {
					subject: docNormSub,
					field: docNormFld,
					value: docNormVal,
				},
				postings,
				bands: [new Map(), new Map(), new Map(), new Map()],
				scratch: {
					scores: new Float64Array(n),
					hits: new Uint16Array(n),
					marks: new Uint32Array(n),
					touched: new Int32Array(n),
					candMarks: new Uint32Array(0),
					candList: new Int32Array(0),
					stamp: 0,
					candStamp: 0,
				},
			}
			this.#searchIndex = built
			if (this.#inFlightResets === 0 && epoch === this.#resetEpoch) {
				this.#indexDirty = false
			}
			return built
		}
		if (this.#vectorizer === undefined) {
			for (const [gram, df] of gramDf.entries()) {
				gramIdf.set(gram, Math.log(1 + (n + 1) / (df + 1)))
			}
		}
		const persisted = new Map<
			string,
			{ readonly lo: number; readonly hi: number; readonly vector: Int8Array }
		>()
		const activeKeys = new Set<string>(rawDocs.map((entry) => entry.key))
		const staleKeys: string[] = []
		for await (const row of this.#driver.scan('sketches')) {
			const id = row['id']
			if (typeof id !== 'string') continue
			if (!activeKeys.has(id)) {
				staleKeys.push(id)
				continue
			}
			const vecText = row['vector']
			const lo = row['simhashLo']
			const hi = row['simhashHi']
			if (typeof vecText !== 'string' || typeof lo !== 'number' || typeof hi !== 'number') {
				continue
			}
			const rawBytes = decodeBase64(vecText)
			const decoded =
				rawBytes === undefined
					? undefined
					: new Int8Array(rawBytes.buffer, rawBytes.byteOffset, rawBytes.byteLength)
			if (
				decoded !== undefined &&
				decoded.length === dimension &&
				decoded.length <= VECTOR_MAX_INT8_DIMENSION &&
				!decoded.some((value) => value < -VECTOR_INT8_MAX)
			) {
				persisted.set(id, { lo: lo >>> 0, hi: hi >>> 0, vector: decoded })
			}
		}
		const vectors = new Int8Array(n * dimension)
		const vectorNorms = new Float64Array(n)
		const simhashLo = new Uint32Array(n)
		const simhashHi = new Uint32Array(n)
		const bands: Array<Map<number, number[]>> = [new Map(), new Map(), new Map(), new Map()]
		const writeKeys: string[] = []
		const writeRows: Array<Record<string, string | number>> = []
		for (let docIdx = 0; docIdx < n; docIdx += 1) {
			const raw = rawDocs[docIdx]
			if (raw === undefined) continue
			const cached = persisted.get(raw.key)
			const vec =
				cached !== undefined
					? cached.vector
					: this.#vectorizer !== undefined
						? this.#encodeVector(raw.fullText, dimension, gramIdf)
						: this.#encodeRecordSketch(raw.zones, dimension, gramIdf)
			const [lo, hi] = cached !== undefined ? [cached.lo, cached.hi] : computeSimHashWords(vec)
			vectors.set(vec, docIdx * dimension)
			vectorNorms[docIdx] = computeVectorNorm(vec)
			simhashLo[docIdx] = lo
			simhashHi[docIdx] = hi
			const chunks = [lo & 0xffff, lo >>> 16, hi & 0xffff, hi >>> 16]
			for (let b = 0; b < 4; b += 1) {
				const map = bands[b]
				const chunk = chunks[b] ?? 0
				const bucket = map?.get(chunk)
				if (bucket === undefined) map?.set(chunk, [docIdx])
				else bucket.push(docIdx)
			}
			if (cached === undefined) {
				writeKeys.push(raw.key)
				writeRows.push({
					id: raw.key,
					target: raw.target,
					subject: raw.subject,
					field: raw.zones.field,
					value: raw.zones.value,
					simhashLo: lo,
					simhashHi: hi,
					vector: encodeBase64(new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength)),
				})
			}
		}
		if (staleKeys.length > 0) {
			await this.#driver.delete('sketches', staleKeys, opOptions)
		}
		for (let offset = 0; offset < writeKeys.length; offset += 500) {
			await this.#driver.write(
				'sketches',
				writeKeys.slice(offset, offset + 500),
				writeRows.slice(offset, offset + 500),
				opOptions,
			)
		}
		const compactBands: Array<Map<number, Int32Array>> = [
			new Map(),
			new Map(),
			new Map(),
			new Map(),
		]
		for (let b = 0; b < 4; b += 1) {
			const src = bands[b]
			const dst = compactBands[b]
			if (src === undefined || dst === undefined) continue
			for (const [key, list] of src.entries()) dst.set(key, Int32Array.from(list))
		}
		const built = {
			dimension,
			docs,
			docByKey,
			vectors,
			vectorNorms,
			simhashLo,
			simhashHi,
			gramIdf,
			docNorms: {
				subject: docNormSub,
				field: docNormFld,
				value: docNormVal,
			},
			postings,
			bands: compactBands,
			scratch: {
				scores: new Float64Array(n),
				hits: new Uint16Array(n),
				marks: new Uint32Array(n),
				touched: new Int32Array(n),
				candMarks: new Uint32Array(n),
				candList: new Int32Array(n),
				stamp: 0,
				candStamp: 0,
			},
		}
		this.#searchIndex = built
		if (this.#inFlightResets === 0 && epoch === this.#resetEpoch) {
			this.#indexDirty = false
		}
		return built
	}
}
