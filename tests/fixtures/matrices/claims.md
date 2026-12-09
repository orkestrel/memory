# Claims

Models the AGM belief claim record lifecycle driven through `MemoryClaimManager` and `Memory.forget`.

## Reading

- Each row matches one `(from, event)` pair and concludes `to`, `outcome`, and `emitted`.
- `absent` denotes a slot without any active claim prior to the event.
- `held`, `superseded`, and `retracted` mirror `MEMORY_CLAIM_STATUSES`.
- `superseded` and `retracted` are terminal states for a claim record.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column  | part      | from                                                                          |
| ------- | --------- | ----------------------------------------------------------------------------- |
| from    | condition | Prior claim lifecycle state (`absent`, `held`, `superseded`, `retracted`)     |
| event   | condition | Claim operation (`addSame`, `addDifferent`, `retract`, `forget`)              |
| to      | outcome   | Resulting record state (`absent`, `held`, `superseded`, `retracted`)          |
| outcome | outcome   | Call effect (`created`, `noop`, `replaced`, `retracted`)                      |
| emitted | outcome   | Post-commit claim emitter signal (`add`, `addSupersede`, `retract`, `absent`) |

## Transitions

| id        | from       | event        | to         | outcome   | emitted      | why                                                                                               | state | today |
| --------- | ---------- | ------------ | ---------- | --------- | ------------ | ------------------------------------------------------------------------------------------------- | ----- | ----- |
| claims-1  | absent     | addSame      | held       | created   | add          | Adding a claim into an absent slot inserts a held claim and emits add.                            | holds |       |
| claims-2  | absent     | addDifferent | held       | created   | add          | Adding a claim with a different value into an absent slot inserts a held claim.                   | holds |       |
| claims-3  | absent     | retract      | absent     | noop      | absent       | Retracting an absent claim returns false and emits nothing.                                       | holds |       |
| claims-4  | absent     | forget       | absent     | noop      | absent       | Forgetting a subject with an absent claim changes nothing and emits nothing.                      | holds |       |
| claims-5  | held       | addSame      | held       | noop      | absent       | Adding the same canonical value keeps the held claim active and emits nothing.                    | holds |       |
| claims-6  | held       | addDifferent | superseded | replaced  | addSupersede | Adding a different value supersedes the held claim, inserts a successor, and emits both.          | holds |       |
| claims-7  | held       | retract      | retracted  | retracted | retract      | Retracting a held claim transitions its status to retracted and emits retract.                    | holds |       |
| claims-8  | held       | forget       | retracted  | retracted | retract      | Forgetting a subject retracts its held claims and emits retract.                                  | holds |       |
| claims-9  | superseded | addSame      | superseded | created   | add          | Adding after supersession creates a new held claim while preserving the superseded record intact. | holds |       |
| claims-10 | superseded | addDifferent | superseded | created   | add          | Adding another value inserts a new held claim without mutating prior superseded history.          | holds |       |
| claims-11 | superseded | retract      | superseded | noop      | absent       | Retracting an already superseded claim returns false and leaves it superseded.                    | holds |       |
| claims-12 | superseded | forget       | superseded | noop      | absent       | Forgetting a subject leaves previously superseded claim records intact.                           | holds |       |
| claims-13 | retracted  | addSame      | retracted  | created   | add          | Adding after retraction inserts a new held claim and keeps the retracted record untouched.        | holds |       |
| claims-14 | retracted  | addDifferent | retracted  | created   | add          | Adding a distinct value creates a new held claim while preserving retracted history.              | holds |       |
| claims-15 | retracted  | retract      | retracted  | noop      | absent       | Retracting a retracted claim again is idempotent and emits nothing.                               | holds |       |
| claims-16 | retracted  | forget       | retracted  | noop      | absent       | Forgetting a subject leaves already retracted claims unchanged.                                   | holds |       |
