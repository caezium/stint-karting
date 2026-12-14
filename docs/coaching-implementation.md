# Coaching workspace implementation — 18 November 2026

This is an implemented local pilot of the [approved workflow](product-brief.md),
alongside the original clip-review workspace. It is not yet the hardware-validated
MyChron 6 2T release. Launch instructions and OpenAI setup are in the [README](../README.md).

## Durable model and responsibilities

Sessions own telemetry and laps independently of video. Drivers are scoped to a
project; comparisons load each session's channels separately. Original binary
files survive conversion failure and can be retried. The additive SQLite tables
leave existing clips, comments, drawings, and exports in place.

- [Coaching contracts and time mapping](../shared/src/coaching.ts) distinguish
  original camera time, retained-video time, and telemetry time. Runtime decoders
  validate API and stored structures.
- [Lap comparison](../shared/src/lap-comparison.ts) samples exact lap boundaries,
  integrates speed, and compares elapsed time at normalized traveled distance.
  Missing speed and significant sample gaps withhold comparisons. This is not
  GPS-position alignment or a claim of numerical agreement with RaceStudio.
- [The coaching store](../server/src/coaching-store.ts) owns persistence and
  project/session identity checks. History entries distinguish observations,
  setup changes with effective times, and reflections.
- [Recording routes](../server/src/routes/session-recordings.ts) link external
  videos read-only, stream from verified file descriptors, and retain explicitly
  selected ranges. A sampled size/head/tail fingerprint checks relink identity;
  it does not prove full-file integrity. Source paths are never garbage-collected.
- [Debrief capture](../web/src/components/DebriefRecorder.tsx) records audio and
  reviewed session/lap/video context against recording elapsed time. It survives
  session switches and guards departure while unsaved. Saved audio can be played
  without AI. Browser crashes still cannot recover an unsaved recording.

Annotations on a retained excerpt resolve to the original recording's frame.
That source reference survives sync-offset changes and can resolve through a
retained selection when the card is absent. Kept sections retain the data alignment
used when they were created; removing intervals never interpolates across them.

The server remains local Express/SQLite and the UI remains React. **Stint.command**
adds a Mac launcher around that stack; it neither selects a new desktop framework
nor constitutes a signed/native installer. `doctor` now recognizes session-owned
telemetry, excerpts, and debrief audio. Backups include these owned files and the
database; linked external footage remains on its original card.

## Acquisition and licensing

The [transport](../server/src/mychron.ts) adapts the MIT-licensed Eugeniu mychron
reference, pinned to `f659416622f4e3617c657a1952a8fb21b8b518bb`; attribution is in
[THIRD_PARTY_NOTICES](../THIRD_PARTY_NOTICES.md). The GPL client previously assessed
is not incorporated into the application. Stint itself has not been assigned a
license. Packaging must still account for the dependencies actually distributed;
ffmpeg and Python/libxrk are currently installed separately.

The transport validates frame types, lengths, checksums, transfer offsets, and
completion; it bounds memory and deadlines and closes sockets on cancellation.
Listing and downloading are separate from XRK conversion. It includes no explicit
configuration/firmware/delete/clock-setting operation. Its initialization/date
exchange follows the MIT reference and still needs confirmation on the real device.
The user joins the logger's Wi-Fi network; automatic network switching/discovery
and USB acquisition are not implemented.

## Opt-in OpenAI processing

[The provider module](../server/src/debrief-ai.ts) transcodes a temporary audio copy
and calls OpenAI directly using `STINT_OPENAI_API_KEY`. It does not reuse an unrelated
global API key or a custom gateway. No key is shipped or stored in the database.
The per-recording consent route precedes processing; the local recorder does not
start browser speech recognition.

Timestamped transcription uses `whisper-1`; draft generation uses the Responses API
with a strict schema and `store: false`, defaulting to `gpt-4.1-mini`. Only audio and
its transcript go to the provider. The prompt captures spoken observations without
adding independent coaching advice. A schema and source-ID checks constrain the
response but do not establish that its interpretation is correct.

Drafts remain editable, retain transcript evidence, and require acceptance. When
the recording spans several review positions, those contexts remain selectable.
Accepted entries retain their source reference; duplicate acceptance is idempotent.
Recording and any completed transcript survive later provider failure. Provider-side
data handling is governed by the user's OpenAI API account, not by local storage.

The API contract was checked against the official [speech-to-text guide](https://developers.openai.com/api/docs/guides/speech-to-text),
[structured-output guide](https://developers.openai.com/api/docs/guides/structured-outputs?api-mode=responses),
and [Responses reference](https://developers.openai.com/api/reference/resources/responses/methods/create).

## Verification and boundaries

All application checks use disposable stores and synthetic media/data. The original
`server/data` and the prior backup were not opened or migrated by these checks.

| Check | Evidence and limit |
| --- | --- |
| TypeScript and production build | Shared, server, and browser packages compile. |
| Core suite | 30 tests pass, including the prior reliability suite, independent-session comparisons, a real synthetic TCP logger, SQLite/HTTP ownership and persistence, and file cleanup. |
| Browser suite | 15 tests pass, including existing clip workflows, cross-driver RPM/delta, typed history/reload, card removal/relink, cross-session debrief recording, playback, and navigation protection. Chromium uses its explicit named fake audio input because the default fake input stalled on this Mac. |
| Selected footage | A real ffmpeg/ffprobe fixture with video and audio checks zero output video start time and compares the first rendered frame of each retained section to its source. This does not establish every camera/codec or variable-frame-rate behavior. |
| AI pipeline | Real audio transcoding plus an injected HTTP transport verifies request shape, authentication, structured responses, source IDs, and safe failure. Real API routes verify consent and accepting an edited draft. No live OpenAI call was made. |
| Launcher | Started a real server with a disposable store and random local port, then shut it down cleanly. The automated launcher check suppressed opening a browser. |

To reproduce: `npm run typecheck`, `npm test`, and `npm run test:browser` after
installing Playwright Chromium and ffmpeg. The earlier [reliability worklog](review-worklog.md)
remains the record of the baseline fixes.

The remaining acceptance work needs actual equipment or account access: download a
session from the **MyChron 6 2T**, verify its decoded laps/RPM/speed against RaceStudio,
establish alignment tolerances on real laps, exercise the actual SD-card camera
format, and run a spoken debrief through a supplied OpenAI API key. Native packaging,
multi-file camera chapter discovery, automatic video synchronization, and broad
RaceStudio feature coverage remain outside this implemented pilot.
