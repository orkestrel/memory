import { shapeToColumnStorage } from '@orkestrel/database'
import { MEMORY_INDEXES, MEMORY_TABLES } from '@src/core'
import { describe, expect, it } from 'vitest'

describe('memory schemas', () => {
	it('declares six frozen tables with native text status columns and required three-column junctions', () => {
		expect(Object.isFrozen(MEMORY_TABLES)).toBe(true)
		expect(Object.isFrozen(MEMORY_INDEXES)).toBe(true)
		expect(Object.keys(MEMORY_TABLES)).toEqual([
			'artifacts',
			'claims',
			'edges',
			'episodes',
			'supports',
			'grounds',
		])
		expect(shapeToColumnStorage(MEMORY_TABLES.claims.status)).toBe('text')
		expect(shapeToColumnStorage(MEMORY_TABLES.edges.status)).toBe('text')
		expect(Object.keys(MEMORY_TABLES.supports)).toEqual(['id', 'claim', 'episode'])
		expect(Object.keys(MEMORY_TABLES.grounds)).toEqual(['id', 'edge', 'episode'])
		expect(MEMORY_INDEXES.claims).toEqual([
			['subject', 'status'],
			['subject', 'field', 'status'],
		])
	})
})
