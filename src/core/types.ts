import type { FieldPath, JSONValue } from '@orkestrel/contract'
import type { DriverInterface, OperationOptions } from '@orkestrel/database'
import type { EmitterErrorHandler, EmitterHooks, EmitterInterface } from '@orkestrel/emitter'
import type {
	MEMORY_CLAIM_STATUSES,
	MEMORY_EDGE_STATUSES,
	MEMORY_ERROR_CODES,
} from './constants.js'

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
	readonly time: number
}

/** Supplies an episodic event for insertion. */
export interface MemoryEpisodeInput {
	readonly session: string
	readonly category: string
	readonly payload: JSONValue
}

/** Configures episode listing, session/category filters, pagination, and abort. */
export interface MemoryEpisodeQuery extends OperationOptions {
	readonly session?: string
	readonly category?: string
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

/** Configures a bounded multi-subject recall over held claims and edges. */
export interface MemoryRecallQuery extends OperationOptions {
	readonly subjects: readonly string[]
	readonly limit?: number
}

/** Holds deeply frozen held claims and edges recalled for a set of subjects. */
export interface MemoryRecall {
	readonly subjects: readonly string[]
	readonly claims: readonly MemoryClaim[]
	readonly edges: readonly MemoryEdge[]
	readonly truncated: boolean
}

/** Represents a complete portable JSON snapshot of all six relational memory tables. */
export interface MemorySnapshot {
	readonly artifacts: readonly MemoryArtifact[]
	readonly claims: readonly MemoryClaim[]
	readonly edges: readonly MemoryEdge[]
	readonly episodes: readonly MemoryEpisode[]
	readonly supports: readonly MemorySupport[]
	readonly grounds: readonly MemoryGround[]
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
	/** Fires after a held claim is inserted, carrying its record id. */
	readonly add: readonly [id: string]
	/** Fires after a claim supersedes an earlier held claim, carrying both ids. */
	readonly supersede: readonly [id: string, predecessor: string]
	/** Fires after a held claim transitions to retracted, carrying its record id. */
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
	 * @param input - Artifact metadata, hash, optional parent id, and JSON payload
	 * @param options - Optional abort signal
	 * @returns The persisted artifact record
	 */
	add(input: MemoryArtifactInput, options?: OperationOptions): Promise<MemoryArtifact>
	/**
	 * Removes the artifact selected by `key`, deleting the highest stored version when `version` is omitted.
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
	 * Records a claim with AGM belief contraction over any existing held claim on `(subject, field)`.
	 *
	 * @param input - Subject, field path, JSON value, optional confidence, and optional episode id
	 * @param options - Optional abort signal
	 * @returns The active held claim record
	 */
	add(input: MemoryClaimInput, options?: OperationOptions): Promise<MemoryClaim>
	/**
	 * Retracts one held claim by id; superseded or retracted claims return false.
	 *
	 * @param id - Target claim id
	 * @param options - Optional abort signal
	 * @returns True if the claim transitioned from held to retracted; false otherwise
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
	 * Lists episodes matching optional session, category, limit, and offset filters.
	 *
	 * @param query - Optional filters and bounds
	 * @returns Matching episodes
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

/** Configures {@link createMemory} and the {@link Memory} constructor. */
export interface MemoryOptions {
	readonly driver?: DriverInterface
	readonly snapshot?: MemorySnapshot
	readonly limit?: number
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
	 * Recalls held claims and edges for `query.subjects` in at most three database reads.
	 *
	 * @param query - Subject ids, optional limit cap, and optional abort signal
	 * @returns Deeply frozen held claims, incident held edges, and truncation flag
	 */
	recall(query: MemoryRecallQuery): Promise<MemoryRecall>
	/**
	 * Retracts every held claim on `subject` and every held edge incident to `subject`.
	 *
	 * @remarks
	 * Retracted claim and edge rows remain stored for provenance and history; `artifacts` and
	 * `episodes` remain untouched.
	 *
	 * @param subject - Subject identifier to forget
	 * @param options - Optional abort signal
	 */
	forget(subject: string, options?: OperationOptions): Promise<void>
	/**
	 * Captures a complete, deep-cloned portable snapshot of all six relational memory tables.
	 *
	 * @param options - Optional abort signal
	 * @returns A fresh {@link MemorySnapshot}
	 */
	snapshot(options?: OperationOptions): Promise<MemorySnapshot>
	/**
	 * Replaces all stored memory tables atomically from a validated {@link MemorySnapshot}.
	 *
	 * @param snapshot - Full portable snapshot to restore
	 * @param options - Optional abort signal
	 */
	restore(snapshot: MemorySnapshot, options?: OperationOptions): Promise<void>
	/**
	 * Clears all stored rows across every memory table without destroying the instance.
	 *
	 * @param options - Optional abort signal
	 */
	clear(options?: OperationOptions): Promise<void>
	/** Closes the backing database, clears internal resources, and destroys every sub-manager emitter. */
	destroy(): Promise<void>
}
