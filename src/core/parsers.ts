import type { FieldPath } from '@orkestrel/contract'
import type { MemorySnapshot } from './types.js'
import { parseJSONAs } from '@orkestrel/contract'
import { isMemoryFieldPath, isMemorySnapshot } from './validators.js'

/**
 * Parses an encoded field key written by `encodeMemoryField`, returning `undefined` off-shape.
 *
 * @param encoded - Canonical JSON-encoded field key
 * @returns The decoded {@link FieldPath}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { parseMemoryField } from '@orkestrel/memory'
 *
 * parseMemoryField('["applicant","age"]') // ['applicant', 'age']
 * parseMemoryField('not json') // undefined
 * ```
 */
export function parseMemoryField(encoded: string): FieldPath | undefined {
	const parsed = parseJSONAs(encoded, isMemoryFieldPath)
	if (parsed === undefined) return undefined
	if (typeof parsed === 'string') return parsed
	return parsed.length === 1 ? parsed[0] : parsed
}

/**
 * Parses a JSON string into a {@link MemorySnapshot}, failing safe to `undefined`.
 *
 * @param json - JSON text encoding a {@link MemorySnapshot}
 * @returns A validated {@link MemorySnapshot}, or `undefined` when malformed
 *
 * @example
 * ```ts
 * import { parseMemorySnapshot } from '@orkestrel/memory'
 *
 * parseMemorySnapshot('{"artifacts":[],"claims":[],"edges":[],"episodes":[],"supports":[],"grounds":[]}')
 * parseMemorySnapshot('not json') // undefined
 * ```
 */
export function parseMemorySnapshot(json: string): MemorySnapshot | undefined {
	return parseJSONAs(json, isMemorySnapshot)
}
