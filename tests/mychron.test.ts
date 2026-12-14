import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Socket } from "node:net";
import { once } from "node:events";
import { downloadMyChron, listMyChron, parseDeviceSessions } from "../server/src/mychron.js";

// Independent synthetic wire fixture. These are not captured hardware replies.
function reply(payload: Buffer): Buffer {
  const header = Buffer.from("3c685354435000000000003e", "hex"); header.writeUInt32LE(payload.length, 6);
  const tail = Buffer.from("3c5354435000003e", "hex"); tail.writeUInt16LE([...payload].reduce((sum, n) => sum + n, 0) % 65536, 5);
  return Buffer.concat([header, payload, tail]);
}
function metadata(op: number, flags: number, size: number) {
  const payload = Buffer.alloc(64); payload.writeUInt16LE(op, 8); payload.writeUInt16LE(flags, 10); payload.writeUInt32LE(size, 16);
  return reply(payload);
}
async function logger(respond: (body: Buffer, socket: Socket) => void) {
  const sockets = new Set<Socket>();
  const server = createServer((socket) => {
    sockets.add(socket); socket.on("close", () => sockets.delete(socket)); socket.on("error", () => {});
    let buffered: Buffer = Buffer.alloc(0);
    socket.on("data", (data) => {
      buffered = Buffer.concat([buffered, data]);
      while (buffered.length >= 12) {
        const size = buffered.readUInt32LE(6);
        if (buffered.length < size + 20) break;
        const body = buffered.subarray(12, 12 + size); buffered = buffered.subarray(size + 20); respond(body, socket);
      }
    });
  });
  server.listen(0, "127.0.0.1"); await once(server, "listening");
  const address = server.address(); assert(address && typeof address === "object");
  return { options: { host: "127.0.0.1", port: address.port, keepalive: false, idleMs: 1000, timeoutMs: 4000 },
    async close() { for (const socket of sockets) socket.destroy(); server.close(); await once(server, "close"); } };
}

test("MyChron transfer preserves marker-like binary bytes across multiple fragmented frames", async () => {
  const original = Buffer.alloc(150000, 29); original.write("<hSTCP<STCP", 65529);
  const offsets: number[] = [];
  const device = await logger((body, socket) => {
    if (body.length === 8) { const bytes = reply(body); socket.write(bytes.subarray(0, 7)); setTimeout(() => socket.write(bytes.subarray(7)), 5); }
    else if (body.length === 64) {
      assert.equal(body.subarray(32).toString().replace(/\0+$/, ""), "1:/mem/a_0001.xrz");
      socket.write(Buffer.concat([metadata(2, 4, 0), metadata(2, 4, original.length)]));
    } else {
      const offset = body.readUInt32LE(); offsets.push(offset);
      const payload = Buffer.concat([body, original.subarray(offset, offset + 65472)]);
      const bytes = reply(payload); socket.write(bytes.subarray(0, 15)); setTimeout(() => socket.write(bytes.subarray(15)), 5);
    }
  });
  try { assert.deepEqual(await downloadMyChron(device.options, "a_0001.xrz"), original); assert.deepEqual(offsets, [0, 65472, 130944]); }
  finally { await device.close(); }
});

test("MyChron rejects corrupt, misplaced, oversized and stalled responses", async (t) => {
  for (const kind of ["checksum", "offset", "oversize", "empty", "handshake", "frame-size", "disconnect", "timeout"] as const) {
    await t.test(kind, async () => {
      const device = await logger((body, socket) => {
        if (kind === "timeout") return;
        if (body.length === 8) { socket.write(reply(kind === "handshake" ? Buffer.alloc(4) : body)); return; }
        if (body.length === 64) {
          if (kind === "frame-size") { const header = reply(Buffer.alloc(0)).subarray(0, 12); header.writeUInt32LE(0x40000000, 6); socket.write(header); return; }
          socket.write(Buffer.concat([metadata(2, 4, 0), metadata(2, 4, 4)])); return;
        }
        if (kind === "disconnect") { socket.end(); return; }
        const payload = Buffer.alloc(kind === "oversize" ? 9 : kind === "empty" ? 4 : 8, 0);
        if (kind === "offset") payload.writeUInt32LE(4096);
        const bytes = reply(payload); if (kind === "checksum") bytes[bytes.length - 3] ^= 1;
        socket.write(bytes);
      });
      try { await assert.rejects(downloadMyChron({ ...device.options, idleMs: 100 }, "a_0001.xrz")); }
      finally { await device.close(); }
    });
  }
});

test("MyChron cancellation closes an outstanding connection", async () => {
  const controller = new AbortController(); const device = await logger(() => controller.abort());
  try { await assert.rejects(downloadMyChron({ ...device.options, signal: controller.signal }, "a_0001.xrz"), /cancelled/); }
  finally { await device.close(); }
});

test("MyChron list exchange preserves quoted driver and track fields", async () => {
  const csv = Buffer.from('name,size,date,hour,nlap,pilota,track_name\r\na_0001.xrz,150,01/11/2026,12:00:00,8,"Driver, A","Track ""A"""\r\n');
  let listing = false;
  const device = await logger((body, socket) => {
    if (body.length === 8) socket.write(reply(body));
    else if (body.length === 68) socket.write(reply(Buffer.alloc(4)));
    else if (body.length === 64 && body.readUInt16LE(8) === 0x24) { listing = true; socket.write(Buffer.concat([metadata(0x24, 2, 0), metadata(0x24, 2, csv.length)])); }
    else if (body.length === 64) socket.write(reply(Buffer.alloc(64)));
    else if (listing) socket.write(reply(Buffer.concat([Buffer.alloc(4), csv])));
  });
  try { const sessions = await listMyChron(device.options); assert.equal(sessions[0]?.driver, "Driver, A"); assert.equal(sessions[0]?.track, 'Track "A"'); }
  finally { await device.close(); }
  assert.throws(() => parseDeviceSessions("name,size,nlap\n../../bad.xrz,10,1"), /Invalid/);
  await assert.rejects(downloadMyChron({ host: "8.8.8.8" }, "a_0001.xrz"), /local network/);
});
