import { MEMORY_RELATIONS } from '@src/core'
import { describe, expect, it } from 'vitest'

describe('memory relations', () => {
	it('declares frozen parent belongsTo and through provenance links', () => {
		expect(Object.isFrozen(MEMORY_RELATIONS)).toBe(true)
		expect(MEMORY_RELATIONS.artifacts?.parent).toEqual({
			relationship: 'belongs',
			column: 'parent',
			table: 'artifacts',
		})
		expect(MEMORY_RELATIONS.claims?.sources).toEqual({
			relationship: 'through',
			through: 'supports',
			source: 'claim',
			target: 'episode',
			table: 'episodes',
		})
		expect(MEMORY_RELATIONS.edges?.sources).toEqual({
			relationship: 'through',
			through: 'grounds',
			source: 'edge',
			target: 'episode',
			table: 'episodes',
		})
	})
})
