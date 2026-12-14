#!/usr/bin/env python3
"""Reproduce an assessment of a pinned external MyChron Wi-Fi client offline.

Usage: python3 scripts/assess-mychron-wifi.py --source /path/to/mychron_wifi.py
       [--output docs/evidence/mychron-wifi-probe.json]

Uses independently encoded synthetic protocol replies and an in-memory socket.
No device, OS sockets, Wi-Fi changes, or production Stint data are used. This
checks the client against the written protocol, not the protocol against hardware.
The upstream GPL-3.0-or-later client is fetched separately, never vendored here.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import platform
import random
import struct
import sys
import types
from unittest.mock import patch
import zlib


UPSTREAM = "https://github.com/TheAngryRaven/mychron-wifi-spec"
COMMIT = "99a1efb4c46f50b2f64489434f1d2e99e94db56f"
SHA256 = "66e35a9a07110a5d24f99e8c8e667fbeb060ef44d2b181986f36b2f14b35cf52"
CHUNK_SIZE = 65472


def wire_frame(payload: bytes, tag: bytes = b"STCP") -> bytes:
    """Independent encoding of the published guide's frame format."""
    header = struct.pack("<2s4sIBc", b"<h", tag, len(payload), 0, b">")
    trailer = struct.pack("<c4sHc", b"<", tag, sum(payload) % 65536, b">")
    return header + payload + trailer


def sent_payload(frame: bytes) -> bytes:
    size = struct.unpack_from("<I", frame, 6)[0]
    assert len(frame) == size + 20
    assert frame[:2] == b"<h" and frame[11:12] == b">"
    payload = frame[12:12 + size]
    assert frame[-8:-3] == b"<" + frame[2:6] and frame[-1:] == b">"
    assert struct.unpack_from("<H", frame, len(frame) - 3)[0] == sum(payload) % 65536
    return payload


def transfer_headers(size: int) -> bytes:
    header = bytearray(64)
    struct.pack_into("<I", header, 16, size)
    return wire_frame(bytes(64)) + wire_frame(bytes(header))


def transfer_reply(payload: bytes, *, advertised: int | None = None,
                   offset_bias: int = 0, bad_checksum: bool = False,
                   empty_chunks: int = 0) -> bytes:
    reply = transfer_headers(len(payload) if advertised is None else advertised)
    reply += wire_frame(struct.pack("<I", 0)) * empty_chunks
    for offset in range(0, len(payload), CHUNK_SIZE):
        frame = bytearray(wire_frame(struct.pack("<I", offset + offset_bias)
                                    + payload[offset:offset + CHUNK_SIZE]))
        if bad_checksum:
            frame[-3] ^= 1
        reply += frame
    return reply


class ScriptedSocket:
    """Finite incoming byte stream; EOF instead of hanging when exhausted."""

    def __init__(self, incoming: bytes, fragment_sizes: tuple[int, ...] = (65536,)):
        self.incoming = incoming
        self.fragment_sizes = fragment_sizes
        self.read_count = 0
        self.sent: list[bytes] = []
        self.closed = False
        self.timeout = None

    def recv(self, requested: int) -> bytes:
        count = min(requested, self.fragment_sizes[self.read_count % len(self.fragment_sizes)])
        self.read_count += 1
        chunk, self.incoming = self.incoming[:count], self.incoming[count:]
        return chunk

    def sendall(self, data: bytes) -> None:
        self.sent.append(bytes(data))

    def settimeout(self, timeout: float) -> None:
        self.timeout = timeout

    def close(self) -> None:
        self.closed = True


def client_with_reply(upstream, reply: bytes, fragments=(65536,)):
    client = upstream.MyChron(keepalive=False)
    transport = ScriptedSocket(reply, fragments)
    client.tcp = transport
    return client, transport


def ack_offsets(transport: ScriptedSocket) -> list[int]:
    offsets = []
    for frame in transport.sent:
        payload = sent_payload(frame)
        if frame[2:6] == b"STCP" and len(payload) == 4:
            offsets.append(struct.unpack("<I", payload)[0])
    return offsets


def run_probes(upstream) -> list[dict]:
    observations = []

    def record(name, category, operation):
        try:
            details = operation()
            observations.append({"name": name, "category": category,
                                 "reproduced": True, "details": details})
        except Exception as error:
            observations.append({"name": name, "category": category,
                                 "reproduced": False,
                                 "error": f"{type(error).__name__}: {error}"})

    def fragmented_frames():
        body = b"fragmented wire payload"
        client, transport = client_with_reply(upstream, transfer_reply(body), (1, 3, 7, 13))
        assert client.read_file("1:/mem/a_0001.xrz") == body
        assert ack_offsets(transport) == [0]
        return {"bytes": len(body), "recv_calls": transport.read_count}

    def session_list():
        csv = (b"\0\0\0\0name,size,date,hour,nlap,pilota,track_name\r\n"
               b"a_0001.xrz,123,01/01/2026,12:00:00,5,Driver A,Test Track\r\n")
        client, _ = client_with_reply(upstream, transfer_reply(csv), (5, 17, 31))
        rows = client.list_sessions()
        assert len(rows) == 1 and rows[0]["pilota"] == "Driver A"
        assert rows[0]["name"] == "a_0001.xrz"
        return {"rows": len(rows), "driver_preserved": True}

    def multi_chunk_fetch():
        # Random bytes exercise transfer/inflation; they are NOT a valid XRK file.
        original = random.Random(42).randbytes(150000)
        compressed = zlib.compress(original, level=1)
        client, transport = client_with_reply(upstream, transfer_reply(compressed), (97, 4093, 65536))
        assert client.fetch_session("a_0001.xrz") == original
        expected = list(range(0, len(compressed), CHUNK_SIZE))
        assert ack_offsets(transport) == expected and len(expected) >= 3
        assert sent_payload(transport.sent[0])[32:].rstrip(b"\0") == b"1:/mem/a_0001.xrz"
        return {"compressed_bytes": len(compressed), "inflated_bytes": len(original),
                "ack_offsets": expected, "payload_kind": "synthetic random bytes, not XRK"}

    def premature_eof():
        client, _ = client_with_reply(upstream, transfer_reply(b"abc", advertised=8))
        try:
            client.read_file("1:/mem/a_0001.xrz")
        except upstream.MyChronHang as error:
            return {"rejected_with": str(error)}
        raise AssertionError("incomplete transfer was accepted")

    def corrupt_checksum():
        body = b"corrupt checksum fixture"
        client, _ = client_with_reply(upstream, transfer_reply(body, bad_checksum=True))
        assert client.read_file("1:/mem/a_0001.xrz") == body
        return {"invalid_chunk_checksum_accepted": True}

    def wrong_offset():
        client, _ = client_with_reply(upstream, transfer_reply(b"data", offset_bias=4096))
        assert client.read_file("1:/mem/a_0001.xrz") == b"data"
        return {"expected_offset": 0, "received_offset": 4096, "accepted": True}

    def oversized_chunk():
        client, _ = client_with_reply(upstream, transfer_reply(b"abcde", advertised=4))
        result = client.read_file("1:/mem/a_0001.xrz")
        assert result == b"abcde"
        return {"advertised_bytes": 4, "returned_bytes": len(result)}

    def no_progress():
        client, transport = client_with_reply(upstream, transfer_reply(b"data", empty_chunks=8))
        assert client.read_file("1:/mem/a_0001.xrz") == b"data"
        assert ack_offsets(transport) == [0] * 9
        return {"empty_chunks_accepted": 8, "repeated_ack_offsets": ack_offsets(transport),
                "limit": "finite fixture; indefinite behavior is a source-code inference"}

    def unexpected_hello():
        transport = ScriptedSocket(wire_frame(b"unrelated response", tag=b"WRNG"))
        client = upstream.MyChron(keepalive=False)
        try:
            with patch.object(upstream.socket, "create_connection", return_value=transport):
                assert client.connect() is client
            return {"unexpected_hello_response_accepted": True}
        finally:
            client.close()

    def failed_connect_cleanup():
        transport = ScriptedSocket(b"")
        client = upstream.MyChron(keepalive=False)
        try:
            with patch.object(upstream.socket, "create_connection", return_value=transport):
                try:
                    with client:
                        raise AssertionError("empty handshake unexpectedly connected")
                except upstream.MyChronHang:
                    assert not transport.closed
                    return {"socket_closed_after_failed_enter": False}
            raise AssertionError("handshake did not fail")
        finally:
            client.close()

    def compression_variant():
        original = b"synthetic session contents" * 20
        for level in (1, 6):
            assert upstream.inflate_xrk(zlib.compress(original, level)) == original
        compressed = zlib.compress(original, 9)
        assert compressed[:2] == b"\x78\xda" and zlib.decompress(compressed) == original
        try:
            upstream.inflate_xrk(compressed)
        except upstream.ProtocolError as error:
            return {"accepted_zlib_levels": [1, 6], "rejected_zlib_level": 9,
                    "reason": str(error), "device_uses_this_variant": "unknown"}
        raise AssertionError("level 9 unexpectedly accepted")

    def device_info_clock():
        bundle = wire_frame(b"WiFi=ESP32|Var=2T", tag=b"iHW ")
        regular_reply = transfer_reply(bundle)
        first_header_size = len(wire_frame(bytes(64)))
        with_clock_reply = (regular_reply[:first_header_size] + wire_frame(bytes(4))
                            + regular_reply[first_header_size:])
        default, default_transport = client_with_reply(upstream, with_clock_reply)
        assert default.device_info()["hardware"]["Var"] == "2T"
        explicit, explicit_transport = client_with_reply(upstream, regular_reply)
        assert explicit.device_info(sync_clock=False)["hardware"]["Var"] == "2T"
        default_sizes = [len(sent_payload(frame)) for frame in default_transport.sent]
        explicit_sizes = [len(sent_payload(frame)) for frame in explicit_transport.sent]
        assert 68 in default_sizes and 68 not in explicit_sizes
        return {"default_sends_clock_frame": True, "sync_clock_false_sends_clock_frame": False,
                "hardware_effect": "not tested; only emitted wire bytes observed"}

    for name, operation in (
        ("fragmented_frames", fragmented_frames), ("session_list", session_list),
        ("multi_chunk_fetch", multi_chunk_fetch), ("premature_eof", premature_eof),
    ):
        record(name, "baseline", operation)
    for name, operation in (
        ("corrupt_checksum", corrupt_checksum), ("wrong_offset", wrong_offset),
        ("oversized_chunk", oversized_chunk), ("no_progress", no_progress),
        ("unexpected_hello", unexpected_hello), ("failed_connect_cleanup", failed_connect_cleanup),
    ):
        record(name, "hardening_gap", operation)
    record("compression_variant", "compatibility_limit", compression_variant)
    record("device_info_clock", "behavior_note", device_info_clock)
    return observations


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    if not __debug__:
        parser.error("run without -O or PYTHONOPTIMIZE; this probe requires assertions")
    source = args.source.read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    if digest != SHA256:
        parser.error(f"expected pinned source SHA-256 {SHA256}, received {digest}")

    def forbid_network(event, _args):
        if event.startswith("socket."):
            raise RuntimeError(f"OS networking is disabled for this assessment: {event}")

    sys.addaudithook(forbid_network)
    upstream = types.ModuleType("assessed_mychron_wifi")
    upstream.__file__ = str(args.source.resolve())
    exec(compile(source, upstream.__file__, "exec"), upstream.__dict__)
    observations = run_probes(upstream)
    report = {
        "upstream": UPSTREAM, "commit": COMMIT, "source_sha256": digest,
        "python": platform.python_version(), "system": platform.system(),
        "transport": "in-memory scripted socket; OS networking disabled",
        "hardware_tested": False, "synthetic_fixtures": True,
        "observations": observations,
        "summary": {category: sum(row["category"] == category and row["reproduced"]
                                 for row in observations)
                    for category in ("baseline", "hardening_gap", "compatibility_limit", "behavior_note")},
        "unexpected_failures": sum(not row["reproduced"] for row in observations),
    }
    rendered = json.dumps(report, indent=2) + "\n"
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        args.output.write_text(rendered)
    print(rendered, end="")
    return 1 if report["unexpected_failures"] else 0


if __name__ == "__main__":
    raise SystemExit(main())
