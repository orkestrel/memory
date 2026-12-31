# MemoryRecallHops

How `Memory.recall` validates `hops`, expands outgoing `'held'` edges deterministically inside one `Memory` instance's FIFO queue, excludes retracted edges, honors subject-cap truncation without confusing depth stop for truncation, and rejects aborted walks.

## Reading

- Each row evaluates flat subject fields `{ hops, graph, edgeStatus, budget, signal }`.
- Blank condition cells impose no check on that column; `|` matches any listed scalar.
- Every active row concludes `outcome`, `remoteClaims`, `retractedLeaked`, `truncated`, and `errorCode`.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column          | part      | from                                                           |
| --------------- | --------- | -------------------------------------------------------------- |
| hops            | condition | Requested hop depth (`invalid`, `zero`, `bounded`)             |
| graph           | condition | Graph shape (`chain`, `cyclic`)                                |
| edgeStatus      | condition | Edge status on bridge (`held`, `retracted`)                    |
| budget          | condition | Subject expansion budget (`within`, `capped`)                  |
| signal          | condition | AbortSignal state (`clear`, `aborted`)                         |
| outcome         | outcome   | Call outcome (`refused`, `seedOnly`, `expanded`, `aborted`)    |
| remoteClaims    | outcome   | Remote claims recovered (`"none"`, `present`, `absent`)        |
| retractedLeaked | outcome   | Whether a retracted bridge target was reached (`"none"`, `no`) |
| truncated       | outcome   | Returned `truncated` flag (`"none"`, `no`, `yes`)              |
| errorCode       | outcome   | Error code on refusal or abort (`absent`, `VALUE`, `ABORT`)    |

## Rules

| id                 | hops    | graph           | edgeStatus | budget | signal  | outcome  | remoteClaims | retractedLeaked | truncated | errorCode | why                                                                                             | state | today |
| ------------------ | ------- | --------------- | ---------- | ------ | ------- | -------- | ------------ | --------------- | --------- | --------- | ----------------------------------------------------------------------------------------------- | ----- | ----- |
| memoryRecallHops-1 | invalid |                 |            |        | clear   | refused  | "none"       | "none"          | "none"    | VALUE     | Invalid hops with clear signal refuses with VALUE before reading storage.                       | holds |       |
| memoryRecallHops-2 | bounded |                 |            |        | aborted | aborted  | "none"       | "none"          | "none"    | ABORT     | Bounded hops with aborted signal rejects with ABORT.                                            | holds |       |
| memoryRecallHops-3 | zero    |                 |            |        | clear   | seedOnly | absent       | no              | no        | absent    | Zero hops with clear signal returns seedOnly with remoteClaims absent and truncated no.         | holds |       |
| memoryRecallHops-4 | bounded | chain \| cyclic | retracted  | within | clear   | expanded | absent       | no              | no        | absent    | Bounded hops on chain or cyclic graph with retracted edgeStatus and within budget leaks no row. | holds |       |
| memoryRecallHops-5 | bounded | chain \| cyclic | held       | within | clear   | expanded | present      | no              | no        | absent    | Bounded hops on chain or cyclic graph with held edgeStatus within budget returns remoteClaims.  | holds |       |
| memoryRecallHops-6 | bounded | chain \| cyclic | held       | capped | clear   | expanded | absent       | no              | yes       | absent    | Bounded hops on chain or cyclic graph with held edgeStatus and capped budget marks truncated.   | holds |       |
