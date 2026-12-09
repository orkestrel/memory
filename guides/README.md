# Guides

A dual-axis index into this repository's guides — by concept, and by directory (`.claude/rules/documentation.md` § Parity).

## By concept

| Concept | Spec                     | Source                    | Tests                                 |
| ------- | ------------------------ | ------------------------- | ------------------------------------- |
| Memory  | [`memory.md`](memory.md) | [`src/core`](../src/core) | [`tests/src/core`](../tests/src/core) |

## By directory

| Directory  | Guide                    |
| ---------- | ------------------------ |
| `src/core` | [`memory.md`](memory.md) |

## Dependency reference

[`guide.md`](guide.md) is a byte-identical mirror of the guide for `@orkestrel/guide` — the devDependency powering this repository's guides-parity test suite (`tests/guides.test.ts`).

[`scaffold.md`](scaffold.md) is a byte-identical mirror of the guide for `@orkestrel/scaffold` — the devDependency that compiles shared repository files into the tree.

## See also

- [`AGENTS.md`](../AGENTS.md) — the coding contract and its rule map.
