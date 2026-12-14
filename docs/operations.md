# Running and maintaining Stint

## Local data

`server/data/` contains the SQLite database, app-owned media, and resumable import
state. Set `STINT_DATA_DIR` to an absolute path to use another store. Backups include
those files and exclude transient uploads. They reference linked camera files by
path, so keep a separate copy of any footage you want to retain in full.

`npm run doctor` checks the database and file references and reports unused files.
It exits with code 2 for missing owned files, invalid paths or JSON, or database
integrity problems. Stop the app before running `npm run backup -- /path/to/new-backup`
so media cannot change during the copy. `INCOMPLETE` marks an interrupted backup.
To test a restore, copy the completed backup to a working directory and run
`STINT_DATA_DIR=/path/to/working-copy npm start`.

When a card has moved, choose **Relink same recording** in the coaching workspace.
When an uploaded video has gone missing, use **Attach video** in the clip editor
and choose the same footage to preserve the meaning of timestamps.

## Access from another device

Use `HOST=0.0.0.0 npm start` to listen on the host's network interfaces. Open the
Mac's LAN or Tailscale address on the other device. Stint uses a single trusted host
with project links and browser cookies. The coaching workspace's local file and
logger controls require a browser on the computer running Stint.

When using a reverse proxy, set `STINT_PUBLIC_ORIGIN` to the exact external HTTPS
origin and forward WebSocket requests. Microphone access requires localhost or HTTPS.
`npm run access` lists project IDs. `npm run access -- PROJECT_ID` prints a private
owner recovery link for use by the owner. Set `STINT_URL` to change its origin.

## Batch import and exports

For the clip workspace, make a manifest with paths relative to the manifest:

```json
{
  "projectName": "Track practice",
  "clips": [
    { "name": "Morning run", "video": "morning.mp4", "telemetry": "morning.csv" }
  ]
}
```

Run `npm run import -- /path/to/session.json` while Stint is running. Keep the
manifest path and clip names stable to resume an interrupted import. If a process
was killed and left a lock directory, verify its PID has exited before removing
only that import lock. `STINT_URL` selects the target Stint server.

Open **Export markers** in the clip editor for FCPXML 1.10, marker CSV, and a
threaded text debrief. Frame exports use the footage's detected frame rate and
omit markers outside its duration. The text debrief can include off-video lap
boundaries. Pass `include=resolved` to include resolved comments or `structure=0`
to omit laps and chapters from the export endpoints.

Keyboard shortcuts in the clip editor include **Space** for playback, **N** for a
note, **L** to mark a lap, **[ / ]** to jump between laps, and **, / .** to step frames.
Clip voice notes can optionally use the browser's transcription service, which may
send audio to its provider. The coaching recorder uses a separate OpenAI opt-in.
