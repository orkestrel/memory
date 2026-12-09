# Concurrency

Models FIFO queue serialization, lazy snapshot hydration, abort isolation, re-entrant emitters, and teardown across `Memory`.

## Reading

- Each row matches `(from, event)` and concludes `to`, `outcome`, and `code`.
- `pendingSnapshot` holds a validated constructor snapshot awaiting the first non-aborted operation.
- `idle` denotes an initialized, active store with an empty or hydrated backing database.
- `destroyed` is a terminal sink after `Memory.destroy()`.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column  | part      | from                                                                                                                    |
| ------- | --------- | ----------------------------------------------------------------------------------------------------------------------- |
| from    | condition | Prior store state (`pendingSnapshot`, `idle`, `destroyed`)                                                              |
| event   | condition | Queued operation (`hydrateRead`, `commitWrite`, `abortWrite`, `reentrantAdd`, `restoreSnapshot`, `clearAll`, `destroy`) |
| to      | outcome   | Next store state (`pendingSnapshot`, `idle`, `destroyed`)                                                               |
| outcome | outcome   | Execution disposition (`hydrated`, `committed`, `refused`, `emptied`, `destroyed`)                                      |
| code    | outcome   | Error code (`absent`, `ABORT`, `DESTROYED`)                                                                             |

## Transitions

| id             | from            | event           | to              | outcome   | code      | why                                                                                 | state | today |
| -------------- | --------------- | --------------- | --------------- | --------- | --------- | ----------------------------------------------------------------------------------- | ----- | ----- |
| concurrency-1  | pendingSnapshot | hydrateRead     | idle            | hydrated  | absent    | First read atomically seeds pending snapshot inside a transaction before querying.  | holds |       |
| concurrency-2  | pendingSnapshot | commitWrite     | idle            | committed | absent    | First write seeds pending snapshot before committing the write cleanly.             | holds |       |
| concurrency-3  | pendingSnapshot | abortWrite      | pendingSnapshot | refused   | ABORT     | Aborted write rejects before seeding, keeping the pending snapshot unconsumed.      | holds |       |
| concurrency-4  | pendingSnapshot | reentrantAdd    | idle            | committed | absent    | Re-entrant listener enqueue runs after lock release without hitting CONFLICT.       | holds |       |
| concurrency-5  | pendingSnapshot | restoreSnapshot | idle            | committed | absent    | Explicit restore supersedes any unseeded constructor snapshot atomically.           | holds |       |
| concurrency-6  | pendingSnapshot | clearAll        | idle            | emptied   | absent    | Clear skips pending seed and leaves storage cleanly empty.                          | holds |       |
| concurrency-7  | pendingSnapshot | destroy         | destroyed       | destroyed | absent    | Destroy clears pending state and closes cleanly after prior queued tasks settle.    | holds |       |
| concurrency-8  | idle            | hydrateRead     | idle            | hydrated  | absent    | Serialized read completes cleanly and remains active in idle state.                 | holds |       |
| concurrency-9  | idle            | commitWrite     | idle            | committed | absent    | Serialized write commits and emits deferred listeners strictly after queue release. | holds |       |
| concurrency-10 | idle            | abortWrite      | idle            | refused   | ABORT     | Aborted transaction rolls back cleanly with zero leaked events.                     | holds |       |
| concurrency-11 | idle            | reentrantAdd    | idle            | committed | absent    | Re-entrant write scheduled from listener chains cleanly behind FIFO queue.          | holds |       |
| concurrency-12 | idle            | restoreSnapshot | idle            | committed | absent    | Serialized restore replaces database tables inside an exclusive transaction.        | holds |       |
| concurrency-13 | idle            | clearAll        | idle            | emptied   | absent    | Clear removes all stored rows while keeping the store active for future operations. | holds |       |
| concurrency-14 | idle            | destroy         | destroyed       | destroyed | absent    | Destroy transitions store and emitters cleanly to terminal destroyed state.         | holds |       |
| concurrency-15 | destroyed       | hydrateRead     | destroyed       | refused   | DESTROYED | Read on destroyed store rejects with DESTROYED without queueing.                    | holds |       |
| concurrency-16 | destroyed       | commitWrite     | destroyed       | refused   | DESTROYED | Write on destroyed store rejects with DESTROYED without mutating state.             | holds |       |
| concurrency-17 | destroyed       | abortWrite      | destroyed       | refused   | DESTROYED | Aborted request on a destroyed store still refuses with DESTROYED first.            | holds |       |
| concurrency-18 | destroyed       | reentrantAdd    | destroyed       | refused   | DESTROYED | Queued or re-entrant write after destroy rejects cleanly with DESTROYED.            | holds |       |
| concurrency-19 | destroyed       | restoreSnapshot | destroyed       | refused   | DESTROYED | Restore on a destroyed store rejects with DESTROYED cleanly.                        | holds |       |
| concurrency-20 | destroyed       | clearAll        | destroyed       | refused   | DESTROYED | Clear on a destroyed store refuses with DESTROYED cleanly.                          | holds |       |
| concurrency-21 | destroyed       | destroy         | destroyed       | destroyed | absent    | Repeating destroy on an already destroyed store resolves idempotently.              | holds |       |
