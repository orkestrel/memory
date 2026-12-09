import * as entry from '@src/core'
import { describe, expect, it } from 'vitest'
import { MEMORY_PUBLIC_EXPORTS } from '../../setup.js'

describe('src core entry', () => {
	it('exposes the exact public barrel surface', () => {
		expect(Object.keys(entry).sort()).toStrictEqual([...MEMORY_PUBLIC_EXPORTS].sort())
	})
})
