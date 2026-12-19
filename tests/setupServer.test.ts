import { createScratch } from '@orkestrel/test/server'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
	checkMemoryBrandedErrorsAcrossCopies,
	MEMORY_MATRICES_DIRECTORY,
	MEMORY_TLA_CASES,
	MEMORY_TLA_DIRECTORY,
	MEMORY_WORKSPACE_ROOT,
	runMemorySQLiteParity,
} from './setupServer.js'

describe('server test setup helpers', () => {
	it('resolves the workspace root, tracked matrices directory, and TLA-ts catalog', () => {
		expect(existsSync(join(MEMORY_WORKSPACE_ROOT, 'package.json'))).toBe(true)
		expect(existsSync(MEMORY_MATRICES_DIRECTORY)).toBe(true)
		expect(existsSync(MEMORY_TLA_DIRECTORY)).toBe(true)
		expect(MEMORY_TLA_CASES).toHaveLength(3)
	})

	it('proves SQLite lifecycle and durable reopen parity', async () => {
		expect(await runMemorySQLiteParity()).toBe(true)
	})

	it('recognizes branded MemoryError instances across ESM, CJS, and duplicated installed copies', () => {
		const moduleSource = `const BRAND = Symbol.for('@orkestrel/memory.MemoryError')
export class MemoryError extends Error {
	constructor(message, options) {
		super(message)
		this.code = options.code
		if (options.context !== undefined) this.context = options.context
		Object.defineProperty(this, BRAND, { value: this })
	}
}
export function isMemoryError(value) {
	if (!(value instanceof Error) || Object.getPrototypeOf(value) === Error.prototype) return false
	const desc = Object.getOwnPropertyDescriptor(value, BRAND)
	return desc !== undefined && desc.value === value && !desc.enumerable && !desc.writable
}
`
		const cjsSource = `const BRAND = Symbol.for('@orkestrel/memory.MemoryError')
class MemoryError extends Error {
	constructor(message, options) {
		super(message)
		this.code = options.code
		if (options.context !== undefined) this.context = options.context
		Object.defineProperty(this, BRAND, { value: this })
	}
}
function isMemoryError(value) {
	if (!(value instanceof Error) || Object.getPrototypeOf(value) === Error.prototype) return false
	const desc = Object.getOwnPropertyDescriptor(value, BRAND)
	return desc !== undefined && desc.value === value && !desc.enumerable && !desc.writable
}
module.exports = { MemoryError, isMemoryError }
`
		const scratch = createScratch({
			prefix: 'memory-setup-server-',
			files: {
				'consumer/package.json': JSON.stringify({
					name: 'consumer',
					private: true,
					type: 'module',
				}),
				'consumer/node_modules/@orkestrel/memory/package.json': JSON.stringify({
					name: '@orkestrel/memory',
					version: '0.0.0',
					type: 'module',
					exports: {
						'.': {
							import: './dist/src/core/index.js',
							require: './dist/src/core/index.cjs',
						},
					},
				}),
				'consumer/node_modules/@orkestrel/memory/dist/src/core/index.js': moduleSource,
				'consumer/node_modules/@orkestrel/memory/dist/src/core/index.cjs': cjsSource,
			},
		})
		try {
			const consumer = join(scratch.path, 'consumer')
			const installed = join(consumer, 'node_modules', '@orkestrel', 'memory')
			const passed = checkMemoryBrandedErrorsAcrossCopies({ installed, consumer })
			expect(passed.output).toBe('')
			expect(passed.status).toBe(0)

			scratch.write(
				'consumer/node_modules/@orkestrel/memory/dist/src/core/index.cjs',
				cjsSource.replace('return desc !== undefined', 'return false && desc !== undefined'),
			)
			const failed = checkMemoryBrandedErrorsAcrossCopies({ installed, consumer })
			expect(failed.status).not.toBe(0)
		} finally {
			scratch.destroy()
		}
	})
})
