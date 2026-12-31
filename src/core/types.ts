import type { FieldPath, JSONValue, OptionFault } from '@orkestrel/contract'
import type {
	DatabaseInterface,
	DatabaseStorageInterface,
	DriverInterface,
	OperationOptions,
	OrderDirection,
} from '@orkestrel/database'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type { TextVectorizerInterface } from '@orkestrel/intake'
import type { EmbedderInterface } from '@orkestrel/vector'
import type {
	MEMORY_CLAIM_STATUSES,
	MEMORY_EDGE_STATUSES,
	MEMORY_ERROR_CODES,
} from './constants.js'
import type { MemoryError } from './errors.js'
import type { MEMORY_TABLES } from './schemas.js'

/** Names a machine-readable {@link MemoryError} code. */
export type MemoryErrorCode = (typeof MEMORY_ERROR_CODES)[number]

/** Holds optional structured context attached to a {@link MemoryError}. */
export type MemoryErrorContext = Readonly<Record<string, unknown>>

/** Configures a constructed {@link MemoryError} with its machine-readable code, optional context, and optional cause. */
export interface MemoryErrorOptions {
	readonly code: MemoryErrorCode
	readonly context?: MemoryErrorContext
	readonly cause?: unknown
}

/** Names the closed lifecycle status of a stored {@link MemoryClaim}. */
export type MemoryClaimStatus = (typeof MEMORY_CLAIM_STATUSES)[number]

/** Names the closed lifecycle status of a stored {@link MemoryEdge}. */
export type MemoryEdgeStatus = (typeof MEMORY_EDGE_STATUSES)[number]

/** Names the closed record target classified in a hybrid memory search hit. */
export type MemorySearchTarget = 'claim' | 'episode' | 'edge' | 'artifact'

/** Names the closed fielded BM25F zone scored by hybrid memory search. */
export type MemorySearchZone = 'subject' | 'field' | 'value'

/** Configures a bounded hybrid BM25F + signed character-hash search over stored memory records. */
export interface MemorySearchQuery extends OperationOptions {
	readonly text: string
	readonly limit?: number
	readonly floor?: number
	readonly zones?: readonly MemorySearchZone[]
}

/** Describes one ranked hit returned by {@link MemoryInterface.search}. */
export interface MemorySearchMatch {
	readonly id: string
	readonly target: MemorySearchTarget
	readonly subject: string
	readonly score: number
	readonly margin: number
	readonly coverage: number
}

/** Holds ranked matches and query lexical coverage returned by {@link MemoryInterface.search}. */
export interface MemorySearchResult {
	readonly query: string
	readonly matches: readonly MemorySearchMatch[]
	readonly coverage: number
}

/** Identifies a versioned artifact by category, name, and optional exact version. */
export interface MemoryArtifactKey {
	readonly category: string
	readonly name: string
	readonly version?: number
}

/** Represents one stored versioned artifact record. */
export interface MemoryArtifact {
	readonly id: string
	readonly category: string
	readonly name: string
	readonly version: number
	readonly hash: string
	readonly parent?: string
	readonly payload: JSONValue
	/** Strictly monotonic creation timestamp (store clock; may lead wall clock during write bursts). */
	readonly time: number
}

/** Supplies the fields required to append a versioned artifact. */
export interface MemoryArtifactInput {
	readonly category: string
	readonly name: string
	readonly hash: string
	readonly payload: JSONValue
	readonly parent?: string
}

/** Configures artifact listing, pagination, and abort. */
export interface MemoryArtifactQuery extends OperationOptions {
	readonly category?: string
	readonly name?: string
	readonly limit?: number
	readonly offset?: number
}

/** Represents one propositional belief claim with AGM lifecycle tracking. */
export interface MemoryClaim {
	readonly id: string
	readonly subject: string
	readonly field: FieldPath
	readonly value: JSONValue
	readonly confidence: number
	readonly status: MemoryClaimStatus
	readonly predecessor?: string
	readonly retired?: number
	/** Strictly monotonic creation timestamp (store clock; may lead wall clock during write bursts). */
	readonly time: number
}

/** Supplies a proposition claim and optional grounding episode id. */
export interface MemoryClaimInput {
	readonly subject: string
	readonly field: FieldPath
	readonly value: JSONValue
	readonly confidence?: number
	readonly episode?: string
}

/**
 * Supplies an explicit revision that supersedes every active claim on `(subject, field)`.
 *
 * @remarks
 * A revision is the grounded input passed to {@link MemoryClaimManagerInterface.supersede} (and
 * {@link MemoryCommitInput.revisions}): unlike {@link MemoryClaimInput}, `episode` is required so
 * every explicit belief replacement records its grounding provenance.
 */
export interface MemoryRevisionInput {
	readonly subject: string
	readonly field: FieldPath
	readonly value: JSONValue
	readonly confidence?: number
	readonly episode: string
}

/** Configures claim listing, filtering, pagination, and abort. */
export interface MemoryClaimQuery extends OperationOptions {
	readonly subject?: string
	readonly field?: FieldPath
	readonly status?: MemoryClaimStatus
	readonly limit?: number
	readonly offset?: number
}

/** Represents one directed relational edge between two subjects. */
export interface MemoryEdge {
	readonly id: string
	readonly source: string
	readonly label: string
	readonly target: string
	readonly confidence: number
	readonly status: MemoryEdgeStatus
	readonly retired?: number
	/** Strictly monotonic creation timestamp (store clock; may lead wall clock during write bursts). */
	readonly time: number
}

/** Supplies a directed relational edge and optional grounding episode id. */
export interface MemoryEdgeInput {
	readonly source: string
	readonly label: string
	readonly target: string
	readonly confidence?: number
	readonly episode?: string
}

/** Configures edge listing, filtering, pagination, and abort. */
export interface MemoryEdgeQuery extends OperationOptions {
	readonly source?: string
	readonly target?: string
	readonly label?: string
	readonly status?: MemoryEdgeStatus
	readonly limit?: number
	readonly offset?: number
}

/** Represents one immutable episodic record bound to a session. */
export interface MemoryEpisode {
	readonly id: string
	readonly session: string
	readonly category: string
	readonly payload: JSONValue
	/** Strictly monotonic creation timestamp (store clock; may lead wall clock during write bursts). */
	readonly time: number
}

/** Supplies an episodic event for insertion, with an optional caller-assigned identifier. */
export interface MemoryEpisodeInput {
	readonly id?: string
	readonly session: string
	readonly category: string
	readonly payload: JSONValue
}

/** Configures episode listing, session/category filters, time window, ordering, pagination, and abort. */
export interface MemoryEpisodeQuery extends OperationOptions {
	readonly session?: string
	readonly category?: string
	/**
	 * Orders results by `time` then `id`; defaults to `'ascending'`.
	 *
	 * @remarks
	 * `'descending'` reverses both keys, so the newest episode is first and `offset` and `limit`
	 * page from the newest end.
	 */
	readonly direction?: OrderDirection
	/**
	 * Keeps episodes whose `time` is greater than or equal to this non-negative safe integer.
	 *
	 * @remarks
	 * A value that is not a non-negative safe integer throws a `VALUE` error.
	 */
	readonly since?: number
	/**
	 * Keeps episodes whose `time` is less than or equal to this non-negative safe integer.
	 *
	 * @remarks
	 * A value that is not a non-negative safe integer throws a `VALUE` error. A window where
	 * `since` exceeds `until` is valid and yields no episodes.
	 */
	readonly until?: number
	readonly limit?: number
	readonly offset?: number
}

/** Links one claim to its grounding episode inside a {@link MemorySnapshot}. */
export interface MemorySupport {
	readonly claim: string
	readonly episode: string
}

/** Links one edge to its grounding episode inside a {@link MemorySnapshot}. */
export interface MemoryGround {
	readonly edge: string
	readonly episode: string
}

/** Configures subject retraction scope and optional cancellation for {@link MemoryInterface.forget}. */
export interface MemoryForgetOptions extends OperationOptions {
	/**
	 * Optional field paths to retract on the subject.
	 *
	 * @remarks
	 * When omitted, retracts every active (`'held'` and `'contested'`) claim on the subject and all
	 * incident `'held'` edges. When empty (`[]`), performs no retractions. When non-empty, retracts
	 * active claims matching any listed path or its strict descendants while leaving edges untouched.
	 */
	readonly fields?: readonly FieldPath[]
}

/** Supplies a batch of memory writes executed atomically inside one transaction. */
export interface MemoryCommitInput {
	readonly episodes?: readonly MemoryEpisodeInput[]
	readonly artifacts?: readonly MemoryArtifactInput[]
	readonly claims?: readonly MemoryClaimInput[]
	readonly revisions?: readonly MemoryRevisionInput[]
	readonly edges?: readonly MemoryEdgeInput[]
}

/** Holds the committed records produced by {@link MemoryInterface.commit}, positionally aligned to inputs. */
export interface MemoryCommitResult {
	readonly episodes: readonly MemoryEpisode[]
	readonly artifacts: readonly MemoryArtifact[]
	readonly claims: readonly MemoryClaim[]
	readonly revisions: readonly MemoryClaim[]
	readonly edges: readonly MemoryEdge[]
}

/** Configures a bounded multi-subject recall over claims and held edges. */
export interface MemoryRecallQuery extends OperationOptions {
	readonly subjects: readonly string[]
	readonly limit?: number
	/** Expands outgoing `'held'` edges up to this many hops inside the single recall snapshot (default `0`, max `MAXIMUM_MEMORY_HOPS`). */
	readonly hops?: number
}

/**
 * Holds deeply frozen held claims, contested claims, and edges recalled for a set of subjects.
 *
 * @remarks
 * A conflicting `claims.add()` leaves the incumbent intact, where the incumbent is the `'held'`
 * claim or, when no `'held'` claim remains, the earliest active `'contested'` claim. The differing
 * newcomer enters `contested` with `predecessor` set to the incumbent id. While the incumbent is
 * `'held'`, the field appears in both `claims` and `contested`; once every `'held'` claim on the
 * field is retracted, only `contested` carries it. A caller reading `claims` directly MUST also
 * inspect `contested`, `partial`, and `truncated`, or project through `recallToSubject`, which
 * omits every contested field from its result.
 */
export interface MemoryRecall {
	readonly subjects: readonly string[]
	readonly claims: readonly MemoryClaim[]
	readonly contested: readonly MemoryClaim[]
	readonly edges: readonly MemoryEdge[]
	readonly partial: readonly string[]
	readonly truncated: boolean
}

/**
 * Records the highest artifact version ever issued for one `(category, name)` pair.
 *
 * @remarks
 * A watermark holds no payload, so removing an artifact never retains its content. The next
 * version issued for the pair is one above the greater of its watermark and its highest live
 * version. Removing version `k` guarantees the pair's watermark is at least `k`, so a removed
 * version number is never reused, even for a database created by v0.0.2 that held no watermark
 * rows. The stored row id is
 * `JSON.stringify([category, name])`, derived from these fields and omitted here.
 */
export interface MemoryWatermark {
	readonly category: string
	readonly name: string
	readonly version: number
}

/**
 * Represents a complete portable JSON snapshot of all seven relational memory tables.
 *
 * @remarks
 * `watermarks` is required. Every `(category, name)` pair that carries artifacts needs a watermark
 * entry whose `version` is at least its highest live artifact version. A pair whose artifacts were
 * all removed retains its watermark entry, so a removed version number is never reissued.
 */
export interface MemorySnapshot {
	readonly artifacts: readonly MemoryArtifact[]
	readonly claims: readonly MemoryClaim[]
	readonly edges: readonly MemoryEdge[]
	readonly episodes: readonly MemoryEpisode[]
	readonly supports: readonly MemorySupport[]
	readonly grounds: readonly MemoryGround[]
	readonly watermarks: readonly MemoryWatermark[]
}

/** Declares the push observation events emitted by {@link MemoryArtifactManagerInterface}. */
export type MemoryArtifactManagerEventMap = {
	/** Fires after an artifact version is stored, carrying its record id. */
	readonly add: readonly [id: string]
	/** Fires after an artifact version is deleted, carrying its record id. */
	readonly remove: readonly [id: string]
}

/** Declares the push observation events emitted by {@link MemoryClaimManagerInterface}. */
export type MemoryClaimManagerEventMap = {
	/** Fires after a claim (`'held'` or `'contested'`) is inserted, carrying its record id. */
	readonly add: readonly [id: string]
	/** Fires when an active claim receives new corroboration or updated confidence, carrying its id. */
	readonly corroborate: readonly [id: string]
	/** Fires after a new differing value enters as `'contested'` alongside an incumbent claim. */
	readonly contest: readonly [id: string, incumbent: string]
	/** Fires after a revision supersedes an earlier active claim, carrying both ids. */
	readonly supersede: readonly [id: string, predecessor: string]
	/** Fires after an active (`'held'` or `'contested'`) claim transitions to `'retracted'`, carrying its id. */
	readonly retract: readonly [id: string]
}

/** Declares the push observation events emitted by {@link MemoryEdgeManagerInterface}. */
export type MemoryEdgeManagerEventMap = {
	/** Fires after a held edge is written or reactivated, carrying its record id. */
	readonly add: readonly [id: string]
	/** Fires after a held edge transitions to retracted, carrying its record id. */
	readonly retract: readonly [id: string]
}

/** Declares the push observation events emitted by {@link MemoryEpisodeManagerInterface}. */
export type MemoryEpisodeManagerEventMap = {
	/** Fires after an episodic entry is stored, carrying its record id. */
	readonly add: readonly [id: string]
}

/** Configures listener hooks and error routing for the artifact manager. */
export interface MemoryArtifactManagerOptions {
	readonly on?: EmitterHooks<MemoryArtifactManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/** Configures listener hooks and error routing for the claim manager. */
export interface MemoryClaimManagerOptions {
	readonly on?: EmitterHooks<MemoryClaimManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/** Configures listener hooks and error routing for the edge manager. */
export interface MemoryEdgeManagerOptions {
	readonly on?: EmitterHooks<MemoryEdgeManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/** Configures listener hooks and error routing for the episode manager. */
export interface MemoryEpisodeManagerOptions {
	readonly on?: EmitterHooks<MemoryEpisodeManagerEventMap>
	readonly error?: EmitterErrorHandler
}

/** Exposes versioned artifact storage, lineage traversal, and removal. */
export interface MemoryArtifactManagerInterface {
	readonly emitter: EmitterInterface<MemoryArtifactManagerEventMap>
	/**
	 * Reads one artifact matching `key`, resolving the highest stored version when `version` is omitted.
	 *
	 * @param key - Category, name, and optional exact version
	 * @param options - Optional abort signal
	 * @returns The matched artifact, or `undefined` when absent
	 */
	artifact(key: MemoryArtifactKey, options?: OperationOptions): Promise<MemoryArtifact | undefined>
	/**
	 * Lists artifacts matching optional category, name, limit, and offset filters.
	 *
	 * @param query - Optional filters and bounds
	 * @returns Matching artifacts in deterministic version order
	 */
	artifacts(query?: MemoryArtifactQuery): Promise<readonly MemoryArtifact[]>
	/**
	 * Walks the ancestor chain from `key` safely under a hard hop limit and cycle guard.
	 *
	 * @param key - Starting artifact key
	 * @param options - Optional abort signal
	 * @returns Ordered ancestors starting at the target artifact
	 */
	lineage(key: MemoryArtifactKey, options?: OperationOptions): Promise<readonly MemoryArtifact[]>
	/**
	 * Appends the next versioned artifact for `(category, name)` inside a serialized transaction.
	 *
	 * @remarks
	 * The next version is one above the greater of the pair's watermark and its highest live
	 * version, so a version removed earlier is never issued again.
	 *
	 * @param input - Artifact metadata, hash, optional parent id, and JSON payload
	 * @param options - Optional abort signal
	 * @returns The persisted artifact record
	 */
	add(input: MemoryArtifactInput, options?: OperationOptions): Promise<MemoryArtifact>
	/**
	 * Removes the artifact selected by `key`, deleting the highest stored version when `version` is omitted.
	 *
	 * @remarks
	 * The payload is deleted. Removing version `k` guarantees the pair's watermark is at least `k`,
	 * so the removed version number is not reused, even for a database created by v0.0.2. When
	 * neural vector indexing is configured, the stored vector copy is removed best-effort
	 * immediately, and at the latest by the next `search()`.
	 *
	 * @param key - Target artifact key
	 * @param options - Optional abort signal
	 * @returns True if a stored artifact was removed; false otherwise
	 */
	remove(key: MemoryArtifactKey, options?: OperationOptions): Promise<boolean>
}

/** Exposes propositional claim storage, AGM supersession, retraction, and episode provenance. */
export interface MemoryClaimManagerInterface {
	readonly emitter: EmitterInterface<MemoryClaimManagerEventMap>
	/**
	 * Reads one claim by id.
	 *
	 * @param id - Claim record id
	 * @param options - Optional abort signal
	 * @returns The stored claim, or `undefined` when absent
	 */
	claim(id: string, options?: OperationOptions): Promise<MemoryClaim | undefined>
	/**
	 * Lists claims matching optional subject, field, status, limit, and offset filters.
	 *
	 * @param query - Optional filters and bounds
	 * @returns Matching claims
	 */
	claims(query?: MemoryClaimQuery): Promise<readonly MemoryClaim[]>
	/**
	 * Records a claim over any existing active claims on `(subject, field)`, corroborating matching values or holding conflicting additions as `'contested'`.
	 *
	 * @remarks
	 * A conflicting addition never overwrites: the incumbent (the `'held'` claim, or the earliest
	 * active `'contested'` claim when no `'held'` claim remains) stays intact and the returned
	 * newcomer is `'contested'` with `predecessor` set to the incumbent id. While the incumbent is
	 * `'held'`, `recall().claims` lists it and `recall().contested` lists the newcomer; when only
	 * `'contested'` claims remain, `recall().contested` alone carries the field. A caller MUST
	 * inspect both lists (plus `partial` and `truncated`) or project through `recallToSubject`,
	 * which omits the contested field. This method establishes a field with no active claim as
	 * `'held'`; use it, not `supersede()`, for a field the subject has not yet seen.
	 *
	 * @param input - Subject, field path, JSON value, optional confidence, and optional episode id
	 * @param options - Optional abort signal
	 * @returns The held or contested claim record
	 */
	add(input: MemoryClaimInput, options?: OperationOptions): Promise<MemoryClaim>
	/**
	 * Replaces every active (`'held'` and `'contested'`) claim on `(subject, field)` with one grounded `'held'` revision.
	 *
	 * @remarks
	 * A revision requires an existing active claim on the field and throws `MemoryError('MISSING')`
	 * on a non-overlapping unseen field without mutating any other field. The overlap refusal runs
	 * first, so an unseen path that is an ancestor or descendant of an active path throws
	 * `MemoryError('VALUE')` instead. A caller applying mixed updates MUST call `add()` on unseen
	 * fields and `supersede()` only on fields holding an active (`'held'` or `'contested'`) claim.
	 *
	 * @param input - Subject, field path, JSON value, optional confidence, and required episode id
	 * @param options - Optional abort signal
	 * @returns The newly inserted `'held'` claim record
	 */
	supersede(input: MemoryRevisionInput, options?: OperationOptions): Promise<MemoryClaim>
	/**
	 * Retracts one active (`'held'` or `'contested'`) claim by id; superseded or already retracted claims return false.
	 *
	 * @param id - Target claim id
	 * @param options - Optional abort signal
	 * @returns True if the claim transitioned to `'retracted'`; false otherwise
	 */
	retract(id: string, options?: OperationOptions): Promise<boolean>
	/**
	 * Returns all grounding episodes linked to `id` through `supports`.
	 *
	 * @param id - Claim id
	 * @param options - Optional abort signal
	 * @returns Linked grounding episodes
	 */
	sources(id: string, options?: OperationOptions): Promise<readonly MemoryEpisode[]>
}

/** Exposes directed subject edge storage, retraction, and episode provenance. */
export interface MemoryEdgeManagerInterface {
	readonly emitter: EmitterInterface<MemoryEdgeManagerEventMap>
	/**
	 * Reads one edge by id.
	 *
	 * @param id - Edge record id
	 * @param options - Optional abort signal
	 * @returns The stored edge, or `undefined` when absent
	 */
	edge(id: string, options?: OperationOptions): Promise<MemoryEdge | undefined>
	/**
	 * Lists edges matching optional source, target, label, status, limit, and offset filters.
	 *
	 * @param query - Optional filters and bounds
	 * @returns Matching edges
	 */
	edges(query?: MemoryEdgeQuery): Promise<readonly MemoryEdge[]>
	/**
	 * Upserts a held relational edge between `source` and `target`, optionally linking an episode.
	 *
	 * @param input - Source, label, target, optional confidence, and optional episode id
	 * @param options - Optional abort signal
	 * @returns The held edge record
	 */
	add(input: MemoryEdgeInput, options?: OperationOptions): Promise<MemoryEdge>
	/**
	 * Retracts a held edge by id; already-retracted or missing edges return false.
	 *
	 * @param id - Target edge id
	 * @param options - Optional abort signal
	 * @returns True if the edge transitioned from held to retracted; false otherwise
	 */
	retract(id: string, options?: OperationOptions): Promise<boolean>
	/**
	 * Returns all grounding episodes linked to `id` through `grounds`.
	 *
	 * @param id - Edge id
	 * @param options - Optional abort signal
	 * @returns Linked grounding episodes
	 */
	sources(id: string, options?: OperationOptions): Promise<readonly MemoryEpisode[]>
}

/** Exposes append-only episodic event recording and querying. */
export interface MemoryEpisodeManagerInterface {
	readonly emitter: EmitterInterface<MemoryEpisodeManagerEventMap>
	/**
	 * Reads one episode by id.
	 *
	 * @param id - Episode record id
	 * @param options - Optional abort signal
	 * @returns The stored episode, or `undefined` when absent
	 */
	episode(id: string, options?: OperationOptions): Promise<MemoryEpisode | undefined>
	/**
	 * Lists episodes matching optional session, category, time window, direction, limit, and offset.
	 *
	 * @param query - Optional filters, ordering, and bounds
	 * @returns Matching episodes ordered by time then id, ascending unless `direction` says otherwise
	 */
	episodes(query?: MemoryEpisodeQuery): Promise<readonly MemoryEpisode[]>
	/**
	 * Appends an episodic record.
	 *
	 * @param input - Session id, category, and JSON payload
	 * @param options - Optional abort signal
	 * @returns The persisted episode record
	 */
	add(input: MemoryEpisodeInput, options?: OperationOptions): Promise<MemoryEpisode>
}

/** Configures optional neural vector indexing for {@link MemoryOptions.vector}. */
export interface MemoryVectorOptions {
	/** Optional caller-owned driver backing the headered `VectorStore`; omitted uses store-owned `InMemoryDriver`. */
	readonly driver?: DriverInterface
	/** Optional cosine similarity cutoff in `[-1, 1]` enabling zero-lexical-hit semantic fallback; omitted leaves zero-lexical-hit queries empty. */
	readonly threshold?: number
}

/** Configures {@link createMemory} and the {@link Memory} constructor. */
export interface MemoryOptions {
	readonly driver?: DriverInterface
	readonly snapshot?: MemorySnapshot
	readonly limit?: number
	readonly vectorizer?: TextVectorizerInterface
	readonly embedder?: EmbedderInterface<string>
	readonly vector?: MemoryVectorOptions
	readonly artifacts?: MemoryArtifactManagerOptions
	readonly claims?: MemoryClaimManagerOptions
	readonly edges?: MemoryEdgeManagerOptions
	readonly episodes?: MemoryEpisodeManagerOptions
}

/** Exposes relational memory sub-managers, multi-subject recall, forgetting, snapshots, and lifecycle control. */
export interface MemoryInterface {
	readonly artifacts: MemoryArtifactManagerInterface
	readonly claims: MemoryClaimManagerInterface
	readonly edges: MemoryEdgeManagerInterface
	readonly episodes: MemoryEpisodeManagerInterface
	/**
	 * Recalls held claims, contested claims, and held edges per subject in `query.subjects`.
	 *
	 * @remarks
	 * A field under dispute appears in both lists while its incumbent is `'held'`: the incumbent
	 * stays in `claims` and the differing newcomer sits in `contested`. When every `'held'` claim on
	 * the field was retracted, only `contested` carries it. A caller reading `claims` directly MUST
	 * also inspect `contested`, `partial`, and `truncated`, or project through `recallToSubject`,
	 * which omits every contested field. When `hops > 0`, outgoing `'held'` edges are expanded
	 * level by level inside this instance's single FIFO execution slot (per-`Memory` snapshot
	 * isolation; concurrent writes from another instance or process are outside this queue).
	 *
	 * @param query - Subject ids, per-subject cap, optional outgoing hop count, and optional abort signal
	 * @returns Deeply frozen claims, contested claims, incident held edges, partial subjects, and truncation flag
	 */
	recall(query: MemoryRecallQuery): Promise<MemoryRecall>
	/**
	 * Searches active claims, episodes, held edges, and artifacts using fielded BM25F fused with
	 * lexical-hit-gated signed character-hash vectors and a SimHash prefilter, or — when `embedder`
	 * is configured — fixed-arity RRF (`computeReciprocalRank([lexRank, vecRank])`) over BM25F and
	 * a headered `@orkestrel/vector` store (`metric: 'cosine'`).
	 *
	 * @remarks
	 * In `embedder` mode, `query.zones` scopes the BM25F lexical arm only; `score` and `margin` are
	 * rank-derived RRF values (not comparable to convex-blend scores); `query.floor` filters final
	 * RRF scores; and `vector.threshold` enables zero-lexical-hit semantic fallback only when set.
	 * The FIFO store queue is held during incremental neural sync, reopening a persistent
	 * `vector.driver` reads stored texts through `all()`, a header `MISMATCH` requires a fresh
	 * driver, and `VectorStore`'s initial `driver.open()` cannot be aborted mid-call.
	 *
	 * @param query - Search text, optional result limit, score floor, zone filter, and abort signal
	 * @returns Deeply frozen ranked matches with margin and lexical coverage
	 */
	search(query: MemorySearchQuery): Promise<MemorySearchResult>
	/**
	 * Retracts active claims on `subject` (and incident held edges when `options.fields` is omitted).
	 *
	 * @remarks
	 * Retracted claim and edge rows remain stored for provenance and history; `artifacts` and
	 * `episodes` remain untouched.
	 *
	 * @param subject - Subject identifier to forget
	 * @param options - Optional field scope and abort signal
	 */
	forget(subject: string, options?: MemoryForgetOptions): Promise<void>
	/**
	 * Executes episodes, artifacts, claims, revisions, and edges atomically inside one transaction.
	 *
	 * @remarks
	 * A revision requires an existing active claim on its field. A revision on a non-overlapping
	 * unseen field rejects the whole commit with `MemoryError('MISSING')` and rolls back every
	 * episode, artifact, claim, revision, and edge in the batch; an unseen path that overlaps an
	 * active path throws `MemoryError('VALUE')` first, with the same rollback. A caller extending a
	 * subject with new fields MUST put those fields in `claims` and only fields with an active
	 * (`'held'` or `'contested'`) claim in `revisions`. A conflicting entry in `claims` leaves the
	 * incumbent intact (the `'held'` claim, or the earliest active `'contested'` claim when no
	 * `'held'` claim remains) and records the newcomer as `'contested'`, so read the result through
	 * `recall()` with both lists in mind.
	 *
	 * @param input - Optional ordered lists of writes and revisions to commit together
	 * @param options - Optional abort signal
	 * @returns Committed records positionally aligned with each supplied input list
	 */
	commit(input: MemoryCommitInput, options?: OperationOptions): Promise<MemoryCommitResult>
	/**
	 * Captures a complete, deep-cloned portable snapshot of all seven relational memory tables, watermarks included.
	 *
	 * @param options - Optional abort signal
	 * @returns A fresh {@link MemorySnapshot}
	 */
	snapshot(options?: OperationOptions): Promise<MemorySnapshot>
	/**
	 * Replaces all stored memory tables atomically from a validated {@link MemorySnapshot}.
	 *
	 * @remarks
	 * When neural vector indexing is configured, stored vector copies are reset best-effort on the
	 * next `search()`.
	 *
	 * @param snapshot - Full portable snapshot to restore
	 * @param options - Optional abort signal
	 */
	restore(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void>
	/**
	 * Clears all stored rows across every memory table without destroying the instance.
	 *
	 * @remarks
	 * When neural vector indexing is configured, stored vector copies are reset best-effort on the
	 * next `search()`.
	 *
	 * @param options - Optional abort signal
	 */
	clear(options?: OperationOptions): Promise<void>
	/**
	 * Closes the backing database, clears internal resources, and destroys every sub-manager emitter.
	 *
	 * @remarks
	 * When neural vector indexing is configured, the vector store's `destroy()` starts first and
	 * settles alongside store teardown (`store` errors take precedence).
	 */
	destroy(): Promise<void>
}

/** Exposes the four domain event emitters owned by {@link MemoryStoreInterface}. */
export interface MemoryStoreEmitterMap {
	readonly artifacts: EmitterInterface<MemoryArtifactManagerEventMap>
	readonly claims: EmitterInterface<MemoryClaimManagerEventMap>
	readonly edges: EmitterInterface<MemoryEdgeManagerEventMap>
	readonly episodes: EmitterInterface<MemoryEpisodeManagerEventMap>
}

/** Coordinates internal storage transactions, clock synchronization, emitters, and lifecycle for {@link Memory}. */
export interface MemoryStoreInterface {
	readonly emitters: MemoryStoreEmitterMap
	/** Verifies the store has not been destroyed, throwing `DESTROYED` otherwise. */
	alive(): void
	/** Generates a strictly monotonic store timestamp ahead of persisted records and wall clock time. */
	now(): number
	/** Validates an optional query limit and resolves the store default when omitted. */
	bound(limit?: number): number
	/** Validates an optional pagination offset and defaults omitted values to zero. */
	offset(value?: number): number
	/** Throws an `ABORT` error when the supplied abort signal is already aborted. */
	check(signal?: AbortSignal): void
	/** Translates an option validation fault into a branded {@link MemoryError}. */
	refuse(fault: OptionFault): MemoryError
	/** Validates per-operation database options against allowed keys and an optional abort signal. */
	options(value?: OperationOptions): OperationOptions | undefined
	/** Deeply freezes a plain object or array value in place for immutable recall output. */
	freeze<T>(value: T): T
	/** Runs read work sequentially through the FIFO database queue with lazy constructor hydration. */
	execute<R>(
		work: (
			database: DatabaseInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options?: OperationOptions,
	): Promise<R>
	/** Runs read-write work inside one serialized transaction, deferring callbacks until commit succeeds. */
	transact<R>(
		work: (
			storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
			defer: (action: () => void) => void,
		) => Promise<R>,
		options?: OperationOptions,
	): Promise<R>
	/** Inserts one validated episode record inside an active transaction and defers its event. */
	episode(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryEpisodeInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryEpisode>
	/** Appends or deduplicates one versioned artifact with ancestor cycle checks inside an active transaction. */
	artifact(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryArtifactInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryArtifact>
	/** Inserts, corroborates, or contests a claim against existing active field claims inside an active transaction. */
	claim(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryClaimInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryClaim>
	/**
	 * Replaces every active claim on a field with one grounded revision inside an active transaction.
	 *
	 * @remarks
	 * Throws `MemoryError('MISSING')` when a non-overlapping field has no active (`'held'` or
	 * `'contested'`) claim; an unseen path overlapping an active path throws `MemoryError('VALUE')`
	 * first. Inside `Memory.commit()` either rejection rolls back the entire batch, so a caller MUST
	 * route unseen fields through `claim()` and only seen fields through this method.
	 */
	supersede(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryRevisionInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryClaim>
	/** Upserts or reactivates one held edge with optional episode provenance inside an active transaction. */
	edge(
		storage: DatabaseStorageInterface<typeof MEMORY_TABLES>,
		input: MemoryEdgeInput,
		options: OperationOptions | undefined,
		defer: (action: () => void) => void,
	): Promise<MemoryEdge>
	/** Atomically clears and replaces all seven memory tables from a validated snapshot. */
	seed(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void>
	/** Atomically clears every row across all seven memory tables, watermarks included. */
	empty(options?: OperationOptions): Promise<void>
	/** Drains queued transactions, closes the database, destroys emitters, and runs teardown. */
	destroy(teardown: () => void): Promise<void>
}
