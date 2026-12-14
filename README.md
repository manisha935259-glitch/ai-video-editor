# AI Space Video Production Studio

A modular, cloud-based AI video production studio. AI modules will generate a validated
Scene Plan; the scene-driven Remotion engine turns that plan into a video — and **all
building, testing and rendering runs in GitHub Actions**, never on your own device.

## Repository layout

```
.
├── .github/workflows/
│   ├── ci.yml                     # install → typecheck → build → test → lint workflows
│   ├── render.yml                 # manual cloud render → MP4 + logs as artifacts
│   └── phase2.yml                 # manual research→script→storyboard→scene plan + artifacts
├── apps/
│   ├── video-engine/              # ✅ ACTIVE — scene-driven Remotion rendering engine
│   └── dashboard/                 # 📋 planned — Project Dashboard (future phase)
├── studio/                        # Foundation library (TypeScript + Zod)
│   ├── config/                    # environment + defaults loading
│   ├── project/                   # project schema, metadata, folder conventions
│   ├── jobs/                      # job status machine, execution logs, error reporting
│   ├── modules/                   # registry of all 12 architectural modules
│   ├── research/                  # ✅ Phase 2 — AI Research Engine (Wikipedia/arXiv, free)
│   ├── script/                    # ✅ Phase 2 — Script Generation (en/hinglish)
│   ├── storyboard/                # ✅ Phase 2 — Storyboard Engine
│   ├── sceneplan/                 # ✅ Phase 2 — validated Scene Plan for the engine
│   └── pipeline/                  # ✅ Phase 2 — orchestration, validation, report
├── config/studio.defaults.json    # studio-wide defaults
├── projects/<id>/                 # one folder per video project
│   ├── project.json               # metadata + video + render settings
│   ├── logs/                      # job records & execution logs (not committed)
│   ├── output/                    # rendered output (not committed)
│   └── assets/                    # project assets
├── scripts/
│   ├── project-cli.ts             # project list/create/validate/show
│   └── postprocess.mjs            # FFmpeg normalization (runs in CI)
├── tests/                         # node:test suite (runs in CI)
├── docs/                          # architecture & secrets documentation
└── Dockerfile                     # optional cloud worker image (ffmpeg + node)
```

## Requirements

- Node.js 22+ (CI and the Docker image use Node 22)
- npm
- FFmpeg in `PATH` (only needed for post-processing — CI runners include it)

## Commands

```bash
npm install                # install dependencies
npm run typecheck          # TypeScript validation
npm test                   # automated test suite
npm run ci                 # typecheck + build + tests (what CI runs)

npm run project -- list                          # list projects
npm run project -- create my-project --title "My Project"
npm run project -- validate                      # validate all projects
npm run project -- show my-project

npm run dev                # Remotion Studio preview (local preview only)

# Phase 2 — research, script, storyboard, scene plan (runs in CI; live sources
# need internet, --fixture-dir works offline):
npm run phase2 -- run --topic "Black hole" --language en --duration 6 --project example-space-explainer
npm run phase2 -- validate --project example-space-explainer
```

## Phase 2 pipeline — cloud only

**Actions → Phase 2 Pipeline → Run workflow** with `topic`, `language`
(`en`/`hinglish`), `duration_minutes` and `project_id`. It produces:

- `research.json` — structured facts with sources + verified/uncertain confidence
- `script.json` — documentary script (hooks, narration, transitions, explanations)
- `storyboard.json` — scenes with camera moves, transitions and asset needs
- `scene-plan.json` — **validated against the Remotion engine schema**
- `phase2-report.md` — human-readable summary

All uploaded as the `phase2-<project-id>` artifact. Sources are free
(Wikipedia + arXiv) — no paid APIs, no secrets required.

## Rendering — cloud only

Rendering **must** run in the cloud:

1. Open the **Cloud Render** workflow (Actions → Cloud Render → Run workflow)
2. Enter the `project_id` and whether to post-process
3. When it finishes, download the `video-<project-id>` artifact (MP4) and
   `execution-logs-<project-id>` (job logs)

> `npm run render` exists for local debugging, but production renders are executed by
> `.github/workflows/render.yml` on GitHub-hosted runners. Do not render on your
> phone or PC.

## GitHub Secrets

Phase 1 needs no secrets to run. The workflows already wire the following so later
phases can use them — add them under **Settings → Secrets and variables → Actions**:

| Secret | Used by | Purpose (later phases) |
| --- | --- | --- |
| `OPENAI_API_KEY` | CI, Cloud Render | AI research / script / storyboard |
| `STUDIO_TTS_API_KEY` | CI, Cloud Render | Voice generation |

See [docs/SECRETS.md](docs/SECRETS.md). Local equivalents go in `.env` (git-ignored),
never in git.

## Architecture

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the module registry, data flow
and phase plan. Current status: **Phase 1 (foundation) — implemented; later phases
awaiting review.**
