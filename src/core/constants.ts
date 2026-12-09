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

/** Holds the default row limit applied to queries and recalls when omitted (50). */
export const DEFAULT_MEMORY_LIMIT = 50

/** Holds the maximum row limit admitted by queries and recalls (500). */
export const MAXIMUM_MEMORY_LIMIT = 500

/** Holds the maximum ancestor hops traversed during cycle-safe artifact lineage walks (256). */
export const MEMORY_LINEAGE_LIMIT = 256

/** Holds the cross-package symbol brand stamped onto {@link MemoryError} instances. */
export const MEMORY_ERROR_BRAND: unique symbol = Symbol.for('@orkestrel/memory.MemoryError')
