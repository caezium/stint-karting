# Stint

Stint is a local workspace for karting debriefs. Open onboard video directly from an
SD card, compare two MyChron laps, and keep notes, setup changes, and selected footage
together.

## Stint in action

![Two laps from Henry's practice session playing side by side in Stint](docs/screenshots/onboard.webp)

The footage and MyChron telemetry are from Henry's practice session. The coaching
notes and clip discussion are examples.

| Lap analysis | Keep selected footage |
| --- | --- |
| [![Speed, RPM, time delta, and GPS paths for two real laps](docs/screenshots/lap-comparison.webp)](docs/screenshots/lap-comparison.webp) | [![Select a lap or a time range to save as an excerpt](docs/screenshots/keep-footage.webp)](docs/screenshots/keep-footage.webp) |
| Compare laps using speed, RPM, time delta, and GPS paths. | Save a lap or several moments while leaving the full recording on the card. |

| Coaching debrief | Shared clip review |
| --- | --- |
| [![Saved notes, a setup entry, and a reflection](docs/screenshots/debrief.webp)](docs/screenshots/debrief.webp) | [![Onboard playback with frame-pinned feedback, a reply thread, and telemetry](docs/screenshots/clip-review.webp)](docs/screenshots/clip-review.webp) |
| Return to a note's original frame and keep setup changes and reflections together. | Review a clip frame by frame and discuss specific moments. |

## Run on a Mac

Install Node.js **22.16 or later** and FFmpeg. From the repository folder, double-click
**Stint.command**, or run:

```sh
npm ci
npm start
```

Open [Stint on this Mac](http://127.0.0.1:4040). Keep the Terminal window open while
you work. Use the same browser and address each time because project ownership is
stored in browser cookies.

## Review a session

1. Create a project and choose **Open coaching workspace**.
2. Enter a session name, driver, and track. Create the session with or without telemetry.
   To import telemetry, choose a CSV or MyChron file and click **Import session**.
3. Choose **Open onboard in place** and select the camera file. Set the video offset
   to align it with telemetry. A positive offset means the camera started first.
4. Compare a lap with your best or another driver's lap. Stint shows speed, RPM, time
   delta, and GPS paths where those channels are available.
5. Save notes, setup changes, or reflections. Use **Keep selected footage** to save
   one or more ranges as a video. Edits leave the source on the card, and saved notes,
   telemetry, and excerpts remain available when you remove it.

For shared, frame-by-frame review, use **Upload clip** on the project page. This
creates a copy on the computer running Stint. Project share links open those clips,
along with timestamped feedback, voice comments, and marker export tools.

### MyChron files

CSV imports work directly. For XRK, XRZ, or DRK conversion, install the pinned decoder:

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r server/requirements-xrk.txt
```

Stint detects `.venv`. You can also set `STINT_XRK_PYTHON` to a Python executable with
libxrk installed. If conversion fails, Stint retains the original for a retry.
**Download from MyChron** is experimental. Direct download from a real MyChron 6 2T
and numerical agreement with RaceStudio still need hardware verification. Lap
comparison currently estimates position from speed and scales it to each lap's length.

### Optional AI drafts

**Record debrief locally** saves audio and the laps and footage reviewed during it.
To enable OpenAI drafts, copy `.env.example` to `.env.local`, set
`STINT_OPENAI_API_KEY`, and launch with **Stint.command**. Stint sends audio for
transcription and the transcript for drafting only when you opt in for a saved
recording. Review and edit the suggested entries before saving them to your history.
Live OpenAI output still needs an end-to-end check with a configured account.

## Data and sharing

The default store is `server/data/`. Set `STINT_DATA_DIR` to use a different folder.
Stint keeps the database, imported telemetry, debrief audio, uploaded clips, and
retained excerpts there. The app reads linked camera videos from their original path.
Keep your SD card or a separate copy of the source footage.

```sh
npm run doctor
npm run backup -- /absolute/path/to/a-new-backup-folder
npm run access -- PROJECT_ID
```

Stop Stint before taking a backup so media cannot change during the copy. Keep the
owner recovery link from `npm run access` private. Use the project share link for
guest clip reviews. Stint binds to the current computer by default. The
[operations guide](docs/operations.md) covers LAN access, data recovery, and clip
exports.

## Development

```sh
npm ci
npm run dev
npm run typecheck
npm test
npx playwright install chromium
npm run test:browser
```

The React app is in `web/`, the Express and SQLite server is in `server/`, and
telemetry parsing and API types are in `shared/`. Tests use disposable stores
and synthetic media. See the [implementation notes](docs/coaching-implementation.md)
for details and [third-party notices](THIRD_PARTY_NOTICES.md) for the MyChron protocol
reference.
