import { isMemoryError, MEMORY_ERROR_BRAND, MEMORY_ERROR_CODES, MemoryError } from '@src/core'
import { describe, expect, it } from 'vitest'
import { createMemoryThrowingProxy } from '../../setup.js'

describe('memory errors', () => {
	it('brands MemoryError instances with closed codes and optional context and cause', () => {
		const cause = new Error('root cause')
		const error = new MemoryError('limit exceeded', {
			code: 'LIMIT',
			context: { limit: 999 },
			cause,
		})
		expect(error).toBeInstanceOf(Error)
		expect(error.name).toBe('MemoryError')
		expect(error.code).toBe('LIMIT')
		expect(error.context).toEqual({ limit: 999 })
		expect(error.cause).toBe(cause)
		expect(isMemoryError(error)).toBe(true)

		const descriptor = Object.getOwnPropertyDescriptor(error, MEMORY_ERROR_BRAND)
		expect(descriptor?.value).toBe(error)
		expect(descriptor?.enumerable).toBe(false)
		expect(descriptor?.writable).toBe(false)
		for (const code of MEMORY_ERROR_CODES) {
			expect(isMemoryError(new MemoryError(code, { code }))).toBe(true)
		}
	})

	it('rejects plain errors, proxies, lookalikes, and invalid codes in isMemoryError', () => {
		const error = new MemoryError('valid', { code: 'VALUE' })
		const proxy = new Proxy(error, {})
		const lookalike = Object.assign(new Error('fake'), { code: 'VALUE' })
		const plainBranded = { [MEMORY_ERROR_BRAND]: undefined, code: 'VALUE' }
		expect(isMemoryError(new Error('plain'))).toBe(false)
		expect(isMemoryError(proxy)).toBe(false)
		expect(isMemoryError(lookalike)).toBe(false)
		expect(isMemoryError(plainBranded)).toBe(false)
		expect(isMemoryError(createMemoryThrowingProxy())).toBe(false)
	})
})
