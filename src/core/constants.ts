/** Lists the closed machine-readable {@link MemoryError} codes. */
export const MEMORY_ERROR_CODES = Object.freeze([
	'DESTROYED',
	'LIMIT',
	'VALUE',
	'MISSING',
	'SNAPSHOT',
	'ABORT',
] as const)

/** Lists the closed lifecycle statuses for stored {@link MemoryClaim} records. */
export const MEMORY_CLAIM_STATUSES = Object.freeze([
	'held',
	'contested',
	'superseded',
	'retracted',
] as const)

/** Lists the closed lifecycle statuses for stored {@link MemoryEdge} records. */
export const MEMORY_EDGE_STATUSES = Object.freeze(['held', 'retracted'] as const)

/** Lists the closed record targets classified in hybrid memory search matches. */
export const MEMORY_SEARCH_TARGETS = Object.freeze([
	'claim',
	'episode',
	'edge',
	'artifact',
] as const)

/** Lists the closed fielded BM25F zones scored by hybrid memory search. */
export const MEMORY_SEARCH_ZONES = Object.freeze(['subject', 'field', 'value'] as const)

/** Holds the convex fusion weight applied to sketch cosine when a query has at least one lexical hit (0.45). */
export const MEMORY_SEARCH_ALPHA = 0.45

/** Holds the minimum lexicon coverage required before a coverage-aware vectorizer contributes to search scoring (0.65). */
export const MEMORY_SEARCH_COVERAGE_FLOOR = 0.65

/** Holds the maximum semantic weight scaled by query lexicon coverage when gating a coverage-aware vectorizer (0.5). */
export const MEMORY_SEARCH_SEMANTIC_WEIGHT = 0.5

/** Holds the minimum fused semantic score admitted when a coverage-aware query has zero lexical hits (0.35). */
export const MEMORY_SEARCH_SEMANTIC_FLOOR = 0.35

/** Holds the default row limit applied to queries and recalls when omitted (50). */
export const DEFAULT_MEMORY_LIMIT = 50

/** Holds the maximum row limit admitted by queries and recalls (500). */
export const MAXIMUM_MEMORY_LIMIT = 500

/** Holds the maximum outgoing hops a recall walks from its subjects (8). */
export const MAXIMUM_MEMORY_HOPS = 8

/** Holds the maximum ancestor hops traversed during cycle-safe artifact lineage walks (256). */
export const MEMORY_LINEAGE_LIMIT = 256

/** Holds the cross-package symbol brand stamped onto {@link MemoryError} instances. */
export const MEMORY_ERROR_BRAND: unique symbol = Symbol.for('@orkestrel/memory.MemoryError')
