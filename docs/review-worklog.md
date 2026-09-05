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
- [x] Accurate exports, bounded XRK conversion, dependency updates and documentation.
- [x] Independent review, regression tests, browser verification and final saved changes.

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

Unit 5: Marker exports use measured rational frame rates, valid escaped XML and
one-frame non-drop CSV timecodes. Transcripts are preserved. XRK probing and
conversion are asynchronous and bounded; raw originals can be retried, while failed
replacements preserve working data. Pinned libxrk 0.13.0 was installed in the local
ignored virtual environment and decoded a saved XRK into 35,688 samples. All fifteen
saved CSVs still parse, totaling 883,393 samples. npm audit reported no known
vulnerabilities after resolving the remaining direct and transitive updates.

The old machine-specific import scripts have been replaced with durable, private
progress and idempotent project/clip creation. Imports stream footage and repair
missing-file references without recreating clips. Local access recovery restores
HttpOnly owner cookies through a fragment-only capability exchange. The doctor is
read-only; backup uses SQLite's backup API and refuses an existing destination.
Tracked runtime media were removed from the current index without deleting local
files or rewriting the saved snapshot's history. CI now runs typechecks, integration
tests, builds and browser scenarios from a clean install.

## Independent review judgments

Three independent reviewers examined the saved baseline and then the first four
repair commits. The follow-up checkpoint was `b7a0444`. Findings were checked against
source and reproduced where practical; agreement was corroboration, not proof.

| Decision | Finding group and agreement | Resolution |
| --- | --- | --- |
| Act on — fixed | Three reviewers: Float32 GPS errors, overlapping lap sets, moved manual crossings, late map/video lifetimes, transcription opt-in, lost import ownership and empty lap broadcasts. | Shared Float64 parser, ordered lap store, keyed media lifetimes, explicit consent, durable importer and complete workspace reconciliation. |
| Act on — fixed | Three follow-up reviewers: ambiguous delimiter failures, stale recording completions, missing lap acknowledgements and stale refresh/mutation responses. | Speculative delimiter errors are isolated; recorder completions own their original handle; one snapshot hook orders initial reads, events, reconnects and post-mutation refreshes. |
| Act on — fixed | One follow-up reviewer: separate unit rows, interrupted laps winning best time, and media-open response headers. | Units are consumed; reset-interrupted intervals remain untimed; size and streamed bytes use the same opened descriptor. |
| Act on — fixed | One follow-up reviewer: guests lose their names when local storage rejects writes. | In-memory names survive refreshes; storage is only a persistence aid. |
| Act on — fixed | Root review: atomic file replacement/deletion, guest ownership and media ranges; exports, unsafe cleanup, validation and dependency issues. | Staged uploads and durable cleanup, shared HTTP/WS authorization, bounded inputs, rational exports, safe clean and updated dependencies. |
| Act on — fixed | Structural review: coupled charts/lap policy and duplicated preview/playback. | Pure trace and lap-classification modules, separate chart renderer and one voice playback component. |
| Consider | More granular conflict handling, background CSV workers and public multi-user operation. | The current local application uses authoritative reloads and a synchronous SQLite/CSV pipeline. Those larger changes need a concrete product or performance requirement. |
| Noted | Missing historical media and orphaned metadata. | Reported and preserved; the correct footage and associations cannot be inferred from filenames alone. |
| Dismissed | No independently confirmed correctness finding was dismissed. | Cosmetic abstraction suggestions were judged by whether they removed a demonstrated ownership problem. |

## Original-data migration check

An isolated APFS clone of the saved store was opened with the new schema. Every
value in every original column remained identical for all 4 projects, 19 clips,
23 comments, 27 laps and 3 chapters. SQLite quick_check remained `ok`. The five
historical foreign-key violations (2 clips and 3 comments) were preserved, and
fourteen referenced videos remain absent. All referenced audio and telemetry files
are present; doctor found no invalid JSON, invalid stored paths or unreferenced media.
The original store was not opened by the application during this repair work.

## Verification limits

Browser coverage uses Chromium with fake microphone input and synthetic video,
including real encode/save/decode/playback. Safari/Firefox and native video-editor
imports are not certified by these tests. One real saved XRK and all saved CSVs were
checked; that doesn't establish compatibility with every AIM firmware or CSV export
variant. Large uploads, crash/power-loss recovery and hostile Internet traffic have
not received stress testing. A clean dependency audit reports known advisories at
the time of the check, not a proof that the application has no security bugs.

The architecture remains one local Node server, SQLite and a React client. The
repair gives file storage, authorization, telemetry interpretation, lap policy,
recording resources and live-state ordering explicit owners. Those are maintainable
boundaries for this product; horizontal scaling and a hosted account system are
outside the present design.


## Final acceptance

A clean archive of `c6817fe` installed from the official npm registry with `npm ci`,
passed typechecks and production build, and passed all 11 then-existing Node test
groups and all 12 browser scenarios. The last independent pass found three remaining
cases: short reset blocks, unsafe competing stale-lock recovery, and an existing-store
browser-test override. All three were fixed and covered. The final suite passes
**12 Node test groups and 12 browser scenarios**, plus typechecks/build. Browser
stores are freshly created and marked; teardown checks ownership. Import locks use
an atomic directory and unique owner entry, and are never reclaimed automatically.

The final review reported no other confirmed handoff blocker in its assigned
browser, domain/export/converter, or administration/security scopes. The npm advisory
check reported zero known vulnerabilities. All 17 historical workspaces with valid
project associations loaded over HTTP from the migrated copy; the surviving video,
telemetry chart and track map were visually inspected in Chromium. Original database
values were compared again to the saved snapshot, and all backed-up media remained
present with matching sizes. Original historical data were preserved.
