import type { IndexMap, TableMap } from '@orkestrel/database'
import {
	integerShape,
	jsonShape,
	literalShape,
	numberShape,
	optionalShape,
	stringShape,
} from '@orkestrel/contract'
import { MEMORY_CLAIM_STATUSES, MEMORY_EDGE_STATUSES, MEMORY_SEARCH_TARGETS } from './constants.js'

/** Defines the seven-table relational schema passed to `@orkestrel/database` when opening memory storage. */
export const MEMORY_TABLES = Object.freeze({
	artifacts: Object.freeze({
		id: stringShape({ min: 1 }),
		category: stringShape({ min: 1 }),
		name: stringShape({ min: 1 }),
		version: integerShape({ min: 1 }),
		hash: stringShape({ min: 1 }),
		parent: optionalShape(stringShape({ min: 1 })),
		payload: jsonShape(),
		time: integerShape({ min: 0 }),
	}),
	claims: Object.freeze({
		id: stringShape({ min: 1 }),
		subject: stringShape({ min: 1 }),
		field: stringShape({ min: 1 }),
		value: jsonShape(),
		confidence: numberShape({ min: 0, max: 1 }),
		status: literalShape(MEMORY_CLAIM_STATUSES),
		predecessor: optionalShape(stringShape({ min: 1 })),
		retired: optionalShape(integerShape({ min: 0 })),
		time: integerShape({ min: 0 }),
	}),
	edges: Object.freeze({
		id: stringShape({ min: 1 }),
		source: stringShape({ min: 1 }),
		label: stringShape({ min: 1 }),
		target: stringShape({ min: 1 }),
		confidence: numberShape({ min: 0, max: 1 }),
		status: literalShape(MEMORY_EDGE_STATUSES),
		retired: optionalShape(integerShape({ min: 0 })),
		time: integerShape({ min: 0 }),
	}),
	episodes: Object.freeze({
		id: stringShape({ min: 1 }),
		session: stringShape({ min: 1 }),
		category: stringShape({ min: 1 }),
		payload: jsonShape(),
		time: integerShape({ min: 0 }),
	}),
	supports: Object.freeze({
		id: stringShape({ min: 1 }),
		claim: stringShape({ min: 1 }),
		episode: stringShape({ min: 1 }),
	}),
	grounds: Object.freeze({
		id: stringShape({ min: 1 }),
		edge: stringShape({ min: 1 }),
		episode: stringShape({ min: 1 }),
	}),
	watermarks: Object.freeze({
		id: stringShape({ min: 1 }),
		category: stringShape({ min: 1 }),
		name: stringShape({ min: 1 }),
		version: integerShape({ min: 1 }),
	}),
}) satisfies TableMap

/** Defines the derived sketch table schema persisted alongside {@link MEMORY_TABLES} without altering {@link MemorySnapshot}. */
export const MEMORY_SKETCH_TABLE = Object.freeze({
	id: stringShape({ min: 1 }),
	target: literalShape(MEMORY_SEARCH_TARGETS),
	subject: stringShape({ min: 1 }),
	field: stringShape({ min: 0 }),
	value: stringShape({ min: 0 }),
	simhashLo: integerShape({ min: 0 }),
	simhashHi: integerShape({ min: 0 }),
	vector: stringShape({ min: 0 }),
})

/** Defines the secondary database indexes declared for {@link MEMORY_TABLES}. */
export const MEMORY_INDEXES: IndexMap = Object.freeze({
	artifacts: Object.freeze([Object.freeze(['category', 'name'])]),
	claims: Object.freeze([
		Object.freeze(['subject', 'status']),
		Object.freeze(['subject', 'field', 'status']),
	]),
	edges: Object.freeze([Object.freeze(['source', 'status']), Object.freeze(['target', 'status'])]),
	episodes: Object.freeze([Object.freeze(['session', 'time'])]),
	supports: Object.freeze([Object.freeze(['claim'])]),
	grounds: Object.freeze([Object.freeze(['edge'])]),
})
