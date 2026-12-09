import type { MemoryInterface, MemoryOptions } from './types.js'
import { Memory } from './Memory.js'

/**
 * Creates a relational memory instance backed by `@orkestrel/database` and `@orkestrel/relation`.
 *
 * @param options - Optional storage driver, initial snapshot, recall/query limit, and manager emitter hooks
 * @returns A working {@link MemoryInterface}
 *
 * @example Create relational memory
 * ```ts
 * import { createMemory } from '@orkestrel/memory'
 *
 * const memory = createMemory()
 * await memory.destroy()
 * ```
 */
export function createMemory(options?: MemoryOptions): MemoryInterface {
	return new Memory(options)
}
