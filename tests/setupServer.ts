// Server-only test helpers — SQLite, JSON, Chromium IndexedDB proofs, and matrix paths.

import type { DistributionStage } from './setupDistribution.js'
import { createBrowser } from '@orkestrel/browser/server'
import { isRecord, parseJSON } from '@orkestrel/contract'
import { StorageRecorder } from '@orkestrel/database'
import { createJSONDriver, createSQLiteDriver } from '@orkestrel/database/server'
import { resolveRoot } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import { createMemory } from '@src/core'
import { cpSync, existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import {
	readDistributionOutput,
	runDistributionNode,
	writeDistributionFile,
} from './setupDistribution.js'
import {
	countMemoryDataCalls,
	expectMemoryErrorCode,
	measureMemoryRecallP95,
	runMemoryDriverParityScenario,
	seedMemoryBenchmarkFixture,
} from './setup.js'

/** Resolves the repository root from this setup module. */
export const MEMORY_WORKSPACE_ROOT = fileURLToPath(resolveRoot(import.meta))

/** Locates the directory holding tracked Markdown decision and transition matrices. */
export const MEMORY_MATRICES_DIRECTORY = join(
	MEMORY_WORKSPACE_ROOT,
	'tests',
	'fixtures',
	'matrices',
)

/** Executes the full lifecycle parity suite against `:memory:` and file-reopened `SQLiteDriver`. */
export async function runMemorySQLiteParity(): Promise<boolean> {
	await runMemoryDriverParityScenario(() => createSQLiteDriver({ path: ':memory:' }))
	const scratch = createScratch({ prefix: 'memory-sqlite-parity-' })
	try {
		const path = join(scratch.path, 'memory.sqlite')
		return await runMemoryDriverParityScenario(
			() => createSQLiteDriver({ path }),
			() => createSQLiteDriver({ path }),
		)
	} finally {
		scratch.destroy()
	}
}

/** Executes the full lifecycle parity suite against file-reopened `JSONDriver`. */
export async function runMemoryJSONParity(): Promise<boolean> {
	const scratch = createScratch({ prefix: 'memory-json-parity-' })
	try {
		const path = join(scratch.path, 'memory.json')
		return await runMemoryDriverParityScenario(
			() => createJSONDriver(path),
			() => createJSONDriver(path),
		)
	} finally {
		scratch.destroy()
	}
}

/** Measures `StorageRecorder` call bounds and p95 latency on SQLite across 1 and 64 subjects. */
export async function runMemorySQLiteRecorderCheck(): Promise<{
	readonly emptyCalls: number
	readonly singleCalls: number
	readonly manyCalls: number
	readonly p95DefaultMs: number
	readonly p95FullMs: number
}> {
	const recorder = new StorageRecorder(createSQLiteDriver({ path: ':memory:' }))
	const memory = createMemory({ driver: recorder.driver })
	try {
		const subjects64 = await seedMemoryBenchmarkFixture(memory, 64, 2)
		const emptyMeasured = await recorder.measure(() => memory.recall({ subjects: [] }))
		const singleMeasured = await recorder.measure(() =>
			memory.recall({ subjects: [subjects64[0] ?? 'subject-00'], limit: 500 }),
		)
		const manyMeasured = await recorder.measure(() =>
			memory.recall({ subjects: subjects64, limit: 500 }),
		)

		await memory.clear()
		const benchSubjects = await seedMemoryBenchmarkFixture(memory, 8, 50)
		const p95DefaultMs = await measureMemoryRecallP95(
			memory,
			[benchSubjects[0] ?? 'subject-00'],
			25,
			50,
		)
		const p95FullMs = await measureMemoryRecallP95(memory, benchSubjects, 25, 500)
		await expectMemoryErrorCode(() => memory.claims.claims({ offset: 1e20 }), 'LIMIT')
		return {
			emptyCalls: countMemoryDataCalls(emptyMeasured.calls),
			singleCalls: countMemoryDataCalls(singleMeasured.calls),
			manyCalls: countMemoryDataCalls(manyMeasured.calls),
			p95DefaultMs,
			p95FullMs,
		}
	} finally {
		await memory.destroy()
	}
}

/** Bundles `@orkestrel/memory` + `IndexedDBDriver` and verifies persistence inside real headless Chromium. */
export async function runMemoryIndexedDBProof(): Promise<{
	readonly passed: boolean
	readonly details: string
}> {
	const scratch = createScratch({ prefix: 'memory-idb-proof-' })
	const outDir = join(scratch.path, 'dist')
	const rootPosix = MEMORY_WORKSPACE_ROOT.replaceAll('\\', '/')
	scratch.write(
		'proof-entry.ts',
		`import { createMemory, isMemorySnapshot, parseMemorySnapshot } from '${rootPosix}/src/core/index.js'
import { createIndexedDBDriver } from '${rootPosix}/node_modules/@orkestrel/database/dist/src/browser/index.js'

async function runProof() {
	const dbName = 'orkestrel-memory-idb-proof-' + Date.now()
	const memory = createMemory({ driver: createIndexedDBDriver(dbName) })
	try {
		const ep1 = await memory.episodes.add({ session: 's1', category: 'chat', payload: { turn: 1 } })
		const ep2 = await memory.episodes.add({ session: 's1', category: 'chat', payload: { turn: 2 } })
		const c1 = await memory.claims.add({ subject: 'alice', field: 'age', value: 29, episode: ep1.id })
		const contested = await memory.claims.add({ subject: 'alice', field: 'age', value: 30, episode: ep2.id })
		if (contested.status !== 'contested' || contested.predecessor !== c1.id) {
			throw new Error('Expected differing add to enter as contested challenger referencing c1')
		}
		const incumbent = await memory.claims.claim(c1.id)
		if (incumbent?.status !== 'held') throw new Error('Expected c1 to remain held alongside contested')
		const c2 = await memory.claims.supersede({ subject: 'alice', field: 'age', value: 31, episode: ep2.id })
		if (c2.predecessor !== c1.id || c2.status !== 'held') throw new Error('Expected c2 held with predecessor c1')
		const priorClaim = await memory.claims.claim(c1.id)
		const priorContested = await memory.claims.claim(contested.id)
		if (priorClaim?.status !== 'superseded' || priorContested?.status !== 'superseded') {
			throw new Error('Expected both c1 and contested challenger to be superseded')
		}

		const edge1 = await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob', episode: ep1.id })
		await memory.edges.retract(edge1.id)
		const reactivated = await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob', confidence: 0.85, episode: ep2.id })
		if ('retired' in reactivated) throw new Error('Expected reactivated edge to omit retired key')
		const storedEdge = await memory.edges.edge(reactivated.id)
		if (!storedEdge || 'retired' in storedEdge || storedEdge.status !== 'held') {
			throw new Error('Expected persisted reactivated edge to be held without retired')
		}

		const art1 = await memory.artifacts.add({ category: 'recipe', name: 'quote', hash: 'h1', payload: { v: 1 } })
		const art2 = await memory.artifacts.add({ category: 'recipe', name: 'quote', hash: 'h2', parent: art1.id, payload: { v: 2 } })
		const chain = await memory.artifacts.lineage({ category: 'recipe', name: 'quote' })
		if (chain.length !== 2 || chain[0]?.id !== art2.id) throw new Error('Unexpected lineage in IDB')

		const recall = await memory.recall({ subjects: ['alice'] })
		if (!Object.isFrozen(recall) || recall.claims.length !== 1 || recall.contested.length !== 0 || recall.edges.length !== 1) {
			throw new Error('Unexpected recall result in IDB')
		}

		const snap = await memory.snapshot()
		const reparsed = parseMemorySnapshot(JSON.stringify(snap))
		if (!isMemorySnapshot(snap) || !reparsed) throw new Error('Snapshot validation failed in IDB')
		await memory.destroy()

		const reopened = createMemory({ driver: createIndexedDBDriver(dbName) })
		const reopenedRecall = await reopened.recall({ subjects: ['alice'] })
		if (reopenedRecall.claims[0]?.id !== c2.id || reopenedRecall.edges[0]?.id !== reactivated.id) {
			throw new Error('Expected reopened IndexedDB store to retain claims and edges')
		}
		if ('retired' in reopenedRecall.edges[0]) {
			throw new Error('Expected reopened reactivated edge to omit retired')
		}
		await reopened.destroy()
		return { passed: true, details: 'ok' }
	} catch (error) {
		return { passed: false, details: error instanceof Error ? error.message : String(error) }
	} finally {
		await new Promise((resolve) => {
			const req = indexedDB.deleteDatabase(dbName)
			req.onsuccess = () => resolve(undefined)
			req.onerror = () => resolve(undefined)
			req.onblocked = () => resolve(undefined)
		})
	}
}

runProof().then((result) => {
	Reflect.set(globalThis, '__memoryIDBResult', result)
	document.body.innerText = 'MEMORY_IDB_DONE:' + (result.passed ? 'PASS' : 'FAIL')
})
`,
	)
	const entryPath = join(scratch.path, 'proof-entry.ts')
	await build({
		root: MEMORY_WORKSPACE_ROOT,
		logLevel: 'silent',
		build: {
			outDir,
			emptyOutDir: true,
			minify: false,
			lib: {
				entry: entryPath,
				formats: ['es'],
				fileName: 'bundle',
			},
		},
	})
	const bundlePath = join(outDir, 'bundle.js')
	if (!existsSync(bundlePath)) {
		scratch.destroy()
		return { passed: false, details: 'Failed to emit browser bundle' }
	}

	const { readFileSync } = await import('node:fs')
	const bundleCode = readFileSync(bundlePath, 'utf8')
	const server = createServer((req, res) => {
		if (req.url === '/bundle.js') {
			res.writeHead(200, { 'content-type': 'application/javascript; charset=utf-8' })
			res.end(bundleCode)
			return
		}
		res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
		res.end(
			'<!doctype html><html><body><script type="module" src="/bundle.js"></script></body></html>',
		)
	})
	await new Promise<void>((resolve) => {
		server.listen(0, '127.0.0.1', () => resolve())
	})
	const address = server.address()
	const port = typeof address === 'object' && address !== null ? address.port : 0
	const browser = createBrowser({ headless: true, cdp: { discover: false } })
	try {
		await browser.connect()
		const page = await browser.create()
		await page.navigate(`http://127.0.0.1:${port}/`)
		await page.wait('MEMORY_IDB_DONE', { timeout: 30_000 })
		const serialized = await page.evaluate('JSON.stringify(globalThis.__memoryIDBResult)')
		const parsed = typeof serialized === 'string' ? parseJSON(serialized) : undefined
		if (!isRecord(parsed)) {
			return { passed: false, details: `Unexpected browser output: ${String(serialized)}` }
		}
		return {
			passed: parsed.passed === true,
			details: typeof parsed.details === 'string' ? parsed.details : String(parsed.details),
		}
	} finally {
		await browser.close()
		await new Promise<void>((resolve) => {
			server.close(() => resolve())
		})
		scratch.destroy()
	}
}

/**
 * Verifies that `MemoryError` and `isMemoryError` recognize branded errors across ESM, CJS,
 * and a duplicated installed package copy while rejecting lookalikes, proxies, and bare objects.
 */
export function checkMemoryBrandedErrorsAcrossCopies(
	stage: Pick<DistributionStage, 'installed' | 'consumer'>,
): { readonly status: number | null; readonly output: string } {
	const copy = join(stage.consumer, 'node_modules', '@orkestrel', 'memory-copy')
	cpSync(stage.installed, copy, { recursive: true })
	const driver = join(stage.consumer, 'errors.mjs')
	writeDistributionFile(
		driver,
		`import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { pathToFileURL } from 'node:url'
const require = createRequire(import.meta.url)
const copies = [await import('@orkestrel/memory'), require('@orkestrel/memory'), await import(pathToFileURL(process.argv[2]).href)]
assert.equal(new Set(copies.map((entry) => entry.MemoryError)).size, copies.length)
for (const producer of copies) {
	const error = new producer.MemoryError('failure', { code: 'VALUE', context: { pass: 'gate' } })
	class Derived extends producer.MemoryError {
		constructor() { super('subclass', { code: 'LIMIT' }); this.name = 'Derived' }
	}
	const key = Symbol.for('@orkestrel/memory.MemoryError')
	const descriptor = Object.getOwnPropertyDescriptor(error, key)
	assert.equal(descriptor?.value, error)
	assert.equal(descriptor?.enumerable, false)
	assert.equal(descriptor?.writable, false)
	for (const consumer of copies) {
		assert.equal(consumer.isMemoryError(error), true)
		assert.equal(consumer.isMemoryError(new Derived()), true)
		assert.equal(consumer.isMemoryError(Object.assign(new Error('look-alike'), { code: 'VALUE' })), false)
		assert.equal(consumer.isMemoryError(new Proxy(error, {})), false)
		assert.equal(consumer.isMemoryError({ [key]: error, code: 'VALUE' }), false)
	}
}
`,
	)
	const result = runDistributionNode(
		[driver, join(copy, 'dist', 'src', 'core', 'index.js')],
		stage.consumer,
	)
	return { status: result.status, output: readDistributionOutput(result) }
}
