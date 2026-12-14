# MyChron download reuse assessment

Assessed on 15 November 2026. This supports the [codebase assessment](codebase-assessment.md)
and the direct-download requirement in the [product brief](product-brief.md).

## Current integration decision — 18 November 2026

The user chose to preserve a closed-source option. Production transport now uses
the MIT-licensed [Eugeniu mychron implementation](https://gitlab.com/eugeniu-rtj/mychron/-/tree/f659416622f4e3617c657a1952a8fb21b8b518bb)
as its reference, pinned to `f659416622f4e3617c657a1952a8fb21b8b518bb`.
[The required notice](../THIRD_PARTY_NOTICES.md) is retained. Stint does not vendor
or execute the GPL client in its application; the independent offline assessment
below remains historical evidence about that other client.

The new [transport](../server/src/mychron.ts) separates listing/downloading from
file conversion. Synthetic TCP-peer tests cover fragmented frames, checksums,
offsets, declared lengths, stalled/empty transfers, cancellation, and cleanup.
This establishes behavior against constructed traffic, not MyChron **6 2T**
compatibility. Hardware download and real XRK/XRZ interpretation remain required.
See [the implementation record](coaching-implementation.md).

## Original recommendation — 15 November 2026

Start from the existing public MyChron protocol and client when developing the
acquisition component. There is enough published work to avoid starting with a
general reverse-engineering project against RaceStudio. The client needs
hardening, and compatibility with the user's **MyChron 6 2T remains unverified**.

The assessment covers source inspection, synthetic offline probes, and published
app documentation. No logger was connected, no app was installed, and no Wi-Fi
settings or Stint application data were changed. The probes establish client
behavior against constructed replies; they cannot establish hardware compatibility
or correct decoding of an actual recording.

## Reusable public work

[TheAngryRaven/mychron-wifi-spec](https://github.com/TheAngryRaven/mychron-wifi-spec/tree/99a1efb4c46f50b2f64489434f1d2e99e94db56f)
contains a protocol guide and a standard-library Python client. The author's
[hardware statement](https://github.com/TheAngryRaven/mychron-wifi-spec/blob/99a1efb4c46f50b2f64489434f1d2e99e94db56f/README.md#hardware)
reports testing a **5S 2T**, with other units untested. That makes it a useful
starting point, not evidence of 6 2T support.

The client implements a TCP connection, UDP keepalive, session listing, and
downloads driven by acknowledgments containing the running byte offset. It can
return compressed session bytes or inflate them to XRK. This is transport work;
the existing Stint decoder still has to prove it preserves the channels and lap
metadata in real 6 2T recordings.

The inspected commit has four files: the README, license, guide, and client.
There are no bundled tests or captures, and the example XRK mentioned in the
README is absent from that commit. The source is small enough to inspect, but
does not supply a hardware regression suite.

The README and source header identify **GPL-3.0-or-later**. At assessment time,
Stint had no tracked license file and licensing fit was unresolved.
This assessment adds an independent probe and its results; it does not vendor
the upstream client or select a license for Stint.

## Offline findings

The [probe](../scripts/assess-mychron-wifi.py) checks the exact upstream source
hash, uses an in-memory scripted socket, and blocks OS socket operations. It
encodes synthetic replies independently of the client's frame builder.

The [recorded result](evidence/mychron-wifi-probe.json), produced on macOS with
Python 3.13.2, contains four successful baseline checks, six reproduced hardening
gaps, one compression limitation, and one clock behavior observation. There were
no unexpected probe failures. **A reproduced gap is a confirmed weakness, not a
passing production readiness check.**

| Observation | Consequence |
| --- | --- |
| Fragmented frames and a synthetic session list were handled; driver metadata survived. | Basic stream assembly and list parsing are reusable. |
| A 150,056-byte compressed transfer used three chunks and the expected acknowledgment offsets. | The client reassembles multi-chunk input in this fixture. The inflated bytes are random test data, not a valid XRK recording. |
| Premature EOF raised an error. | A disconnected, incomplete transfer is rejected in this case. |
| A corrupted chunk checksum was accepted. | Payload integrity is not established by the receiver. |
| A chunk claiming offset 4,096 was accepted when offset zero was expected. | Misordered or repeated chunks can be appended without detection. |
| Five bytes were returned for a transfer declaring four. | The declared transfer length is not enforced. |
| Eight consecutive empty chunks were accepted, each prompting another acknowledgment at zero. | There is no progress guard. An indefinitely continuing loop is a source-code inference; the fixture is finite. |
| An unrelated frame was accepted as the handshake response. | A successful connection does not establish a valid handshake. |
| A failed context-manager entry left its acquired socket open. | Connection failures need cleanup before retries. The probe closes the fake socket afterward. |
| Valid zlib streams at levels 1 and 6 inflated, while level 9 was rejected. | Header recognition is narrower than zlib. Whether any relevant logger produces the rejected variant is unknown. |
| `device_info()` emitted a clock frame by default; `sync_clock=False` suppressed it. | Clock synchronization needs an explicit policy. Only emitted bytes were checked, not a device's clock or response. |

Relevant source: [inflation](https://github.com/TheAngryRaven/mychron-wifi-spec/blob/99a1efb4c46f50b2f64489434f1d2e99e94db56f/mychron_wifi.py#L160),
[connection](https://github.com/TheAngryRaven/mychron-wifi-spec/blob/99a1efb4c46f50b2f64489434f1d2e99e94db56f/mychron_wifi.py#L190),
[framing and transfers](https://github.com/TheAngryRaven/mychron-wifi-spec/blob/99a1efb4c46f50b2f64489434f1d2e99e94db56f/mychron_wifi.py#L267),
and [device info](https://github.com/TheAngryRaven/mychron-wifi-spec/blob/99a1efb4c46f50b2f64489434f1d2e99e94db56f/mychron_wifi.py#L312).
Source inspection also found no frame-size, total-transfer, or decompression
output cap; these resource limits were not stress-tested.

## Finished applications as references

These are vendor-documented behaviors, not results from running the applications.

- **Kart Racing Telemetry** advertises direct MyChron 5/6 Wi-Fi downloads on Mac,
  file import, native Mac decoding, and export of the untouched original file.
  Its guide collects driver identity during download and can hide previously
  downloaded sessions. Those are useful acquisition and archive references.
  The reviewed pages do not establish testing of the exact 6 2T variant.
  [MyChron support](https://kartracingtelemetry.com/loggers/aim-mychron),
  [user guide](https://kartracingtelemetry.com/guide).
- **Purple Sector Link** advertises 5/5S/6 downloads, but its developer explicitly
  reports testing a MyChron 5 on Mac. Its helper and browser handoff illustrate
  the setup burden we need to evaluate: the guide describes slow transfers and
  a manual file-opening fallback for Safari. It supplies another implementation
  reference, not confirmation for this logger.
  [Mac guide](https://www.purplesector.dev/guides/race-studio-mac).
- **AimMac** documents cross-session reference laps, synchronized cameras and
  telemetry, exporting a chosen video stretch, and returning to the previous
  Wi-Fi network after a device connection. It is a useful reference for the
  combined analysis workspace. The reviewed requirements do not explicitly
  establish MyChron 6 2T support or the requested recorded-debrief workflow.
  [Product documentation](https://aimmac.app/).

These sources do not establish the complete combination of direct 6 2T download,
SD-card footage left in place, retained annotated excerpts, and an AI recorder
that drafts notes from a coach's spoken debrief. That is a bounded research
finding, not a claim that no product provides it.

## Work required before production use

Harden the downloader's framing and transfer checks against confirmed packet
formats, close resources on every failure path, and add progress/cancellation and
bounded transfer/decompression behavior. Make clock updates deliberate. Preserve
the original downloaded bytes and publish them atomically into the same import
path used for files. Discovery, joining the logger's network, and restoring the
previous network also need implementation; the public client assumes the user
has already established connectivity.

Once the 6 2T is available, record its firmware and test connection, session
listing, and a complete download. Establish whether its paths, reply formats,
clock exchange, and compression match the published behavior. Reopen the saved
session and compare lap boundaries, RPM, GPS speed/position, and both temperature
channels with a reference export. Exercise interruption and retry without
leaving a partial recording in the archive. The UDP keepalive and real network
behavior were not exercised by this offline probe.

The immediate technical direction is a small, isolated acquisition component
based on existing work, conditional on licensing fit and hardware validation.
File-based analysis work can proceed while the hardware check remains open.

## Reproduce the assessment

From the repository root, fetch the pinned external source into a temporary
directory and run the probe with Python 3.10 or later. Only the fetch requires
internet access; the probe itself cannot open OS sockets.

```sh
probe_dir=$(mktemp -d /tmp/stint-mychron-probe.XXXXXX)
upstream_ref=99a1efb4c46f50b2f64489434f1d2e99e94db56f
curl -fL "https://raw.githubusercontent.com/TheAngryRaven/mychron-wifi-spec/$upstream_ref/mychron_wifi.py" -o "$probe_dir/mychron_wifi.py"
curl -fL "https://raw.githubusercontent.com/TheAngryRaven/mychron-wifi-spec/$upstream_ref/LICENSE" -o "$probe_dir/LICENSE"
python3 scripts/assess-mychron-wifi.py --source "$probe_dir/mychron_wifi.py" --output "$probe_dir/result.json"
```

Expected source SHA-256:
`66e35a9a07110a5d24f99e8c8e667fbeb060ef44d2b181986f36b2f14b35cf52`.
The script rejects a different source or disabled assertions. Exit zero means
the documented observations were reproduced, including the weaknesses; it does
not certify a downloader for deployment.
