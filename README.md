# Stint

> Frame-pinned comments on race clips. Brutalist, fast, local.

Stint is the lean cousin of [lawn.video](https://github.com/pingdotgg/lawn) — same shape (Project → Clip → threaded resolvable comments + share links), but stripped of every hosted dependency. No Convex, no Clerk, no Mux, no S3, no Stripe. Runs on a single Node process with SQLite + filesystem, with a Vite/React frontend bundled in.

Sibling to `../onboard/`. Onboard is one karting session per video with category tags; Stint is a project workspace holding many clips with simple threaded comments. Pick whichever shape fits the review you're doing.

## Stack

- Node 22+ (uses `node:sqlite`, no native build)
- Express + raw `ws`
- React 18 + Vite + Tailwind v4
- One npm script to run it all

## Run

```bash
npm install
npm run start
```

Open http://localhost:4040/.

Hot-reload dev (web :5180 with API proxy to server :4040):

```bash
npm run dev
```

Override the per-video upload ceiling (default 30 GB):

```bash
STINT_MAX_VIDEO_GB=80 npm run start
```

If `EADDRINUSE: :4040`:

```bash
lsof -ti :4040 | xargs kill -9
```

## Data model

```
project
└── clip (many, ordered)
    ├── comment (many, threaded via parent_comment_id, resolvable)
    ├── lap (many, timed — from the logger's lap counter or marked by hand)
    └── chapter (many, named ranges over the video)
```

One share token per project. Anyone with the link sees every clip in the project and can comment with just a name — no account.

Workflow status per clip (`review` → `rework` → `done`) so a project view shows you what's still open.

## Laps

Laps get timed three ways, in order of how little work they cost you:

1. **From the logger.** Uploading a CSV with a lap counter (AIM's `Lap`, RaceBox,
   anything that's seen a beacon) fills the lap list automatically. Boundaries
   are the samples where the counter changes.
2. **By hand.** Press `L` each time you cross the line. That closes the open lap
   and starts a new one.
3. **Re-derive.** "From logger" in the Laps panel rebuilds the auto laps, for
   after a re-sync or a re-upload. Hand-marked laps survive it.

Laps are stored in *data* time, so re-aligning the telemetry slides them with it
(`video_t = data_t + syncOffset`).

Three kinds of block are excluded from "best lap", because none is a lap measured
between two line crossings — each stays visible in the list, tagged:

- the first block (`out`) — logging began mid-lap
- an incomplete final block (`--`) — recording stopped before the line
- anything more than 15% under your median lap (`?`) — a beacon that
  double-fires or a counter that skips reports laps you didn't actually drive

Lap-to-lap comparison: click the ✓ on any lap to make it the reference. The
charts switch to the distance axis, overlay that lap in blue under the current
one in green, and add a Δt trace showing where the time actually went. The delta
needs the distance axis to mean anything — against time, elapsed-time-at-time-*t*
is *t* in both laps, so the delta would be identically zero.

Keys: `L` mark lap · `[` / `]` previous / next lap · `,` / `.` frame step ·
`N` note · space play/pause.

## Exports

Per clip, owner-only:

- `/api/clips/:id/markers.fcpxml` — FCPXML with one marker per comment, lap and chapter
- `/api/clips/:id/markers.csv` — Premiere/Resolve marker CSV
- `/api/clips/:id/comments.txt` — plain text dump, led by the lap table

Resolved comments excluded by default; add `?include=resolved` to keep them.
Laps and chapters are included by default; add `?structure=0` to leave them out.
Laps that a sync offset places outside the video are listed as `off-video` rather
than stacked onto frame one.

## Local data

Everything in `server/data/`:

- `stint.db` — SQLite
- `videos/` — uploaded files
- `thumbs/` — generated poster frames

Reset: `npm run clean`.

## Look

Dark, in flask.do's flavour — shadcn/ui dark tokens on slate hue 240, EB Garamond
italic for display type, monospace tabular figures for every time and lap time.
Tokens live at the top of `web/src/index.css`.

The clip workspace layout follows [LapInsight](https://lapinsight.com)'s: a
vertical LAPS / MAP / NOTES tab spine down the panel edge, the current lap and
any live note burned over the top-left of the frame, and diamond markers on the
scrubber — amber for laps, green for the best lap and for notes, purple bars for
chapters.

(Earlier versions were cream-and-forest-green in lawn's
[brutalist](https://github.com/pingdotgg/lawn/blob/main/docs/philosophy.md) style;
the `flask-ui-port` branch replaced that.)
