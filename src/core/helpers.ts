import type { FieldPath } from '@orkestrel/contract'
import type { MemoryClaim, MemoryEdge, MemoryRecall } from './types.js'
import {
	attempt,
	canonicalStringify,
	cloneJSONValue,
	isArray,
	isNonEmptyString,
	isRecord,
} from '@orkestrel/contract'
import { MemoryError } from './errors.js'
import { isMemoryClaim, isMemoryEdge, isMemoryFieldPath, isMemoryRecall } from './validators.js'

/**
 * Computes a deterministic 16-hex-character canonical content digest for a JSON-serializable value.
 *
 * @param value - Value to digest deterministically
 * @returns 16 lowercase hexadecimal digest characters
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when `value` is not JSON-serializable
 *
 * @example
 * ```ts
 * import { computeMemoryDigest } from '@orkestrel/memory'
 *
 * computeMemoryDigest({ a: 1, b: 2 }) === computeMemoryDigest({ b: 2, a: 1 }) // true
 * ```
 */
export function computeMemoryDigest(value: unknown): string {
	const outcome = attempt(() => canonicalStringify(value))
	if (!outcome.success || outcome.value === undefined) {
		throw new MemoryError('Value is not JSON-serializable', {
			code: 'VALUE',
			...(outcome.success ? {} : { cause: outcome.error }),
		})
	}
	const serialized = outcome.value
	const length = serialized.length
	let high = 0x811c9dc5
	let low = 0x6c62272e
	for (let index = 0; index < length; index += 1) {
		const code = serialized.charCodeAt(index)
		high = Math.imul(high ^ code, 0x01000193)
		low = Math.imul(low ^ (code + index + 1), 0x01000193)
	}
	return `${(high >>> 0).toString(16).padStart(8, '0')}${(low >>> 0).toString(16).padStart(8, '0')}`
}

/**
 * Encodes a string or nested {@link FieldPath} unambiguously into a single canonical key string.
 *
 * @param field - Field name or segment path
 * @returns Canonical string representation suitable for indexed database storage
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when `field` is empty or contains empty segments
 *
 * @example
 * ```ts
 * import { encodeMemoryField } from '@orkestrel/memory'
 *
 * encodeMemoryField(['applicant', 'age'])
 * ```
 */
export function encodeMemoryField(field: FieldPath): string {
	if (!isMemoryFieldPath(field)) {
		throw new MemoryError(
			'Field path must be a non-empty string or non-empty array of non-empty strings',
			{ code: 'VALUE', context: { field } },
		)
	}
	return JSON.stringify(typeof field === 'string' ? [field] : [...field])
}

/**
 * Projects held claims for `subject` inside a {@link MemoryRecall} onto a plain subject record.
 *
 * @param recall - Deeply frozen recall output
 * @param subject - Subject identifier whose held claims populate the returned record
 * @returns Plain nested object holding resolved claim values for `subject`
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when inputs are invalid or contain forbidden prototype keys
 *
 * @example
 * ```ts
 * import { recallToSubject } from '@orkestrel/memory'
 *
 * recallToSubject({ subjects: ['alice'], claims: [], edges: [], truncated: false }, 'alice') // {}
 * ```
 */
export function recallToSubject(
	recall: MemoryRecall,
	subject: string,
): Readonly<Record<string, unknown>> {
	if (!isMemoryRecall(recall)) {
		throw new MemoryError('Invalid memory recall', { code: 'VALUE' })
	}
	if (!isNonEmptyString(subject) || !subject.isWellFormed()) {
		throw new MemoryError('Subject must be a non-empty string', {
			code: 'VALUE',
			context: { subject },
		})
	}
	const ordered: Array<{ readonly claim: MemoryClaim; readonly segments: readonly string[] }> = []
	for (const claim of recall.claims) {
		if (claim.subject !== subject || claim.status !== 'held') continue
		const segments = typeof claim.field === 'string' ? [claim.field] : claim.field
		for (const segment of segments) {
			if (segment === '__proto__' || segment === 'constructor' || segment === 'prototype') {
				throw new MemoryError('Field path contains a forbidden prototype segment', {
					code: 'VALUE',
					context: { segment, subject },
				})
			}
		}
		ordered.push({ claim, segments })
	}
	ordered.sort((left, right) => left.segments.length - right.segments.length)
	const root: Record<string, unknown> = {}
	for (const { claim, segments } of ordered) {
		const target = segments.slice(0, -1).reduce<Record<string, unknown>>((cursor, segment) => {
			const existing = Object.hasOwn(cursor, segment) ? cursor[segment] : undefined
			if (isRecord(existing) && !isArray(existing)) return existing
			const next: Record<string, unknown> = {}
			Object.defineProperty(cursor, segment, {
				value: next,
				enumerable: true,
				writable: true,
				configurable: true,
			})
			return next
		}, root)
		const leaf = segments.at(-1)
		if (leaf === undefined) continue
		const tasks: Array<{
			readonly container: object
			readonly key: string | number
			readonly source: unknown
		}> = [{ container: target, key: leaf, source: cloneJSONValue(claim.value) }]
		while (tasks.length > 0) {
			const task = tasks.pop()
			if (task === undefined) continue
			if (isArray(task.source)) {
				const copy: unknown[] = Array.from({ length: task.source.length })
				Object.defineProperty(task.container, task.key, {
					value: copy,
					enumerable: true,
					writable: true,
					configurable: true,
				})
				for (let index = task.source.length - 1; index >= 0; index -= 1) {
					tasks.push({ container: copy, key: index, source: task.source[index] })
				}
			} else if (isRecord(task.source)) {
				const copy: Record<string, unknown> = {}
				Object.defineProperty(task.container, task.key, {
					value: copy,
					enumerable: true,
					writable: true,
					configurable: true,
				})
				for (const key of Object.keys(task.source)) {
					tasks.push({ container: copy, key, source: task.source[key] })
				}
			} else {
				Object.defineProperty(task.container, task.key, {
					value: task.source,
					enumerable: true,
					writable: true,
					configurable: true,
				})
			}
		}
	}
	return root
}

/**
 * Renders one {@link MemoryClaim} into a deterministic human-readable statement.
 *
 * @param claim - Claim record to format
 * @returns Concise deterministic claim line
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when `claim` is invalid
 *
 * @example
 * ```ts
 * import { renderMemoryClaim } from '@orkestrel/memory'
 *
 * renderMemoryClaim({ id: 'c1', subject: 'alice', field: 'age', value: 30, confidence: 1, status: 'held', time: 1 })
 * ```
 */
export function renderMemoryClaim(claim: MemoryClaim): string {
	if (!isMemoryClaim(claim)) {
		throw new MemoryError('Invalid memory claim', { code: 'VALUE' })
	}
	const field = typeof claim.field === 'string' ? claim.field : claim.field.join('.')
	const value = canonicalStringify(claim.value) ?? JSON.stringify(claim.value)
	const confidence = claim.confidence === 1 ? '' : ` (confidence: ${claim.confidence})`
	const status = claim.status === 'held' ? '' : ` [${claim.status}]`
	return `${claim.subject}.${field} = ${value}${confidence}${status}`
}

/**
 * Renders one {@link MemoryEdge} into a deterministic human-readable statement.
 *
 * @param edge - Edge record to format
 * @returns Concise deterministic edge line
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when `edge` is invalid
 *
 * @example
 * ```ts
 * import { renderMemoryEdge } from '@orkestrel/memory'
 *
 * renderMemoryEdge({
 * 	id: '["alice","knows","bob"]',
 * 	source: 'alice',
 * 	label: 'knows',
 * 	target: 'bob',
 * 	confidence: 1,
 * 	status: 'held',
 * 	time: 1,
 * })
 * ```
 */
export function renderMemoryEdge(edge: MemoryEdge): string {
	if (!isMemoryEdge(edge)) {
		throw new MemoryError('Invalid memory edge', { code: 'VALUE' })
	}
	const confidence = edge.confidence === 1 ? '' : ` (confidence: ${edge.confidence})`
	const status = edge.status === 'held' ? '' : ` [${edge.status}]`
	return `${edge.source} -[${edge.label}]-> ${edge.target}${confidence}${status}`
}
