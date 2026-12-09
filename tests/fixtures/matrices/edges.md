# Edges

Models the directed subject edge state machine driven through `MemoryEdgeManager` and `Memory.forget`.

## Reading

- Each row matches one `(from, event)` pair and concludes `to`, `outcome`, and `emitted`.
- `absent` denotes no edge stored for the canonical `(source, label, target)` triple.
- `held` and `retracted` mirror `MEMORY_EDGE_STATUSES`.
- Reactivating a `retracted` edge omits `retired` cleanly across all storage drivers.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column  | part      | from                                                        |
| ------- | --------- | ----------------------------------------------------------- |
| from    | condition | Prior edge lifecycle state (`absent`, `held`, `retracted`)  |
| event   | condition | Edge operation (`add`, `retract`, `forget`)                 |
| to      | outcome   | Resulting edge state (`absent`, `held`, `retracted`)        |
| outcome | outcome   | Call effect (`created`, `reactivated`, `noop`, `retracted`) |
| emitted | outcome   | Post-commit edge signal (`add`, `retract`, `absent`)        |

## Transitions

| id      | from      | event   | to        | outcome     | emitted | why                                                                            | state | today |
| ------- | --------- | ------- | --------- | ----------- | ------- | ------------------------------------------------------------------------------ | ----- | ----- |
| edges-1 | absent    | add     | held      | created     | add     | Adding a new edge inserts a held edge row and emits add.                       | holds |       |
| edges-2 | absent    | retract | absent    | noop        | absent  | Retracting an absent edge returns false and emits nothing.                     | holds |       |
| edges-3 | absent    | forget  | absent    | noop        | absent  | Forgetting an empty subject leaves edges absent and emits nothing.             | holds |       |
| edges-4 | held      | add     | held      | noop        | absent  | Adding an identical held edge is idempotent without re-emitting add.           | holds |       |
| edges-5 | held      | retract | retracted | retracted   | retract | Retracting a held edge sets status retracted with timestamp and emits retract. | holds |       |
| edges-6 | held      | forget  | retracted | retracted   | retract | Forgetting an incident subject retracts held edges and emits retract.          | holds |       |
| edges-7 | retracted | add     | held      | reactivated | add     | Adding a retracted edge restores held status without retired and emits add.    | holds |       |
| edges-8 | retracted | retract | retracted | noop        | absent  | Retracting a retracted edge returns false and emits nothing.                   | holds |       |
| edges-9 | retracted | forget  | retracted | noop        | absent  | Forgetting an incident subject leaves already retracted edges unchanged.       | holds |       |
