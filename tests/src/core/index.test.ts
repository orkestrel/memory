import * as entry from '@src/core'
import { describe, expect, it } from 'vitest'
import { MEMORY_INTERNAL_CLASSES, MEMORY_PUBLIC_EXPORTS } from '../../setup.js'

describe('src core entry', () => {
	it('exposes the exact public barrel surface without internal classes', () => {
		expect(Object.keys(entry).sort()).toStrictEqual([...MEMORY_PUBLIC_EXPORTS].sort())
		for (const internalName of MEMORY_INTERNAL_CLASSES) {
			expect(Object.hasOwn(entry, internalName)).toBe(false)
		}
	})
})
