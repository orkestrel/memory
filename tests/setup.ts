// Base test setup — host-independent fixtures, assertion helpers, and matrix case
// builders loaded first by every Vitest project (`setupFiles[0]`).

import type { FieldPath } from '@orkestrel/contract'
import type {
	DriverInterface,
	Key,
	OperationOptions,
	Row,
	StorageCall,
	TableSchema,
} from '@orkestrel/database'
import type { MatrixCase, StateScenario } from '@orkestrel/test'
import type {
	MemoryClaim,
	MemoryClaimStatus,
	MemoryEdge,
	MemoryEpisodeQuery,
	MemoryError,
	MemoryErrorCode,
	MemoryInterface,
	MemorySearchZone,
	MemorySnapshot,
} from '@src/core'
import type { TextVectorizerInterface } from '@orkestrel/intake'
import type { CONTESTED_REFUSAL_REASONS } from '@orkestrel/interpret'
import type { EmbedderInterface, VectorArray, VectorErrorCode } from '@orkestrel/vector'
import { isArray, isFunction, isObject, pickDefined } from '@orkestrel/contract'
import { createDatabase, createInMemoryDriver, StorageRecorder } from '@orkestrel/database'
import { computeBM25FScore, tokenizeSearchText } from '@orkestrel/intake'
import { collectContestedFields } from '@orkestrel/interpret'
import { VectorError } from '@orkestrel/vector'
import {
	createMemory,
	DEFAULT_MEMORY_LIMIT,
	isMemoryError,
	isMemorySnapshot,
	MEMORY_INDEXES,
	MEMORY_TABLES,
	parseMemorySnapshot,
} from '@src/core'

/** Holds the exact list of runtime public exports surfaced by `src/core/index.ts`. */
export const MEMORY_PUBLIC_EXPORTS = Object.freeze([
	'MEMORY_ERROR_CODES',
	'MEMORY_CLAIM_STATUSES',
	'MEMORY_EDGE_STATUSES',
	'MEMORY_SEARCH_TARGETS',
	'MEMORY_SEARCH_ZONES',
	'MEMORY_SEARCH_ALPHA',
	'MEMORY_SEARCH_COVERAGE_FLOOR',
	'MEMORY_SEARCH_SEMANTIC_WEIGHT',
	'MEMORY_SEARCH_SEMANTIC_FLOOR',
	'DEFAULT_MEMORY_LIMIT',
	'MAXIMUM_MEMORY_LIMIT',
	'MAXIMUM_MEMORY_HOPS',
	'MEMORY_LINEAGE_LIMIT',
	'MEMORY_ERROR_BRAND',
	'MEMORY_TABLES',
	'MEMORY_SKETCH_TABLE',
	'MEMORY_INDEXES',
	'MEMORY_RELATIONS',
	'MemoryError',
	'isMemoryError',
	'isMemoryErrorCode',
	'isMemoryClaimStatus',
	'isMemoryEdgeStatus',
	'isMemorySearchTarget',
	'isMemorySearchZone',
	'isTextVectorizer',
	'isMemorySearchQuery',
	'isMemoryFieldPath',
	'isMemoryArtifactKey',
	'isMemoryArtifact',
	'isMemoryArtifactInput',
	'isMemoryClaim',
	'isMemoryClaimInput',
	'isMemoryRevisionInput',
	'isMemoryEdge',
	'isMemoryEdgeInput',
	'isMemoryEpisode',
	'isMemoryEpisodeInput',
	'isMemorySupport',
	'isMemoryGround',
	'isMemoryWatermark',
	'isMemoryCommitInput',
	'isMemoryCommitResult',
	'isMemoryRecall',
	'isMemorySnapshot',
	'parseMemoryField',
	'parseMemorySnapshot',
	'cloneMemoryArtifactInput',
	'cloneMemoryClaimInput',
	'cloneMemoryRevisionInput',
	'cloneMemoryEdgeInput',
	'cloneMemoryEpisodeInput',
	'hydrateMemoryArtifact',
	'hydrateMemoryClaim',
	'hydrateMemoryEdge',
	'hydrateMemoryEpisode',
	'cloneMemorySnapshot',
	'captureMemorySnapshot',
	'computeMemoryDigest',
	'encodeMemoryField',
	'recallToSubject',
	'renderMemoryClaim',
	'renderMemoryEdge',
	'normalizeMemoryField',
	'splitMemoryField',
	'hasStrictMemoryFieldPrefix',
	'computeMemoryMaximumTimestamp',
	'refuseMemoryClaimOverlap',
	'matchesForgottenMemoryField',
	'compareMemoryClaimRow',
	'flattenSearchValue',
	'extractRecordZones',
	'createMemory',
	'MemoryStore',
	'MemoryArtifactManager',
	'MemoryClaimManager',
	'MemoryEdgeManager',
	'MemoryEpisodeManager',
	'Memory',
] as const)

/** Lists the BM25F hit catalog used in `tests/fixtures/matrices/search.md`. */
export const MEMORY_SEARCH_LEXICAL = Object.freeze(['miss', 'hit'] as const)

/** Lists the embedder mode catalog used in `tests/fixtures/matrices/search.md`. */
export const MEMORY_SEARCH_EMBEDDERS = Object.freeze(['unset', 'set'] as const)

/** Lists the coverage gating modes used in `tests/fixtures/matrices/search.md`. */
export const MEMORY_SEARCH_COVERAGE_MODES = Object.freeze(['absent', 'low', 'high'] as const)

/** Lists the vector threshold catalog used in `tests/fixtures/matrices/search.md`. */
export const MEMORY_SEARCH_THRESHOLDS = Object.freeze(['unset', 'set'] as const)

/** Lists the similarity bands used in `tests/fixtures/matrices/search.md`. */
export const MEMORY_SEARCH_SIMILARITIES = Object.freeze(['zero', 'below', 'above'] as const)

/** Lists the ordered state catalog used in `tests/fixtures/matrices/claims.md`. */
export const MEMORY_CLAIM_STATES = Object.freeze([
	'absent',
	'held',
	'contested',
	'superseded',
	'retracted',
] as const)

/** Lists the event catalog used in `tests/fixtures/matrices/claims.md`. */
export const MEMORY_CLAIM_EVENTS = Object.freeze([
	'addSame',
	'addDifferent',
	'supersede',
	'retract',
	'forget',
] as const)

/** Lists the ordered state catalog used in `tests/fixtures/matrices/edges.md`. */
export const MEMORY_EDGE_STATES = Object.freeze(['absent', 'held', 'retracted'] as const)

/** Lists the event catalog used in `tests/fixtures/matrices/edges.md`. */
export const MEMORY_EDGE_EVENTS = Object.freeze(['add', 'retract', 'forget'] as const)

/** Lists the artifact operation catalog used in `tests/fixtures/matrices/artifacts.md`. */
export const MEMORY_ARTIFACT_OPS = Object.freeze(['add', 'artifact', 'lineage', 'remove'] as const)

/** Lists the existing-state catalog used in `tests/fixtures/matrices/artifacts.md`. */
export const MEMORY_ARTIFACT_EXISTING = Object.freeze(['absent', 'identical', 'different'] as const)

/** Lists the parent-state catalog used in `tests/fixtures/matrices/artifacts.md`. */
export const MEMORY_ARTIFACT_PARENTS = Object.freeze(['absent', 'valid', 'missing'] as const)

/** Lists the subject-bucket catalog used in `tests/fixtures/matrices/recall.md`. */
export const MEMORY_RECALL_SUBJECTS = Object.freeze(['empty', 'single', 'multiple'] as const)

/** Lists the bound-validity catalog used in `tests/fixtures/matrices/recall.md`. */
export const MEMORY_RECALL_LIMITS = Object.freeze(['default', 'capped', 'invalid'] as const)

/** Lists the overflow-state catalog used in `tests/fixtures/matrices/recall.md`. */
export const MEMORY_RECALL_OVERFLOWS = Object.freeze(['within', 'exceeded'] as const)

/** Lists the lifecycle catalog used in `tests/fixtures/matrices/snapshot.md`. */
export const MEMORY_SNAPSHOT_LIFECYCLES = Object.freeze(['ready', 'destroyed'] as const)

/** Lists the snapshot-payload catalog used in `tests/fixtures/matrices/snapshot.md`. */
export const MEMORY_SNAPSHOT_PAYLOADS = Object.freeze(['valid', 'invalid', 'absent'] as const)

/** Lists the abort-signal catalog used in `tests/fixtures/matrices/snapshot.md`. */
export const MEMORY_SNAPSHOT_SIGNALS = Object.freeze(['live', 'aborted'] as const)

/** Lists the state catalog used in `tests/fixtures/matrices/concurrency.md`. */
export const MEMORY_CONCURRENCY_STATES = Object.freeze([
	'pendingSnapshot',
	'idle',
	'destroyed',
] as const)

/** Lists the event catalog used in `tests/fixtures/matrices/concurrency.md`. */
export const MEMORY_CONCURRENCY_EVENTS = Object.freeze([
	'hydrateRead',
	'commitWrite',
	'abortWrite',
	'reentrantAdd',
	'restoreSnapshot',
	'clearAll',
	'destroy',
] as const)

/** Lists the refusal-reason catalog used in `tests/fixtures/matrices/contraction.md`. */
export const MEMORY_CONTRACTION_REFUSALS = Object.freeze([
	'conflict',
	'correction',
	'negation',
	'tie',
	'dimension',
	'part',
	'unanchored',
	'absent',
] as const)

/** Lists the prior claim-status catalog used in `tests/fixtures/matrices/contraction.md`. */
export const MEMORY_CONTRACTION_CLAIMS = Object.freeze(['held', 'retired'] as const)

/** Names a state in `tests/fixtures/matrices/concurrency.md`. */
export type MemoryConcurrencyState = (typeof MEMORY_CONCURRENCY_STATES)[number]

/** Names an event in `tests/fixtures/matrices/concurrency.md`. */
export type MemoryConcurrencyEvent = (typeof MEMORY_CONCURRENCY_EVENTS)[number]

/** Holds the live fixture driven by concurrency `StateScenario` transitions. */
export interface MemoryConcurrencyContext {
	readonly memory: MemoryInterface
	readonly seedSnapshot: MemorySnapshot
	readonly restoreSnapshot: MemorySnapshot
}

function assertMemoryCondition(condition: boolean, message: string): void {
	if (!condition) throw new Error(message)
}

/** Captures a synchronous throw or rejected promise and asserts it is a `MemoryError` carrying `code`. */
export async function expectMemoryErrorCode(
	operation: () => unknown | Promise<unknown>,
	code: MemoryErrorCode,
): Promise<MemoryError> {
	try {
		await operation()
	} catch (error) {
		if (!isMemoryError(error)) {
			throw new Error(`Expected MemoryError(${code}), got ${String(error)}`, { cause: error })
		}
		if (error.code !== code) {
			throw new Error(`Expected MemoryError(${code}), got MemoryError(${error.code})`, {
				cause: error,
			})
		}
		return error
	}
	throw new Error(`Expected MemoryError(${code}), but operation succeeded`)
}

/** Creates an adversarial Proxy whose property traps throw for total guard testing. */
export function createMemoryThrowingProxy(): unknown {
	return new Proxy(
		{},
		{
			get() {
				throw new Error('hostile getter trap')
			},
			has() {
				throw new Error('hostile has trap')
			},
			ownKeys() {
				throw new Error('hostile ownKeys trap')
			},
			getOwnPropertyDescriptor() {
				throw new Error('hostile descriptor trap')
			},
		},
	)
}

/** Builds a rich valid 7-table `MemorySnapshot` covering held, superseded, retracted, parented, and linked records. */
export function createMemoryDeepSnapshotFixture(): MemorySnapshot {
	return {
		artifacts: [
			{
				id: '["recipe","auto",1]',
				category: 'recipe',
				name: 'auto',
				version: 1,
				hash: '0001000200030004',
				payload: { version: 1, rules: ['base'] },
				time: 100,
			},
			{
				id: '["recipe","auto",2]',
				category: 'recipe',
				name: 'auto',
				version: 2,
				hash: '0005000600070008',
				parent: '["recipe","auto",1]',
				payload: { version: 2, rules: ['base', 'extra'] },
				time: 101,
			},
		],
		claims: [
			{
				id: 'claim-1',
				subject: 'alice',
				field: 'age',
				value: 29,
				confidence: 0.8,
				status: 'superseded',
				retired: 102,
				time: 100,
			},
			{
				id: 'claim-2',
				subject: 'alice',
				field: 'age',
				value: 30,
				confidence: 0.95,
				status: 'held',
				predecessor: 'claim-1',
				time: 102,
			},
			{
				id: 'claim-3',
				subject: 'alice',
				field: ['address', 'city'],
				value: 'Boston',
				confidence: 1,
				status: 'retracted',
				retired: 103,
				time: 101,
			},
		],
		edges: [
			{
				id: '["alice","knows","bob"]',
				source: 'alice',
				label: 'knows',
				target: 'bob',
				confidence: 0.9,
				status: 'held',
				time: 100,
			},
			{
				id: '["bob","manages","carol"]',
				source: 'bob',
				label: 'manages',
				target: 'carol',
				confidence: 1,
				status: 'retracted',
				retired: 104,
				time: 101,
			},
		],
		episodes: [
			{
				id: 'ep-1',
				session: 'sess-1',
				category: 'intake',
				payload: { turn: 1 },
				time: 100,
			},
		],
		supports: [{ claim: 'claim-2', episode: 'ep-1' }],
		grounds: [{ edge: '["alice","knows","bob"]', episode: 'ep-1' }],
		watermarks: [{ category: 'recipe', name: 'auto', version: 2 }],
	}
}

/** Builds a snapshot holding four episodes at times 10, 20, 20, and 30 for time-window and ordering proofs. */
export function createMemoryEpisodeWindowSnapshot(): MemorySnapshot {
	return {
		artifacts: [],
		claims: [],
		edges: [],
		episodes: [
			{ id: 'a', session: 's1', category: 'turn', payload: {}, time: 10 },
			{ id: 'b', session: 's1', category: 'turn', payload: {}, time: 20 },
			{ id: 'c', session: 's1', category: 'turn', payload: {}, time: 20 },
			{ id: 'd', session: 's1', category: 'turn', payload: {}, time: 30 },
		],
		supports: [],
		grounds: [],
		watermarks: [],
	}
}

/** Lists the ids `memory.episodes.episodes` returns for `query`, in returned order. */
export async function listMemoryEpisodeIds(
	memory: MemoryInterface,
	query?: MemoryEpisodeQuery,
): Promise<readonly string[]> {
	return (await memory.episodes.episodes(query)).map((entry) => entry.id)
}

/** Verifies iteratively that an object and every reachable nested object or array is frozen. */
export function assertMemoryDeeplyFrozen(value: unknown): boolean {
	const stack: unknown[] = [value]
	const visited = new Set<object>()
	while (stack.length > 0) {
		const item = stack.pop()
		if (!isObject(item) || visited.has(item)) continue
		visited.add(item)
		assertMemoryCondition(Object.isFrozen(item), 'Expected value to be deeply frozen')
		for (const child of Object.values(item)) stack.push(child)
	}
	return true
}

/** Counts actual data storage calls in a `StorageRecorder` trace (excluding synchronous `plan` inspections). */
export function countMemoryDataCalls(calls: readonly StorageCall[]): number {
	return calls.filter((call) => call.member !== 'plan').length
}

/** Populates `subjectCount * claimsPerSubject` held claims plus incident edges for latency and storage proofs. */
export async function seedMemoryBenchmarkFixture(
	memory: MemoryInterface,
	subjectCount: number,
	claimsPerSubject: number,
): Promise<readonly string[]> {
	const subjects: string[] = []
	const claims: MemoryClaim[] = []
	const edges: MemoryEdge[] = []
	for (let s = 0; s < subjectCount; s += 1) {
		const subject = `subject-${String(s).padStart(2, '0')}`
		subjects.push(subject)
		for (let f = 0; f < claimsPerSubject; f += 1) {
			claims.push({
				id: `c-${s}-${f}`,
				subject,
				field: ['metrics', `f-${f}`],
				value: { score: f + s },
				confidence: 1,
				status: 'held',
				time: s * claimsPerSubject + f + 1,
			})
		}
		edges.push({
			id: JSON.stringify([subject, 'related', `target-${s}`]),
			source: subject,
			label: 'related',
			target: `target-${s}`,
			confidence: 0.9,
			status: 'held',
			time: s + 1,
		})
	}
	await memory.restore({
		artifacts: [],
		claims,
		edges,
		episodes: [],
		supports: [],
		grounds: [],
		watermarks: [],
	})
	return subjects
}

/** Measures the 95th percentile latency in milliseconds of `memory.recall` over warmed runs. */
export async function measureMemoryRecallP95(
	memory: MemoryInterface,
	subjects: readonly string[],
	iterations: number,
	limit = DEFAULT_MEMORY_LIMIT,
): Promise<number> {
	for (let w = 0; w < 3; w += 1) {
		await memory.recall({ subjects, limit })
	}
	const samples: number[] = []
	for (let i = 0; i < iterations; i += 1) {
		const start = performance.now()
		const result = await memory.recall({ subjects, limit })
		const elapsed = performance.now() - start
		assertMemoryCondition(result.claims.length > 0, 'Expected non-empty benchmark recall')
		samples.push(elapsed)
	}
	samples.sort((left, right) => left - right)
	const rank = Math.min(samples.length - 1, Math.ceil(samples.length * 0.95) - 1)
	const p95 = samples[rank]
	if (p95 === undefined) throw new Error('Expected at least one latency measurement')
	return p95
}

function createMemoryFaultDriver(
	base: DriverInterface,
	fault: { armed: boolean; remaining: number },
): DriverInterface {
	return new Proxy(base, {
		get(target, property) {
			const value = Reflect.get(target, property, target)
			if ((property === 'write' || property === 'insert') && isFunction(value)) {
				return async (...args: unknown[]) => {
					if (fault.armed) {
						if (fault.remaining <= 1) {
							fault.armed = false
							throw new Error('Injected mid-transaction storage write fault')
						}
						fault.remaining -= 1
					}
					await Reflect.apply(value, target, args)
				}
			}
			return isFunction(value) ? value.bind(target) : value
		},
	})
}

/** Runs the full end-to-end lifecycle parity contract against any `DriverInterface` (and optional durable reopen). */
export async function runMemoryDriverParityScenario(
	createDriver: () => DriverInterface,
	reopenDriver?: () => DriverInterface,
): Promise<boolean> {
	const memory = createMemory({ driver: createDriver() })
	const ep1 = await memory.episodes.add({
		session: 's1',
		category: 'chat',
		payload: { text: 'Alice is 29' },
	})
	const ep2 = await memory.episodes.add({
		session: 's1',
		category: 'chat',
		payload: { text: 'Alice turned 30' },
	})

	const c1 = await memory.claims.add({
		subject: 'alice',
		field: 'age',
		value: 29,
		confidence: 0.8,
		episode: ep1.id,
	})
	const same = await memory.claims.add({
		subject: 'alice',
		field: 'age',
		value: 29,
		confidence: 0.9,
		episode: ep2.id,
	})
	assertMemoryCondition(same.id === c1.id, 'Expected identical value add to keep claim id')
	assertMemoryCondition(same.confidence === 0.9, 'Expected confidence update on identical claim')
	const claimSources = (await memory.claims.sources(c1.id)).map((entry) => entry.id).sort()
	assertMemoryCondition(
		JSON.stringify(claimSources) === JSON.stringify([ep1.id, ep2.id].sort()),
		'Expected claim sources to link both episodes',
	)
	const repeatClaimSameEp = await memory.claims.add({
		subject: 'alice',
		field: 'age',
		value: 29,
		confidence: 0.75,
		episode: ep1.id,
	})
	assertMemoryCondition(
		repeatClaimSameEp.id === c1.id && repeatClaimSameEp.confidence === 0.75,
		'Expected canonical-equal held claim with existing episode to update confidence',
	)
	const contestedClaim = await memory.claims.add({
		subject: 'alice',
		field: ['age'],
		value: { b: 2, a: 1 },
		confidence: 0.7,
		episode: ep1.id,
	})
	assertMemoryCondition(
		contestedClaim.status === 'contested' && contestedClaim.predecessor === c1.id,
		'Expected differing claim value to enter as contested challenger preserving c1',
	)
	assertMemoryCondition(
		(await memory.claims.claim(c1.id))?.status === 'held',
		'Expected held incumbent c1 to remain held alongside contested challenger',
	)
	const repeatContested = await memory.claims.add({
		subject: 'alice',
		field: 'age',
		value: { a: 1, b: 2 },
		confidence: 0.85,
		episode: ep1.id,
	})
	assertMemoryCondition(
		repeatContested.id === contestedClaim.id && repeatContested.confidence === 0.85,
		'Expected canonical-equal repeat on contested claim to corroborate without duplicating',
	)

	const c2 = await memory.claims.supersede({
		subject: 'alice',
		field: 'age',
		value: 30,
		episode: ep2.id,
	})
	assertMemoryCondition(
		c2.status === 'held' && c2.predecessor === c1.id,
		'Expected c2 status held and predecessor to equal held incumbent c1',
	)
	const priorClaim = await memory.claims.claim(c1.id)
	assertMemoryCondition(
		priorClaim?.status === 'superseded' && typeof priorClaim.retired === 'number',
		'Expected superseded c1 with retired timestamp',
	)
	const priorContested = await memory.claims.claim(contestedClaim.id)
	assertMemoryCondition(
		priorContested?.status === 'superseded' && typeof priorContested.retired === 'number',
		'Expected contested challenger superseded cleanly by c2',
	)

	const cNested = await memory.claims.add({
		subject: 'alice',
		field: ['address', 'city'],
		value: 'Boston',
		episode: ep1.id,
	})
	assertMemoryCondition((await memory.claims.retract(cNested.id)) === true, 'Expected retract true')
	assertMemoryCondition(
		(await memory.claims.retract(cNested.id)) === false,
		'Expected second retract false',
	)
	assertMemoryCondition(
		(await memory.claims.retract(c1.id)) === false,
		'Expected superseded retract false',
	)

	const edge1 = await memory.edges.add({
		source: 'alice',
		label: 'knows',
		target: 'bob',
		confidence: 0.7,
		episode: ep1.id,
	})
	assertMemoryCondition(!Object.hasOwn(edge1, 'retired'), 'Expected created edge without retired')
	const edgeSources = (await memory.edges.sources(edge1.id)).map((entry) => entry.id)
	assertMemoryCondition(
		JSON.stringify(edgeSources) === JSON.stringify([ep1.id]),
		'Expected edge source ep1',
	)
	assertMemoryCondition(
		(await memory.edges.retract(edge1.id)) === true,
		'Expected edge retract true',
	)
	assertMemoryCondition(
		(await memory.edges.retract(edge1.id)) === false,
		'Expected second edge retract false',
	)

	const reactivated = await memory.edges.add({
		source: 'alice',
		label: 'knows',
		target: 'bob',
		confidence: 0.95,
		episode: ep1.id,
	})
	const reactivatedRepeatEp = await memory.edges.add({
		source: 'alice',
		label: 'knows',
		target: 'bob',
		confidence: 0.96,
		episode: ep1.id,
	})
	assertMemoryCondition(
		reactivatedRepeatEp.confidence === 0.96 && !Object.hasOwn(reactivatedRepeatEp, 'retired'),
		'Expected held edge repeat with existing episode to succeed without conflict or retired',
	)
	assertMemoryCondition(reactivated.status === 'held', 'Expected reactivated edge status held')
	assertMemoryCondition(
		!Object.hasOwn(reactivated, 'retired'),
		'Expected reactivated edge without retired',
	)
	const storedEdge = await memory.edges.edge(reactivated.id)
	assertMemoryCondition(
		storedEdge?.status === 'held' && !Object.hasOwn(storedEdge, 'retired'),
		'Expected stored reactivated edge without retired',
	)

	const art1 = await memory.artifacts.add({
		category: 'recipe',
		name: 'quote',
		hash: 'h1',
		payload: { step: 1 },
	})
	const artSame = await memory.artifacts.add({
		category: 'recipe',
		name: 'quote',
		hash: 'h1',
		payload: { step: 1 },
	})
	assertMemoryCondition(artSame.version === 1, 'Expected idempotent artifact version 1')
	const art2 = await memory.artifacts.add({
		category: 'recipe',
		name: 'quote',
		hash: 'h2',
		parent: art1.id,
		payload: { step: 2 },
	})
	assertMemoryCondition(art2.version === 2, 'Expected second artifact version 2')
	const chain = await memory.artifacts.lineage({ category: 'recipe', name: 'quote' })
	assertMemoryCondition(
		JSON.stringify(chain.map((entry) => entry.version)) === '[2,1]',
		'Expected artifact lineage [2, 1]',
	)

	const recall = await memory.recall({ subjects: ['alice', 'alice'] })
	assertMemoryCondition(
		JSON.stringify(recall.subjects) === '["alice"]' &&
			recall.claims[0]?.id === c2.id &&
			recall.contested.length === 0 &&
			recall.partial.length === 0 &&
			recall.edges[0]?.id === reactivated.id,
		'Expected deduplicated recall with held claim, empty contested/partial, and reactivated edge',
	)
	assertMemoryDeeplyFrozen(recall)

	const snap = await memory.snapshot()
	const parsed = parseMemorySnapshot(JSON.stringify(snap))
	assertMemoryCondition(
		parsed !== undefined && isMemorySnapshot(snap),
		'Expected valid snapshot round-trip',
	)

	await memory.forget('alice')
	const afterForget = await memory.recall({ subjects: ['alice'] })
	assertMemoryCondition(
		afterForget.claims.length === 0 && afterForget.edges.length === 0,
		'Expected forget to clear held claims and incident edges from recall',
	)
	assertMemoryCondition(
		(await memory.episodes.episode(ep1.id)) !== undefined,
		'Expected episode preserved',
	)
	assertMemoryCondition(
		(await memory.artifacts.artifact({ category: 'recipe', name: 'quote', version: 2 })) !==
			undefined,
		'Expected artifact preserved',
	)

	if (parsed !== undefined) {
		await memory.restore(parsed)
		const restoredRecall = await memory.recall({ subjects: ['alice'] })
		assertMemoryCondition(
			restoredRecall.claims[0]?.id === c2.id,
			'Expected restore to bring back claims',
		)
	}
	await memory.destroy()

	if (reopenDriver !== undefined) {
		const reopened = createMemory({ driver: reopenDriver() })
		const persistedRecall = await reopened.recall({ subjects: ['alice'] })
		assertMemoryCondition(
			persistedRecall.claims[0]?.id === c2.id && persistedRecall.edges[0]?.id === reactivated.id,
			'Expected persisted claims and edges after driver reopen',
		)
		const persistedEdge = persistedRecall.edges[0]
		assertMemoryCondition(
			persistedEdge !== undefined && !Object.hasOwn(persistedEdge, 'retired'),
			'Expected persisted reactivated edge without retired after reopen',
		)
		const persistedLineage = await reopened.artifacts.lineage({ category: 'recipe', name: 'quote' })
		assertMemoryCondition(persistedLineage.length === 2, 'Expected persisted lineage after reopen')
		await reopened.destroy()
	}
	return true
}

/** Verifies re-entrant emitter listeners can mutate and recall without `CONFLICT` or deadlock. */
export async function runMemoryReentrantEmitterCheck(): Promise<boolean> {
	const events: string[] = []
	const memory = createMemory({
		claims: {
			on: {
				add: (id) => {
					events.push(`add:${id}`)
					if (events.length === 1) {
						void memory.claims.add({ subject: 'alice', field: 'verified', value: true })
					}
				},
			},
		},
	})
	await memory.claims.add({ subject: 'alice', field: 'name', value: 'Alice' })
	const after = await memory.recall({ subjects: ['alice'] })
	assertMemoryCondition(
		JSON.stringify(after.claims.map((entry) => entry.field).sort()) === '["name","verified"]',
		'Expected re-entrant listener claim write to commit',
	)
	assertMemoryCondition(events.length === 2, 'Expected 2 add events across re-entrant write')
	await memory.destroy()
	return true
}

/** Verifies rollback leaves database state untouched and emits zero post-commit events when a transaction throws. */
export async function runMemoryRollbackCheck(): Promise<boolean> {
	const emitted: string[] = []
	const fault = { armed: false, remaining: 0 }
	const memory = createMemory({
		driver: createMemoryFaultDriver(createInMemoryDriver(), fault),
		claims: {
			on: {
				add: (id) => emitted.push(`claim:add:${id}`),
				supersede: (id, pred) => emitted.push(`claim:supersede:${id}:${pred}`),
				retract: (id) => emitted.push(`claim:retract:${id}`),
			},
		},
		edges: {
			on: {
				add: (id) => emitted.push(`edge:add:${id}`),
				retract: (id) => emitted.push(`edge:retract:${id}`),
			},
		},
		artifacts: {
			on: {
				add: (id) => emitted.push(`artifact:add:${id}`),
			},
		},
	})
	await expectMemoryErrorCode(
		() => memory.claims.add({ subject: 'alice', field: 'age', value: 30, episode: 'missing' }),
		'MISSING',
	)
	await expectMemoryErrorCode(
		() =>
			memory.edges.add({
				source: 'alice',
				label: 'knows',
				target: 'bob',
				episode: 'missing',
			}),
		'MISSING',
	)
	await expectMemoryErrorCode(
		() =>
			memory.artifacts.add({
				category: 'recipe',
				name: 'x',
				hash: 'h1',
				parent: 'missing-parent',
				payload: {},
			}),
		'MISSING',
	)
	assertMemoryCondition(emitted.length === 0, 'Expected zero emitted events on pre-write refusals')
	const snap = await memory.snapshot()
	assertMemoryCondition(
		snap.claims.length === 0 && snap.edges.length === 0 && snap.artifacts.length === 0,
		'Expected empty tables after pre-write rollbacks',
	)

	const seedEpisode = await memory.episodes.add({ session: 's1', category: 'turn', payload: {} })
	const seedClaim = await memory.claims.add({ subject: 'alice', field: 'age', value: 29 })
	const seedEdge = await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob' })
	emitted.length = 0

	const outcome = { supersessionFailed: false, forgetFailed: false }

	// Fail mid-transaction on second write during supersession (after updating predecessor, on inserting successor).
	fault.armed = true
	fault.remaining = 2
	try {
		await memory.claims.supersede({
			subject: 'alice',
			field: 'age',
			value: 30,
			episode: seedEpisode.id,
		})
	} catch {
		outcome.supersessionFailed = true
	}
	fault.armed = false
	assertMemoryCondition(
		outcome.supersessionFailed,
		'Expected mid-transaction supersession write fault to reject',
	)
	assertMemoryCondition(
		emitted.length === 0,
		'Expected zero events after mid-transaction supersession rollback',
	)
	const restoredClaim = await memory.claims.claim(seedClaim.id)
	assertMemoryCondition(
		restoredClaim?.status === 'held' &&
			restoredClaim.value === 29 &&
			!Object.hasOwn(restoredClaim, 'retired') &&
			(await memory.claims.claims({ subject: 'alice' })).length === 1,
		'Expected supersession rollback to restore original held claim without inserting successor',
	)

	// Fail mid-transaction on edge update during forget('alice') (after claim retraction write).
	fault.armed = true
	fault.remaining = 2
	try {
		await memory.forget('alice')
	} catch {
		outcome.forgetFailed = true
	}
	fault.armed = false
	assertMemoryCondition(
		outcome.forgetFailed,
		'Expected mid-transaction forget write fault to reject',
	)
	assertMemoryCondition(
		emitted.length === 0,
		'Expected zero events after mid-transaction forget rollback',
	)
	const afterForgetFault = await memory.recall({ subjects: ['alice'] })
	assertMemoryCondition(
		afterForgetFault.claims[0]?.id === seedClaim.id &&
			afterForgetFault.edges[0]?.id === seedEdge.id,
		'Expected forget rollback to preserve both held claim and held edge',
	)

	await memory.destroy()
	return true
}

/** Verifies artifact lineage cycle detection and hard 256-hop overflow limit using pre-seeded and snapshot drivers. */
export async function runMemoryLongLineageCheck(): Promise<boolean> {
	const cyclicDriver = createInMemoryDriver()
	const cyclicDb = createDatabase({
		driver: cyclicDriver,
		tables: MEMORY_TABLES,
		indexes: MEMORY_INDEXES,
	})
	await cyclicDb.table('artifacts').add([
		{
			id: '["doc","cycle",1]',
			category: 'doc',
			name: 'cycle',
			version: 1,
			hash: 'h1',
			parent: '["doc","cycle",2]',
			payload: {},
			time: 1,
		},
		{
			id: '["doc","cycle",2]',
			category: 'doc',
			name: 'cycle',
			version: 2,
			hash: 'h2',
			parent: '["doc","cycle",1]',
			payload: {},
			time: 2,
		},
	])
	await cyclicDb.close()
	const cyclicMemory = createMemory({ driver: cyclicDriver })
	const cycle = await cyclicMemory.artifacts.lineage({ category: 'doc', name: 'cycle', version: 2 })
	assertMemoryCondition(
		JSON.stringify(cycle.map((entry) => entry.version)) === '[2,1]',
		'Expected cyclic lineage walk to stop after visiting each node once',
	)
	await cyclicMemory.destroy()

	const deepArtifacts = Array.from({ length: 258 }, (_, index) => {
		const version = index + 1
		return {
			id: JSON.stringify(['doc', 'deep', version]),
			category: 'doc',
			name: 'deep',
			version,
			hash: `h${version}`,
			...pickDefined({
				parent: version > 1 ? JSON.stringify(['doc', 'deep', version - 1]) : undefined,
			}),
			payload: { version },
			time: version,
		}
	})
	const overflowMemory = createMemory({
		snapshot: {
			artifacts: deepArtifacts,
			claims: [],
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
			watermarks: [{ category: 'doc', name: 'deep', version: 258 }],
		},
	})
	await expectMemoryErrorCode(
		() => overflowMemory.artifacts.lineage({ category: 'doc', name: 'deep', version: 258 }),
		'LIMIT',
	)
	await overflowMemory.destroy()
	return true
}

/** Drives `@orkestrel/interpret` `collectContestedFields` with a refusal reason and pairs it with `memory.claims.retract`. */
export function runMemoryInterpretCollectCheck(
	reason: (typeof CONTESTED_REFUSAL_REASONS)[number] | 'unanchored',
	field: FieldPath,
): readonly FieldPath[] {
	return collectContestedFields({
		refusals: {
			items: [{ text: 'contested', start: 0, end: 9, reason, field }],
			omitted: 0,
		},
	})
}

async function driveSingleClaimEvent(
	memory: MemoryInterface,
	from: (typeof MEMORY_CLAIM_STATES)[number],
	event: (typeof MEMORY_CLAIM_EVENTS)[number],
	initialId: string | undefined,
	priorRetired: number | undefined,
	episodeId: string,
): Promise<{ readonly to: string; readonly outcome: string }> {
	if (from === 'held' && initialId !== undefined) {
		if (event === 'addSame') {
			await memory.claims.add({ subject: 'alice', field: 'age', value: 29 })
			return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'noop' }
		}
		if (event === 'addDifferent') {
			const created = await memory.claims.add({ subject: 'alice', field: 'age', value: 30 })
			assertMemoryCondition(
				(await memory.claims.claim(initialId))?.status === 'held',
				'Expected held incumbent to remain held when differing value enters',
			)
			return { to: created.status, outcome: 'contested' }
		}
		if (event === 'supersede') {
			await memory.claims.supersede({
				subject: 'alice',
				field: 'age',
				value: 32,
				episode: episodeId,
			})
			return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'replaced' }
		}
		if (event === 'retract') {
			await memory.claims.retract(initialId)
			return {
				to: (await memory.claims.claim(initialId))?.status ?? 'absent',
				outcome: 'retracted',
			}
		}
		await memory.forget('alice')
		return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'retracted' }
	}
	if (from === 'contested' && initialId !== undefined) {
		if (event === 'addSame') {
			await memory.claims.add({ subject: 'alice', field: 'age', value: 30 })
			return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'noop' }
		}
		if (event === 'addDifferent') {
			const created = await memory.claims.add({ subject: 'alice', field: 'age', value: 31 })
			assertMemoryCondition(
				(await memory.claims.claim(initialId))?.status === 'contested',
				'Expected contested claim to stay contested when another challenger enters',
			)
			return { to: created.status, outcome: 'contested' }
		}
		if (event === 'supersede') {
			await memory.claims.supersede({
				subject: 'alice',
				field: 'age',
				value: 32,
				episode: episodeId,
			})
			return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'replaced' }
		}
		if (event === 'retract') {
			await memory.claims.retract(initialId)
			return {
				to: (await memory.claims.claim(initialId))?.status ?? 'absent',
				outcome: 'retracted',
			}
		}
		await memory.forget('alice')
		return { to: (await memory.claims.claim(initialId))?.status ?? 'absent', outcome: 'retracted' }
	}
	if (from === 'absent') {
		if (event === 'addSame' || event === 'addDifferent') {
			const created = await memory.claims.add({ subject: 'alice', field: 'age', value: 29 })
			return { to: created.status, outcome: 'created' }
		}
		if (event === 'supersede') {
			await expectMemoryErrorCode(
				() =>
					memory.claims.supersede({
						subject: 'alice',
						field: 'age',
						value: 32,
						episode: episodeId,
					}),
				'MISSING',
			)
			return { to: 'absent', outcome: 'refused' }
		}
		if (event === 'retract') {
			await memory.claims.retract('missing-id')
			return { to: 'absent', outcome: 'noop' }
		}
		await memory.forget('alice')
		return { to: 'absent', outcome: 'noop' }
	}
	if (initialId === undefined) return { to: from, outcome: 'noop' }
	if (event === 'addSame' || event === 'addDifferent') {
		const created = await memory.claims.add({
			subject: 'alice',
			field: 'age',
			value: event === 'addSame' ? 29 : 31,
		})
		const stored = await memory.claims.claim(initialId)
		const createdNew = created.id !== initialId && created.status === 'held'
		assertMemoryCondition(
			stored !== undefined && stored.value === 29 && stored.retired === priorRetired,
			'Expected terminal claim history record to remain untouched on new claim add',
		)
		return { to: stored?.status ?? 'absent', outcome: createdNew ? 'created' : 'noop' }
	}
	if (event === 'supersede') {
		await expectMemoryErrorCode(
			() =>
				memory.claims.supersede({ subject: 'alice', field: 'age', value: 32, episode: episodeId }),
			'MISSING',
		)
		const stored = await memory.claims.claim(initialId)
		return { to: stored?.status ?? 'absent', outcome: 'refused' }
	}
	if (event === 'retract') {
		const changed = await memory.claims.retract(initialId)
		const stored = await memory.claims.claim(initialId)
		return {
			to: stored?.status ?? 'absent',
			outcome: changed || stored?.retired !== priorRetired ? 'retracted' : 'noop',
		}
	}
	await memory.forget('alice')
	const stored = await memory.claims.claim(initialId)
	return {
		to: stored?.status ?? 'absent',
		outcome: stored?.status !== from || stored.retired !== priorRetired ? 'retracted' : 'noop',
	}
}

async function setupClaimMatrixState(
	memory: MemoryInterface,
	from: (typeof MEMORY_CLAIM_STATES)[number],
	episodeId: string,
): Promise<string | undefined> {
	if (from === 'absent') return undefined
	const held = await memory.claims.add({ subject: 'alice', field: 'age', value: 29 })
	if (from === 'contested') {
		const challenger = await memory.claims.add({ subject: 'alice', field: 'age', value: 30 })
		return challenger.id
	}
	if (from === 'superseded') {
		const successor = await memory.claims.supersede({
			subject: 'alice',
			field: 'age',
			value: 30,
			episode: episodeId,
		})
		await memory.claims.retract(successor.id)
		return held.id
	}
	if (from === 'retracted') {
		await memory.claims.retract(held.id)
	}
	return held.id
}

/** Evaluates every `(from, event)` case in `claims.md` against real `MemoryClaimManager` and `Memory.forget`. */
export async function buildMemoryClaimsMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const from of MEMORY_CLAIM_STATES) {
		for (const event of MEMORY_CLAIM_EVENTS) {
			const events: string[] = []
			const memory = createMemory({
				claims: {
					on: {
						add: (id) => events.push(`add:${id}`),
						corroborate: (id) => events.push(`corroborate:${id}`),
						contest: (id, inc) => events.push(`contest:${id}:${inc}`),
						supersede: (id, pred) => events.push(`supersede:${id}:${pred}`),
						retract: (id) => events.push(`retract:${id}`),
					},
				},
			})
			try {
				const ep = await memory.episodes.add({ session: 's1', category: 'matrix', payload: {} })
				const initialId = await setupClaimMatrixState(memory, from, ep.id)
				const priorRetired =
					initialId === undefined ? undefined : (await memory.claims.claim(initialId))?.retired
				events.length = 0

				const observedState = await driveSingleClaimEvent(
					memory,
					from,
					event,
					initialId,
					priorRetired,
					ep.id,
				)
				const observedEmitted = events.some((entry) => entry.startsWith('supersede:'))
					? 'addSupersede'
					: events.some((entry) => entry.startsWith('contest:'))
						? 'addContest'
						: events.some((entry) => entry.startsWith('add:'))
							? 'add'
							: events.some((entry) => entry.startsWith('retract:'))
								? 'retract'
								: 'absent'
				cases.push({
					label: `${from} -> ${event}`,
					subject: { from, event },
					observed: {
						to: observedState.to,
						outcome: observedState.outcome,
						emitted: observedEmitted,
					},
				})
			} finally {
				await memory.destroy()
			}
		}
	}
	return cases
}

async function driveSingleEdgeEvent(
	memory: MemoryInterface,
	from: (typeof MEMORY_EDGE_STATES)[number],
	event: (typeof MEMORY_EDGE_EVENTS)[number],
	edgeId: string,
): Promise<{ readonly to: string; readonly outcome: string }> {
	if (event === 'add') {
		const row = await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob' })
		const stored = await memory.edges.edge(edgeId)
		const staleRetired =
			Object.hasOwn(row, 'retired') || (stored !== undefined && Object.hasOwn(stored, 'retired'))
		const outcome = staleRetired
			? 'staleRetired'
			: from === 'absent'
				? stored !== undefined
					? 'created'
					: 'noop'
				: from === 'retracted'
					? stored?.status === 'held'
						? 'reactivated'
						: 'noop'
					: 'noop'
		return { to: stored?.status ?? row.status, outcome }
	}
	if (event === 'retract') {
		const retracted = await memory.edges.retract(edgeId)
		const stored = await memory.edges.edge(edgeId)
		return { to: stored?.status ?? 'absent', outcome: retracted ? 'retracted' : 'noop' }
	}
	const hadHeld = (await memory.edges.edge(edgeId))?.status === 'held'
	await memory.forget('alice')
	const stored = await memory.edges.edge(edgeId)
	return {
		to: stored?.status ?? 'absent',
		outcome: hadHeld && stored?.status === 'retracted' ? 'retracted' : 'noop',
	}
}

/** Evaluates every `(from, event)` case in `edges.md` against real `MemoryEdgeManager` and `Memory.forget`. */
export async function buildMemoryEdgesMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const from of MEMORY_EDGE_STATES) {
		for (const event of MEMORY_EDGE_EVENTS) {
			const events: string[] = []
			const memory = createMemory({
				edges: {
					on: {
						add: (id) => events.push(`add:${id}`),
						retract: (id) => events.push(`retract:${id}`),
					},
				},
			})
			try {
				const edgeId = JSON.stringify(['alice', 'knows', 'bob'])
				if (from === 'held' || from === 'retracted') {
					await memory.edges.add({ source: 'alice', label: 'knows', target: 'bob' })
				}
				if (from === 'retracted') {
					await memory.edges.retract(edgeId)
				}
				events.length = 0

				const observed = await driveSingleEdgeEvent(memory, from, event, edgeId)
				const emitted = events.some((entry) => entry.startsWith('add:'))
					? 'add'
					: events.some((entry) => entry.startsWith('retract:'))
						? 'retract'
						: 'absent'
				cases.push({
					label: `${from} -> ${event}`,
					subject: { from, event },
					observed: { to: observed.to, outcome: observed.outcome, emitted },
				})
			} finally {
				await memory.destroy()
			}
		}
	}
	return cases
}

async function driveArtifactMatrixOperation(
	memory: MemoryInterface,
	op: (typeof MEMORY_ARTIFACT_OPS)[number],
	existing: (typeof MEMORY_ARTIFACT_EXISTING)[number],
	parent: (typeof MEMORY_ARTIFACT_PARENTS)[number],
	v1Id: string | undefined,
): Promise<{ readonly outcome: string; readonly code: string }> {
	if (op === 'add') {
		const parentId = parent === 'absent' ? undefined : parent === 'valid' ? v1Id : 'missing-parent'
		try {
			const next = await memory.artifacts.add({
				category: 'recipe',
				name: 'auto',
				hash: existing === 'identical' ? 'h1' : 'h2',
				...pickDefined({ parent: parentId }),
				payload: existing === 'identical' ? { v: 1 } : { v: 2 },
			})
			if (existing !== 'absent' && next.version === 1) {
				return { outcome: 'idempotent', code: 'absent' }
			}
			return { outcome: 'created', code: 'absent' }
		} catch (error) {
			return { outcome: 'refused', code: isMemoryError(error) ? error.code : 'UNKNOWN' }
		}
	}
	if (op === 'artifact') {
		const found = await memory.artifacts.artifact({ category: 'recipe', name: 'auto' })
		return { outcome: found === undefined ? 'noop' : 'found', code: 'absent' }
	}
	if (op === 'lineage') {
		const chain = await memory.artifacts.lineage({ category: 'recipe', name: 'auto' })
		return { outcome: chain.length === 0 ? 'noop' : 'found', code: 'absent' }
	}
	const removed = await memory.artifacts.remove({ category: 'recipe', name: 'auto' })
	return { outcome: removed ? 'removed' : 'noop', code: 'absent' }
}

/** Evaluates `artifacts.md` cases against real `MemoryArtifactManager`. */
export async function buildMemoryArtifactsMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const op of MEMORY_ARTIFACT_OPS) {
		for (const existing of MEMORY_ARTIFACT_EXISTING) {
			for (const parent of MEMORY_ARTIFACT_PARENTS) {
				if (op === 'add' && existing === 'absent' && parent === 'valid') continue
				if (op !== 'add' && (parent !== 'absent' || existing === 'different')) continue
				const emitted: string[] = []
				const memory = createMemory({
					artifacts: {
						on: {
							add: () => emitted.push('add'),
							remove: () => emitted.push('remove'),
						},
					},
				})
				try {
					const v1 =
						existing === 'absent'
							? undefined
							: await memory.artifacts.add({
									category: 'recipe',
									name: 'auto',
									hash: 'h1',
									payload: { v: 1 },
								})
					emitted.length = 0
					const observed = await driveArtifactMatrixOperation(memory, op, existing, parent, v1?.id)
					cases.push({
						label: `${op}/${existing}/${parent}`,
						subject: { op, existing, parent },
						observed: {
							outcome: observed.outcome,
							code: observed.code,
							emitted: emitted[0] ?? 'absent',
						},
					})
				} finally {
					await memory.destroy()
				}
			}
		}
	}
	return cases
}

async function measureRecallOutcome(
	memory: MemoryInterface,
	subjectList: readonly string[],
	limit: number | undefined,
): Promise<
	| { readonly ok: true; readonly truncated: boolean; readonly empty: boolean }
	| { readonly ok: false; readonly code: string }
> {
	try {
		const result = await memory.recall({
			subjects: subjectList,
			...pickDefined({ limit }),
		})
		return { ok: true, truncated: result.truncated, empty: subjectList.length === 0 }
	} catch (error) {
		return { ok: false, code: isMemoryError(error) ? error.code : 'UNKNOWN' }
	}
}

/** Evaluates `recall.md` cases against real `Memory.recall` + `StorageRecorder`. */
export async function buildMemoryRecallMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const subjects of MEMORY_RECALL_SUBJECTS) {
		for (const bound of MEMORY_RECALL_LIMITS) {
			for (const overflow of MEMORY_RECALL_OVERFLOWS) {
				if (bound === 'invalid' && overflow === 'exceeded') continue
				if (subjects === 'empty' && overflow === 'exceeded') continue
				const recorder = new StorageRecorder(createInMemoryDriver())
				const memory = createMemory({ driver: recorder.driver })
				try {
					if (subjects !== 'empty') {
						const count = overflow === 'exceeded' ? (bound === 'default' ? 51 : 5) : 2
						for (let i = 0; i < count; i += 1) {
							await memory.claims.add({ subject: 'alice', field: `f${i}`, value: i })
						}
						if (subjects === 'multiple') {
							await memory.claims.add({ subject: 'bob', field: 'f0', value: 0 })
						}
					}
					const subjectList =
						subjects === 'empty' ? [] : subjects === 'single' ? ['alice'] : ['alice', 'bob']
					const limit = bound === 'default' ? undefined : bound === 'capped' ? 4 : 0
					const measured = await recorder.measure(() =>
						measureRecallOutcome(memory, subjectList, limit),
					)
					const dataCalls = countMemoryDataCalls(measured.calls)
					const maxReads = subjectList.length * 4
					const reads =
						dataCalls === 0
							? measured.value.ok
								? 'zero'
								: 'blocked'
							: dataCalls <= maxReads
								? 'bounded'
								: 'unbounded'
					const code = measured.value.ok ? 'absent' : measured.value.code
					const outcome = !measured.value.ok
						? 'refused'
						: measured.value.truncated
							? 'truncated'
							: measured.value.empty
								? 'empty'
								: 'returned'
					cases.push({
						label: `${subjects}/${bound}/${overflow}`,
						subject: { subjects, bound, overflow },
						observed: { outcome, code, reads },
					})
				} finally {
					await memory.destroy()
				}
			}
		}
	}
	return cases
}

async function driveSnapshotAction(
	memory: MemoryInterface,
	validSnapshot: MemorySnapshot,
	payload: (typeof MEMORY_SNAPSHOT_PAYLOADS)[number],
	signal: AbortSignal,
): Promise<{ readonly outcome: string; readonly code: string }> {
	try {
		if (payload === 'absent') {
			await memory.clear({ signal })
		} else if (payload === 'valid') {
			await memory.restore(validSnapshot, { signal })
		} else {
			await Reflect.apply(memory.restore, memory, [{ bad: true }, { signal }])
		}
		return { outcome: 'applied', code: 'absent' }
	} catch (error) {
		return { outcome: 'refused', code: isMemoryError(error) ? error.code : 'UNKNOWN' }
	}
}

/** Evaluates `snapshot.md` cases against real `Memory.restore` and `Memory.clear`. */
export async function buildMemorySnapshotMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	const validSnapshot = createMemoryDeepSnapshotFixture()
	for (const lifecycle of MEMORY_SNAPSHOT_LIFECYCLES) {
		for (const payload of MEMORY_SNAPSHOT_PAYLOADS) {
			for (const signal of MEMORY_SNAPSHOT_SIGNALS) {
				const memory = createMemory()
				if (lifecycle === 'destroyed') await memory.destroy()
				const controller = new AbortController()
				if (signal === 'aborted') controller.abort('stop')
				try {
					const observed = await driveSnapshotAction(
						memory,
						validSnapshot,
						payload,
						controller.signal,
					)
					cases.push({
						label: `${lifecycle}/${payload}/${signal}`,
						subject: { lifecycle, payload, signal },
						observed,
					})
				} finally {
					await memory.destroy()
				}
			}
		}
	}
	return cases
}

async function runConcurrencyTransition(
	context: MemoryConcurrencyContext,
	event: MemoryConcurrencyEvent,
): Promise<{ readonly outcome: string; readonly code: string }> {
	if (event === 'destroy') {
		await context.memory.destroy()
		return { outcome: 'destroyed', code: 'absent' }
	}
	try {
		if (event === 'hydrateRead') {
			await context.memory.recall({ subjects: ['alice'] })
			return { outcome: 'hydrated', code: 'absent' }
		}
		if (event === 'commitWrite') {
			await context.memory.claims.add({ subject: 'alice', field: 'role', value: 'admin' })
			return { outcome: 'committed', code: 'absent' }
		}
		if (event === 'abortWrite') {
			const controller = new AbortController()
			controller.abort('aborted-turn')
			await context.memory.claims.add(
				{ subject: 'alice', field: 'role', value: 'blocked' },
				{ signal: controller.signal },
			)
			return { outcome: 'committed', code: 'absent' }
		}
		if (event === 'reentrantAdd') {
			await context.memory.claims.add({ subject: 'alice', field: 'listener', value: true })
			await context.memory.recall({ subjects: ['alice'] })
			return { outcome: 'committed', code: 'absent' }
		}
		if (event === 'restoreSnapshot') {
			await context.memory.restore(context.restoreSnapshot)
			return { outcome: 'committed', code: 'absent' }
		}
		await context.memory.clear()
		return { outcome: 'emptied', code: 'absent' }
	} catch (error) {
		return { outcome: 'refused', code: isMemoryError(error) ? error.code : 'UNKNOWN' }
	}
}

/** Builds a fresh `MemoryConcurrencyContext` for matrix cases and `StateScenario` transitions. */
export async function createMemoryConcurrencyContext(): Promise<MemoryConcurrencyContext> {
	const seedSnapshot = createMemoryDeepSnapshotFixture()
	const restoreSnapshot: MemorySnapshot = {
		...seedSnapshot,
		claims: [
			{
				id: 'claim-restored',
				subject: 'alice',
				field: 'age',
				value: 31,
				confidence: 1,
				status: 'held',
				time: 200,
			},
		],
		supports: [],
	}
	const listenerSeen = new Set<string>()
	const memory = createMemory({
		snapshot: seedSnapshot,
		claims: {
			on: {
				add: (id) => {
					if (!listenerSeen.has('reentered')) {
						listenerSeen.add('reentered')
						void memory.claims.add({ subject: 'alice', field: `echo-${id}`, value: 1 })
					}
				},
			},
		},
	})
	return { memory, seedSnapshot, restoreSnapshot }
}

async function observeConcurrencyState(
	memory: MemoryInterface,
	from: MemoryConcurrencyState,
	event: MemoryConcurrencyEvent,
): Promise<MemoryConcurrencyState> {
	try {
		const after = await memory.recall({ subjects: ['alice'] })
		if (event === 'restoreSnapshot') {
			return after.claims.length === 1 && after.claims[0]?.id === 'claim-restored'
				? 'idle'
				: 'pendingSnapshot'
		}
		if (event === 'clearAll') {
			return after.claims.length === 0 ? 'idle' : 'pendingSnapshot'
		}
		if (from === 'pendingSnapshot' && event === 'abortWrite') {
			return after.claims[0]?.id === 'claim-2' ? 'pendingSnapshot' : 'idle'
		}
		if (event === 'reentrantAdd') {
			const hasEcho = after.claims.some(
				(entry) => typeof entry.field === 'string' && entry.field.startsWith('echo-'),
			)
			assertMemoryCondition(hasEcho, 'Expected re-entrant listener echo claim in recall')
		}
		return 'idle'
	} catch (error) {
		if (isMemoryError(error) && error.code === 'DESTROYED') return 'destroyed'
		throw error
	}
}

/** Evaluates every `(from, event)` pair in `concurrency.md` against live `Memory` transactions and queues. */
export async function buildMemoryConcurrencyMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const from of MEMORY_CONCURRENCY_STATES) {
		for (const event of MEMORY_CONCURRENCY_EVENTS) {
			const context = await createMemoryConcurrencyContext()
			try {
				if (from === 'idle') {
					await context.memory.recall({ subjects: ['alice'] })
				} else if (from === 'destroyed') {
					await context.memory.destroy()
				}
				const result = await runConcurrencyTransition(context, event)
				const to = await observeConcurrencyState(context.memory, from, event)
				cases.push({
					label: `${from} -> ${event}`,
					subject: { from, event },
					observed: { to, outcome: result.outcome, code: result.code },
				})
			} finally {
				await context.memory.destroy()
			}
		}
	}
	return cases
}

/** Builds typed `StateScenario` flows executing representative lifecycle paths from `concurrency.md`. */
export function buildMemoryConcurrencyScenarios(): ReadonlyArray<
	StateScenario<MemoryConcurrencyState, MemoryConcurrencyEvent, MemoryConcurrencyContext>
> {
	return [
		{
			transition: {
				name: 'concurrency-1',
				from: 'pendingSnapshot',
				event: 'hydrateRead',
				to: 'idle',
			},
			arrange: async () => undefined,
			act: async (context, event) => {
				await runConcurrencyTransition(context, event)
			},
			assert: async (context) => {
				const recall = await context.memory.recall({ subjects: ['alice'] })
				assertMemoryCondition(recall.claims[0]?.id === 'claim-2', 'Expected claim-2 after hydrate')
				await context.memory.destroy()
			},
		},
		{
			transition: {
				name: 'concurrency-3',
				from: 'pendingSnapshot',
				event: 'abortWrite',
				to: 'pendingSnapshot',
			},
			arrange: async () => undefined,
			act: async (context, event) => {
				const outcome = await runConcurrencyTransition(context, event)
				assertMemoryCondition(outcome.code === 'ABORT', 'Expected ABORT on aborted write')
			},
			assert: async (context) => {
				const recall = await context.memory.recall({ subjects: ['alice'] })
				assertMemoryCondition(
					recall.claims[0]?.id === 'claim-2',
					'Expected preserved seed after abort',
				)
				await context.memory.destroy()
			},
		},
		{
			transition: {
				name: 'concurrency-5',
				from: 'pendingSnapshot',
				event: 'restoreSnapshot',
				to: 'idle',
			},
			arrange: async () => undefined,
			act: async (context, event) => {
				await runConcurrencyTransition(context, event)
			},
			assert: async (context) => {
				const recall = await context.memory.recall({ subjects: ['alice'] })
				assertMemoryCondition(
					recall.claims.length === 1 && recall.claims[0]?.id === 'claim-restored',
					'Expected explicit restore to replace unseeded constructor snapshot',
				)
				await context.memory.destroy()
			},
		},
		{
			transition: {
				name: 'concurrency-6',
				from: 'pendingSnapshot',
				event: 'clearAll',
				to: 'idle',
			},
			arrange: async () => undefined,
			act: async (context, event) => {
				await runConcurrencyTransition(context, event)
			},
			assert: async (context) => {
				const recall = await context.memory.recall({ subjects: ['alice'] })
				assertMemoryCondition(
					recall.claims.length === 0,
					'Expected clear to drop pending constructor snapshot cleanly',
				)
				await context.memory.destroy()
			},
		},
		{
			transition: { name: 'concurrency-11', from: 'idle', event: 'reentrantAdd', to: 'idle' },
			arrange: async (context) => {
				await context.memory.recall({ subjects: ['alice'] })
			},
			act: async (context, event) => {
				await runConcurrencyTransition(context, event)
			},
			assert: async (context) => {
				const recall = await context.memory.recall({ subjects: ['alice'] })
				assertMemoryCondition(
					recall.claims.some(
						(entry) => typeof entry.field === 'string' && entry.field.startsWith('echo-'),
					),
					'Expected re-entrant listener echo claim committed',
				)
				await context.memory.destroy()
			},
		},
		{
			transition: { name: 'concurrency-14', from: 'idle', event: 'destroy', to: 'destroyed' },
			arrange: async (context) => {
				await context.memory.recall({ subjects: ['alice'] })
			},
			act: async (context, event) => {
				await runConcurrencyTransition(context, event)
			},
			assert: async (context) => {
				await expectMemoryErrorCode(
					() => context.memory.recall({ subjects: ['alice'] }),
					'DESTROYED',
				)
			},
		},
	]
}

/** Evaluates `contraction.md` by pairing real `@orkestrel/interpret` `collectContestedFields` with `memory.claims.retract`. */
export async function buildMemoryContractionMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const reason of MEMORY_CONTRACTION_REFUSALS) {
		for (const claimState of MEMORY_CONTRACTION_CLAIMS) {
			const emitted: string[] = []
			const memory = createMemory({
				claims: {
					on: {
						retract: (id) => emitted.push(id),
					},
				},
			})
			try {
				const claim = await memory.claims.add({ subject: 'alice', field: 'age', value: 30 })
				if (claimState === 'retired') {
					await memory.claims.retract(claim.id)
				}
				emitted.length = 0

				const contestedFields =
					reason === 'absent'
						? collectContestedFields({})
						: collectContestedFields({
								refusals: {
									items: [{ text: '30', start: 0, end: 2, reason, field: 'age' }],
									omitted: 0,
								},
							})
				for (const field of contestedFields) {
					const matching = await memory.claims.claims({
						subject: 'alice',
						field,
						status: 'held',
					})
					for (const held of matching) {
						await memory.claims.retract(held.id)
					}
				}
				const latest = await memory.claims.claim(claim.id)
				const action =
					claimState === 'held' && latest?.status === 'retracted' ? 'retracted' : 'kept'
				cases.push({
					label: `${reason}/${claimState}`,
					subject: { reason, claim: claimState },
					observed: {
						contested: contestedFields.length > 0 ? 'yes' : 'no',
						action,
						emitted: emitted.length > 0 ? 'retract' : 'absent',
					},
				})
			} finally {
				await memory.destroy()
			}
		}
	}
	return cases
}

class MemoryFailingInsertDriver implements DriverInterface {
	readonly #inner: DriverInterface
	readonly #failTable: string
	readonly #failWhen: () => boolean
	readonly #buildError: () => Error

	constructor(
		inner: DriverInterface,
		failTable: string,
		failWhen: () => boolean,
		buildError: () => Error,
	) {
		this.#inner = inner
		this.#failTable = failTable
		this.#failWhen = failWhen
		this.#buildError = buildError
	}

	open(schema: readonly TableSchema[]): Promise<void> {
		return this.#inner.open(schema)
	}

	close(): Promise<void> {
		return this.#inner.close()
	}

	read(table: string, key: Key): Promise<Row | undefined>
	read(table: string, keys: readonly Key[]): Promise<ReadonlyArray<Row | undefined>>
	read(
		table: string,
		keys: Key | readonly Key[],
	): Promise<Row | undefined> | Promise<ReadonlyArray<Row | undefined>> {
		return isArray(keys) ? this.#inner.read(table, keys) : this.#inner.read(table, keys)
	}

	write(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	write(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	write(
		table: string,
		keys: Key | readonly Key[],
		rows: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		return isArray(keys) && isArray(rows)
			? this.#inner.write(table, keys, rows, options)
			: !isArray(keys) && !isArray(rows)
				? this.#inner.write(table, keys, rows, options)
				: Promise.reject(new Error('Invalid write overload'))
	}

	insert(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	insert(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	insert(
		table: string,
		keys: Key | readonly Key[],
		rows: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		if (table === this.#failTable && this.#failWhen()) return Promise.reject(this.#buildError())
		return isArray(keys) && isArray(rows)
			? this.#inner.insert(table, keys, rows, options)
			: !isArray(keys) && !isArray(rows)
				? this.#inner.insert(table, keys, rows, options)
				: Promise.reject(new Error('Invalid insert overload'))
	}

	delete(table: string, key: Key, options?: OperationOptions): Promise<boolean>
	delete(
		table: string,
		keys: readonly Key[],
		options?: OperationOptions,
	): Promise<readonly boolean[]>
	delete(
		table: string,
		keys: Key | readonly Key[],
		options?: OperationOptions,
	): Promise<boolean> | Promise<readonly boolean[]> {
		return isArray(keys)
			? this.#inner.delete(table, keys, options)
			: this.#inner.delete(table, keys, options)
	}

	keys(table: string): Promise<readonly Key[]> {
		return this.#inner.keys(table)
	}

	scan(table: string): AsyncIterable<Row> {
		return this.#inner.scan(table)
	}

	clear(table: string): Promise<void> {
		return this.#inner.clear(table)
	}
}

/** Wraps an inner driver so inserts on `failTable` reject while `failWhen()` returns true. */
export function createMemoryFailingInsertDriver(
	inner: DriverInterface,
	failTable: string,
	failWhen: () => boolean,
	buildError: () => Error,
): DriverInterface {
	return new MemoryFailingInsertDriver(inner, failTable, failWhen, buildError)
}

/** Hooks fired after matching driver `insert` or `clear` operations resolve. */
export interface MemoryDriverHookOptions {
	readonly insertTable?: string
	readonly onInsert?: () => void
	readonly clearTable?: string
	readonly onClear?: () => void
	readonly when?: () => boolean
}

class MemoryHookedDriver implements DriverInterface {
	readonly #inner: DriverInterface
	readonly #hooks: MemoryDriverHookOptions

	constructor(inner: DriverInterface, hooks: MemoryDriverHookOptions) {
		this.#inner = inner
		this.#hooks = hooks
	}

	open(schema: readonly TableSchema[]): Promise<void> {
		return this.#inner.open(schema)
	}

	close(): Promise<void> {
		return this.#inner.close()
	}

	read(table: string, key: Key): Promise<Row | undefined>
	read(table: string, keys: readonly Key[]): Promise<ReadonlyArray<Row | undefined>>
	read(
		table: string,
		keys: Key | readonly Key[],
	): Promise<Row | undefined> | Promise<ReadonlyArray<Row | undefined>> {
		return isArray(keys) ? this.#inner.read(table, keys) : this.#inner.read(table, keys)
	}

	write(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	write(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	write(
		table: string,
		keys: Key | readonly Key[],
		rows: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		return isArray(keys) && isArray(rows)
			? this.#inner.write(table, keys, rows, options)
			: !isArray(keys) && !isArray(rows)
				? this.#inner.write(table, keys, rows, options)
				: Promise.reject(new Error('Invalid write overload'))
	}

	insert(
		table: string,
		keys: readonly Key[],
		rows: readonly Row[],
		options?: OperationOptions,
	): Promise<void>
	insert(table: string, key: Key, row: Row, options?: OperationOptions): Promise<void>
	insert(
		table: string,
		keys: Key | readonly Key[],
		rows: Row | readonly Row[],
		options?: OperationOptions,
	): Promise<void> {
		const operation =
			isArray(keys) && isArray(rows)
				? this.#inner.insert(table, keys, rows, options)
				: !isArray(keys) && !isArray(rows)
					? this.#inner.insert(table, keys, rows, options)
					: Promise.reject(new Error('Invalid insert overload'))
		return operation.then(() => {
			if (table === this.#hooks.insertTable && (this.#hooks.when?.() ?? true)) {
				this.#hooks.onInsert?.()
			}
		})
	}

	delete(table: string, key: Key, options?: OperationOptions): Promise<boolean>
	delete(
		table: string,
		keys: readonly Key[],
		options?: OperationOptions,
	): Promise<readonly boolean[]>
	delete(
		table: string,
		keys: Key | readonly Key[],
		options?: OperationOptions,
	): Promise<boolean> | Promise<readonly boolean[]> {
		return isArray(keys)
			? this.#inner.delete(table, keys, options)
			: this.#inner.delete(table, keys, options)
	}

	keys(table: string): Promise<readonly Key[]> {
		return this.#inner.keys(table)
	}

	scan(table: string): AsyncIterable<Row> {
		return this.#inner.scan(table)
	}

	clear(table: string): Promise<void> {
		return this.#inner.clear(table).then(() => {
			if (table === this.#hooks.clearTable && (this.#hooks.when?.() ?? true)) {
				this.#hooks.onClear?.()
			}
		})
	}
}

/** Wraps an inner driver so callbacks run deterministically after matching `insert` or `clear` operations. */
export function createMemoryHookedDriver(
	inner: DriverInterface,
	hooks: MemoryDriverHookOptions,
): DriverInterface {
	return new MemoryHookedDriver(inner, hooks)
}

/** Summarizes the A1 500-query / 10,000-claim Tier-0 hybrid search benchmark and bootstrap CI. */
export interface MemorySearchBenchmarkReport {
	readonly claims: number
	readonly queries: number
	readonly exactPct: number
	readonly typoPct: number
	readonly numericPct: number
	readonly fieldedPct: number
	readonly distractorFP: number
	readonly p99Ms: number
	readonly bytesPerClaim: number
	readonly meanDeltaVsBm25: number
	readonly bootstrapCI95: readonly [number, number]
}

function sumBootstrapSample(deltas: readonly number[], prng: { state: number }): number {
	const totals = Array.from({ length: deltas.length }, () => {
		prng.state = (Math.imul(prng.state, 1664525) + 1013904223) >>> 0
		return deltas[prng.state % deltas.length] ?? 0
	})
	return totals.reduce((acc, value) => acc + value, 0) / deltas.length
}

/** Runs the A1 500-query / 10,000-claim Tier-0 hybrid search benchmark with paired bootstrap CI vs BM25F. */
export async function runMemorySearchBenchmark(): Promise<MemorySearchBenchmarkReport> {
	const fields = ['pressure', 'temperature', 'voltage', 'throughput', 'clearance']
	const typos: Readonly<Record<string, string>> = {
		pressure: 'pressre',
		temperature: 'temprature',
		voltage: 'voltge',
		throughput: 'thruput',
		clearance: 'clerance',
	}
	const units: Readonly<Record<string, string>> = {
		pressure: 'kPa',
		temperature: 'C',
		voltage: 'V',
		throughput: 'rps',
		clearance: 'mm',
	}
	const heldStatus: MemoryClaimStatus = 'held'
	const fieldedZones: readonly MemorySearchZone[] = ['subject', 'field']
	const claims = Array.from({ length: 10_000 }, (_, idx) => {
		const asset = Math.floor(idx / 5)
		const fieldIdx = idx % 5
		const field = fields[fieldIdx] ?? 'pressure'
		const unit = units[field] ?? 'u'
		const reading = 100 + ((asset * 37 + fieldIdx * 13) % 900)
		return {
			id: `cl-${idx}`,
			subject: `asset-${String(asset).padStart(4, '0')}`,
			field,
			value: `${reading} ${unit} nominal`,
			confidence: 1,
			status: heldStatus,
			time: idx + 1,
		}
	})
	const memory = createMemory()
	try {
		await memory.restore({
			artifacts: [],
			claims,
			edges: [],
			episodes: [],
			supports: [],
			grounds: [],
			watermarks: [],
		})
		await memory.search({ text: 'asset-0000 pressure', limit: 3 })
		const exactQueries = Array.from({ length: 150 }, (_, i) => {
			const asset = i * 11
			const field = fields[i % 5] ?? 'pressure'
			return {
				group: 'exact',
				text: `asset-${String(asset).padStart(4, '0')} ${field}`,
				expectedId: `cl-${asset * 5 + (i % 5)}`,
				zones: undefined,
			}
		})
		const typoQueries = Array.from({ length: 150 }, (_, i) => {
			const asset = i * 12 + 3
			const field = fields[i % 5] ?? 'pressure'
			return {
				group: 'typo',
				text: `asset-${String(asset).padStart(4, '0')} ${typos[field] ?? field}`,
				expectedId: `cl-${asset * 5 + (i % 5)}`,
				zones: undefined,
			}
		})
		const numericQueries = Array.from({ length: 100 }, (_, i) => {
			const asset = i * 17 + 1
			const fieldIdx = i % 5
			const reading = 100 + ((asset * 37 + fieldIdx * 13) % 900)
			return {
				group: 'numeric',
				text: `asset-${String(asset).padStart(4, '0')} ${reading}`,
				expectedId: `cl-${asset * 5 + fieldIdx}`,
				zones: undefined,
			}
		})
		const fieldedQueries = Array.from({ length: 50 }, (_, i) => {
			const asset = i * 23 + 5
			const field = fields[i % 5] ?? 'pressure'
			return {
				group: 'fielded',
				text: `asset-${String(asset).padStart(4, '0')} ${field}`,
				expectedId: `cl-${asset * 5 + (i % 5)}`,
				zones: fieldedZones,
			}
		})
		const distractorQueries = Array.from({ length: 50 }, (_, i) => ({
			group: 'distractor',
			text: `quasarunmatched${i} zzztoken${i}`,
			expectedId: '',
			zones: undefined,
		}))
		const allQueries = [
			...exactQueries,
			...typoQueries,
			...numericQueries,
			...fieldedQueries,
			...distractorQueries,
		]

		const docFreq = new Map<string, number>()
		const docMaps = claims.map((c) => {
			const subTok = tokenizeSearchText(c.subject)
			const fldTok = tokenizeSearchText(c.field)
			const valTok = tokenizeSearchText(c.value)
			const subMap = new Map<string, number>()
			const fldMap = new Map<string, number>()
			const valMap = new Map<string, number>()
			for (const t of subTok) subMap.set(t, (subMap.get(t) ?? 0) + 1)
			for (const t of fldTok) fldMap.set(t, (fldMap.get(t) ?? 0) + 1)
			for (const t of valTok) valMap.set(t, (valMap.get(t) ?? 0) + 1)
			const unique = new Set([...subMap.keys(), ...fldMap.keys(), ...valMap.keys()])
			for (const t of unique) docFreq.set(t, (docFreq.get(t) ?? 0) + 1)
			return {
				id: c.id,
				subject: c.subject,
				counts: { subject: subMap, field: fldMap, value: valMap },
				lengths: { subject: subTok.length, field: fldTok.length, value: valTok.length },
			}
		})
		const bySubject = new Map<string, number[]>()
		for (let idx = 0; idx < docMaps.length; idx += 1) {
			const dm = docMaps[idx]
			if (dm === undefined) continue
			const list = bySubject.get(dm.subject)
			if (list === undefined) bySubject.set(dm.subject, [idx])
			else list.push(idx)
		}

		const latencies: number[] = []
		const stats = {
			exactHit: 0,
			typoHit: 0,
			numericHit: 0,
			fieldedHit: 0,
			distractorFP: 0,
		}
		const deltas: number[] = []
		for (const q of allQueries) {
			const t0 = performance.now()
			const res = await memory.search(
				q.zones !== undefined
					? { text: q.text, limit: 5, zones: q.zones }
					: { text: q.text, limit: 5 },
			)
			latencies.push(performance.now() - t0)
			const fusedTop = res.matches[0]?.id === q.expectedId ? 1 : 0
			if (q.group === 'exact') stats.exactHit += fusedTop
			if (q.group === 'typo') stats.typoHit += fusedTop
			if (q.group === 'numeric') stats.numericHit += fusedTop
			if (q.group === 'fielded') stats.fieldedHit += fusedTop
			if (q.group === 'distractor' && res.matches.length > 0) stats.distractorFP += 1
			if (q.group !== 'distractor') {
				const qTerms = tokenizeSearchText(q.text)
				const subjectTok = qTerms.find((t) => t === 'asset')
				const assetNum = qTerms[1] ?? ''
				const pool = subjectTok !== undefined ? (bySubject.get(`asset-${assetNum}`) ?? []) : []
				const ranked = pool
					.map((docIdx) => {
						const dm = docMaps[docIdx]
						if (dm === undefined) return { id: '', score: 0 }
						return {
							id: dm.id,
							score: computeBM25FScore({
								terms: qTerms,
								zones: q.zones ?? ['subject', 'field', 'value'],
								counts: dm.counts,
								lengths: dm.lengths,
								averages: { subject: 2, field: 1, value: 3 },
								documents: claims.length,
								frequencies: docFreq,
							}),
						}
					})
					.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
				const bm25Top = ranked[0]?.id === q.expectedId ? 1 : 0
				deltas.push(fusedTop - bm25Top)
			}
		}
		latencies.sort((a, b) => a - b)
		const p99 =
			latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.99) - 1)] ?? 0
		const bytesPerClaim = 256 + 8 + 8
		const meanDelta = deltas.reduce((a, b) => a + b, 0) / deltas.length

		const prng = { state: 1337 }
		const samples = Array.from({ length: 500 }, () => sumBootstrapSample(deltas, prng))
		samples.sort((a, b) => a - b)
		const ciLow = samples[Math.floor(samples.length * 0.025)] ?? 0
		const ciHigh = samples[Math.floor(samples.length * 0.975)] ?? 0
		return {
			claims: claims.length,
			queries: allQueries.length,
			exactPct: (stats.exactHit / 150) * 100,
			typoPct: (stats.typoHit / 150) * 100,
			numericPct: (stats.numericHit / 100) * 100,
			fieldedPct: (stats.fieldedHit / 50) * 100,
			distractorFP: stats.distractorFP,
			p99Ms: Number(p99.toFixed(3)),
			bytesPerClaim,
			meanDeltaVsBm25: Number(meanDelta.toFixed(4)),
			bootstrapCI95: [Number(ciLow.toFixed(4)), Number(ciHigh.toFixed(4))],
		}
	} finally {
		await memory.destroy()
	}
}

/** Encodes a synthetic sorted `OSV1` static vectorizer payload for integration proofs. */
export function buildStaticVectorizerBytes(
	entries: ReadonlyArray<{
		readonly word: string
		readonly weight: number
		readonly vector: readonly number[]
	}>,
	dimension: number,
): Uint8Array {
	const encoder = new TextEncoder()
	const sorted = [...entries].sort((left, right) =>
		left.word < right.word ? -1 : left.word > right.word ? 1 : 0,
	)
	const encodedWords = sorted.map((entry) => encoder.encode(entry.word))
	const lexiconBytes = encodedWords.reduce((acc, chunk) => acc + chunk.byteLength, 0)
	const count = sorted.length
	const offsetsStart = 24
	const weightsStart = offsetsStart + (count + 1) * 4
	const matrixStart = weightsStart + count * 4
	const lexiconStart = Math.floor((matrixStart + count * dimension + 3) / 4) * 4
	const buffer = new ArrayBuffer(lexiconStart + lexiconBytes)
	const view = new DataView(buffer)
	const bytes = new Uint8Array(buffer)
	view.setUint32(0, 0x3156534f, true)
	view.setUint32(4, 1, true)
	view.setUint32(8, count, true)
	view.setUint32(12, dimension, true)
	view.setUint32(16, lexiconBytes, true)
	view.setUint32(20, 0, true)
	const cursor = { offset: 0 }
	view.setUint32(offsetsStart, 0, true)
	for (let i = 0; i < count; i += 1) {
		const wordBytes = encodedWords[i]
		const entry = sorted[i]
		if (wordBytes === undefined || entry === undefined) continue
		bytes.set(wordBytes, lexiconStart + cursor.offset)
		cursor.offset += wordBytes.byteLength
		view.setUint32(offsetsStart + (i + 1) * 4, cursor.offset, true)
		view.setFloat32(weightsStart + i * 4, entry.weight, true)
		for (let d = 0; d < dimension; d += 1) {
			view.setInt8(matrixStart + i * dimension + d, entry.vector[d] ?? 0)
		}
	}
	return bytes
}

function encodeSearchMatrixVector(
	text: string,
	similarity: (typeof MEMORY_SEARCH_SIMILARITIES)[number],
): Int8Array {
	if (similarity === 'zero') return new Int8Array([0, 0, 0, 0])
	const isQuery = text === 'valve' || text === 'zephyr'
	if (similarity === 'below') {
		return isQuery ? new Int8Array([100, 0, 0, 0]) : new Int8Array([50, 100, 0, 0])
	}
	return isQuery ? new Int8Array([100, 0, 0, 0]) : new Int8Array([100, 20, 0, 0])
}

function buildSearchMatrixVectorizer(
	coverageMode: (typeof MEMORY_SEARCH_COVERAGE_MODES)[number],
	similarity: (typeof MEMORY_SEARCH_SIMILARITIES)[number],
): TextVectorizerInterface {
	if (coverageMode === 'absent') {
		return { dimension: 4, encode: (text: string) => encodeSearchMatrixVector(text, similarity) }
	}
	return {
		dimension: 4,
		encode: (text: string) => encodeSearchMatrixVector(text, similarity),
		coverage: (): number => (coverageMode === 'low' ? 0.25 : 1),
	}
}

function encodeSearchMatrixFloatVector(
	text: string,
	similarity: (typeof MEMORY_SEARCH_SIMILARITIES)[number],
): Float32Array {
	if (similarity === 'zero') return new Float32Array([0, 0, 0, 0])
	const isQuery = text === 'valve' || text === 'zephyr'
	if (isQuery) return new Float32Array([1, 0, 0, 0])
	if (similarity === 'below') return new Float32Array([0.4, Math.sqrt(1 - 0.16), 0, 0])
	return new Float32Array([0.5, Math.sqrt(1 - 0.25), 0, 0])
}

function readLowSearchCoverage(): number {
	return 0.25
}

function readHighSearchCoverage(): number {
	return 1
}

function checkSpyTableFailure(
	op: string,
	table: string,
	failTable: string | undefined,
	failOps: ReadonlySet<string>,
	errorFactory: (() => Error) | undefined,
): void {
	if (failTable === table && failOps.has(op)) {
		throw errorFactory?.() ?? new VectorError('injected driver failure', { code: 'DRIVER' })
	}
}

class MemoryTestEmbedder implements EmbedderInterface<string> {
	readonly model: EmbedderInterface<string>['model']
	readonly coverage?: (input: string) => number
	readonly #calls: string[][]
	readonly #options:
		| {
				readonly encode?: (text: string, index: number) => VectorArray
				readonly onEmbed?: (inputs: readonly string[], signal?: AbortSignal) => void | Promise<void>
				readonly failWith?: (inputs: readonly string[]) => Error | undefined
		  }
		| undefined

	constructor(
		calls: string[][],
		options?: {
			readonly provider?: string
			readonly id?: string
			readonly dimension?: number
			readonly revision?: string
			readonly encode?: (text: string, index: number) => VectorArray
			readonly coverage?: (text: string) => number
			readonly onEmbed?: (inputs: readonly string[], signal?: AbortSignal) => void | Promise<void>
			readonly failWith?: (inputs: readonly string[]) => Error | undefined
		},
	) {
		const dimension = options?.dimension ?? 4
		this.model = {
			provider: options?.provider ?? 'test',
			id: options?.id ?? 'test-embedder',
			revision: options?.revision ?? 'r1',
			dimension,
			precision: 'float32',
		}
		if (options?.coverage !== undefined) this.coverage = options.coverage
		this.#calls = calls
		this.#options = options
	}

	async embed(
		inputs: readonly string[],
		embedOptions?: Parameters<EmbedderInterface<string>['embed']>[1],
	): Promise<readonly VectorArray[]> {
		this.#calls.push([...inputs])
		const fault = this.#options?.failWith?.(inputs)
		if (fault !== undefined) throw fault
		if (this.#options?.onEmbed !== undefined) {
			await this.#options.onEmbed(inputs, embedOptions?.signal)
		}
		const dimension = this.model.dimension
		return inputs.map((text, index) => {
			if (this.#options?.encode !== undefined) return this.#options.encode(text, index)
			const out = new Float32Array(dimension)
			out[0] = text.includes('valve') ? 1 : 0.5
			out[1] = text.includes('pressure') ? 1 : 0.2
			return out
		})
	}
}

/** Creates a deterministic test `EmbedderInterface<string>` tracking embed calls and optional coverage. */
export function createMemoryTestEmbedder(options?: {
	readonly provider?: string
	readonly id?: string
	readonly dimension?: number
	readonly revision?: string
	readonly encode?: (text: string, index: number) => VectorArray
	readonly coverage?: (text: string) => number
	readonly onEmbed?: (inputs: readonly string[], signal?: AbortSignal) => void | Promise<void>
	readonly failWith?: (inputs: readonly string[]) => Error | undefined
}): {
	readonly embedder: EmbedderInterface<string>
	readonly calls: string[][]
	readonly embedCount: () => number
} {
	const calls: string[][] = []
	const embedder = new MemoryTestEmbedder(calls, options)
	return {
		embedder,
		calls,
		embedCount: () => calls.reduce((total, batch) => total + batch.length, 0),
	}
}

/** Wraps a `DriverInterface` to record operations per table and optionally inject failures. */
export function createMemoryTableSpyDriver(
	base: DriverInterface,
	options?: {
		readonly failTable?: string
		readonly failOps?: readonly string[]
		readonly errorFactory?: () => Error
	},
): {
	readonly driver: DriverInterface
	readonly ops: Array<{ readonly op: string; readonly table: string }>
} {
	const ops: Array<{ readonly op: string; readonly table: string }> = []
	const failOps = new Set(options?.failOps ?? [])
	const driver = new Proxy(base, {
		get(target, property) {
			const name = String(property)
			if (
				name === 'read' ||
				name === 'write' ||
				name === 'insert' ||
				name === 'delete' ||
				name === 'keys' ||
				name === 'clear' ||
				name === 'scan'
			) {
				const value = Reflect.get(target, property, target)
				if (isFunction(value)) {
					return (table: string, ...rest: unknown[]) => {
						ops.push({ op: name, table })
						checkSpyTableFailure(name, table, options?.failTable, failOps, options?.errorFactory)
						return Reflect.apply(value, target, [table, ...rest])
					}
				}
			}
			if (name === 'batch') {
				const value = Reflect.get(target, property, target)
				if (isFunction(value)) {
					return (
						operations: ReadonlyArray<{ readonly table: string; readonly operation: string }>,
						...rest: unknown[]
					) => {
						for (const entry of operations) {
							ops.push({ op: `batch:${entry.operation}`, table: entry.table })
							checkSpyTableFailure(
								`batch:${entry.operation}`,
								entry.table,
								options?.failTable,
								failOps,
								options?.errorFactory,
							)
						}
						return Reflect.apply(value, target, [operations, ...rest])
					}
				}
			}
			const value = Reflect.get(target, property, target)
			return isFunction(value) ? value.bind(target) : value
		},
	})
	return { driver, ops }
}

/** Throws a `VectorError` with the requested machine-readable code for boundary mapping tests. */
export function buildMemoryVectorErrorFixture(code: VectorErrorCode): VectorError {
	return new VectorError(`vector fault ${code}`, { code, context: { origin: code } })
}

/** Evaluates every active combination in `search.md` against live `Memory.search()`. */
export async function buildMemorySearchMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const lexical of MEMORY_SEARCH_LEXICAL) {
		for (const embedderMode of MEMORY_SEARCH_EMBEDDERS) {
			for (const coverageMode of MEMORY_SEARCH_COVERAGE_MODES) {
				for (const thresholdMode of MEMORY_SEARCH_THRESHOLDS) {
					if (embedderMode === 'unset' && thresholdMode === 'set') continue
					for (const similarity of MEMORY_SEARCH_SIMILARITIES) {
						if (embedderMode === 'unset') {
							const memory = createMemory({
								vectorizer: buildSearchMatrixVectorizer(coverageMode, similarity),
							})
							try {
								await memory.claims.add({
									subject: 'valve-17',
									field: 'pressure',
									value: '420 kPa',
								})
								const queryText = lexical === 'hit' ? 'valve' : 'zephyr'
								const result = await memory.search({ text: queryText })
								const first = result.matches[0]
								const strategy =
									first === undefined
										? 'empty'
										: first.coverage === 0
											? 'semanticOnly'
											: Math.abs(first.score - 1) < 1e-9
												? 'lexicalOnly'
												: 'convexBlend'
								const floorGate =
									lexical === 'miss' && coverageMode === 'high'
										? first === undefined
											? 'blocked'
											: 'passed'
										: 'unapplicable'
								cases.push({
									label: `${lexical}/${embedderMode}/${coverageMode}/${thresholdMode}/${similarity}`,
									subject: {
										lexical,
										embedder: embedderMode,
										coverageMode,
										threshold: thresholdMode,
										similarity,
									},
									observed: { strategy, floorGate },
								})
							} finally {
								await memory.destroy()
							}
							continue
						}
						const fixture = createMemoryTestEmbedder({
							encode: (text) => encodeSearchMatrixFloatVector(text, similarity),
							...(coverageMode === 'absent'
								? {}
								: {
										coverage:
											coverageMode === 'low' ? readLowSearchCoverage : readHighSearchCoverage,
									}),
						})
						const memory = createMemory({
							embedder: fixture.embedder,
							...(thresholdMode === 'set' ? { vector: { threshold: 0.5 } } : {}),
						})
						try {
							await memory.claims.add({ subject: 'valve-17', field: 'pressure', value: '420 kPa' })
							const queryText = lexical === 'hit' ? 'valve' : 'zephyr'
							const result = await memory.search({ text: queryText })
							const first = result.matches[0]
							const strategy =
								first === undefined
									? 'empty'
									: fixture.embedCount() === 0
										? 'lexicalOnly'
										: 'rrfFusion'
							const floorGate =
								lexical === 'miss' && coverageMode !== 'low'
									? first === undefined
										? 'blocked'
										: 'passed'
									: 'unapplicable'
							cases.push({
								label: `${lexical}/${embedderMode}/${coverageMode}/${thresholdMode}/${similarity}`,
								subject: {
									lexical,
									embedder: embedderMode,
									coverageMode,
									threshold: thresholdMode,
									similarity,
								},
								observed: { strategy, floorGate },
							})
						} finally {
							await memory.destroy()
						}
					}
				}
			}
		}
	}
	return cases
}

/** Lists the `hops` catalog used in `tests/fixtures/matrices/memoryRecallHops.md`. */
export const MEMORY_RECALL_HOPS_VALUES = Object.freeze(['invalid', 'zero', 'bounded'] as const)

/** Lists the `graph` catalog used in `tests/fixtures/matrices/memoryRecallHops.md`. */
export const MEMORY_RECALL_HOPS_GRAPHS = Object.freeze(['chain', 'cyclic'] as const)

/** Lists the `edgeStatus` catalog used in `tests/fixtures/matrices/memoryRecallHops.md`. */
export const MEMORY_RECALL_HOPS_EDGE_STATUSES = Object.freeze(['held', 'retracted'] as const)

/** Lists the `budget` catalog used in `tests/fixtures/matrices/memoryRecallHops.md`. */
export const MEMORY_RECALL_HOPS_BUDGETS = Object.freeze(['within', 'capped'] as const)

/** Lists the `signal` catalog used in `tests/fixtures/matrices/memoryRecallHops.md`. */
export const MEMORY_RECALL_HOPS_SIGNALS = Object.freeze(['clear', 'aborted'] as const)

/** Evaluates `memoryRecallHops.md` cases against live `Memory.recall`. */
export async function buildMemoryRecallHopsMatrixCases(): Promise<readonly MatrixCase[]> {
	const cases: MatrixCase[] = []
	for (const hopsMode of MEMORY_RECALL_HOPS_VALUES) {
		for (const graph of MEMORY_RECALL_HOPS_GRAPHS) {
			for (const edgeStatus of MEMORY_RECALL_HOPS_EDGE_STATUSES) {
				for (const budget of MEMORY_RECALL_HOPS_BUDGETS) {
					for (const signalMode of MEMORY_RECALL_HOPS_SIGNALS) {
						if (hopsMode === 'invalid' && signalMode === 'aborted') continue
						if (hopsMode === 'zero' && signalMode === 'aborted') continue
						if (edgeStatus === 'retracted' && budget === 'capped') continue
						const memory = createMemory()
						try {
							const bridge = await memory.edges.add({
								source: 'person:alice',
								label: 'owns',
								target: 'service:billing',
							})
							await memory.edges.add({
								source: 'service:billing',
								label: 'dependsOn',
								target: 'db:ledger',
							})
							if (graph === 'cyclic') {
								await memory.edges.add({
									source: 'db:ledger',
									label: 'calls',
									target: 'service:billing',
								})
							}
							await memory.claims.add({
								subject: 'db:ledger',
								field: 'engine',
								value: 'postgres-16',
							})
							if (edgeStatus === 'retracted') await memory.edges.retract(bridge.id)
							const controller = new AbortController()
							if (signalMode === 'aborted') controller.abort('stop')
							const hops = hopsMode === 'invalid' ? 9 : hopsMode === 'zero' ? 0 : 3
							const limit = budget === 'capped' ? 1 : 20
							const outcomeBox: {
								outcome: string
								remoteClaims: string
								retractedLeaked: string
								truncated: string
								errorCode: string
							} = {
								outcome: 'expanded',
								remoteClaims: 'absent',
								retractedLeaked: 'no',
								truncated: 'no',
								errorCode: 'absent',
							}
							try {
								const result = await memory.recall({
									subjects: ['person:alice'],
									hops,
									limit,
									signal: controller.signal,
								})
								outcomeBox.outcome = hops === 0 ? 'seedOnly' : 'expanded'
								outcomeBox.remoteClaims = result.claims.some(
									(claim) => claim.subject === 'db:ledger',
								)
									? 'present'
									: 'absent'
								outcomeBox.retractedLeaked =
									edgeStatus === 'retracted' && result.subjects.includes('service:billing')
										? 'yes'
										: 'no'
								outcomeBox.truncated = result.truncated ? 'yes' : 'no'
								outcomeBox.errorCode = 'absent'
							} catch (error) {
								const code = isMemoryError(error) ? error.code : 'UNKNOWN'
								outcomeBox.outcome = code === 'ABORT' ? 'aborted' : 'refused'
								outcomeBox.remoteClaims = 'none'
								outcomeBox.retractedLeaked = 'none'
								outcomeBox.truncated = 'none'
								outcomeBox.errorCode = code
							}
							cases.push({
								label: `${hopsMode}/${graph}/${edgeStatus}/${budget}/${signalMode}`,
								subject: {
									hops: hopsMode,
									graph,
									edgeStatus,
									budget,
									signal: signalMode,
								},
								observed: { ...outcomeBox },
							})
						} finally {
							await memory.destroy()
						}
					}
				}
			}
		}
	}
	return cases
}
