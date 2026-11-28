# AIPA Workbench

Personal workbench: a control plane that dispatches tasks to agents running on your own machines
(WorkBuddy / DeepSeek Harness / Trae), enforces gates, verifies results, and keeps an append-only
ledger. It does not execute tasks itself, does not relay traffic, and is not an IDE.

## Versioning

Every release and every build carries a version in the form:

```
vX.Y-YYYYMMDD-HHMMSS
```

Example: `v0.1-20261128-150300`. The version is shown in the UI footer and served by the API at
`GET /version`. Git tags use the same string, so a screenshot or a ledger entry can always be traced
back to an exact commit and build time.

| Part | Meaning |
|---|---|
| `X` | Product milestone: `0` prototype, `1` first usable control plane, `2` multi-executor, ... |
| `Y` | Iteration within the milestone |
| `YYYYMMDD-HHMMSS` | Local build time (Asia/Shanghai), so two builds on the same day never collide |

Rules:

- Bump `Y` for every merged change; bump `X` only for a milestone.
- A release tag must match `VERSION` exactly; CI rejects a mismatch.
- Ledger entries and task cards record the workbench version that produced them.

## Repository layout

```
prototype/        static HTML UI preview (design reference, no backend)
docs/             design notes shared with the AIPA instance
server/           control plane (planning)
adapters/         executor adapters: workbuddy, dsh, native
packages/         shared protocol types (planning)
VERSION           current version string
```

## Status

- 2026-11-28: UI prototype (today + task detail), version rule fixed, repository created.
- 2026-11-28: protocol v0.1 — work item / execution / artifact / approval / ledger / permission,
  state machine, adapter contract; JSON Schemas and examples under `protocol/`.
- 2026-11-28: server v0 — zero-dependency control plane (`server/`), action endpoints,
  server-enforced transitions, append-only ledger, 8 tests passing.
- 2026-11-28: adapter v0 — DSH ACP client (dapters/dsh/), POST /work-items/:id/run, async dispatch, ledger executed; real end-to-end run answered in 3.4s.
- 2026-11-28: artifacts + independent verification — git diff/status captured with sha256; POST /work-items/:id/check runs acceptance commands and moves pass/fail; real e2e reached done.
- 2026-11-28: live UI — server serves web/, today page groups by state, detail runs/verifies/closes tasks; 16 tests passing.
- 2026-11-29: v1.0 — three real tasks delivered through the control plane (project filter, read-only analysis, acceptance results); checks persist and render; 17 tests passing. WorkBuddy adapter is written but blocked on vendor login.

## Relation to AIPA

AIPA (the personal instance) owns memory, evidence, and long-term review. Workbench owns dispatch,
gates, and the ledger. They talk over an API; workbench does not import AIPA code.
