# Annotation Tool Comparison

This table captures the versions referenced in the Mac Studio handoff. Stint is verified in this repository; the other columns are based on the handoff context and should be re-checked when those projects are available on this laptop.

| Capability | Stint annotator | Onboard | Raceline | lawn clone |
| --- | --- | --- | --- | --- |
| Primary shape | Project workspace with many clips | One karting session per video | Racing review workflow | lawn.video-style clone |
| Main use case | Frame-pinned review comments for clips | Session/video feedback with category tags | Race-focused review and iteration | Baseline hosted-review clone |
| UI direction | flask.do-inspired dark dashboard, EB Garamond display, shadcn dark tokens | Unchanged from earlier version | Unchanged from earlier version | Original lawn-style reference |
| Projects | Yes | No/limited, session-first | Unknown | Yes |
| Multiple clips per workspace | Yes | No/limited | Unknown | Yes |
| Local-first storage | Yes, Node + SQLite + filesystem | Likely local-first | Unknown | Depends on clone implementation |
| Authentication | Lightweight owner/guest flow, share token per project | Unknown | Unknown | lawn-style auth/reference behavior |
| Guest commenting | Yes, name-only guest comments through share links | Unknown | Unknown | Likely yes if matching lawn |
| Frame/time-pinned comments | Yes | Yes/likely | Likely | Yes |
| Threaded replies | Yes | Unknown | Unknown | Yes |
| Resolve comments | Yes | Unknown | Unknown | Yes |
| Done/Important status tags | Yes, separate from resolved | No/unknown | No/unknown | No/unknown |
| Voice notes | Yes, MediaRecorder upload + waveform playback | No/unknown | No/unknown | No/unknown |
| Raw Recordings filter | Yes | No/unknown | No/unknown | No/unknown |
| Comment filters | All, Open, Resolved, Raw Recordings, Done, Important | Unknown | Unknown | Basic/open/resolved likely |
| Export markers | FCPXML, CSV, plain text | Unknown | Unknown | Unknown |
| Upload storage | Local filesystem under `server/data/videos` | Unknown | Unknown | Depends on clone |
| Audio storage | Local filesystem under `server/data/audio` | No/unknown | No/unknown | No/unknown |
| Transcription | Schema/UI ready, not wired to an API yet | No | No | No |
| Development status | Current active version | Preserved/untouched in handoff | Preserved/untouched in handoff | Preserved/untouched reference |

## Current Recommendation

Continue development in Stint annotator. It now has the closest flask.do UX pass, the richer feedback model, local media handling, marker exports, voice notes, and status tagging. The next obvious feature is transcription for voice notes, because the `transcript` column and muted transcript renderer are already prepared.

