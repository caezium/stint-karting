# Stint: codebase fit for the agreed workflow

Historical assessment: the additive coaching implementation is now described in
[the implementation record](coaching-implementation.md). The observations below
refer to the baseline commit, not a claim that those gaps are still unimplemented.

Assessed against `a13087c887de6f3cba4b9fbb067504183fc9f934` on 15 November 2026.
The [product brief](product-brief.md) owns requirements. This is a source-based fit
assessment, not a repeat of the completed [reliability review](review-worklog.md).
No application tests or device checks were run for this documentation change;
the worklog's test results are historical evidence. A subsequent
[download reuse assessment](mychron-download-assessment.md) records separate,
synthetic offline probes of a public MyChron client.

## Recommendation

Rework the session model and workspace orchestration while retaining useful
calculation, recording, and storage work. Neither splitting large React files nor
rewriting the entire repository addresses the actual mismatch by itself.

The current [schema](../server/src/db.ts) gives a clip one video, one telemetry
attachment, and one synchronization offset. Laps, chapters, and comments belong
to that clip; there is no explicit driver or setup-history model. In
[DataPanel](../web/src/components/DataPanel.tsx), both selected and reference laps
use the same parsed dataset. Those choices fit the old clip-review workspace but
do not directly express comparisons across drivers and sessions, removable source
media, saved excerpts, or a debrief spanning several laps.

## Keep, refactor, replace, or add

“Keep” means retain useful behavior and its evidence, not certify it for every new
input. “Replace” refers to the target workflow, not permission to delete existing
data or working features now.

| Area and source | Judgment | Why it matters for the new workflow |
| --- | --- | --- |
| [CSV interpretation](../shared/src/telemetry.ts) | Keep parser behavior; refactor the data interface. | Exact aliases, unit conversion, and Float64 arrays are useful. The current result selects a fixed set of channels and normalizes time; it is not a complete session/driver/source model. Preserve original files and their timing provenance as imports become session data. |
| [XRK bridge](../server/scripts/xrk_convert.py), [conversion runner](../server/src/xrk.ts) | Keep provisionally. | The bounded converter is a useful file-import path. It merges channels into CSV and reconstructs a lap counter; it does not download from a logger. Accepted extensions, including DRK, are not evidence that the pinned decoder supports every 6 2T file. Validate actual recordings before depending on it. |
| [Lap calculations](../server/src/laps.ts), [lap persistence](../server/src/lap-store.ts) | Keep calculations and regression cases; refactor persistence. | Ordered boundaries, manual crossings, and incomplete/reset-lap handling already have explicit logic. Their ownership must move from clips to sessions, with best/reference selection scoped to the intended driver and comparison. Preserve the existing rules until evidence warrants changing them. |
| [Trace calculations](../web/src/lib/traces.ts), [distance helpers](../web/src/lib/laps.ts), [charts](../web/src/components/TelemetryCharts.tsx) | Refactor and validate. | Interpolation and rendering are reusable candidates. A comparison must accept independent datasets and lap identities. Cumulative distance along each GPS trace alone is not proof of correct cross-driver alignment; validate start lines, different paths, missing samples, and delta against reference recordings. |
| [Stored files](../server/src/files.ts), [media streaming](../server/src/media.ts) | Replace source-media ownership; keep useful I/O behavior. | Current uploads become application-owned files under managed directories, and deletion queues unlink them. SD-card references need different ownership and relinking rules. Keep staged publication/cleanup for owned recordings and excerpts; external originals must never enter that deletion queue. |
| [Frame helpers](../server/src/exports.ts), [export routes](../server/src/routes/exports.ts) | Keep helpers; add excerpt production. | Rational frame calculations and marker/text exports are useful, but these routes do not cut video or assemble a montage. Keeping selected footage requires new media output work and mappings from each output range to its source session. |
| [Audio primitives](../web/src/lib/audio.ts), [recording hook](../web/src/lib/useVoiceRecording.ts), [composer](../web/src/components/Composer.tsx) | Keep lifecycle lessons; replace the debrief orchestration. | Recording currently belongs to one comment composer, and speech recognition accumulates plain text. A debrief needs its own lifetime, a record of review-context changes, and editable structured drafts. Long recordings also need validation beyond the existing in-memory voice-note flow. |
| [Contracts](../shared/src/contracts.ts), [database](../server/src/db.ts) | Refactor the domain model and migration. | Sessions, drivers, source recordings, comparisons, excerpts, and setup/reflection entries need explicit relationships. Historical clip timestamps and associations must remain interpretable; unknown driver identities or missing footage cannot be invented during migration. |
| [Clip page](../web/src/pages/Clip.tsx), [data panel](../web/src/components/DataPanel.tsx), [player](../web/src/components/Player.tsx) | Replace the clip-centered coordinator; reuse suitable controls. | ClipPage mixes live state, identity, playback, shortcuts, and mutations; DataPanel mixes upload, sync, and comparison. The current player controls one source. Build the session/comparison interface first, then adapt presentation and synchronized playback around it. Merely distributing those responsibilities among more files would leave the coupling intact. |
| [Authentication](../server/src/auth.ts), [WebSockets](../server/src/ws.ts), [snapshot ordering](../web/src/lib/useLiveSnapshot.ts) | Retain for existing behavior; exclude collaboration from the new core's requirements. | One-computer review does not require guest presence or remote live editing. Local UI ordering still matters, and any retained HTTP interface still needs its access/origin protections. Retiring a product feature is not equivalent to deleting all its safeguards. |
| [Administration](../scripts/admin.mjs), [importer](../scripts/import.mjs), [tests](../tests) | Keep recovery behavior and relevant evidence. | Backups, resumable import, isolated stores, media cleanup, and recording tests protect real work. Evolve them with the new model and host instead of retaining tests solely because they assert the old screen structure. |
| Direct device download and installable Mac distribution | Add. | The current file converter and Node/browser startup do not provide either capability. Validate acquisition, filesystem permissions, playback, and dependency packaging before selecting a desktop shell or promising minimal setup. |

## Recommended module seams

These are responsibilities to validate, not a decided package layout or framework
selection. Keep them within one product unless actual independent use justifies
another repository.

- **Telemetry acquisition and import** turn a device download or selected data
  file into a durable telemetry recording with provenance. Both routes feed the
  same analysis interface, so hardware transport details do not spread into charts.
- **Session analysis and comparison** own driver/session/lap identity, units,
  lap eligibility, alignment, and delta. The same interface should serve the
  workspace and numerical tests, without needing React or a video element.
- **Media and timing** resolve external sources, coordinate playback positions,
  and produce kept excerpts. Source time, telemetry time, lap-relative position,
  recording elapsed time, and montage output time must remain distinguishable;
  changing a video offset must not change a measured lap time.
- **Debrief history** owns annotations, effective setup changes, reflections,
  recordings, and draft provenance. It should survive unavailable source footage
  and let the user correct the AI's proposed text or association.

This gives code quality an observable standard: a parser correction has one home;
a new comparison does not require rewriting upload logic; a saved note retains
its meaning after a seek, resynchronization, or excerpt export. Smaller files and
additional wrappers are not completion criteria.

## Evidence needed before committing to the rebuild

1. **Adapt existing acquisition work, then prove it on the actual 6 2T.** The
   [public-client assessment](mychron-download-assessment.md) identifies reusable
   transport work, reliability gaps, and an unresolved license fit. It avoids
   starting a broad RaceStudio reverse-engineering project. After hardening,
   download and reopen a real session, and compare its channel/lap contents with
   a known reference. AiM's [connection guide](https://www.aim-sportline.com/download/doc/eng/mychron6/aim_mychron6_rs3_user_guide_eng.pdf)
   establishes available connection modes, not our implementation. Hardware
   validation remains outstanding while file-based work proceeds.
2. **Prove comparison across real recordings.** Use own-lap and cross-driver
   pairs from the same track/layout. Check RPM, GPS speed, lap boundaries, best-lap
   eligibility, and delta with documented units, alignment, and tolerances.
   Existing [numerical tests](../tests/telemetry.test.ts) cover useful smaller
   cases; they do not establish RaceStudio-equivalent cross-driver analysis.
3. **Prove the media lifecycle in a candidate Mac host.** Exercise representative
   camera files on a disposable card/folder, removal/reconnection, dual playback,
   a corner excerpt, and a stitched selection. Reopen kept media with its notes
   and telemetry after the originals are unavailable. Measure the actual setup
   burden before choosing the host; existing Chromium tests do not certify it.

Use disposable copies for all migration and media experiments. Preserve the
original-data backup and historical records under the worklog's existing rules.
The next implementation decision should follow these checks; this assessment
does not silently choose a new framework, AI provider, or wholesale rewrite.
