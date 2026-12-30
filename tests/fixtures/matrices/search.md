# Search

Governs how `Memory.search` combines 3-zone BM25F lexical hits, coverage-aware gating (`0.65`), zero-norm cosine (`0`), and the `semanticOnly` floor (`0.35`).

## Reading

- Every active row (`state` is `holds`) concludes `strategy` and `floorGate` from `Memory.search`.
- Blank condition cells impose no constraint on that axis.
- Overlapping active rows must agree on every outcome key.

## Axes

| column       | part      | from                                                                              |
| ------------ | --------- | --------------------------------------------------------------------------------- |
| lexical      | condition | 3-zone BM25F hit status in `Memory.search` (`miss`, `hit`)                        |
| coverageMode | condition | `MEMORY_SEARCH_COVERAGE_FLOOR` (`0.65`) gating (`absent`, `low`, `high`)          |
| cosine       | condition | Cosine band vs `MEMORY_SEARCH_SEMANTIC_FLOOR` (`0.35`) (`zero`, `below`, `above`) |
| strategy     | outcome   | Blend branch selected (`empty`, `lexicalOnly`, `semanticOnly`, `convexBlend`)     |
| floorGate    | outcome   | `semanticOnly` `0.35` floor outcome (`unapplicable`, `blocked`, `passed`)         |

## Rules

| id        | lexical | coverageMode | cosine         | strategy     | floorGate    | why                                                                                  | state | today |
| --------- | ------- | ------------ | -------------- | ------------ | ------------ | ------------------------------------------------------------------------------------ | ----- | ----- |
| search-1  | miss    | absent       |                | empty        | unapplicable | miss with absent coverageMode returns empty without semantic fallback.               | holds |       |
| search-2  | miss    | low          |                | empty        | unapplicable | miss with low coverageMode below 0.65 disables semantic weight and returns empty.    | holds |       |
| search-3  | miss    | high         | zero           | empty        | blocked      | miss with high coverageMode and zero cosine is blocked by floorGate.                 | holds |       |
| search-4  | miss    | high         | below          | empty        | blocked      | miss with high coverageMode and cosine below 0.35 floor is blocked by floorGate.     | holds |       |
| search-5  | miss    | high         | above          | semanticOnly | passed       | miss with high coverageMode and cosine above 0.35 floor returns semanticOnly.        | holds |       |
| search-6  | hit     | low          |                | lexicalOnly  | unapplicable | hit with low coverageMode drops semantic weight to zero and runs lexicalOnly.        | holds |       |
| search-7  | hit     | absent       | zero           | convexBlend  | unapplicable | hit with absent coverageMode and zero cosine scores BM25F weight under convexBlend.  | holds |       |
| search-8  | hit     | absent       | below \| above | convexBlend  | unapplicable | hit with absent coverageMode and positive cosine blends both arms under convexBlend. | holds |       |
| search-9  | hit     | high         | zero           | convexBlend  | unapplicable | hit with high coverageMode and zero cosine scores BM25F weight under convexBlend.    | holds |       |
| search-10 | hit     | high         | below \| above | convexBlend  | unapplicable | hit with high coverageMode and positive cosine blends both arms under convexBlend.   | holds |       |
