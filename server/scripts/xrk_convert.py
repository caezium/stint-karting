#!/usr/bin/env python3
"""
xrk_convert.py — AIM XRK → CSV bridge for Stint.

Stint shells out to this script with two args:
    python xrk_convert.py <input.xrk> <output.csv>

It calls libxrk to read the binary AIM file and writes a CSV whose headers
match the channel aliases Stint's parser already recognises (canonical
GPS_Speed, GPS_LatAcc / GPS_LonAcc, Throttle Pos, Brake Press, RPM, etc.).

Adapted from ~/Desktop/OpenLap-v2/engine/xrk_convert.py (MIT, by the user).
Pandas-free; stdlib csv only. Auto-renames libxrk's GPS_InlineAcc /
GPS_LateralAcc to GPS_LonAcc / GPS_LatAcc so the renamed columns line up
with what Stint's channel matcher expects.

Dependency:
    pip install libxrk

If libxrk fails to import, exits with code 3 + a clear error message on
stderr so the Node side can render a useful UI.
"""
from __future__ import annotations

import bisect
import csv
import sys
from datetime import datetime
from typing import List, Optional


_CHANNEL_RENAMES = {
    "GPS_InlineAcc":  "GPS_LonAcc",
    "GPS_LateralAcc": "GPS_LatAcc",
}
_DROP_UNITS_FOR = {"Jackshaft"}  # rear-wheel tach — don't let it match 'rpm'


def _parse_session_date(metadata: dict) -> Optional[str]:
    date_str = (metadata.get("Log Date") or "").strip()
    time_str = (metadata.get("Log Time") or "").strip()
    if not date_str:
        return None
    combined = f"{date_str} {time_str}".strip() if time_str else date_str
    formats = ["%m/%d/%Y %H:%M:%S", "%m/%d/%Y"] if time_str else ["%m/%d/%Y"]
    for fmt in formats:
        try:
            return datetime.strptime(combined, fmt).strftime("%Y-%m-%dT%H:%M:%SZ")
        except ValueError:
            continue
    return None


def _build_lap_column(timecodes_ms, laps_table):
    starts = laps_table.column("start_time").to_pylist()
    nums = laps_table.column("num").to_pylist()
    pairs = sorted(zip(starts, nums))
    sorted_starts = [p[0] for p in pairs]
    sorted_nums = [p[1] for p in pairs]
    out = []
    for tc in timecodes_ms:
        idx = bisect.bisect_right(sorted_starts, tc) - 1
        out.append(sorted_nums[idx] if idx >= 0 else 0)
    return out


def xrk_to_csv(xrk_path: str, csv_path: str) -> None:
    try:
        from libxrk import aim_xrk
    except ImportError as e:
        sys.stderr.write(
            "libxrk not installed. Install with:\n"
            "  pip install libxrk\n"
            "(or, if pip is blocked: install in an OpenLap venv and set\n"
            " STINT_XRK_PYTHON=/path/to/that/venv/bin/python)\n"
        )
        raise SystemExit(3) from e

    log = aim_xrk(xrk_path)
    session_date_str = _parse_session_date(log.metadata)

    table = log.get_channels_as_table()
    if table.num_rows == 0:
        sys.stderr.write(f"No channel data found in {xrk_path!r}\n")
        raise SystemExit(4)
    if "timecodes" not in table.column_names:
        sys.stderr.write(
            f"libxrk table missing 'timecodes' (got: {table.column_names[:5]}…)\n"
        )
        raise SystemExit(4)

    timecodes_ms = table.column("timecodes").to_pylist()
    lap_col = _build_lap_column(timecodes_ms, log.laps)

    field_names = []
    col_data = []
    for field in table.schema:
        if field.name == "timecodes":
            continue
        renamed = _CHANNEL_RENAMES.get(field.name, field.name)
        units = ""
        if field.metadata:
            raw = field.metadata.get(b"units", b"") or b""
            try:
                units = raw.decode("utf-8").strip()
            except (UnicodeDecodeError, AttributeError):
                units = ""
        if renamed in _DROP_UNITS_FOR:
            units = ""
        field_names.append(f"{renamed} [{units}]" if units else renamed)
        col_data.append(table.column(field.name).to_pylist())

    times = [round(tc / 1000.0, 6) for tc in timecodes_ms]
    order = sorted(range(len(times)), key=lambda i: times[i])

    with open(csv_path, "w", newline="", encoding="utf-8") as fout:
        if session_date_str:
            fout.write(f"# Session-Date: {session_date_str}\n")
        writer = csv.writer(fout)
        writer.writerow(["Time (s)", "Lap", *field_names])
        previous_time = None
        for i in order:
            if times[i] == previous_time:
                continue  # Logger tables can repeat timestamps across merged channels.
            previous_time = times[i]
            writer.writerow([times[i], lap_col[i], *[col[i] for col in col_data]])


def main() -> int:
    if len(sys.argv) != 3:
        sys.stderr.write("usage: xrk_convert.py <input.xrk> <output.csv>\n")
        return 2
    xrk_path, csv_path = sys.argv[1], sys.argv[2]
    try:
        xrk_to_csv(xrk_path, csv_path)
    except SystemExit:
        raise
    except Exception as e:  # pylint: disable=broad-except
        sys.stderr.write(f"{type(e).__name__}: {e}\n")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
