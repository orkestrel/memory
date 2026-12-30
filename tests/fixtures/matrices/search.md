# Search

Governs how `Memory.search` combines 3-zone BM25F lexical hits, coverage-aware gating (`0.65`), similarity floor gating (`MEMORY_SEARCH_SEMANTIC_FLOOR` `0.35` when `embedder` is `unset`, `vector.threshold` when `embedder` is `set`), and optional `@orkestrel/vector` fixed-arity RRF fusion.

## Reading

- Every active row (`state` is `holds`) concludes `strategy` and `floorGate` from `Memory.search`.
- Blank condition cells impose no constraint on that axis.
- Overlapping active rows must agree on every outcome key.
- `embedder` = `unset` with `threshold` = `set` is refused by the `Memory` constructor (`VALUE`) and excluded from runtime subjects.

## Axes

| column       | part      | from                                                                                                                                |
| ------------ | --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| lexical      | condition | 3-zone BM25F hit status in `Memory.search` (`miss`, `hit`)                                                                          |
| embedder     | condition | `MemoryOptions.embedder` neural vector store mode (`unset`, `set`)                                                                  |
| coverageMode | condition | `MEMORY_SEARCH_COVERAGE_FLOOR` (`0.65`) gating from `vectorizer.coverage` or `embedder.coverage` (`absent`, `low`, `high`)          |
| threshold    | condition | `MemoryOptions.vector.threshold` zero-lexical-hit cutoff (`unset`, `set`)                                                           |
| similarity   | condition | Similarity band vs active floor (`MEMORY_SEARCH_SEMANTIC_FLOOR` `0.35` or `vector.threshold`), inclusive (`zero`, `below`, `above`) |
| strategy     | outcome   | Blend branch selected (`empty`, `lexicalOnly`, `semanticOnly`, `convexBlend`, `rrfFusion`)                                          |
| floorGate    | outcome   | Semantic fallback floor outcome (`unapplicable`, `blocked`, `passed`)                                                               |

## Rules

| id        | lexical | embedder | coverageMode   | threshold | similarity     | strategy     | floorGate    | why                                                                                                                       | state | today |
| --------- | ------- | -------- | -------------- | --------- | -------------- | ------------ | ------------ | ------------------------------------------------------------------------------------------------------------------------- | ----- | ----- |
| search-1  | miss    | unset    | absent         | unset     |                | empty        | unapplicable | miss with unset embedder and absent coverageMode returns empty without semantic fallback.                                 | holds |       |
| search-2  | miss    | unset    | low            | unset     |                | empty        | unapplicable | miss with unset embedder and low coverageMode below 0.65 disables semantic weight and returns empty.                      | holds |       |
| search-3  | miss    | unset    | high           | unset     | zero           | empty        | blocked      | miss with unset embedder, high coverageMode, and zero similarity is blocked by floorGate.                                 | holds |       |
| search-4  | miss    | unset    | high           | unset     | below          | empty        | blocked      | miss with unset embedder, high coverageMode, and similarity below 0.35 floor is blocked by floorGate.                     | holds |       |
| search-5  | miss    | unset    | high           | unset     | above          | semanticOnly | passed       | miss with unset embedder, high coverageMode, and similarity at or above 0.35 floor returns semanticOnly.                  | holds |       |
| search-6  | hit     | unset    | low            | unset     |                | lexicalOnly  | unapplicable | hit with unset embedder and low coverageMode drops semantic weight to zero and runs lexicalOnly.                          | holds |       |
| search-7  | hit     | unset    | absent         | unset     | zero           | convexBlend  | unapplicable | hit with unset embedder, absent coverageMode, and zero similarity scores BM25F weight under convexBlend.                  | holds |       |
| search-8  | hit     | unset    | absent         | unset     | below \| above | convexBlend  | unapplicable | hit with unset embedder, absent coverageMode, and positive similarity blends both arms under convexBlend.                 | holds |       |
| search-9  | hit     | unset    | high           | unset     | zero           | convexBlend  | unapplicable | hit with unset embedder, high coverageMode, and zero similarity scores BM25F weight under convexBlend.                    | holds |       |
| search-10 | hit     | unset    | high           | unset     | below \| above | convexBlend  | unapplicable | hit with unset embedder, high coverageMode, and positive similarity blends both arms under convexBlend.                   | holds |       |
| search-11 | miss    | set      | low            |           |                | empty        | unapplicable | miss with set embedder and low coverageMode disables neural sync and returns empty.                                       | holds |       |
| search-12 | miss    | set      | absent \| high | unset     |                | empty        | blocked      | miss with set embedder, absent or high coverageMode, and unset threshold blocks semantic fallback.                        | holds |       |
| search-13 | miss    | set      | absent \| high | set       | zero \| below  | empty        | blocked      | miss with set embedder, absent or high coverageMode, set threshold, and zero or below similarity is blocked by floorGate. | holds |       |
| search-14 | miss    | set      | absent \| high | set       | above          | rrfFusion    | passed       | miss with set embedder, absent or high coverageMode, set threshold, and similarity at or above floor returns rrfFusion.   | holds |       |
| search-15 | hit     | set      | low            |           |                | lexicalOnly  | unapplicable | hit with set embedder and low coverageMode disables neural sync and runs lexicalOnly.                                     | holds |       |
| search-16 | hit     | set      | absent \| high |           |                | rrfFusion    | unapplicable | hit with set embedder and absent or high coverageMode fuses both arms under rrfFusion.                                    | holds |       |
