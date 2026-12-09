# Claims

Models the conflict-aware AGM belief claim record lifecycle driven through `MemoryClaimManager` and `Memory.forget`.

## Reading

- Each row matches one `(from, event)` pair and concludes `to`, `outcome`, and `emitted`.
- `absent` denotes a slot without any active claim prior to the event.
- `held`, `contested`, `superseded`, and `retracted` mirror `MEMORY_CLAIM_STATUSES`.
- `superseded` and `retracted` are terminal states for a claim record.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column  | part      | from                                                                                        |
| ------- | --------- | ------------------------------------------------------------------------------------------- |
| from    | condition | Prior claim lifecycle state (`absent`, `held`, `contested`, `superseded`, `retracted`)      |
| event   | condition | Claim operation (`addSame`, `addDifferent`, `supersede`, `retract`, `forget`)               |
| to      | outcome   | Resulting record state (`absent`, `held`, `contested`, `superseded`, `retracted`)           |
| outcome | outcome   | Call effect (`created`, `noop`, `contested`, `replaced`, `retracted`, `refused`)            |
| emitted | outcome   | Post-commit claim emitter signal (`add`, `addContest`, `addSupersede`, `retract`, `absent`) |

## Transitions

| id        | from       | event        | to         | outcome   | emitted      | why                                                                                                           | state | today |
| --------- | ---------- | ------------ | ---------- | --------- | ------------ | ------------------------------------------------------------------------------------------------------------- | ----- | ----- |
| claims-1  | absent     | addSame      | held       | created   | add          | Adding a claim into an absent slot inserts a held claim and emits add.                                        | holds |       |
| claims-2  | absent     | addDifferent | held       | created   | add          | Adding a claim with a different value into an absent slot inserts a held claim.                               | holds |       |
| claims-3  | absent     | supersede    | absent     | refused   | absent       | Superseding an absent slot refuses with MISSING and emits nothing.                                            | holds |       |
| claims-4  | absent     | retract      | absent     | noop      | absent       | Retracting an absent claim returns false and emits nothing.                                                   | holds |       |
| claims-5  | absent     | forget       | absent     | noop      | absent       | Forgetting a subject with an absent claim changes nothing and emits nothing.                                  | holds |       |
| claims-6  | held       | addDifferent | contested  | contested | addContest   | Adding a different value preserves the held claim as contested incumbent and emits add and contest.           | holds |       |
| claims-7  | held       | addSame      | held       | noop      | absent       | Adding the same canonical value keeps the held claim active without emitting add.                             | holds |       |
| claims-8  | held       | supersede    | superseded | replaced  | addSupersede | Superseding a held claim retires it to superseded, inserts a held replacement, and emits add and supersede.   | holds |       |
| claims-9  | held       | retract      | retracted  | retracted | retract      | Retracting a held claim transitions its status to retracted and emits retract.                                | holds |       |
| claims-10 | held       | forget       | retracted  | retracted | retract      | Forgetting a subject retracts its held claims and emits retract.                                              | holds |       |
| claims-11 | contested  | addSame      | contested  | noop      | absent       | Adding the same value keeps the contested claim active without emitting add.                                  | holds |       |
| claims-12 | contested  | addDifferent | contested  | contested | addContest   | Adding another differing value keeps the contested claim active and emits add and contest for the challenger. | holds |       |
| claims-13 | contested  | supersede    | superseded | replaced  | addSupersede | Superseding replaces contested and held claims on the field, inserts held, and emits add and supersede.       | holds |       |
| claims-14 | contested  | retract      | retracted  | retracted | retract      | Retracting a contested claim transitions its status to retracted and emits retract.                           | holds |       |
| claims-15 | contested  | forget       | retracted  | retracted | retract      | Forgetting a subject retracts its contested claims and emits retract.                                         | holds |       |
| claims-16 | superseded | addSame      | superseded | created   | add          | Adding after supersession creates a new held claim while preserving the superseded record intact.             | holds |       |
| claims-17 | superseded | addDifferent | superseded | created   | add          | Adding another value inserts a new held claim without mutating prior superseded history.                      | holds |       |
| claims-18 | superseded | supersede    | superseded | refused   | absent       | Superseding when only superseded records exist refuses with MISSING and leaves prior history untouched.       | holds |       |
| claims-19 | superseded | retract      | superseded | noop      | absent       | Retracting an already superseded claim returns false and leaves it superseded.                                | holds |       |
| claims-20 | superseded | forget       | superseded | noop      | absent       | Forgetting a subject leaves previously superseded claim records intact.                                       | holds |       |
| claims-21 | retracted  | addSame      | retracted  | created   | add          | Adding after retraction inserts a new held claim and keeps the retracted record untouched.                    | holds |       |
| claims-22 | retracted  | addDifferent | retracted  | created   | add          | Adding a distinct value creates a new held claim while preserving retracted history.                          | holds |       |
| claims-23 | retracted  | supersede    | retracted  | refused   | absent       | Superseding when only retracted history exists refuses with MISSING and preserves retracted records.          | holds |       |
| claims-24 | retracted  | retract      | retracted  | noop      | absent       | Retracting a retracted claim again is idempotent and emits nothing.                                           | holds |       |
| claims-25 | retracted  | forget       | retracted  | noop      | absent       | Forgetting a subject leaves already retracted claims unchanged.                                               | holds |       |
