# Project Dashboard — planned (Phase 3)

This folder is a reserved placeholder for the **Project Dashboard** web UI:

- create / list / open video projects
- show job status, execution logs and error reports
- trigger cloud renders (via GitHub Actions API)

Phase 1 deliberately ships no UI. The data it will read already exists:

- `projects/<id>/project.json` — validated by `studio/project`
- `projects/<id>/logs/job-*.json` — job records from `studio/jobs`

Do not add backend servers or databases; the dashboard reads the file-based
foundation (or a thin static export of it) and dispatches GitHub Actions workflows.
