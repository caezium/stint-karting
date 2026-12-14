# Stint

Stint lets drivers and coaches review karting clips together. Share an onboard clip,
step through it frame by frame with MyChron telemetry, and leave feedback pinned to
the moment you want to discuss.

## Shared clip review

![Shared clip review in Stint with onboard video, speed and RPM traces, and a timestamped coach reply](docs/screenshots/clip-review.webp)

The screenshots use Henry's onboard footage and MyChron telemetry from a GCIC X30
practice session on May 28, 2026. The coaching notes and clip discussion are examples.

## Coaching workspace

Open onboards from an SD card, compare laps, and save selected footage alongside
notes, setup changes, and reflections.

| Lap analysis | Keep selected footage |
| --- | --- |
| [![Speed, RPM, time delta, and GPS paths for two real laps](docs/screenshots/lap-comparison.webp)](docs/screenshots/lap-comparison.webp) | [![Select a lap or a time range to save as an excerpt](docs/screenshots/keep-footage.webp)](docs/screenshots/keep-footage.webp) |
| Compare laps using speed, RPM, time delta, and GPS paths. | Save a lap or several moments while leaving the full recording on the card. |

| Side-by-side playback | Coaching debrief |
| --- | --- |
| [![Two laps playing side by side in Stint](docs/screenshots/onboard.webp)](docs/screenshots/onboard.webp) | [![Saved notes, a setup entry, and a reflection](docs/screenshots/debrief.webp)](docs/screenshots/debrief.webp) |
| Watch the selected lap and its reference at the same point on track. | Return to a note's original frame and keep setup changes and reflections together. |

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

## Share a clip

1. Create a project and choose **Upload clip**. Stint copies the clip to the computer
   running the app.
2. Open the clip and attach telemetry if available. Use the sync controls to line
   up the data with the video.
3. Send the project share link to your coach. Reviewers can jump to a comment's
   frame, reply in a thread, leave voice comments, and export markers.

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
