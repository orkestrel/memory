import {
	DEFAULT_MEMORY_LIMIT,
	MAXIMUM_MEMORY_HOPS,
	MAXIMUM_MEMORY_LIMIT,
	MEMORY_CLAIM_STATUSES,
	MEMORY_EDGE_STATUSES,
	MEMORY_ERROR_BRAND,
	MEMORY_ERROR_CODES,
	MEMORY_LINEAGE_LIMIT,
} from '@src/core'
import { describe, expect, it } from 'vitest'

describe('memory constants', () => {
	it('freezes closed status, limit, and error code catalogs', () => {
		expect(Object.isFrozen(MEMORY_ERROR_CODES)).toBe(true)
		expect(Object.isFrozen(MEMORY_CLAIM_STATUSES)).toBe(true)
		expect(Object.isFrozen(MEMORY_EDGE_STATUSES)).toBe(true)
		expect(MEMORY_ERROR_CODES).toEqual([
			'DESTROYED',
			'LIMIT',
			'VALUE',
			'MISSING',
			'SNAPSHOT',
			'ABORT',
		])
		expect(MEMORY_CLAIM_STATUSES).toEqual(['held', 'contested', 'superseded', 'retracted'])
		expect(MEMORY_EDGE_STATUSES).toEqual(['held', 'retracted'])
		expect(DEFAULT_MEMORY_LIMIT).toBe(50)
		expect(MAXIMUM_MEMORY_LIMIT).toBe(500)
		expect(MAXIMUM_MEMORY_HOPS).toBe(8)
		expect(MEMORY_LINEAGE_LIMIT).toBe(256)
		expect(MEMORY_ERROR_BRAND).toBe(Symbol.for('@orkestrel/memory.MemoryError'))
	})
})
