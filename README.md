# Stint

A local workspace for reviewing race footage: projects contain clips, synced telemetry,
laps, chapters, and frame-pinned comments with optional drawings and voice notes.
SQLite holds the metadata; ordinary files hold the media. Sharing uses project links,
with no hosted account service.

## Run

Use Node **22.16 or newer** and npm. Install `ffmpeg` to provide `ffprobe`, which
validates uploaded footage and reads its duration, dimensions, and frame rate.

```sh
npm ci
npm start
```

Open **http://127.0.0.1:4040**. Keep using the same hostname: browser access cookies
for `localhost` and `127.0.0.1` are separate. Without `ffprobe`, uploads remain
possible, but frame stepping and frame-marker exports require detected timing.

```sh
npm run dev        # React development server at http://localhost:5180
npm run typecheck
npm test           # Pure calculations + isolated HTTP/SQLite/media integration
npm run build
npx playwright install chromium
npm run test:browser
```

Tests create disposable stores; they never use your normal `server/data` directory.
`npm run clean` removes only compiled output. It does **not** reset user data.
If the port is occupied, stop the instance you started or choose `PORT=4041`.

## Ownership and sharing

Creating a project gives that browser a private HttpOnly owner cookie. A project
share link grants access to all its clips, including media and exports. Guests can
comment and resolve feedback; content edits and deletion require the original
guest identity or the owner. Guest identities use random browser cookies, so two
people choosing the same display name cannot edit each other's notes. Old guest
comments without an identity can only be edited by the owner.

If you lost your browser cookies or used the old import scripts, recover ownership
from the computer holding the database:

```sh
npm run access                  # List project IDs and names
npm run access -- PROJECT_ID     # Print a private owner-recovery link
```

Open that link yourself. It grants full owner access and should not be shared.
Its key is carried in the URL fragment, removed from browser history on opening,
and exchanged for an HttpOnly cookie. Share the ordinary project link with guests.

The server binds to `127.0.0.1` by default. For another device to connect, explicitly
choose `HOST=0.0.0.0` and use this Mac's LAN address in the link. For a reverse proxy,
set `STINT_PUBLIC_ORIGIN` to the exact external origin and use HTTPS. HTTP and
WebSocket requests share the same origin and cookie checks. Voice recording needs
a browser secure context (localhost or HTTPS), so plain HTTP over a LAN won't offer
microphone access. This remains a single-server application with capability links,
not an account system for a public multi-tenant service.

Voice transcription is **off by default**. Enabling it opts into the browser's
speech service, which can send audio to an external provider; Chrome uses Google.
Recording and playback do not require transcription.

## Data, backups and recovery

The default store is `server/data/`; `STINT_DATA_DIR=/absolute/path` selects another
store. It contains `stint.db`, `videos/`, `audio/`, `telemetry/`, legacy `thumbs/`,
transient `uploads/`, and private import progress in `imports/`. Runtime data is
excluded from Git. A source-code push is **not a data backup**.

```sh
npm run doctor                   # Read-only integrity, references and missing-file report
# Stop Stint before copying the database and media as a complete set:
npm run backup -- /absolute/path/to/a-new-backup-directory
```

Doctor exits with code 2 when it finds missing files, invalid JSON/paths or database
integrity/reference problems. Unreferenced files are reported without deletion.
Backup uses SQLite's online backup API, copies all durable files, verifies the new
database, and refuses an existing destination. An `INCOMPLETE` marker identifies
a failed/interrupted copy. Stopping the app ensures media cannot change during it.

To open a restored backup without overwriting another store, copy it to your chosen
working location and run `STINT_DATA_DIR=/that/location npm start`. The same variable
applies to doctor, backup, access and import. Startup migrations add missing schema
without deleting historical orphaned rows. Keep a backup before opening an older
store with a newer version.

A missing video is shown in its existing clip. Use **Attach video** to restore or
replace it while retaining annotations and telemetry. Choose the same footage to
retain the meaning of its timestamps. Missing original bytes cannot be reconstructed
from SQLite or from a filename.

## Import a session

Create a JSON manifest; file paths are relative to the manifest:

```json
{
  "projectName": "Track practice",
  "clips": [
    { "name": "Session 1", "video": "session-1.mp4", "telemetry": "session-1.csv" },
    { "name": "Session 2", "telemetry": "session-2.xrk" }
  ]
}
```

With Stint running, use `npm run import -- /path/to/session.json`. Rerunning the same
manifest resumes its project and clips. Creation keys are saved before requests;
completed attachment checkpoints include source size/mtime and the server filename.
A missing video on disk is uploaded again, even if SQLite still records a filename.
Clips need unique names within a manifest; keep those names and the manifest's path
stable when resuming. Concurrent imports of the same manifest are refused. If an
import was forcibly killed, its lock directory remains: check the recorded PID,
remove that directory only after confirming the process has stopped, then rerun.
Locks are never reclaimed automatically by a competing importer. Large
videos are streamed from disk instead of read into a single memory buffer.

The default server is `http://127.0.0.1:4040`; set `STINT_URL` for another origin.
Import state stores owner access with file mode 0600 and is included in data backups.
The old machine-specific Conghua shell scripts are superseded by this importer.

## Telemetry, laps and charts

CSV parsing is shared by the server and browser. It supports comma, semicolon and
tab delimiters, quoted fields/newlines, metadata before the header, inline units
and separate unit rows. It requires a numeric time column plus a recognized channel;
timestamps must increase strictly. Time converts to seconds, speeds in m/s or mph
convert to km/h, and GPS coordinates retain 64-bit precision. AIM, RaceBox and GoPro
exports vary: a format label does not imply support for every vendor/export version.

Raw AIM `.xrk`, `.xrz` and `.drk` need Python with [libxrk](https://github.com/m3rlin45/libxrk).
To install the tested decoder in a project-local environment:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements-xrk.txt
```

Stint detects this environment automatically. For another existing environment,
set `STINT_XRK_PYTHON=/path/to/venv/bin/python` (or `STINT_XRK_VENV`). Converter probes
and subprocesses are bounded and asynchronous. Failed replacements preserve the
previous attachment. An initial binary whose conversion fails stays attached; use
**Convert again** after configuring the converter, or upload a CSV export.

Lap-counter transitions create boundaries automatically. Press **L** to mark a
crossing manually. Re-detection retains manual crossings and normalizes one ordered,
non-overlapping boundary set. Logger out laps, final partial laps, intervals interrupted
by a counter reset and suspiciously short laps cannot win “best lap.” Manual first
crossings can. Removing telemetry preserves manual crossings at their video times.

`video time = data time + sync offset`. A positive offset means the telemetry begins
later in the video. Align with **Mark t=0 here**, or nudge the offset. Lap comparison
uses GPS distance and interpolated elapsed time; gaps in GPS don't invent distance.
Charts and the track map share one parsed dataset.

Keys: **Space** play/pause; **N** focus a note at the current frame; **L** mark lap;
**[ / ]** previous/next lap; **, / .** step by the detected video frame rate.

## Exports

The export menu offers FCPXML 1.10, a generic marker CSV, and a threaded text debrief.
Frame exports require the video's actual frame rate; they never assume 30 fps.
FCPXML uses rational frame times and an original-media reference. CSV uses non-drop
frame timecode and one-frame marker durations. XML text is escaped after truncation;
voice transcripts are included. Markers outside the footage are omitted from frame
exports, while the text debrief can show off-video lap boundaries.

Resolved comments are excluded by default. Export endpoints accept
`?include=resolved` and `?structure=0` to include resolved comments or omit laps/chapters.
FCPXML is intended for Final Cut Pro; other editors and CSV importers have different
schemas. Native editor import has not been verified by the automated suite.

## Structure

- `shared/src/contracts.ts` owns API and event types; `shared/src/telemetry.ts` owns CSV interpretation.
- `server/src/routes/` owns HTTP orchestration and boundary validation. `auth.ts` is shared with WebSockets.
- `files.ts` owns staging, publication and a durable deletion queue. Failed uploads can't replace a working attachment.
- `lap-store.ts` owns complete boundary sets and time rebasing; `exports.ts` owns frame/text calculations.
- `web/src/lib/useLiveSnapshot.ts` reconciles reads, reconnects and mutation completion. Delayed responses can't roll back live events.
- Recording and telemetry hooks own their resources. `DataPanel` coordinates charts; `TelemetryCharts` renders them and `traces.ts` handles calculations.

SQLite access is synchronous and the app is designed for a single local server.
Large CSV parsing still uses memory proportional to the file and can occupy the
server while parsing; the upload ceiling is 200 MB. Runtime media limits are 30 GB
per video (`STINT_MAX_VIDEO_GB` overrides it) and 50 MB per voice note.

See [the review and validation record](docs/review-worklog.md) for the saved baseline,
repairs, checks and remaining limitations.
