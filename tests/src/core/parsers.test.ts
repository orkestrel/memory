import { parseMemoryField, parseMemorySnapshot } from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryDeepSnapshotFixture } from '../../setup.js'

describe('memory parsers', () => {
	it('parses encoded field paths cleanly and fails safe on invalid JSON or shapes', () => {
		expect(parseMemoryField('["age"]')).toBe('age')
		expect(parseMemoryField('["applicant","age"]')).toEqual(['applicant', 'age'])
		expect(parseMemoryField('"age"')).toBe('age')
		expect(parseMemoryField('""')).toBeUndefined()
		expect(parseMemoryField('[]')).toBeUndefined()
		expect(parseMemoryField('["a",""]')).toBeUndefined()
		expect(parseMemoryField('{bad json')).toBeUndefined()
	})

	it('round-trips full snapshots and returns undefined on off-shape JSON', () => {
		const snapshot = createMemoryDeepSnapshotFixture()
		expect(parseMemorySnapshot(JSON.stringify(snapshot))).toEqual(snapshot)
		expect(parseMemorySnapshot('not-json')).toBeUndefined()
		expect(parseMemorySnapshot('{"artifacts":[]}')).toBeUndefined()
	})
})
