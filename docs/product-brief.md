# Stint: a workspace for the coaching debrief

Direction confirmed in conversation, 15 November 2026, with licensing and AI
preferences confirmed on 18 November. This is the intended product; the
[implementation record](coaching-implementation.md) distinguishes implemented
behavior from the remaining acceptance checks.

Stint should let a driver and coach sit at one Mac, bring in MyChron data and
onboard footage, understand the differences between laps, and keep useful
observations for the next run, with minimal setup. Comparing other drivers' data
does not require those drivers to be concurrent application users.

## The agreed workflow

1. **Bring in the data.** Download directly from a MyChron 6 2T to the Mac.
   Direct download is required for the first usable release. Opening and importing
   existing files remains a permanent feature for testing, archives, and other
   drivers' sessions.

2. **Open the onboard footage where it is.** Review footage from the plugged-in
   SD card without copying whole sessions to the Mac. Save telemetry and notes
   locally, independently of whether the footage is currently available.

3. **Compare laps and onboards.** Review each lap against the driver's own best,
   then compare that best lap with another driver's best or other selected laps.
   Essential analysis is RPM, GPS speed, and time delta, with occasional GPS-map
   use and side-by-side onboards. Keep driver, session, and reference-lap identity
   clear throughout.

4. **Keep the debrief.** Save annotations and notes, a log of changed settings,
   and reflections. The optional AI recorder captures the spoken debrief and
   drafts editable entries linked to what was being reviewed. It captures the
   driver and coach's observations; independent AI coaching is outside this scope.

5. **Keep selected footage explicitly.** A saved selection may be one or two
   laps, a corner, or several annotated sections stitched together. Footage stays
   on the card until the user chooses to keep it. Saved excerpts retain their
   relationship to the original session so associated telemetry and notes still
   make sense after cutting or stitching.

## Recommended behavior supporting that workflow

Record when a setup change took effect so later runs can be interpreted against
it. Allow broader reflections as well as notes anchored to a lap or video moment.

Retain the debrief recording and the review context used to draft its notes.
Recording elapsed time and the video's playhead are different clocks: pausing,
scrubbing, or switching the reference lap must not attach speech to the wrong
moment. Ambiguous links should remain editable rather than appear certain.

When a card is removed, keep notes and telemetry accessible and show source footage
as unavailable. Reconnecting or relinking should restore access; kept excerpts
should work independently. Treat external source footage as read-only.

## What must be demonstrated

- A real MyChron 6 2T session can be downloaded directly on Mac, reopened, and
  analyzed without RaceStudio in the operating workflow. Saved files can support
  development, but cannot certify the hardware path.
- Own-lap and cross-driver comparisons produce trustworthy lap times, RPM,
  speed, and delta. Compare the same recordings with RaceStudio as a development
  reference, document alignment and units, and establish numerical tolerances
  from the recordings before declaring agreement.
- Reviewing from an SD card does not require a full-session copy. Selected
  excerpts and a stitched selection reopen with the correct notes and timing
  after the card is removed; unsaved footage is shown as unavailable.
- With the recorder enabled, a debrief involving seeks and lap changes produces
  editable notes with inspectable source context. Notes, settings, and reflections
  survive closing and reopening the workspace.

## Boundaries and remaining decisions

The initial target does not require a complete RaceStudio clone, remote live
collaboration, device firmware/configuration management, or autonomous AI coaching.
Preserve existing features and historical data during the transition. A reusable
analysis module within Stint is recommended over starting a separate product.

Direct acquisition remains unproven. AiM documents Wi-Fi and USB connections for
the [MyChron 6/6 2T](https://www.aim-sportline.com/download/doc/eng/mychron6/aim_mychron6_rs3_user_guide_eng.pdf),
but our Mac transport and decoder compatibility need testing. Use REA for specific
interoperability gaps if necessary.

The user chose to preserve a closed-source distribution option. Use the separately
identified MIT MyChron reference instead of adapting the assessed GPL client into
Stint. Retain required attribution; no project-wide license has been assigned.

The user approved explicitly enabled OpenAI transcription and draft notes using
their own API key, while keeping original recordings and saved notes locally.
Processing is optional and requires consent for the selected recording. Drafts
require human review before entering the saved history.

Desktop packaging, camera/codec coverage, and the exact comparison/alignment method
still need validation. Mixed-language performance, connectivity/cost expectations,
and long-term recording-retention controls remain to be assessed in actual use.
