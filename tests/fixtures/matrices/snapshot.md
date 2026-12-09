# Snapshot

Governs validation, abort precedence, and lifecycle safety on `Memory.restore` and `Memory.clear`.

## Reading

- Each row concludes `outcome` and `code` across `(lifecycle, payload, signal)`.
- Destroyed instances refuse before reading options, signals, or snapshot payloads.
- Live abort checks precede snapshot structural validation so cancellations surface as `ABORT`.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column    | part      | from                                                    |
| --------- | --------- | ------------------------------------------------------- |
| lifecycle | condition | Instance status (`ready`, `destroyed`)                  |
| payload   | condition | Operation payload (`valid`, `invalid`, `absent`)        |
| signal    | condition | AbortSignal state (`live`, `aborted`)                   |
| outcome   | outcome   | Call disposition (`applied`, `refused`)                 |
| code      | outcome   | Error code (`absent`, `DESTROYED`, `ABORT`, `SNAPSHOT`) |

## Rules

| id         | lifecycle | payload | signal  | outcome | code      | why                                                                         | state | today |
| ---------- | --------- | ------- | ------- | ------- | --------- | --------------------------------------------------------------------------- | ----- | ----- |
| snapshot-1 | destroyed |         |         | refused | DESTROYED | Any snapshot restore or clear fails immediately with DESTROYED once closed. | holds |       |
| snapshot-2 | ready     | valid   | aborted | refused | ABORT     | Aborted valid restore refuses cleanly without mutating stored tables.       | holds |       |
| snapshot-3 | ready     | invalid | aborted | refused | ABORT     | An aborted signal takes precedence before checking an invalid snapshot.     | holds |       |
| snapshot-4 | ready     | absent  | aborted | refused | ABORT     | Aborted clear operations fail with ABORT without clearing tables.           | holds |       |
| snapshot-5 | ready     | invalid | live    | refused | SNAPSHOT  | Invalid snapshot input refuses with SNAPSHOT before clearing or seeding.    | holds |       |
| snapshot-6 | ready     | valid   | live    | applied | absent    | Valid live restore atomically replaces all six relational memory tables.    | holds |       |
| snapshot-7 | ready     | absent  | live    | applied | absent    | Live clear atomically empties all six tables without closing the store.     | holds |       |
