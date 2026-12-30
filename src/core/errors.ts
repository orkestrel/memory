import type { MemoryErrorCode, MemoryErrorContext, MemoryErrorOptions } from './types.js'
import { holds, INTRINSICS, isFunction, isInstance, isObject } from '@orkestrel/contract'
import { MEMORY_ERROR_BRAND, MEMORY_ERROR_CODES } from './constants.js'

/**
 * Represents a machine-readable error thrown by the `@orkestrel/memory` package, carrying
 * a closed {@link MemoryErrorCode} and optional structured context.
 *
 * @remarks
 * - `DESTROYED` — an operation was attempted after `destroy()`.
 * - `LIMIT` — `limit` or `offset` violates its admitted numeric bounds, or lineage exceeded {@link MEMORY_LINEAGE_LIMIT}.
 * - `VALUE` — an invalid input payload, confidence, field path, encoded string, embedder, vector option, or underlying vector store error was supplied.
 * - `MISSING` — a referenced grounding episode or ancestor does not exist.
 * - `SNAPSHOT` — a {@link MemorySnapshot} failed schema, ID, AGM, or referential validation.
 * - `ABORT` — an `AbortSignal` fired before or during the operation.
 *
 * @example
 * ```ts
 * import { isMemoryError, MemoryError } from '@orkestrel/memory'
 *
 * try {
 * 	throw new MemoryError('Invalid memory limit', { code: 'LIMIT', context: { limit: 0 } })
 * } catch (error) {
 * 	if (isMemoryError(error) && error.code === 'LIMIT') error.context
 * }
 * ```
 */
export class MemoryError extends Error {
	readonly code: MemoryErrorCode
	readonly context?: MemoryErrorContext

	constructor(message: string, options: MemoryErrorOptions) {
		super(message, INTRINSICS.own(options, 'cause') ? { cause: options.cause } : undefined)
		// Null-prototype, so a field the descriptor omits is never read from `Object.prototype`.
		const brand = { __proto__: null, value: this }
		INTRINSICS.define(this, MEMORY_ERROR_BRAND, brand)
		this.name = 'MemoryError'
		this.code = options.code
		if (options.context !== undefined) this.context = options.context
	}
}

/**
 * Narrows an unknown caught value to a branded {@link MemoryError}.
 *
 * @param value - The value to test
 * @returns True if `value` is a branded {@link MemoryError}; false otherwise
 *
 * @example
 * ```ts
 * import { isMemoryError, MemoryError } from '@orkestrel/memory'
 *
 * isMemoryError(new MemoryError('invalid value', { code: 'VALUE' })) // true
 * isMemoryError(new Error('plain')) // false
 * ```
 */
export function isMemoryError(value: unknown): value is MemoryError {
	return holds(() => {
		const intrinsic = INTRINSICS.error
		if (!isInstance(value, intrinsic) || INTRINSICS.prototype(value) === intrinsic.prototype) {
			return false
		}
		const brand = INTRINSICS.describe(value, MEMORY_ERROR_BRAND)
		if (brand === undefined || brand.value !== value) return false
		const code: unknown = INTRINSICS.reflect.read(value, 'code')
		if (!MEMORY_ERROR_CODES.some((entry) => entry === code)) return false
		const context: unknown = INTRINSICS.reflect.read(value, 'context')
		return context === undefined || isObject(context) || isFunction(context)
	})
}
