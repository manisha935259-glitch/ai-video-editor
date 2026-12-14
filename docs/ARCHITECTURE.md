# Architecture — AI Space Video Production Studio

Phase 1 establishes a modular foundation. Every future feature plugs into one of the
declared modules; nothing needs a new repository, backend server, Redis or a task queue.

## Design principles

1. **One repository** — apps (UI/renderers) + studio (shared foundation) live together.
2. **Cloud execution** — builds, tests and renders run in GitHub Actions only.
3. **File-based state** — a project is a folder with a validated `project.json`;
   job state and logs are files under `projects/<id>/logs/`. No database in Phase 1.
4. **Schema-first** — Zod validates every boundary (project files, scene plans, job records).
5. **Free & open source** — Remotion, React, TypeScript, Zod, FFmpeg, GitHub Actions.

## Module registry

Declared in `studio/modules/` (see `npm test` for the enforced inventory):

| Module | Status | Location | Roadmap phase |
| --- | --- | --- | --- |
| Project Dashboard | planned | — | 3 |
| Video Project Management | foundation | `studio/project/` | 1 |
| AI Research Engine | **active** | `studio/research/` | 2 |
| Script Generation | **active** | `studio/script/` | 2 |
| Storyboard Generation | **active** | `studio/storyboard/` | 2 |
| Stock Media Management | planned | — | 3 |
| AI Editing Director | planned | — | 3 |
| Voice and Audio Engine | planned | — | 4 |
| Animation Engine | planned | — | 4 |
| Video Rendering Engine | **active** | `apps/video-engine/` | 1 |
| Quality Control | planned | — | 5 |
| Export Management | foundation | `scripts/postprocess.mjs`, `render.yml` | 1 |

Status meanings: `active` = working feature · `foundation` = scaffold exists ·
`planned` = declared only.

## Data flow (target, later phases)

```
Project Dashboard (planned)
        │ creates/updates
        ▼
projects/<id>/project.json  ◄── validated by studio/project (Phase 1 ✅)
        │
        ▼
AI Research → Script → Storyboard   (Phase 2 ✅ deterministic + free sources)
        │
        ▼
Stock Media + Voice + Animation     (planned phases 3-4)
        │
        ▼
Scene Plan (Zod schema, existing)  ──► apps/video-engine renders MP4  ✅
        │                                   │
        ▼                                   ▼
Quality Control (planned)            GitHub Actions artifact upload ✅
        │
        ▼
Export Management (post-process ✅) → final MP4 artifact
```

## Job execution model (Phase 1)

- `studio/jobs` defines the state machine: `queued → running → succeeded | failed | cancelled`
  (failed jobs may re-queue for retry).
- Every run writes `logs/job-<id>.json` (machine-readable record) and
  `logs/job-<id>.log` (human-readable execution log).
- Failures produce a structured error report: `{message, phase, stack?, details?}`.
- There is no queue/worker infrastructure — GitHub Actions *is* the executor.

## Project folder contract

```
projects/<id>/
├── project.json   # schemaVersion, id, title, status, metadata, video, render,
│                  # + reserved slots: research, script, storyboard (null in Phase 1)
├── logs/          # job records + execution logs (git-ignored, CI artifacts)
├── output/        # rendered files (git-ignored, CI artifacts)
└── assets/        # future media inputs (git-ignored except .gitkeep)
```

Created by `npm run project -- create <id>`; validated by
`npm run project -- validate` (also run by the Cloud Render workflow).

## CI/CD workflows

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| `ci.yml` | push/PR to `main`, manual | install → typecheck → build → test → actionlint → secrets presence check |
| `render.yml` | **manual only** | validate project → render MP4 → post-process → upload video + logs artifacts |

Both run on `ubuntu-latest` (GitHub-hosted). Secrets are passed step-scoped via
`${{ secrets.* }}` and never echoed.

## Phase 2 pipeline (research → script → storyboard → scene plan)

```
npm run phase2 -- run --topic "<topic>" [--language en|hinglish] [--duration <min>] --project <id>
npm run phase2 -- validate --project <id>
```

- **Research** (`studio/research`): free sources only — Wikipedia MediaWiki API
  (English or Hindi) + arXiv Atom API. Deterministic sentence extraction,
  category classification (date/number/scientific/event/definition) and
  confidence scoring: `verified` = corroborated by >=2 independent sources and
  not hedged; `uncertain` = single-source or hedged language. No LLM, no keys.
- **Script** (`studio/script`): claim-free template scaffolding (English +
  Hinglish packs) with fact sentences embedded **verbatim** — factual
  consistency is structural, not hoped for. Duration target drives the word
  budget; coverage stats record used/unused verified facts.
- **Storyboard** (`studio/storyboard`): per-scene duration from narration word
  counts, camera moves, transitions, captions, and asset requirements
  (`stock-footage`, `scientific-illustration`, `2.5d-animation`, `3d-style`)
  for the future Stock Media module.
- **Scene plan** (`studio/sceneplan`): converts the storyboard into the engine's
  own `scenePlanSchema` (imported, not modified) and hard-parses before
  returning — unvalidated output never leaves the function. Output shape matches
  `sample-props.json` (`{ "plan": ... }`).
- Outputs land in `projects/<id>/` (`research.json`, `script.json`,
  `storyboard.json`, `scene-plan.json`, `phase2-report.md`) and fill the Phase 1
  reserved slots in `project.json` (status → `ready`).
- Execution logs: each stage writes a Phase 1 job record (succeeded/failed with
  structured error reports) to `projects/<id>/logs/`.

Cloud execution: **Phase 2 Pipeline** workflow (manual dispatch) runs the whole
pipeline on a hosted runner and uploads all outputs as artifacts.

## Extension guide for later phases

1. Promote the module in `studio/modules/definitions/<module>.ts`
   (`planned → foundation → active`) and set its `location`.
2. Add phase payloads into the reserved `project.json` slots with their own Zod schema.
3. Emit jobs through `studio/jobs` so status/logs/error reporting stay consistent.
4. Extend `render.yml` (or add workflows) — keep rendering cloud-only.
5. Tests must cover new schemas; `ci.yml` already runs everything.
