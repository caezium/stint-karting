# Reliability review

Baseline: `4e751a3`, the saved local lap/chapter workspace, pushed to `flask-ui-port`.
The database and all media were separately cloned to the adjacent `stint-backups`
directory before changes. Tests use disposable data directories.

The existing product direction is retained: a local video/telemetry workspace
with share links, comments, voice notes, laps, chapters and editing exports.

## Work units

- [x] Safe application startup, explicit data location, migrations and test harness.
- [x] Transactional file ownership, validated uploads, cleanup and media streaming.
- [x] Guest identity, consistent HTTP/WebSocket authentication and resilient UI updates.
- [x] One telemetry parser and one lap-boundary model, shared contracts and chart calculations.
- [x] Recording/player/map lifetimes and complete error feedback.
- [ ] Accurate exports, bounded XRK conversion, dependency updates and documentation.
- [ ] Independent review, regression tests, browser verification and final saved changes.

Existing-data findings: SQLite integrity passes, but historical foreign-key
violations and fourteen missing video references predate this work. No historical
rows or unreferenced media are automatically deleted during startup or migration.

Unit 1: Express 5 / current upload and build dependencies, local-only default bind,
explicit STINT_DATA_DIR, non-destructive clean, structured errors, strict route IDs,
and migrations that only ignore already-present columns. Typecheck, production
build and the isolated HTTP startup/origin regression passed.

Unit 2: Uploads use unique staged files and a SQLite commit before old-file
cleanup; rejected replacements retain the prior attachment. Deletion records a
durable cleanup queue for complete clip/project/comment trees. Media range
handling is shared. Guest identity is a hashed random cookie secret, HTTP and
WebSockets share cookie authentication, and voice comments are created in one
multipart request. HTTP mutation results update comment state immediately.
Typecheck/build pass; integration probes cover atomic replacement, two guests
with identical names, denied audio overwrite, voice rollback, cookie-authenticated
WebSockets, range requests, invalid input and complete media cleanup.

Unit 3: Shared workspace owns CSV interpretation and API/event contracts. GPS
and timelines retain Float64 precision; aliases match exact normalized names,
units convert once, quoting is supported and reversed/duplicate times are
rejected. All 15 saved CSVs (883,393 samples) parsed successfully. Lap-store
operations own complete ordered boundary sets and preserve manual crossings.
DataPanel is split into chart rendering and pure trace calculations; replacing
telemetry is available without removing the old attachment first. Seven test
groups, typecheck and build pass, including numerical GPS/interpolation tests.

Unit 4: A single workspace endpoint supplies consistent initial/reconnect state;
HTTP acknowledgements render independently of the socket. Recording resources
have one lifecycle owner, including pending starts and failed audio setup.
Transcription requires a new explicit opt-in with disclosure. Player/map
listeners follow media lifetime, frame controls use detected frame rates, and
N focuses a note at the actual paused frame. Missing videos can be reattached
to their existing clips. Six Chromium browser scenarios pass, including real
record/save/playback, microphone cleanup, painted GPS map, late video attachment,
guest posting with blocked sockets and reconnect catch-up without a reload.
Typecheck/build and all seven Node test groups also pass.
