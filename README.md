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
    └── comment (many, threaded via parent_comment_id, resolvable)
```

One share token per project. Anyone with the link sees every clip in the project and can comment with just a name — no account.

Workflow status per clip (`review` → `rework` → `done`) so a project view shows you what's still open.

## Exports

Per clip, owner-only:

- `/api/clips/:id/markers.fcpxml` — FCPXML with one marker per comment
- `/api/clips/:id/markers.csv` — Premiere/Resolve marker CSV
- `/api/clips/:id/comments.txt` — plain text dump

Resolved comments excluded by default; add `?include=resolved` to keep them.

## Local data

Everything in `server/data/`:

- `stint.db` — SQLite
- `videos/` — uploaded files
- `thumbs/` — generated poster frames

Reset: `npm run clean`.

## Brutalist by design

Stint copies lawn's [philosophy](https://github.com/pingdotgg/lawn/blob/main/docs/philosophy.md):

- Cream `#f0f0e8` background, near-black `#1a1a1a` text
- Forest green `#2d5a2d` accent, soft green `#7cb87c` highlight
- Font-black headings with tight tracking, monospace for timestamps
- 2px black borders, generous padding, no rounded corners
- Inverted dark sections for contrast

Looks like a poster, not a dashboard.
