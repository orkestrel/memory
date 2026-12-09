# Contraction

Pairs `@orkestrel/interpret`'s `collectContestedFields` with AGM belief contraction through `MemoryClaimManager.retract`.

## Reading

- Each row matches `(reason, claim)` and concludes `contested`, `action`, and `emitted`.
- `CONTESTED_REFUSAL_REASONS` (`conflict`, `correction`, `negation`, `tie`, `dimension`, `part`) identify contested belief fields.
- Non-contested refusals (`unanchored`) and `absent` refusals keep existing held claims untouched.
- `state` is `holds` when the current implementation satisfies the rule.

## Axes

| column    | part      | from                                                                                                                     |
| --------- | --------- | ------------------------------------------------------------------------------------------------------------------------ |
| reason    | condition | Interpretation refusal reason (`conflict`, `correction`, `negation`, `tie`, `dimension`, `part`, `unanchored`, `absent`) |
| claim     | condition | Matching claim status before contraction (`held`, `retired`)                                                             |
| contested | outcome   | Whether `collectContestedFields` selects the field (`yes`, `no`)                                                         |
| action    | outcome   | Resulting claim mutation (`retracted`, `kept`)                                                                           |
| emitted   | outcome   | Emitted claim retraction event (`retract`, `absent`)                                                                     |

## Rules

| id             | reason     | claim   | contested | action    | emitted | why                                                                              | state | today |
| -------------- | ---------- | ------- | --------- | --------- | ------- | -------------------------------------------------------------------------------- | ----- | ----- |
| contraction-1  | conflict   | held    | yes       | retracted | retract | Conflict refusal contests the field and retracts the matching held claim.        | holds |       |
| contraction-2  | conflict   | retired | yes       | kept      | absent  | Conflict refusal skips already retired claims cleanly without emitting.          | holds |       |
| contraction-3  | correction | held    | yes       | retracted | retract | Correction refusal contests the field and retracts the prior held claim.         | holds |       |
| contraction-4  | correction | retired | yes       | kept      | absent  | Correction refusal preserves already retired claims without re-emitting.         | holds |       |
| contraction-5  | negation   | held    | yes       | retracted | retract | Negation refusal contests the field and retracts the held claim.                 | holds |       |
| contraction-6  | negation   | retired | yes       | kept      | absent  | Negation refusal keeps already retired claims untouched.                         | holds |       |
| contraction-7  | tie        | held    | yes       | retracted | retract | Tie refusal contests the field and retracts the ambiguous held claim.            | holds |       |
| contraction-8  | tie        | retired | yes       | kept      | absent  | Tie refusal preserves already retired claims cleanly.                            | holds |       |
| contraction-9  | dimension  | held    | yes       | retracted | retract | Dimension refusal contests the field and retracts the mismatched held claim.     | holds |       |
| contraction-10 | dimension  | retired | yes       | kept      | absent  | Dimension refusal keeps already retired claims untouched.                        | holds |       |
| contraction-11 | part       | held    | yes       | retracted | retract | Part refusal contests the field and retracts the contested held claim.           | holds |       |
| contraction-12 | part       | retired | yes       | kept      | absent  | Part refusal preserves already retired claims without emitting.                  | holds |       |
| contraction-13 | unanchored | held    | no        | kept      | absent  | Unanchored refusal is outside contested reasons and keeps the held claim active. | holds |       |
| contraction-14 | unanchored | retired | no        | kept      | absent  | Unanchored refusal preserves already retired claims untouched.                   | holds |       |
| contraction-15 | absent     | held    | no        | kept      | absent  | Missing refusal returns no contested fields and preserves held claims.           | holds |       |
| contraction-16 | absent     | retired | no        | kept      | absent  | Missing refusal keeps already retired claims unchanged.                          | holds |       |
