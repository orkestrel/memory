# Artifacts

Models versioned artifact writes, deduplication, lookup, lineage walks, and removals across `MemoryArtifactManager`.

## Reading

- Each row matches `(op, existing, parent)` and concludes `outcome`, `code`, and `emitted`.
- `existing` tracks prior stored artifact state (`absent`, `identical`, `different`).
- `parent` classifies ancestor reference validity (`absent`, `valid`, `missing`).
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column   | part      | from                                                                               |
| -------- | --------- | ---------------------------------------------------------------------------------- |
| op       | condition | Artifact operation (`add`, `artifact`, `lineage`, `remove`)                        |
| existing | condition | Latest version match state (`absent`, `identical`, `different`)                    |
| parent   | condition | Ancestor id presence and validity (`absent`, `valid`, `missing`)                   |
| outcome  | outcome   | Operation outcome (`created`, `idempotent`, `refused`, `found`, `removed`, `noop`) |
| code     | outcome   | Error code on refusal (`absent`, `MISSING`)                                        |
| emitted  | outcome   | Post-commit artifact event (`add`, `remove`, `absent`)                             |

## Rules

| id           | op       | existing  | parent  | outcome    | code    | emitted | why                                                                               | state | today |
| ------------ | -------- | --------- | ------- | ---------- | ------- | ------- | --------------------------------------------------------------------------------- | ----- | ----- |
| artifacts-1  | add      | absent    | absent  | created    | absent  | add     | Adding a new artifact version into empty storage writes v1 and emits add.         | holds |       |
| artifacts-2  | add      | absent    | missing | refused    | MISSING | absent  | Adding an artifact referencing a missing parent refuses with MISSING.             | holds |       |
| artifacts-3  | add      | identical | absent  | idempotent | absent  | absent  | Adding an identical artifact payload, hash, and parent returns latest cleanly.    | holds |       |
| artifacts-4  | add      | identical | valid   | created    | absent  | add     | Adding with a different parent than latest appends a new version and emits add.   | holds |       |
| artifacts-5  | add      | identical | missing | refused    | MISSING | absent  | Adding an artifact with a missing parent fails parent check before deduplication. | holds |       |
| artifacts-6  | add      | different | absent  | created    | absent  | add     | Adding a different hash or payload increments version and emits add.              | holds |       |
| artifacts-7  | add      | different | valid   | created    | absent  | add     | Adding a different version linked to a valid parent writes next version.          | holds |       |
| artifacts-8  | add      | different | missing | refused    | MISSING | absent  | Adding a modified version with a missing parent aborts cleanly with MISSING.      | holds |       |
| artifacts-9  | artifact | absent    | absent  | noop       | absent  | absent  | Reading an absent artifact key returns undefined without emitting.                | holds |       |
| artifacts-10 | artifact | identical | absent  | found      | absent  | absent  | Reading an existing artifact key resolves its latest version record.              | holds |       |
| artifacts-11 | lineage  | absent    | absent  | noop       | absent  | absent  | Walking lineage for an absent artifact resolves an empty array.                   | holds |       |
| artifacts-12 | lineage  | identical | absent  | found      | absent  | absent  | Walking lineage returns ordered ancestors bounded by cycle and hop limits.        | holds |       |
| artifacts-13 | remove   | absent    | absent  | noop       | absent  | absent  | Removing an absent artifact returns false without emitting remove.                | holds |       |
| artifacts-14 | remove   | identical | absent  | removed    | absent  | remove  | Removing an existing artifact deletes the target version and emits remove.        | holds |       |
