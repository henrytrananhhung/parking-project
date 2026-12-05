# Documentation

| Folder | Contents |
|---|---|
| [design/](design/) | How the system works and why |
| [operations/](operations/) | Setting up, sizing and rolling back the GCP environment |
| [project/](project/) | Requirement traceability |
| presentation/ (develop branch only) | Decks, demo videos, run evidence and the interactive walkthrough ([index at 4586b36](https://github.com/henrytrananhhung/parking-project/blob/4586b361847b53f55dc18ebe7f4a5a8594591e9b/docs/presentation/README.md)) |

Instructions for scripts stay beside the scripts: [infra/README.md](../infra/README.md),
[infra/load-test/README.md](../infra/load-test/README.md), [infra/gcp/monitoring/](../infra/gcp/monitoring/).

## design/

| Document | Contents |
|---|---|
| [architecture.md](design/architecture.md) | Components, configuration, ordering guarantees |
| [reservation-flow.md](design/reservation-flow.md) | Reservation request flow: sequence diagrams, Redis keys, PostgreSQL data |
| [decisions.md](design/decisions.md) | Decision log and questions pending mentor confirmation |

## operations/

| Document | Contents |
|---|---|
| [m3-gcp-setup.md](operations/m3-gcp-setup.md) | M3 infrastructure steps (Cloud SQL, Memorystore), costs, rollback; used with `infra/gcp/setup-redis-and-cloud-sql.ps1` |
| [cost-optimization.md](operations/cost-optimization.md) | Infrastructure cost work: measurements, changes, trade-offs, rollback |

## project/

| Document | Contents |
|---|---|
| [phase1-status.md](https://github.com/henrytrananhhung/parking-project/blob/4586b361847b53f55dc18ebe7f4a5a8594591e9b/docs/project/phase1-status.md) (develop branch only) | Phase 1 status and open items |
| [ai-log.md](https://github.com/henrytrananhhung/parking-project/blob/4586b361847b53f55dc18ebe7f4a5a8594591e9b/docs/project/ai-log.md) (develop branch only) | AI usage log |
| [requirement-verification.md](project/requirement-verification.md) | Each requirement, how it is met, and its evidence |

## Moved paths

Finished decks, videos, run evidence and older commits show the paths before a move. They are not edited; use this
table to find the current file.

| Moved on | Old path | Current path |
|---|---|---|
| 2026-12-05 | `docs/architecture.md` | `docs/design/architecture.md` |
| 2026-12-05 | `docs/reservation-flow.md` | `docs/design/reservation-flow.md` |
| 2026-12-05 | `docs/decisions.md` | `docs/design/decisions.md` |
| 2026-12-05 | `docs/m3-gcp-setup.md` | `docs/operations/m3-gcp-setup.md` |
| 2026-12-05 | `docs/cost-optimization.md` | `docs/operations/cost-optimization.md` |
| 2026-12-05 | `docs/presentation/requirement-verification.md` | `docs/project/requirement-verification.md` |

When a file moves, add a row here and update the active references; leave finished deliverables as they are.

Moves whose target is only on the develop branch (Phase 1 status, AI log, decks, demo tools, load-test backups) are listed in
the [develop copy of this table](https://github.com/henrytrananhhung/parking-project/blob/4586b361847b53f55dc18ebe7f4a5a8594591e9b/docs/README.md#moved-paths).
