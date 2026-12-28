import { createInMemoryDriver, StorageRecorder } from '@orkestrel/database'
import { CONTESTED_REFUSAL_REASONS, collectContestedFields } from '@orkestrel/interpret'
import { createMemory } from '@src/core'
import { describe, expect, it } from 'vitest'
import {
	countMemoryDataCalls,
	measureMemoryRecallP95,
	runMemoryDriverParityScenario,
	runMemoryReentrantEmitterCheck,
	runMemoryRollbackCheck,
	seedMemoryBenchmarkFixture,
} from '../../setup.js'
import {
	runMemoryIndexedDBProof,
	runMemoryJSONLegacyCheck,
	runMemoryJSONParity,
	runMemoryJSONRoundTripCheck,
	runMemorySQLiteParity,
	runMemorySQLiteRecorderCheck,
	runMemorySQLiteSketchPersistenceCheck,
	runMemorySQLiteUpgradeCheck,
} from '../../setupServer.js'

describe('memory cross-driver integration', () => {
	it('proves lifecycle parity on InMemoryDriver', async () => {
		expect(await runMemoryDriverParityScenario(() => createInMemoryDriver())).toBe(true)
	})

	it('proves lifecycle and durable reopen parity on SQLiteDriver', async () => {
		expect(await runMemorySQLiteParity()).toBe(true)
	})

	it('proves lifecycle and durable reopen parity on JSONDriver', async () => {
		expect(await runMemoryJSONParity()).toBe(true)
	})

	it('keeps a valid, restorable snapshot on an opened v0.0.2 six-table SQLiteDriver file before any write', async () => {
		const check = await runMemorySQLiteUpgradeCheck()
		expect(check.opened).toEqual([1, 2, 3])
		expect(check.before).toEqual({
			valid: true,
			watermarks: [{ category: 'recipe', name: 'auto', version: 3 }],
			restored: true,
		})
	})

	it('keeps a valid, restorable snapshot after a non-latest remove on a v0.0.2 SQLiteDriver file', async () => {
		const check = await runMemorySQLiteUpgradeCheck()
		expect(check.mid).toEqual({
			valid: true,
			watermarks: [{ category: 'recipe', name: 'auto', version: 3 }],
			restored: true,
		})
	})

	it('returns the latest v0.0.2 version on a repeat add, removes it, and never reissues a removed version', async () => {
		const check = await runMemorySQLiteUpgradeCheck()
		expect(check.repeat).toEqual({ version: 3, valid: true })
		expect(check.removed).toBe(true)
		expect(check.reissued).toBe(4)
		expect(check.after).toEqual({
			valid: true,
			watermarks: [{ category: 'recipe', name: 'auto', version: 4 }],
			restored: true,
		})
	})

	it('never reuses a removed version across add, remove, add, reopen, remove, and add on a seven-table JSONDriver', async () => {
		expect(await runMemoryJSONRoundTripCheck()).toEqual({ issued: [1, 2, 3], watermarks: [3] })
	})

	it('fails closed with DRIVER when a v0.0.2 six-table JSONDriver file is opened under seven tables', async () => {
		expect(await runMemoryJSONLegacyCheck()).toBe('DRIVER')
	})

	it(
		'proves lifecycle and reopen persistence on real Chromium IndexedDBDriver',
		{ timeout: 60_000 },
		async () => {
			expect(await runMemoryIndexedDBProof()).toEqual({ passed: true, details: 'ok' })
		},
	)

	it('bounds StorageRecorder data calls to zero on empty and at most four per subject within p95 targets', async () => {
		const recorder = new StorageRecorder(createInMemoryDriver())
		const memory = createMemory({ driver: recorder.driver })
		try {
			const subjects64 = await seedMemoryBenchmarkFixture(memory, 64, 2)
			const emptyMeasured = await recorder.measure(() => memory.recall({ subjects: [] }))
			expect(countMemoryDataCalls(emptyMeasured.calls)).toBe(0)

			const singleMeasured = await recorder.measure(() =>
				memory.recall({ subjects: [subjects64[0] ?? 'subject-00'], limit: 500 }),
			)
			expect(countMemoryDataCalls(singleMeasured.calls)).toBeLessThanOrEqual(4)

			const manyMeasured = await recorder.measure(() =>
				memory.recall({ subjects: subjects64, limit: 500 }),
			)
			expect(countMemoryDataCalls(manyMeasured.calls)).toBeLessThanOrEqual(subjects64.length * 4)

			await memory.clear()
			const benchSubjects = await seedMemoryBenchmarkFixture(memory, 8, 50)
			const ramP95 = await measureMemoryRecallP95(memory, benchSubjects, 50, 50)
			// Scan-only InMemoryDriver executes 4 * subjects.length scans per recall; indexed SQLite bounds stay <= 5/15 ms below.
			expect(ramP95).toBeLessThanOrEqual(100)
		} finally {
			await memory.destroy()
		}

		const sql = await runMemorySQLiteRecorderCheck()
		expect(sql.emptyCalls).toBe(0)
		expect(sql.singleCalls).toBeLessThanOrEqual(4)
		expect(sql.manyCalls).toBeLessThanOrEqual(64 * 4)
		expect(sql.p95DefaultMs).toBeLessThanOrEqual(5)
		expect(sql.p95FullMs).toBeLessThanOrEqual(25)
	})

	it('retracts contested claims surfaced by @orkestrel/interpret while keeping uncontested claims held', async () => {
		const memory = createMemory()
		try {
			for (const reason of CONTESTED_REFUSAL_REASONS) {
				await memory.claims.add({ subject: 'case-1', field: reason, value: 10 })
			}
			const safe = await memory.claims.add({
				subject: 'case-1',
				field: 'safeField',
				value: 42,
			})
			const contested = collectContestedFields({
				refusals: {
					items: [
						...CONTESTED_REFUSAL_REASONS.map((reason) => ({
							text: reason,
							start: 0,
							end: reason.length,
							reason,
							field: reason,
						})),
						{ text: 'orphan', start: 0, end: 6, reason: 'unanchored', field: 'safeField' },
					],
					omitted: 0,
				},
			})
			expect(contested).toEqual([...CONTESTED_REFUSAL_REASONS])
			for (const field of contested) {
				const matches = await memory.claims.claims({ subject: 'case-1', field, status: 'held' })
				for (const match of matches) {
					await memory.claims.retract(match.id)
				}
			}
			const recall = await memory.recall({ subjects: ['case-1'] })
			expect(recall.claims.map((entry) => entry.id)).toEqual([safe.id])
		} finally {
			await memory.destroy()
		}
	})

	it('persists derived search sketches across SQLiteDriver reopen without re-encoding records', async () => {
		expect(await runMemorySQLiteSketchPersistenceCheck()).toEqual({
			persistedRows: 4,
			initialEncodes: 5,
			reopenedEncodes: 1,
			hitTarget: 'valve-17',
			defaultHitTarget: 'pump-9',
		})
	})

	it('guarantees rollback atomicity and re-entrant listener isolation', async () => {
		expect(await runMemoryReentrantEmitterCheck()).toBe(true)
		expect(await runMemoryRollbackCheck()).toBe(true)
	})
})
