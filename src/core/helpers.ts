import type { FieldPath } from '@orkestrel/contract'
import type { RowOf } from '@orkestrel/database'
import type { MEMORY_TABLES } from './schemas.js'
import type {
	MemoryClaim,
	MemoryEdge,
	MemoryRecall,
	MemorySearchTarget,
	MemorySearchZone,
} from './types.js'
import {
	attempt,
	canonicalStringify,
	cloneJSONValue,
	comparePrimitives,
	isArray,
	isNonEmptyString,
	isRecord,
	parseJSONAs,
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
 * Projects undisputed held claims for `subject` inside a {@link MemoryRecall} onto a plain subject record.
 *
 * @remarks
 * A field appearing in `recall.contested` is omitted from the returned object even though its
 * incumbent may remain `'held'` in `recall.claims`; unrelated undisputed fields stay. A subject listed
 * in `recall.partial` throws `MemoryError('LIMIT')` because its claims are incomplete.
 *
 * @param recall - Deeply frozen recall output
 * @param subject - Subject identifier whose undisputed held claims populate the returned record
 * @returns Plain nested object holding resolved claim values for `subject`
 * @throws {@link MemoryError} Thrown with code `'MISSING'` when `subject` was absent from `recall.subjects`, `'LIMIT'` when `subject` is partial, or `'VALUE'` when inputs are invalid, overlap, or contain forbidden prototype keys
 *
 * @example
 * ```ts
 * import { recallToSubject } from '@orkestrel/memory'
 *
 * recallToSubject({ subjects: ['alice'], claims: [], contested: [], edges: [], partial: [], truncated: false }, 'alice') // {}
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
	if (!recall.subjects.includes(subject)) {
		throw new MemoryError('Subject was not included in recall', {
			code: 'MISSING',
			context: { subject },
		})
	}
	if (recall.partial.includes(subject)) {
		throw new MemoryError('Recalled claims for subject are partial', {
			code: 'LIMIT',
			context: { subject },
		})
	}
	const contestedForSubject = recall.contested.filter((claim) => claim.subject === subject)
	const contestedSegments = contestedForSubject.map((claim) => splitMemoryField(claim.field))
	const contestedFields = new Set(
		contestedForSubject.map((claim) => encodeMemoryField(claim.field)),
	)
	const ordered: Array<{ readonly claim: MemoryClaim; readonly segments: readonly string[] }> = []
	for (const claim of recall.claims) {
		if (claim.subject !== subject || claim.status !== 'held') continue
		const segments = splitMemoryField(claim.field)
		if (
			contestedSegments.some(
				(contested) =>
					hasStrictMemoryFieldPrefix(segments, contested) ||
					hasStrictMemoryFieldPrefix(contested, segments),
			)
		) {
			throw new MemoryError('Recalled claims contain overlapping field paths', {
				code: 'VALUE',
				context: { subject },
			})
		}
		if (contestedFields.has(encodeMemoryField(claim.field))) continue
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
	for (let left = 0; left < ordered.length; left += 1) {
		const outer = ordered[left]
		if (outer === undefined) continue
		for (let right = left + 1; right < ordered.length; right += 1) {
			const inner = ordered[right]
			if (inner === undefined) continue
			if (
				outer.segments.length <= inner.segments.length &&
				outer.segments.every((segment, index) => inner.segments[index] === segment)
			) {
				throw new MemoryError('Recalled claims contain overlapping field paths', {
					code: 'VALUE',
					context: { subject },
				})
			}
		}
	}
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

/**
 * Normalizes single-element array field paths to plain string keys while copying multi-segment paths.
 *
 * @param field - Validated field path
 * @returns Canonical field path
 *
 * @example
 * ```ts
 * import { normalizeMemoryField } from '@orkestrel/memory'
 *
 * normalizeMemoryField(['age']) // 'age'
 * ```
 */
export function normalizeMemoryField(field: FieldPath): FieldPath {
	if (typeof field === 'string') return field
	return field.length === 1 ? (field[0] ?? field) : [...field]
}

/**
 * Splits a string or tuple {@link FieldPath} into an immutable segment array.
 *
 * @param field - Field path
 * @returns Ordered segment list
 *
 * @example
 * ```ts
 * import { splitMemoryField } from '@orkestrel/memory'
 *
 * splitMemoryField('age') // ['age']
 * ```
 */
export function splitMemoryField(field: FieldPath): readonly string[] {
	return typeof field === 'string' ? [field] : field
}

/**
 * Checks whether `left` is a strict segment-boundary prefix of `right`.
 *
 * @param left - Candidate ancestor path segments
 * @param right - Candidate descendant path segments
 * @returns True if `left` strictly prefixes `right`
 *
 * @example
 * ```ts
 * import { hasStrictMemoryFieldPrefix } from '@orkestrel/memory'
 *
 * hasStrictMemoryFieldPrefix(['profile'], ['profile', 'age']) // true
 * ```
 */
export function hasStrictMemoryFieldPrefix(
	left: readonly string[],
	right: readonly string[],
): boolean {
	if (left.length >= right.length) return false
	return left.every((segment, index) => right[index] === segment)
}

/**
 * Computes the highest defined non-negative timestamp in `values` (`0` when all are omitted).
 *
 * @param values - Candidate timestamp readings
 * @returns Maximum defined timestamp or `0`
 *
 * @example
 * ```ts
 * import { computeMemoryMaximumTimestamp } from '@orkestrel/memory'
 *
 * computeMemoryMaximumTimestamp([undefined, 12, 40]) // 40
 * ```
 */
export function computeMemoryMaximumTimestamp(values: ReadonlyArray<number | undefined>): number {
	return values.reduce<number>(
		(highest, value) => (value !== undefined && value > highest ? value : highest),
		0,
	)
}

/**
 * Refuses ancestor/descendant field-path overlaps against active claim rows for a subject.
 *
 * @param subject - Subject identifier
 * @param field - Candidate claim field path
 * @param activeRows - Active (`held` or `contested`) rows stored for `subject`
 * @throws {@link MemoryError} Thrown with code `'VALUE'` when an ancestor or descendant overlap exists
 *
 * @example
 * ```ts
 * import { refuseMemoryClaimOverlap } from '@orkestrel/memory'
 *
 * refuseMemoryClaimOverlap('alice', ['profile', 'age'], [])
 * ```
 */
export function refuseMemoryClaimOverlap(
	subject: string,
	field: FieldPath,
	activeRows: ReadonlyArray<RowOf<typeof MEMORY_TABLES.claims>>,
): void {
	const targetSegments = splitMemoryField(field)
	for (const existing of activeRows) {
		const existingField = parseJSONAs(existing.field, isMemoryFieldPath)
		if (existingField === undefined) continue
		const normalized =
			typeof existingField === 'string'
				? existingField
				: existingField.length === 1
					? (existingField[0] ?? existingField)
					: existingField
		const existingSegments = splitMemoryField(normalized)
		if (
			hasStrictMemoryFieldPrefix(existingSegments, targetSegments) ||
			hasStrictMemoryFieldPrefix(targetSegments, existingSegments)
		) {
			throw new MemoryError('Claim field path overlaps an existing active claim path', {
				code: 'VALUE',
				context: { subject, field, existing: normalized },
			})
		}
	}
}

/**
 * Checks whether a stored claim field matches or descends from any target field prefix in `targets`.
 *
 * @param claimField - Stored claim field path
 * @param targets - Normalized segment-list targets to forget
 * @returns True if the claim matches any target prefix; false otherwise
 *
 * @example
 * ```ts
 * import { matchesForgottenMemoryField } from '@orkestrel/memory'
 *
 * matchesForgottenMemoryField(['profile', 'age'], [['profile']]) // true
 * ```
 */
export function matchesForgottenMemoryField(
	claimField: FieldPath,
	targets: ReadonlyArray<readonly string[]>,
): boolean {
	const segments = splitMemoryField(claimField)
	return targets.some(
		(target) =>
			target.length <= segments.length &&
			target.every((segment, index) => segments[index] === segment),
	)
}

/**
 * Orders two stored claim rows canonically by `(subject, field, id)`.
 *
 * @param left - First stored claim row
 * @param right - Second stored claim row
 * @returns Comparison sign
 *
 * @example
 * ```ts
 * import { compareMemoryClaimRow } from '@orkestrel/memory'
 *
 * compareMemoryClaimRow(
 * 	{ id: 'c1', subject: 'alice', field: '["age"]', value: 30, confidence: 1, status: 'held', time: 1 },
 * 	{ id: 'c2', subject: 'alice', field: '["city"]', value: 'NYC', confidence: 1, status: 'held', time: 2 },
 * )
 * ```
 */
export function compareMemoryClaimRow(
	left: RowOf<typeof MEMORY_TABLES.claims>,
	right: RowOf<typeof MEMORY_TABLES.claims>,
): number {
	return (
		comparePrimitives(left.subject, right.subject) ||
		comparePrimitives(left.field, right.field) ||
		comparePrimitives(left.id, right.id)
	)
}

/** Flattens a JSON value iteratively into space-delimited searchable text. */
export function flattenSearchValue(value: unknown): string {
	const parts: string[] = []
	const stack: unknown[] = [value]
	while (stack.length > 0) {
		const item = stack.pop()
		if (item === null || item === undefined) continue
		if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
			parts.push(String(item))
			continue
		}
		if (isArray(item)) {
			for (let index = item.length - 1; index >= 0; index -= 1) {
				stack.push(item[index])
			}
			continue
		}
		if (isRecord(item)) {
			const entries = Object.entries(item)
			for (let index = entries.length - 1; index >= 0; index -= 1) {
				const entry = entries[index]
				if (entry !== undefined) {
					stack.push(entry[1])
					stack.push(entry[0])
				}
			}
		}
	}
	return parts.join(' ')
}

/** Extracts normalized `subject`, `field`, and `value` zone text for one searchable memory record. */
export function extractRecordZones(
	_target: MemorySearchTarget,
	record: {
		readonly subject: string
		readonly field: string
		readonly value: unknown
	},
): Readonly<Record<MemorySearchZone, string>> {
	return {
		subject: record.subject,
		field: record.field,
		value: flattenSearchValue(record.value),
	}
}
