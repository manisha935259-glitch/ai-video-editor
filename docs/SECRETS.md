# Secrets & Environment Configuration

## Principles

- **Never commit secrets.** `.env` is git-ignored; `.env.example` documents the names only.
- **GitHub Actions uses repository Secrets** (Settings → Secrets and variables → Actions),
  injected step-scoped via `${{ secrets.NAME }}`.
- **Never echo secret values.** Workflows only print whether a secret *is configured*.
- Phase 1 and Phase 2 require **no secrets** (CI, render and the Phase 2 pipeline
  all pass without any configured) — the wiring exists so later phases drop in
  without re-architecting.

## Repository secrets (GitHub Actions)

| Secret name | Wired in | Needed from | Purpose |
| --- | --- | --- | --- |
| `OPENAI_API_KEY` | `ci.yml`, `render.yml` | later phases (optional) | Reserved — Phase 2 uses free deterministic engines instead |
| `STUDIO_TTS_API_KEY` | `ci.yml`, `render.yml` | Phase 4 | Voice / narration synthesis |

Adding a secret:

1. GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**
2. Reference it only inside the step that needs it:
   ```yaml
   - name: Generate script
     env:
       OPENAI_API_KEY: ${{ secrets.OPENAI_API_KEY }}
     run: node scripts/...
   ```
3. Add the name to `.env.example` so local tooling knows it exists.

## Local environment variables

Copy `.env.example` to `.env` (git-ignored) for local tooling only:

```bash
cp .env.example .env
```

| Variable | Default | Meaning |
| --- | --- | --- |
| `STUDIO_PROJECTS_DIR` | `projects` | Root folder holding projects |
| `STUDIO_OUTPUT_ROOT` | `out` | Root folder for rendered artifacts |
| `STUDIO_ENVIRONMENT` | `development` (`ci` auto-set in Actions) | Runtime environment flag |
| `STUDIO_FFMPEG_PATH` | `ffmpeg` | FFmpeg binary used by post-processing |
| `STUDIO_ARTIFACT_RETENTION_DAYS` | `14` | CI artifact retention |

## Workflow behaviour with missing secrets

- Unset secrets resolve to empty strings — CI and Cloud Render still succeed in Phase 1.
- The CI "secrets presence check" step prints `yes/no` only, so you can see what is
  configured without exposing values.
