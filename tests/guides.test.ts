// Guides-parity suite running `@orkestrel/guide` against `guides/README.md` and `src/core`.

import { GuideCommand } from '@orkestrel/guide/server'
import { readInventory } from '@orkestrel/test/server'
import { createVitest } from 'vitest/node'

/** Lists every fence language this package's guides may use. */
const FENCE_LANGUAGES = Object.freeze(['ts'])
/** Identifies the fence language treated as executable worked examples. */
const EXAMPLE_LANGUAGE = 'ts'
/** Binds package identity across manifest, module map, and README pitch. */
const PACKAGE_NAME = '@orkestrel/memory'
/** Identifies the sole package guide whose tagline matches the README blockquote. */
const GUIDE_SPEC = 'guides/memory.md'
/** Maps package import specifiers to workspace source modules. */
const MODULES = Object.freeze({ [PACKAGE_NAME]: 'src/core', '@src/core': 'src/core' })
/**
 * Lists any declarations intentionally omitted from the barrel (must stay empty for `@orkestrel/memory`).
 */
const INTERNAL: readonly string[] = Object.freeze([])

await new GuideCommand({
	root: new URL('../', import.meta.url),
	patterns: ['src/**/*.ts', 'tests/**/*.ts', 'guides/*.md', '*.md', 'package.json'],
	modules: MODULES,
	languages: FENCE_LANGUAGES,
	language: EXAMPLE_LANGUAGE,
	reader: readInventory,
	runner: createVitest,
}).execute(async ({ files, report, rows }) => {
	const { isRecord, parseJSON } = await import('@orkestrel/contract')
	const {
		computeSymbolKey,
		createSourceManager,
		extractFenceImports,
		findMissing,
		findMissingSymbols,
		findUnexampled,
		isExternalLink,
		resolveLink,
	} = await import('@orkestrel/guide')
	const { requireValue } = await import('@orkestrel/test')
	const {
		computeMemoryDigest,
		createMemory,
		encodeMemoryField,
		isMemoryCommitInput,
		isMemoryCommitResult,
		isMemoryRevisionInput,
		isMemorySnapshot,
		MemoryArtifactManager,
		MemoryClaimManager,
		MemoryEdgeManager,
		MemoryEpisodeManager,
		MemoryStore,
		parseMemoryField,
		parseMemorySnapshot,
		recallToSubject,
		renderMemoryClaim,
		renderMemoryEdge,
	} = await import('@src/core')
	const { describe, expect, it } = await import('vitest')
	const { createMemoryDeepSnapshotFixture } = await import('./setup.js')
	const sources = createSourceManager({ files, modules: MODULES })
	const own = requireValue(
		rows.find((row) => row.entry.spec === GUIDE_SPEC),
		`Missing manifest row: ${GUIDE_SPEC}`,
	)
	const manifest = parseJSON(requireValue(files['package.json'], 'Missing inventory: package.json'))
	if (!isRecord(manifest)) throw new Error('Invalid package manifest: package.json')

	it('lists the memory guide in the manifest', () => {
		expect(report.input).toEqual([])
		expect(rows.length).toBeGreaterThan(0)
		expect(own.entry.spec).toBe(GUIDE_SPEC)
	})

	it('pairs at least one example title across the guide and the source', () => {
		expect(report.examples.titles.filter((finding) => finding.spec === GUIDE_SPEC)).toEqual([])
	})

	it('opens the README with the guide tagline', () => {
		expect(manifest.name).toBe(PACKAGE_NAME)
		expect(report.pitch).toEqual([])
	})

	describe.each(rows.map((row) => [row.entry.concept, row] as const))(
		'%s',
		(_concept, { entry, guide, source }) => {
			it('uses only listed fence languages', () => {
				expect(report.fences.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('extracts a non-empty documented surface', () => {
				expect(guide.surface().length).toBeGreaterThan(0)
			})

			it('re-exports every direct declaration that is not named internal', () => {
				const stranded = findMissingSymbols(source.exports(), source.surface())
				expect(stranded.filter((key) => !INTERNAL.includes(key))).toEqual([])
			})

			it('names no symbol internal that the barrel already exports', () => {
				const stranded = findMissingSymbols(source.exports(), source.surface())
				expect(INTERNAL.filter((key) => !stranded.includes(key))).toEqual([])
			})

			it('re-exports only direct declarations', () => {
				expect(findMissingSymbols(source.surface(), source.exports())).toEqual([])
			})

			it('documents every barrel export', () => {
				expect(findMissingSymbols(source.surface(), guide.surface())).toEqual([])
			})

			it('documents only barrel exports', () => {
				expect(findMissingSymbols(guide.surface(), source.surface())).toEqual([])
			})

			it('exposes no hidden module-scope declarations', () => {
				expect(source.hidden().map(computeSymbolKey)).toEqual([])
			})

			it('documents a populated method group', () => {
				expect(report.sections.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('keeps behavioral interfaces and implementing classes in parity', () => {
				expect(report.methods.filter((finding) => finding.spec === entry.spec)).toEqual([])
				expect(report.declarations.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			describe.each(
				guide
					.methods()
					.map(
						(group) => [group.interface, group.interface.replace(/Interface$/, ''), group] as const,
					),
			)('%s', (_interfaceName, entity, group) => {
				const members = source.methods(group.interface).map((method) => method.name)
				const documented = group.methods.map((method) => method.name)
				it('documents at least one method', () => {
					expect(group.methods.length).toBeGreaterThan(0)
				})
				it('documents every interface method', () => {
					expect(findMissing(members, documented)).toEqual([])
				})
				it('documents no phantom method', () => {
					expect(findMissing(documented, members)).toEqual([])
				})
				it('exposes no undocumented method on the implementing class', () => {
					const extra =
						entity === group.interface
							? []
							: findMissing(
									source.methods(entity).map((method) => method.name),
									documented,
								)
					expect(extra).toEqual([])
				})
			})

			it('keeps every compared summary and example equal to its source', () => {
				expect(report.drift.filter((finding) => finding.spec === entry.spec)).toEqual([])
			})

			it('documents an example for every Surface function', () => {
				expect(report.examples.functions.filter((finding) => finding.spec === entry.spec)).toEqual(
					[],
				)
			})

			describe.each(
				guide
					.methods()
					.map(
						(group) =>
							[
								`${group.interface} examples`,
								group.interface.replace(/Interface$/, ''),
								group,
							] as const,
					),
			)('%s', (_label, entity, group) => {
				const documented = group.methods.map((method) => method.name)
				const examples =
					entity === group.interface
						? source.examples(group.interface).map((example) => example.name)
						: source
								.examples(group.interface)
								.map((example) => example.name)
								.concat(source.examples(entity).map((example) => example.name))
				it('documents an example for every method', () => {
					const fences = guide
						.fences()
						.filter((fence) => fence.language === EXAMPLE_LANGUAGE)
						.map((fence) => fence.code)
					expect(findUnexampled(documented, fences, examples)).toEqual([])
				})
			})

			it('imports only real exports in every ```ts fence', () => {
				const missing = guide
					.fences()
					.filter((fence) => fence.language === EXAMPLE_LANGUAGE)
					.flatMap((fence) => extractFenceImports(fence.code))
					.flatMap(({ specifier, names }) => {
						const imported = sources.source(specifier)
						return imported === undefined
							? []
							: findMissing(
									names,
									imported.surface().map((symbol) => symbol.name),
								)
					})
				expect(missing).toEqual([])
			})

			it('resolves every relative link', () => {
				const broken = guide
					.links()
					.filter((href) => !isExternalLink(href))
					.map((href) => resolveLink(entry.spec, href))
					.filter((path) => !source.exists(path))
				expect(broken).toEqual([])
			})

			it('links only to test files that exist', () => {
				const missing = guide
					.tests()
					.map((href) => resolveLink(entry.spec, href))
					.filter((path) => !source.exists(path))
				expect(missing).toEqual([])
			})
		},
	)

	describe('executable guide fences', () => {
		it('runs the full memory guide lifecycle example end to end', async () => {
			const memory = createMemory()
			const episode = await memory.episodes.add({
				session: 's1',
				category: 'turn',
				payload: { text: 'Alice is 30' },
			})
			const claim = await memory.claims.add({
				subject: 'alice',
				field: 'age',
				value: 30,
				episode: episode.id,
			})
			const edge = await memory.edges.add({
				source: 'alice',
				label: 'knows',
				target: 'bob',
				episode: episode.id,
			})
			const artifact = await memory.artifacts.add({
				category: 'recipe',
				name: 'auto',
				hash: 'h1',
				payload: { ok: true },
			})
			await memory.claims.supersede({
				subject: 'alice',
				field: 'age',
				value: 31,
				episode: episode.id,
			})
			await memory.commit({
				episodes: [{ session: 's1', category: 'turn', payload: { text: 'Bob arrived' } }],
				claims: [{ subject: 'bob', field: 'role', value: 'member' }],
			})
			const recall = await memory.recall({ subjects: ['alice'] })
			expect(recallToSubject(recall, 'alice')).toEqual({ age: 31 })
			expect(renderMemoryClaim(claim)).toBe('alice.age = 30')
			expect(renderMemoryEdge(edge)).toBe('alice -[knows]-> bob')
			expect(computeMemoryDigest({ b: 2, a: 1 })).toBe(computeMemoryDigest({ a: 1, b: 2 }))
			expect(parseMemoryField(encodeMemoryField(['applicant', 'age']))).toEqual([
				'applicant',
				'age',
			])
			expect(
				isMemoryRevisionInput({ subject: 'alice', field: 'age', value: 32, episode: episode.id }),
			).toBe(true)
			expect(isMemoryCommitInput({ claims: [{ subject: 'alice', field: 'age', value: 32 }] })).toBe(
				true,
			)
			expect(
				isMemoryCommitResult({
					episodes: [],
					artifacts: [],
					claims: [],
					revisions: [],
					edges: [],
				}),
			).toBe(true)
			const snap = await memory.snapshot()
			expect(isMemorySnapshot(snap)).toBe(true)
			expect(parseMemorySnapshot(JSON.stringify(snap))).toEqual(snap)
			await memory.forget('alice', { fields: ['age'] })
			await memory.forget('alice')
			await memory.restore(createMemoryDeepSnapshotFixture())
			await memory.clear()
			expect(artifact.version).toBe(1)
			await memory.destroy()
		})

		it('runs the direct MemoryStore coordination fence end to end', async () => {
			const store = new MemoryStore({ limit: 25 })
			store.alive()
			const stamp = store.now()
			const pageLimit = store.bound(10)
			const pageOffset = store.offset(0)
			store.check()
			const optionFault = store.refuse({ reason: 'invalid', path: 'limit', received: 0 })
			const opOptions = store.options({ signal: new AbortController().signal })
			const frozen = store.freeze({
				stamp,
				pageLimit,
				pageOffset,
				optionFaultCode: optionFault.code,
			})
			expect(Object.isFrozen(frozen)).toBe(true)
			await store.transact(async (tx, defer) => {
				const ep = await store.episode(
					tx,
					{ session: 's1', category: 'turn', payload: frozen },
					opOptions,
					defer,
				)
				await store.artifact(
					tx,
					{ category: 'recipe', name: 'direct', hash: 'h1', payload: { ok: true } },
					opOptions,
					defer,
				)
				await store.claim(
					tx,
					{ subject: 'alice', field: 'age', value: 30, episode: ep.id },
					opOptions,
					defer,
				)
				await store.supersede(
					tx,
					{ subject: 'alice', field: 'age', value: 31, episode: ep.id },
					opOptions,
					defer,
				)
				await store.edge(
					tx,
					{ source: 'alice', label: 'knows', target: 'bob', episode: ep.id },
					opOptions,
					defer,
				)
			})
			const artifacts = new MemoryArtifactManager(store)
			const claims = new MemoryClaimManager(store)
			const edges = new MemoryEdgeManager(store)
			const episodes = new MemoryEpisodeManager(store)
			expect(await store.execute(async (db) => (await db.table('claims').records()).length)).toBe(2)
			expect(await artifacts.artifacts()).toHaveLength(1)
			expect(await claims.claims({ status: 'held' })).toHaveLength(1)
			expect(await edges.edges()).toHaveLength(1)
			expect(await episodes.episodes()).toHaveLength(1)
			await store.seed(
				{
					artifacts: [],
					claims: [],
					edges: [],
					episodes: [],
					supports: [],
					grounds: [],
					watermarks: [],
				},
				opOptions,
			)
			await store.empty(opOptions)
			expect(await store.execute(async (db) => (await db.table('claims').records()).length)).toBe(0)
			await store.destroy(() => undefined)
		})
	})
})
