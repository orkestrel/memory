# Recall

Bounds multi-subject `Memory.recall` query validation, storage read count, and truncation reporting.

## Reading

- Each row concludes `outcome`, `code`, and `reads` from `Memory.recall`.
- `reads` classifies observed data storage calls (`zero`, `bounded` at most four per subject, or `blocked` when refused prior to storage).
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column   | part      | from                                                              |
| -------- | --------- | ----------------------------------------------------------------- |
| subjects | condition | Query subject cardinality (`empty`, `single`, `multiple`)         |
| bound    | condition | Recall limit class (`default`, `capped`, `invalid`)               |
| overflow | condition | Stored held match volume (`within`, `exceeded`)                   |
| outcome  | outcome   | Recall return shape (`empty`, `returned`, `truncated`, `refused`) |
| code     | outcome   | Error code on refusal (`absent`, `LIMIT`)                         |
| reads    | outcome   | Data read count (`zero`, `bounded`, `blocked`)                    |

## Rules

| id        | subjects | bound   | overflow | outcome   | code   | reads   | why                                                                           | state | today |
| --------- | -------- | ------- | -------- | --------- | ------ | ------- | ----------------------------------------------------------------------------- | ----- | ----- |
| recall-1  | empty    | invalid | within   | refused   | LIMIT  | blocked | Recall with an invalid bound refuses before touching storage.                 | holds |       |
| recall-2  | single   | invalid | within   | refused   | LIMIT  | blocked | Recall for a single subject with invalid limit refuses with LIMIT.            | holds |       |
| recall-3  | multiple | invalid | within   | refused   | LIMIT  | blocked | Recall for multiple subjects with invalid limit refuses before reads.         | holds |       |
| recall-4  | empty    | default | within   | empty     | absent | zero    | Recall for an empty subject array returns empty with zero data reads.         | holds |       |
| recall-5  | empty    | capped  | within   | empty     | absent | zero    | Recall for empty subjects with a capped limit avoids storage calls.           | holds |       |
| recall-6  | single   | default | within   | returned  | absent | bounded | Recall for one subject within default limit uses at most four data reads.     | holds |       |
| recall-7  | single   | capped  | within   | returned  | absent | bounded | Recall for one subject within capped limit completes in bounded reads.        | holds |       |
| recall-8  | multiple | default | within   | returned  | absent | bounded | Recall across multiple subjects stays within four per-subject data reads.     | holds |       |
| recall-9  | multiple | capped  | within   | returned  | absent | bounded | Recall across multiple subjects within capped limit bounds per-subject reads. | holds |       |
| recall-10 | single   | default | exceeded | truncated | absent | bounded | Exceeding the default limit marks truncated true in bounded data reads.       | holds |       |
| recall-11 | single   | capped  | exceeded | truncated | absent | bounded | Exceeding a capped limit marks truncated true within four data reads.         | holds |       |
| recall-12 | multiple | default | exceeded | truncated | absent | bounded | Exceeding default limit across multiple subjects returns truncated true.      | holds |       |
| recall-13 | multiple | capped  | exceeded | truncated | absent | bounded | Exceeding capped limit across multiple subjects returns truncated true.       | holds |       |
