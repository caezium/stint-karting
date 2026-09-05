# Reliability review

Baseline: `4e751a3`, the saved local lap/chapter workspace, pushed to `flask-ui-port`.
The database and all media were separately cloned to the adjacent `stint-backups`
directory before changes. Tests use disposable data directories.

The existing product direction is retained: a local video/telemetry workspace
with share links, comments, voice notes, laps, chapters and editing exports.

## Work units

- [x] Safe application startup, explicit data location, migrations and test harness.
- [ ] Transactional file ownership, validated uploads, cleanup and media streaming.
- [ ] Guest identity, consistent HTTP/WebSocket authentication and resilient UI updates.
- [ ] One telemetry parser and one lap-boundary model, shared contracts and chart calculations.
- [ ] Recording/player/map lifetimes and complete error feedback.
- [ ] Accurate exports, bounded XRK conversion, dependency updates and documentation.
- [ ] Independent review, regression tests, browser verification and final saved changes.

Existing-data findings: SQLite integrity passes, but historical foreign-key
violations and fourteen missing video references predate this work. No historical
rows or unreferenced media are automatically deleted during startup or migration.

Unit 1: Express 5 / current upload and build dependencies, local-only default bind,
explicit STINT_DATA_DIR, non-destructive clean, structured errors, strict route IDs,
and migrations that only ignore already-present columns. Typecheck, production
build and the isolated HTTP startup/origin regression passed.
