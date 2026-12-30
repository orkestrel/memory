// Server-only test helpers — SQLite, JSON, Chromium IndexedDB proofs, and matrix paths.

import type { MemoryInterface, MemorySnapshot, MemoryWatermark } from '@src/core'
import type { TLACase } from '@orkestrel/test'
import type { DistributionStage } from './setupDistribution.js'
import { createBrowser } from '@orkestrel/browser/server'
import { isRecord, parseJSON } from '@orkestrel/contract'
import { createDatabase, isDatabaseError, StorageRecorder } from '@orkestrel/database'
import { createJSONDriver, createSQLiteDriver } from '@orkestrel/database/server'
import { resolveRoot } from '@orkestrel/test'
import { createScratch } from '@orkestrel/test/server'
import {
	createMemory,
	isMemorySnapshot,
	MEMORY_INDEXES,
	MEMORY_SKETCH_TABLE,
	MEMORY_TABLES,
} from '@src/core'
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

/** Locates the directory holding tracked bounded TLA-ts concurrency specifications. */
export const MEMORY_TLA_DIRECTORY = join(MEMORY_WORKSPACE_ROOT, 'tests', 'fixtures', 'tla')

/** Lists every tracked TLA-ts specification with its invariants, state budget, and negative controls. */
export const MEMORY_TLA_CASES: readonly TLACase[] = Object.freeze([
	Object.freeze({
		name: 'memoryEmptyAbort',
		subjects: Object.freeze(['src/core/MemoryStore.ts']),
		deadlock: false,
		invariants: Object.freeze(['noCommitWhenAbortedMidEmpty', 'rollbackRestoresOnAbort']),
		states: 11,
		controls: Object.freeze([
			Object.freeze({
				target: 'noCommitWhenAbortedMidEmpty',
				from: "if (state.aborted === 'yes') return\n\tstate.cleared = 2",
				to: 'state.cleared = 2',
			}),
			Object.freeze({
				target: 'rollbackRestoresOnAbort',
				from: "state.phase = 'rolledBack'\n\tstate.cleared = 0",
				to: "state.phase = 'rolledBack'",
			}),
		]),
	}),
	Object.freeze({
		name: 'memoryHydrationLifecycle',
		subjects: Object.freeze(['src/core/MemoryStore.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noWorkAfterDestroyDuringHydrate',
			'noWorkAfterAbortDuringHydrate',
			'hydrateAtMostOnce',
		]),
		states: 14,
		controls: Object.freeze([
			Object.freeze({
				target: 'noWorkAfterDestroyDuringHydrate',
				from: "if (state.destroyed === 'yes') return\n\t",
				to: '',
			}),
			Object.freeze({
				target: 'noWorkAfterAbortDuringHydrate',
				from: "if (state.aborted === 'yes') return\n\t",
				to: '',
			}),
			Object.freeze({
				target: 'hydrateAtMostOnce',
				from: "state.hydratePhase = 'done'\n\tstate.pendingSnapshot = 'no'",
				to: "state.hydratePhase = 'done'",
			}),
		]),
	}),
	Object.freeze({
		name: 'memoryStoreSerialization',
		subjects: Object.freeze(['src/core/MemoryStore.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'singleActiveOperation',
			'noEventAfterDestroy',
			'closeAfterPriorOperations',
		]),
		states: 64,
		controls: Object.freeze([
			Object.freeze({
				target: 'singleActiveOperation',
				from: "if (state.op2 !== 'waiting') return\n\tif (state.tail !== 'free') return",
				to: "if (state.op2 !== 'waiting') return",
			}),
			Object.freeze({
				target: 'noEventAfterDestroy',
				from: "if (state.op1 !== 'flushing') return\n\tif (state.destroyed === 'yes') return",
				to: "if (state.op1 !== 'flushing') return",
			}),
			Object.freeze({
				target: 'closeAfterPriorOperations',
				from: "if (state.close !== 'waiting') return\n\tif (state.tail !== 'free') return",
				to: "if (state.close !== 'waiting') return",
			}),
		]),
	}),
	Object.freeze({
		name: 'memoryVectorDestroy',
		subjects: Object.freeze(['src/core/Memory.ts']),
		deadlock: false,
		invariants: Object.freeze([
			'noResultAfterDestroy',
			'noWriteAfterDestroy',
			'noStaleCleanMarkDuringReset',
			'diffSurvivesAbortedSync',
		]),
		states: 512,
		controls: Object.freeze([
			Object.freeze({
				target: 'noResultAfterDestroy',
				from: "if (state.aborted === 'yes') return\n\tif (state.storeDestroyed === 'yes') return",
				to: "if (state.aborted === 'yes') return",
			}),
			Object.freeze({
				target: 'noWriteAfterDestroy',
				from: "if (state.searchPhase !== 'syncing' || state.aborted === 'yes' || state.syncBatch === 2) return\n\tif (state.vectorDestroyed === 'yes') return",
				to: "if (state.searchPhase !== 'syncing' || state.aborted === 'yes' || state.syncBatch === 2) return",
			}),
			Object.freeze({
				target: 'noStaleCleanMarkDuringReset',
				from: "if (state.resetActive === 'yes' || state.searchEpoch !== state.epoch) return\n\t",
				to: '',
			}),
			Object.freeze({
				target: 'diffSurvivesAbortedSync',
				from: "if (state.aborted === 'yes') return\n\t",
				to: '',
			}),
		]),
	}),
])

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

/** Verifies derived `sketches` rows persist across `SQLiteDriver` reopen without re-encoding stored records. */
export async function runMemorySQLiteSketchPersistenceCheck(): Promise<{
	readonly persistedRows: number
	readonly initialEncodes: number
	readonly reopenedEncodes: number
	readonly hitTarget: string | undefined
	readonly defaultHitTarget: string | undefined
}> {
	const scratch = createScratch({ prefix: 'memory-sqlite-sketches-' })
	try {
		const path = join(scratch.path, 'sketches.sqlite')
		const firstCalls = { count: 0 }
		const writer = createMemory({
			driver: createSQLiteDriver({ path }),
			vectorizer: {
				dimension: 8,
				encode: (text) => {
					firstCalls.count += 1
					const out = new Int8Array(8)
					out[0] = text.includes('valve') ? 120 : 10
					return out
				},
			},
		})
		await writer.claims.add({ subject: 'valve-17', field: 'pressure', value: '420 kPa' })
		await writer.edges.add({ source: 'valve-17', label: 'feeds', target: 'manifold-2' })
		await writer.episodes.add({
			session: 'sess-1',
			category: 'note',
			payload: { text: 'routine check' },
		})
		await writer.artifacts.add({
			category: 'doc',
			name: 'manual',
			hash: 'h1',
			payload: { note: 'relief spring' },
		})
		await writer.search({ text: 'valve-17 pressure' })
		const initialEncodes = firstCalls.count
		await writer.destroy()

		const inspector = createDatabase({
			driver: createSQLiteDriver({ path }),
			tables: { ...MEMORY_TABLES, sketches: MEMORY_SKETCH_TABLE },
			indexes: MEMORY_INDEXES,
		})
		const persistedKeys = await inspector.table('sketches').keys()
		await inspector.close()

		const secondCalls = { count: 0 }
		const reopened = createMemory({
			driver: createSQLiteDriver({ path }),
			vectorizer: {
				dimension: 8,
				encode: (text) => {
					secondCalls.count += 1
					const out = new Int8Array(8)
					out[0] = text.includes('valve') ? 120 : 10
					return out
				},
			},
		})
		const reopenedHit = await reopened.search({ text: 'valve-17 pressure' })
		const reopenedEncodes = secondCalls.count
		await reopened.destroy()

		const defaultPath = join(scratch.path, 'sketches-default.sqlite')
		const defaultWriter = createMemory({ driver: createSQLiteDriver({ path: defaultPath }) })
		await defaultWriter.claims.add({ subject: 'pump-9', field: 'pressure', value: '88 kPa' })
		await defaultWriter.search({ text: 'pump-9 pressre' })
		await defaultWriter.destroy()

		const defaultReopened = createMemory({ driver: createSQLiteDriver({ path: defaultPath }) })
		const defaultHit = await defaultReopened.search({ text: 'pump-9 pressre' })
		await defaultReopened.destroy()

		return {
			persistedRows: persistedKeys.length,
			initialEncodes,
			reopenedEncodes,
			hitTarget: reopenedHit.matches[0]?.subject,
			defaultHitTarget: defaultHit.matches[0]?.subject,
		}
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

/** Declares the v0.0.2 six-table memory schema, which has no `watermarks` table. */
export const MEMORY_LEGACY_TABLES = Object.freeze({
	artifacts: MEMORY_TABLES.artifacts,
	claims: MEMORY_TABLES.claims,
	edges: MEMORY_TABLES.edges,
	episodes: MEMORY_TABLES.episodes,
	supports: MEMORY_TABLES.supports,
	grounds: MEMORY_TABLES.grounds,
})

/** Lists the three recipe artifact rows a v0.0.2 store holds before any watermark exists. */
export const MEMORY_LEGACY_ARTIFACTS = Object.freeze(
	[1, 2, 3].map((version) => ({
		id: JSON.stringify(['recipe', 'auto', version]),
		category: 'recipe',
		name: 'auto',
		version,
		hash: `legacy-${version}`,
		payload: { version },
		time: version,
	})),
)

/** Opens a SQLite file under the v0.0.2 six-table schema, seeds three artifacts, and closes it. */
async function writeMemoryLegacySQLite(path: string): Promise<void> {
	const legacy = createDatabase({
		driver: createSQLiteDriver({ path }),
		tables: MEMORY_LEGACY_TABLES,
		indexes: MEMORY_INDEXES,
	})
	await legacy.table('artifacts').add([...MEMORY_LEGACY_ARTIFACTS])
	await legacy.close()
}

/** Opens a JSON file under the v0.0.2 six-table schema, seeds three artifacts, and closes it. */
async function writeMemoryLegacyJSON(path: string): Promise<void> {
	const legacy = createDatabase({
		driver: createJSONDriver(path),
		tables: MEMORY_LEGACY_TABLES,
		indexes: MEMORY_INDEXES,
	})
	await legacy.table('artifacts').add([...MEMORY_LEGACY_ARTIFACTS])
	await legacy.close()
}

/**
 * Reports whether `snapshot` passes `isMemorySnapshot`, which watermarks it carries, and whether both
 * `createMemory({ snapshot })` hydration and `restore(snapshot)` accept it and reproduce every table
 * (artifacts, claims, edges, episodes, supports, grounds) and its watermarks.
 */
async function checkMemorySnapshot(snapshot: MemorySnapshot): Promise<{
	readonly valid: boolean
	readonly watermarks: readonly MemoryWatermark[]
	readonly restored: boolean
}> {
	const hydrated = createMemory({ snapshot })
	const target = createMemory()
	try {
		await target.restore(snapshot)
		const expected = JSON.stringify(snapshot)
		const hydratedSnapshot = JSON.stringify(await hydrated.snapshot())
		const restoredSnapshot = JSON.stringify(await target.snapshot())
		return {
			valid: isMemorySnapshot(snapshot),
			watermarks: snapshot.watermarks,
			restored: hydratedSnapshot === expected && restoredSnapshot === expected,
		}
	} finally {
		await hydrated.destroy()
		await target.destroy()
	}
}

/**
 * Opens a real v0.0.2 six-table `SQLiteDriver` file under the seven-table schema and proves, through
 * `isMemorySnapshot`, hydration, and `restore`, that its snapshot stays valid before any write
 * (`before`), after a non-latest `remove` (`mid`), after a repeat add of the latest version
 * (`repeat`), and after removing the latest version and adding a new payload (`after`).
 */
export async function runMemorySQLiteUpgradeCheck(): Promise<{
	readonly opened: readonly number[]
	readonly before: Awaited<ReturnType<typeof checkMemorySnapshot>>
	readonly mid: Awaited<ReturnType<typeof checkMemorySnapshot>>
	readonly repeat: { readonly version: number; readonly valid: boolean }
	readonly removed: boolean
	readonly reissued: number
	readonly after: Awaited<ReturnType<typeof checkMemorySnapshot>>
}> {
	const scratch = createScratch({ prefix: 'memory-sqlite-upgrade-' })
	try {
		const path = join(scratch.path, 'memory.sqlite')
		await writeMemoryLegacySQLite(path)
		const memory = createMemory({ driver: createSQLiteDriver({ path }) })
		try {
			const opened = (await memory.artifacts.artifacts()).map((entry) => entry.version)
			const before = await checkMemorySnapshot(await memory.snapshot())
			await memory.artifacts.remove({ category: 'recipe', name: 'auto', version: 1 })
			const mid = await checkMemorySnapshot(await memory.snapshot())
			const same = await memory.artifacts.add({
				category: 'recipe',
				name: 'auto',
				hash: 'legacy-3',
				payload: { version: 3 },
			})
			const repeat = { version: same.version, valid: isMemorySnapshot(await memory.snapshot()) }
			const removed = await memory.artifacts.remove({
				category: 'recipe',
				name: 'auto',
				version: 3,
			})
			const reissued = await memory.artifacts.add({
				category: 'recipe',
				name: 'auto',
				hash: 'fresh-4',
				payload: { version: 4 },
			})
			const after = await checkMemorySnapshot(await memory.snapshot())
			return { opened, before, mid, repeat, removed, reissued: reissued.version, after }
		} finally {
			await memory.destroy()
		}
	} finally {
		scratch.destroy()
	}
}

/** Adds `recipe/auto` with a distinct hash and payload for `step`, and returns the version issued. */
async function addMemoryRecipeStep(memory: MemoryInterface, step: number): Promise<number> {
	const artifact = await memory.artifacts.add({
		category: 'recipe',
		name: 'auto',
		hash: `h${step}`,
		payload: { step },
	})
	return artifact.version
}

/** Adds, removes, and re-adds `recipe/auto`, destroys `memory`, and returns the two issued versions. */
async function writeMemoryRoundTripVersions(memory: MemoryInterface): Promise<readonly number[]> {
	try {
		const first = await addMemoryRecipeStep(memory, 1)
		await memory.artifacts.remove({ category: 'recipe', name: 'auto' })
		const second = await addMemoryRecipeStep(memory, 2)
		return [first, second]
	} finally {
		await memory.destroy()
	}
}

/**
 * Drives `add`, `remove`, `add`, close, reopen, `remove`, `add` on a real seven-table `JSONDriver`
 * file and reports every issued version.
 */
export async function runMemoryJSONRoundTripCheck(): Promise<{
	readonly issued: readonly number[]
	readonly watermarks: readonly number[]
}> {
	const scratch = createScratch({ prefix: 'memory-json-roundtrip-' })
	try {
		const path = join(scratch.path, 'memory.json')
		const writer = createMemory({ driver: createJSONDriver(path) })
		const written = await writeMemoryRoundTripVersions(writer)
		const reader = createMemory({ driver: createJSONDriver(path) })
		try {
			await reader.artifacts.remove({ category: 'recipe', name: 'auto' })
			const third = await addMemoryRecipeStep(reader, 3)
			const watermarks = (await reader.snapshot()).watermarks.map((entry) => entry.version)
			return { issued: [...written, third], watermarks }
		} finally {
			await reader.destroy()
		}
	} finally {
		scratch.destroy()
	}
}

/** Opens a real v0.0.2 six-table `JSONDriver` file under the seven-table schema and returns the `DatabaseError` code it fails closed with. */
export async function runMemoryJSONLegacyCheck(): Promise<string | undefined> {
	const scratch = createScratch({ prefix: 'memory-json-legacy-' })
	try {
		const path = join(scratch.path, 'memory.json')
		await writeMemoryLegacyJSON(path)
		const memory = createMemory({ driver: createJSONDriver(path) })
		try {
			await memory.artifacts.artifacts()
			return undefined
		} catch (error) {
			return isDatabaseError(error) ? error.code : undefined
		} finally {
			await memory.destroy()
		}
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
		`import { createMemory, isMemorySnapshot, MEMORY_INDEXES, MEMORY_SKETCH_TABLE, MEMORY_TABLES, parseMemorySnapshot } from '${rootPosix}/src/core/index.js'
import { createDatabase } from '${rootPosix}/node_modules/@orkestrel/database/dist/src/core/index.js'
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

		const firstSearch = await memory.search({ text: 'alice age' })
		if (firstSearch.matches[0]?.target !== 'claim' || firstSearch.matches[0]?.subject !== 'alice') {
			throw new Error('Unexpected initial search result in IDB')
		}

		const snap = await memory.snapshot()
		const reparsed = parseMemorySnapshot(JSON.stringify(snap))
		if (!isMemorySnapshot(snap) || !reparsed) throw new Error('Snapshot validation failed in IDB')
		await memory.destroy()

		const sketchDb = createDatabase({
			driver: createIndexedDBDriver(dbName),
			tables: { ...MEMORY_TABLES, sketches: MEMORY_SKETCH_TABLE },
			indexes: MEMORY_INDEXES,
		})
		const sketchKeys = await sketchDb.table('sketches').keys()
		await sketchDb.close()
		if (sketchKeys.length < 4) {
			throw new Error('Expected persisted sketches in IndexedDB, got ' + sketchKeys.length)
		}

		const reopened = createMemory({ driver: createIndexedDBDriver(dbName) })
		const reopenedRecall = await reopened.recall({ subjects: ['alice'] })
		if (reopenedRecall.claims[0]?.id !== c2.id || reopenedRecall.edges[0]?.id !== reactivated.id) {
			throw new Error('Expected reopened IndexedDB store to retain claims and edges')
		}
		if ('retired' in reopenedRecall.edges[0]) {
			throw new Error('Expected reopened reactivated edge to omit retired')
		}
		const reopenedSearch = await reopened.search({ text: 'alice knows' })
		if (reopenedSearch.matches.length === 0) {
			throw new Error('Expected reopened IndexedDB search to return persisted matches')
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
