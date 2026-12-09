# @orkestrel/memory

> Relational episodic, claim, edge, and versioned artifact memory over pluggable `@orkestrel/database` drivers with conflict-aware AGM belief tracking, indexed per-subject recall, and portable snapshots.

Persist session episodes, propositional claims with non-destructive conflict preservation, explicit
grounded supersession, and retraction lineage, directed subject edges, and versioned artifacts
over `InMemoryDriver`, `JSONDriver`, `SQLiteDriver`, or `IndexedDBDriver` — host-independent
and transaction-serialized. Part of the `@orkestrel` line.

## Install

```sh
npm install @orkestrel/memory
```

## Requirements

- Node.js >= 22.18.0, matching the `engines` field in `package.json`
- ESM (`import`) and CommonJS (`require`) through the `exports` field

## Usage

```ts
import { createMemory } from '@orkestrel/memory'

const memory = createMemory()
const episode = await memory.episodes.add({
	session: 's1',
	category: 'intake',
	payload: { text: 'Alice is 30' },
})
await memory.claims.add({
	subject: 'alice',
	field: 'age',
	value: 30,
	episode: episode.id,
})
const recall = await memory.recall({ subjects: ['alice'] })
recall.claims[0]?.value // 30
await memory.destroy()
```

## Guide

For the complete surface — the `Memory` facade, the four sub-managers, AGM belief contraction,
relational schemas, errors, validators, parsers, and snapshot portability — see
[`guides/memory.md`](guides/memory.md).

## Package

Published as a single typed entry point per the `exports` field in `package.json`.

## License

MIT © [Orkestrel](https://github.com/orkestrel).
