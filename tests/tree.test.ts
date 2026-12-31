import type { TLACase } from '@orkestrel/test'
import * as tla from 'tla'
import {
	appendMatrixConflict,
	buildMatrixSubjects,
	dropMatrixRow,
	executeScenarios,
	filterMatrixDistinct,
	filterMatrixRows,
	renderTLAFindings,
	replaceMatrixOutcome,
	replaceMatrixRow,
	replaceMatrixWhy,
	scanMatrix,
	scanMatrixCases,
	scanMatrixIdle,
	scanMatrixSilent,
	scanMatrixSpoken,
	scanMatrixTransitions,
	scanMatrixUnlisted,
} from '@orkestrel/test'
import {
	listMatrices,
	listTLASpecs,
	readMatrices,
	readMatrix,
	readTLASpec,
	scanTLA,
	scanTLACitations,
} from '@orkestrel/test/server'
import { describe, expect, it } from 'vitest'
import {
	buildMemoryArtifactsMatrixCases,
	buildMemoryClaimsMatrixCases,
	buildMemoryConcurrencyMatrixCases,
	buildMemoryConcurrencyScenarios,
	buildMemoryContractionMatrixCases,
	buildMemoryEdgesMatrixCases,
	buildMemoryRecallHopsMatrixCases,
	buildMemoryRecallMatrixCases,
	buildMemorySearchMatrixCases,
	buildMemorySnapshotMatrixCases,
	createMemoryConcurrencyContext,
	MEMORY_ARTIFACT_EXISTING,
	MEMORY_ARTIFACT_OPS,
	MEMORY_ARTIFACT_PARENTS,
	MEMORY_CLAIM_EVENTS,
	MEMORY_CLAIM_STATES,
	MEMORY_CONCURRENCY_EVENTS,
	MEMORY_CONCURRENCY_STATES,
	MEMORY_CONTRACTION_CLAIMS,
	MEMORY_CONTRACTION_REFUSALS,
	MEMORY_EDGE_EVENTS,
	MEMORY_EDGE_STATES,
	MEMORY_RECALL_HOPS_BUDGETS,
	MEMORY_RECALL_HOPS_EDGE_STATUSES,
	MEMORY_RECALL_HOPS_GRAPHS,
	MEMORY_RECALL_HOPS_SIGNALS,
	MEMORY_RECALL_HOPS_VALUES,
	MEMORY_RECALL_LIMITS,
	MEMORY_RECALL_OVERFLOWS,
	MEMORY_RECALL_SUBJECTS,
	MEMORY_SEARCH_COVERAGE_MODES,
	MEMORY_SEARCH_EMBEDDERS,
	MEMORY_SEARCH_LEXICAL,
	MEMORY_SEARCH_SIMILARITIES,
	MEMORY_SEARCH_THRESHOLDS,
	MEMORY_SNAPSHOT_LIFECYCLES,
	MEMORY_SNAPSHOT_PAYLOADS,
	MEMORY_SNAPSHOT_SIGNALS,
} from './setup.js'
import {
	MEMORY_MATRICES_DIRECTORY,
	MEMORY_TLA_CASES,
	MEMORY_TLA_DIRECTORY,
	MEMORY_WORKSPACE_ROOT,
} from './setupServer.js'

describe('memory decision and transition matrices', () => {
	const matrices = readMatrices(MEMORY_MATRICES_DIRECTORY)
	const artifacts = readMatrix(MEMORY_MATRICES_DIRECTORY, 'artifacts')
	const claims = readMatrix(MEMORY_MATRICES_DIRECTORY, 'claims')
	const concurrency = readMatrix(MEMORY_MATRICES_DIRECTORY, 'concurrency')
	const contraction = readMatrix(MEMORY_MATRICES_DIRECTORY, 'contraction')
	const edges = readMatrix(MEMORY_MATRICES_DIRECTORY, 'edges')
	const memoryRecallHops = readMatrix(MEMORY_MATRICES_DIRECTORY, 'memoryRecallHops')
	const recall = readMatrix(MEMORY_MATRICES_DIRECTORY, 'recall')
	const search = readMatrix(MEMORY_MATRICES_DIRECTORY, 'search')
	const snapshot = readMatrix(MEMORY_MATRICES_DIRECTORY, 'snapshot')

	it('discovers all nine declared matrices and verifies zero structural conflicts', () => {
		expect(listMatrices(MEMORY_MATRICES_DIRECTORY)).toEqual([
			'artifacts',
			'claims',
			'concurrency',
			'contraction',
			'edges',
			'memoryRecallHops',
			'recall',
			'search',
			'snapshot',
		])
		expect(matrices.map((matrix) => matrix.scope)).toEqual([
			'artifacts',
			'claims',
			'concurrency',
			'contraction',
			'edges',
			'memoryRecallHops',
			'recall',
			'search',
			'snapshot',
		])
		expect(scanMatrix(artifacts)).toEqual([])
		expect(scanMatrix(claims)).toEqual([])
		expect(scanMatrix(concurrency)).toEqual([])
		expect(scanMatrix(contraction)).toEqual([])
		expect(scanMatrix(edges)).toEqual([])
		expect(scanMatrix(memoryRecallHops)).toEqual([])
		expect(scanMatrix(recall)).toEqual([])
		expect(scanMatrix(search)).toEqual([])
		expect(scanMatrix(snapshot)).toEqual([])
	})

	it('verifies complete transition and case coverage for claims and edges state machines', async () => {
		const claimCases = filterMatrixDistinct(await buildMemoryClaimsMatrixCases())
		const claimSubjects = buildMatrixSubjects({
			from: MEMORY_CLAIM_STATES,
			event: MEMORY_CLAIM_EVENTS,
		})
		expect(
			scanMatrixTransitions(claims, {
				states: MEMORY_CLAIM_STATES,
				events: MEMORY_CLAIM_EVENTS,
				initial: ['absent'],
				terminal: ['superseded', 'retracted'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(claims, 'from', MEMORY_CLAIM_STATES)).toEqual([])
		expect(scanMatrixUnlisted(claims, 'event', MEMORY_CLAIM_EVENTS)).toEqual([])
		expect(scanMatrixCases(claims, claimCases, 'today')).toEqual([])
		expect(scanMatrixSilent(claims, claimSubjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(claims, claimSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(claims, claimSubjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(claims, claimSubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(claims, [[/\bretracted\b/iu, ['from', 'event']]])).toEqual([])

		const edgeCases = filterMatrixDistinct(await buildMemoryEdgesMatrixCases())
		const edgeSubjects = buildMatrixSubjects({
			from: MEMORY_EDGE_STATES,
			event: MEMORY_EDGE_EVENTS,
		})
		expect(
			scanMatrixTransitions(edges, {
				states: MEMORY_EDGE_STATES,
				events: MEMORY_EDGE_EVENTS,
				initial: ['absent'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(edges, 'from', MEMORY_EDGE_STATES)).toEqual([])
		expect(scanMatrixUnlisted(edges, 'event', MEMORY_EDGE_EVENTS)).toEqual([])
		expect(scanMatrixCases(edges, edgeCases, 'today')).toEqual([])
		expect(scanMatrixSilent(edges, edgeSubjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(edges, edgeSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(edges, edgeSubjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(edges, edgeSubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(edges, [[/\bReactivating\b/iu, ['from']]])).toEqual([])
	})

	it('verifies artifacts, recall, and snapshot decision matrices against live Memory operations', async () => {
		const artifactCases = filterMatrixDistinct(await buildMemoryArtifactsMatrixCases())
		const artifactSubjects = artifactCases.map((entry) => entry.subject)
		expect(scanMatrixUnlisted(artifacts, 'op', MEMORY_ARTIFACT_OPS)).toEqual([])
		expect(scanMatrixUnlisted(artifacts, 'existing', MEMORY_ARTIFACT_EXISTING)).toEqual([])
		expect(scanMatrixUnlisted(artifacts, 'parent', MEMORY_ARTIFACT_PARENTS)).toEqual([])
		expect(scanMatrixCases(artifacts, artifactCases, 'today')).toEqual([])
		expect(scanMatrixSilent(artifacts, artifactSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(artifacts, artifactSubjects, 'code', 'today')).toEqual([])
		expect(scanMatrixSilent(artifacts, artifactSubjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(artifacts, artifactSubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(artifacts, [[/\bMISSING\b/u, ['op', 'parent']]])).toEqual([])

		const recallHopsCases = filterMatrixDistinct(await buildMemoryRecallHopsMatrixCases())
		const recallHopsSubjects = recallHopsCases.map((entry) => entry.subject)
		expect(scanMatrixUnlisted(memoryRecallHops, 'hops', MEMORY_RECALL_HOPS_VALUES)).toEqual([])
		expect(scanMatrixUnlisted(memoryRecallHops, 'graph', MEMORY_RECALL_HOPS_GRAPHS)).toEqual([])
		expect(
			scanMatrixUnlisted(memoryRecallHops, 'edgeStatus', MEMORY_RECALL_HOPS_EDGE_STATUSES),
		).toEqual([])
		expect(scanMatrixUnlisted(memoryRecallHops, 'budget', MEMORY_RECALL_HOPS_BUDGETS)).toEqual([])
		expect(scanMatrixUnlisted(memoryRecallHops, 'signal', MEMORY_RECALL_HOPS_SIGNALS)).toEqual([])
		expect(scanMatrixCases(memoryRecallHops, recallHopsCases, 'today')).toEqual([])
		expect(scanMatrixSilent(memoryRecallHops, recallHopsSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(memoryRecallHops, recallHopsSubjects, 'remoteClaims', 'today')).toEqual(
			[],
		)
		expect(
			scanMatrixSilent(memoryRecallHops, recallHopsSubjects, 'retractedLeaked', 'today'),
		).toEqual([])
		expect(scanMatrixSilent(memoryRecallHops, recallHopsSubjects, 'truncated', 'today')).toEqual([])
		expect(scanMatrixSilent(memoryRecallHops, recallHopsSubjects, 'errorCode', 'today')).toEqual([])
		expect(scanMatrixIdle(memoryRecallHops, recallHopsSubjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(memoryRecallHops, [
				[/\bVALUE\b/u, ['hops']],
				[/\bABORT\b/u, ['signal']],
				[/\bcapped\b/u, ['budget']],
			]),
		).toEqual([])

		const recallCases = filterMatrixDistinct(await buildMemoryRecallMatrixCases())
		const recallSubjects = recallCases.map((entry) => entry.subject)
		expect(scanMatrixUnlisted(recall, 'subjects', MEMORY_RECALL_SUBJECTS)).toEqual([])
		expect(scanMatrixUnlisted(recall, 'bound', MEMORY_RECALL_LIMITS)).toEqual([])
		expect(scanMatrixUnlisted(recall, 'overflow', MEMORY_RECALL_OVERFLOWS)).toEqual([])
		expect(scanMatrixCases(recall, recallCases, 'today')).toEqual([])
		expect(scanMatrixSilent(recall, recallSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(recall, recallSubjects, 'code', 'today')).toEqual([])
		expect(scanMatrixSilent(recall, recallSubjects, 'reads', 'today')).toEqual([])
		expect(scanMatrixIdle(recall, recallSubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(recall, [[/\bLIMIT\b/u, ['bound']]])).toEqual([])

		const snapshotCases = filterMatrixDistinct(await buildMemorySnapshotMatrixCases())
		const snapshotSubjects = snapshotCases.map((entry) => entry.subject)
		expect(scanMatrixUnlisted(snapshot, 'lifecycle', MEMORY_SNAPSHOT_LIFECYCLES)).toEqual([])
		expect(scanMatrixUnlisted(snapshot, 'payload', MEMORY_SNAPSHOT_PAYLOADS)).toEqual([])
		expect(scanMatrixUnlisted(snapshot, 'signal', MEMORY_SNAPSHOT_SIGNALS)).toEqual([])
		expect(scanMatrixCases(snapshot, snapshotCases, 'today')).toEqual([])
		expect(scanMatrixSilent(snapshot, snapshotSubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(snapshot, snapshotSubjects, 'code', 'today')).toEqual([])
		expect(scanMatrixIdle(snapshot, snapshotSubjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(snapshot, [[/\bSNAPSHOT\b/u, ['lifecycle', 'payload', 'signal']]]),
		).toEqual([])

		const searchCases = filterMatrixDistinct(await buildMemorySearchMatrixCases())
		const searchSubjects = buildMatrixSubjects({
			lexical: MEMORY_SEARCH_LEXICAL,
			embedder: MEMORY_SEARCH_EMBEDDERS,
			coverageMode: MEMORY_SEARCH_COVERAGE_MODES,
			threshold: MEMORY_SEARCH_THRESHOLDS,
			similarity: MEMORY_SEARCH_SIMILARITIES,
		}).filter((subject) => !(subject['embedder'] === 'unset' && subject['threshold'] === 'set'))
		expect(scanMatrixUnlisted(search, 'lexical', MEMORY_SEARCH_LEXICAL)).toEqual([])
		expect(scanMatrixUnlisted(search, 'embedder', MEMORY_SEARCH_EMBEDDERS)).toEqual([])
		expect(scanMatrixUnlisted(search, 'coverageMode', MEMORY_SEARCH_COVERAGE_MODES)).toEqual([])
		expect(scanMatrixUnlisted(search, 'threshold', MEMORY_SEARCH_THRESHOLDS)).toEqual([])
		expect(scanMatrixUnlisted(search, 'similarity', MEMORY_SEARCH_SIMILARITIES)).toEqual([])
		expect(scanMatrixCases(search, searchCases, 'today')).toEqual([])
		expect(scanMatrixSilent(search, searchSubjects, 'strategy', 'today')).toEqual([])
		expect(scanMatrixSilent(search, searchSubjects, 'floorGate', 'today')).toEqual([])
		expect(scanMatrixIdle(search, searchSubjects, 'today')).toEqual([])
		expect(
			scanMatrixSpoken(search, [
				[/\bmiss\b|\bhit\b/iu, ['lexical']],
				[/\bembedder\b/iu, ['embedder']],
				[/\bcoverageMode\b/iu, ['coverageMode']],
				[/\bthreshold\b/iu, ['threshold']],
				[/\bsimilarity\b/iu, ['similarity']],
				[/\bfloor\b/iu, ['similarity', 'coverageMode', 'threshold']],
			]),
		).toEqual([])
	})

	it('verifies concurrency transitions, drives live StateScenarios, and checks @orkestrel/interpret contraction', async () => {
		const concurrencyCases = filterMatrixDistinct(await buildMemoryConcurrencyMatrixCases())
		const concurrencySubjects = buildMatrixSubjects({
			from: MEMORY_CONCURRENCY_STATES,
			event: MEMORY_CONCURRENCY_EVENTS,
		})
		expect(
			scanMatrixTransitions(concurrency, {
				states: MEMORY_CONCURRENCY_STATES,
				events: MEMORY_CONCURRENCY_EVENTS,
				initial: ['pendingSnapshot'],
				terminal: ['destroyed'],
			}),
		).toEqual([])
		expect(scanMatrixUnlisted(concurrency, 'from', MEMORY_CONCURRENCY_STATES)).toEqual([])
		expect(scanMatrixUnlisted(concurrency, 'event', MEMORY_CONCURRENCY_EVENTS)).toEqual([])
		expect(scanMatrixCases(concurrency, concurrencyCases, 'today')).toEqual([])
		expect(scanMatrixSilent(concurrency, concurrencySubjects, 'to', 'today')).toEqual([])
		expect(scanMatrixSilent(concurrency, concurrencySubjects, 'outcome', 'today')).toEqual([])
		expect(scanMatrixSilent(concurrency, concurrencySubjects, 'code', 'today')).toEqual([])
		expect(scanMatrixIdle(concurrency, concurrencySubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(concurrency, [[/\bDESTROYED\b/u, ['from']]])).toEqual([])

		await executeScenarios(buildMemoryConcurrencyScenarios(), createMemoryConcurrencyContext)

		const contractionCases = filterMatrixDistinct(await buildMemoryContractionMatrixCases())
		const contractionSubjects = buildMatrixSubjects({
			reason: MEMORY_CONTRACTION_REFUSALS,
			claim: MEMORY_CONTRACTION_CLAIMS,
		})
		expect(scanMatrixUnlisted(contraction, 'reason', MEMORY_CONTRACTION_REFUSALS)).toEqual([])
		expect(scanMatrixUnlisted(contraction, 'claim', MEMORY_CONTRACTION_CLAIMS)).toEqual([])
		expect(scanMatrixCases(contraction, contractionCases, 'today')).toEqual([])
		expect(scanMatrixSilent(contraction, contractionSubjects, 'contested', 'today')).toEqual([])
		expect(scanMatrixSilent(contraction, contractionSubjects, 'action', 'today')).toEqual([])
		expect(scanMatrixSilent(contraction, contractionSubjects, 'emitted', 'today')).toEqual([])
		expect(scanMatrixIdle(contraction, contractionSubjects, 'today')).toEqual([])
		expect(scanMatrixSpoken(contraction, [[/\bUnanchored\b/iu, ['reason']]])).toEqual([])
	})

	it('catches planted faults across structure, completeness, transitions, cases, and prose grounding', async () => {
		const claimCases = filterMatrixDistinct(await buildMemoryClaimsMatrixCases())
		const droppedClaim = dropMatrixRow(claims, 'claims-6')
		expect(scanMatrixCases(droppedClaim, claimCases, 'today').length).toBeGreaterThan(0)
		expect(
			scanMatrixTransitions(
				filterMatrixRows(claims, (row) => row.id !== 'claims-6'),
				{
					states: MEMORY_CLAIM_STATES,
					events: MEMORY_CLAIM_EVENTS,
					initial: ['absent'],
					terminal: ['superseded', 'retracted'],
				},
			).length,
		).toBeGreaterThan(0)

		const conflicted = appendMatrixConflict(edges, 'edges-1', 'emitted', 'absent')
		expect(scanMatrix(conflicted).some((finding) => finding.rule === 'conflict')).toBe(true)

		const wrongOutcome = replaceMatrixOutcome(snapshot, 'snapshot-5', 'code', 'VALUE')
		expect(
			scanMatrixCases(wrongOutcome, await buildMemorySnapshotMatrixCases(), 'today').length,
		).toBeGreaterThan(0)

		const ungrounded = replaceMatrixWhy(
			replaceMatrixRow(contraction, 'contraction-13', (row) => ({
				...row,
				checks: row.checks.filter((check) => check.field !== 'reason'),
			})),
			'contraction-13',
			'Unanchored refusal leaves held claims active.',
		)
		expect(scanMatrixSpoken(ungrounded, [[/\bUnanchored\b/iu, ['reason']]]).length).toBeGreaterThan(
			0,
		)
		const ungroundedSearch = replaceMatrixWhy(
			search,
			'search-1',
			'miss with unset embedder and absent coverageMode mentions similarity floor ungrounded.',
		)
		expect(
			scanMatrixSpoken(ungroundedSearch, [
				[/\bsimilarity\b/iu, ['similarity']],
				[/\bfloor\b/iu, ['similarity', 'coverageMode', 'threshold']],
			]).length,
		).toBeGreaterThan(0)

		const droppedSearch = dropMatrixRow(search, 'search-14')
		expect(
			scanMatrixCases(droppedSearch, await buildMemorySearchMatrixCases(), 'today').length,
		).toBeGreaterThan(0)

		const hopCases = await buildMemoryRecallHopsMatrixCases()
		const hopSubjects = hopCases.map((entry) => entry.subject)
		expect(
			scanMatrix(appendMatrixConflict(memoryRecallHops, 'memoryRecallHops-5', 'truncated', 'yes'))
				.length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixUnlisted(memoryRecallHops, 'hops', [...MEMORY_RECALL_HOPS_VALUES, 'unbounded']),
		).toHaveLength(1)
		expect(
			scanMatrixIdle(memoryRecallHops, hopSubjects.slice(0, 1), 'today').length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixSpoken(
				replaceMatrixWhy(
					memoryRecallHops,
					'memoryRecallHops-3',
					'Zero hops mentions capped budget.',
				),
				[[/\bcapped\b/u, ['budget']]],
			).length,
		).toBeGreaterThan(0)
		expect(
			scanMatrixCases(dropMatrixRow(memoryRecallHops, 'memoryRecallHops-6'), hopCases, 'today')
				.length,
		).toBeGreaterThan(0)
	})
})

describe('TLA-ts concurrency models', () => {
	it('lists every tracked TLA-ts specification 1:1 with MEMORY_TLA_CASES', () => {
		const names = MEMORY_TLA_CASES.map((entry: TLACase) => entry.name)
		expect(listTLASpecs(MEMORY_TLA_DIRECTORY)).toStrictEqual(
			names.toSorted((left, right) => left.localeCompare(right, 'en')),
		)
	})

	it.for(MEMORY_TLA_CASES)(
		'verifies $name TLA-ts model and negative controls',
		{ timeout: 60_000 },
		async (entry) => {
			const source = readTLASpec(MEMORY_TLA_DIRECTORY, entry.name)
			expect(renderTLAFindings(scanTLACitations(MEMORY_WORKSPACE_ROOT, entry, source))).toBe('')
			const result = await scanTLA(tla, entry, source)
			expect(renderTLAFindings(result.findings)).toBe('')
			expect(result.distinct).toBeGreaterThan(0)
			expect(result.tier).toBe('native')
		},
	)
})
