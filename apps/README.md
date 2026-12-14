# apps/

| App | Status | Purpose |
| --- | --- | --- |
| `video-engine/` | ✅ active | Scene-driven Remotion engine — renders a validated Scene Plan to MP4. |
| `dashboard/` | 📋 planned | Project Dashboard UI (create/monitor/review projects) — future phase. |

Apps depend on the shared foundation in `studio/` (project schema, jobs, module
registry). Future apps get their own folder here and register themselves in
`studio/modules/definitions/`.
