/**
 * Experimental MyChron transport. Protocol adapted from Eugeniu's MIT-licensed
 * mychron gem, f659416622f4e3617c657a1952a8fb21b8b518bb. See THIRD_PARTY_NOTICES.md.
 * Uses framed reads instead of searching compressed file bytes for delimiters.
 * Hardware compatibility is NOT established by the loopback tests.
 */
import { Socket, isIPv4 } from "node:net";
import { createSocket } from "node:dgram";
import { setTimeout as delay } from "node:timers/promises";

const MAX_FRAME = 1024 * 1024;
const MAX_FILE = 100 * 1024 * 1024;
const MAX_LIST = 4 * 1024 * 1024;
export type DeviceSession = { filename: string; size: number; driver: string; track: string; date: string; time: string; laps: number };
export type MyChronOptions = { host: string; port?: number; signal?: AbortSignal; timeoutMs?: number; idleMs?: number; keepalive?: boolean };

export function loggerHost(host: unknown): string {
  if (typeof host !== "string" || !isIPv4(host)) throw new Error("Enter the logger's IPv4 address");
  const [a, b] = host.split(".").map(Number);
  if (!(a === 10 || a === 127 || a === 192 && b === 168 || a === 172 && b !== undefined && b >= 16 && b <= 31 || a === 169 && b === 254)) {
    throw new Error("The logger must be on a local network");
  }
  return host;
}

function frame(tag: "STCP" | "STNC", body: Buffer): Buffer {
  const result = Buffer.alloc(body.length + 20);
  result.write(`<h${tag}`, 0, "ascii");
  result.writeUInt32LE(body.length, 6); result[11] = 62;
  body.copy(result, 12);
  result.write(`<${tag}`, body.length + 12, "ascii");
  result.writeUInt16LE(body.reduce((sum, byte) => (sum + byte) & 65535, 0), body.length + 17);
  result[result.length - 1] = 62;
  return result;
}
function command(operation: number, flags: number): Buffer {
  const payload = Buffer.alloc(64);
  payload.writeUInt16LE(operation, 8); payload.writeUInt16LE(flags, 10); payload.writeUInt32LE(1, 24);
  return payload;
}
function offsetBytes(offset: number): Buffer { const value = Buffer.alloc(4); value.writeUInt32LE(offset); return value; }

class Connection {
  readonly socket = new Socket();
  private buffer: Buffer = Buffer.alloc(0);
  private failure: Error | null = null;
  private wake: (() => void) | null = null;
  private udp: ReturnType<typeof createSocket> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private readonly abort = () => this.fail(new Error("MyChron operation cancelled or timed out"));
  constructor(private options: MyChronOptions, private signal: AbortSignal) {
    this.socket.on("data", (data: Buffer) => {
      if (this.buffer.length + data.length > MAX_FRAME * 2) { this.fail(new Error("MyChron receive buffer exceeded its limit")); return; }
      this.buffer = Buffer.concat([this.buffer, data]); this.wake?.();
    });
    this.socket.on("error", (error) => this.fail(error));
    this.socket.on("end", () => this.fail(new Error("MyChron closed the connection before the operation completed")));
    this.signal.addEventListener("abort", this.abort, { once: true });
  }
  private fail(error: Error) { this.failure ??= error; this.socket.destroy(); this.wake?.(); }
  private check() { if (this.signal.aborted) this.abort(); if (this.failure) throw this.failure; }
  async open() {
    this.check();
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.fail(new Error("Cannot connect to MyChron; join its Wi-Fi and close other logger apps")), 5000);
      const error = (cause: Error) => { cleanup(); reject(cause); };
      const close = () => error(this.failure ?? new Error("MyChron connection closed"));
      const ready = () => { cleanup(); resolve(); };
      const cleanup = () => { clearTimeout(timer); this.socket.off("connect", ready); this.socket.off("error", error); this.socket.off("close", close); };
      this.socket.once("connect", ready); this.socket.once("error", error); this.socket.once("close", close);
      this.socket.connect(this.options.port ?? 2000, this.options.host);
    });
    this.send("STCP", Buffer.from([0, 0, 0, 0, 6, 8, 0, 0]));
    if ((await this.readFrame()).length !== 8) throw new Error("Unexpected MyChron handshake response");
    if (this.options.keepalive !== false) {
      this.udp = createSocket("udp4");
      this.udp.on("error", (error) => this.fail(error));
      const pulse = () => this.udp?.send("aim-ka", 36002, this.options.host, (error) => { if (error) this.fail(error); });
      pulse(); this.heartbeat = setInterval(pulse, 1000);
    }
  }
  close() {
    this.signal.removeEventListener("abort", this.abort);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.udp?.close(); this.socket.destroy();
  }
  send(tag: "STCP" | "STNC", payload: Buffer) { this.check(); this.socket.write(frame(tag, payload)); }
  private async available(timeout: number): Promise<boolean> {
    this.check(); if (this.buffer.length) return true;
    await new Promise<void>((resolve) => {
      const done = () => { clearTimeout(timer); this.wake = null; resolve(); };
      const timer = setTimeout(done, timeout);
      this.wake = done;
    });
    this.check(); return this.buffer.length > 0;
  }
  private async read(size: number): Promise<Buffer> {
    const deadline = Date.now() + (this.options.idleMs ?? 15000);
    while (this.buffer.length < size) {
      this.check();
      const remaining = deadline - Date.now();
      if (remaining <= 0) throw new Error("MyChron stopped sending data");
      // Wait for NEW bytes even if a partial frame is already buffered.
      await new Promise<void>((resolve) => {
        const done = () => { clearTimeout(timer); this.wake = null; resolve(); };
        const timer = setTimeout(done, remaining); this.wake = done;
      });
    }
    this.check(); const result = this.buffer.subarray(0, size); this.buffer = this.buffer.subarray(size); return result;
  }
  async readFrame(): Promise<Buffer> {
    const header = await this.read(12);
    if (header.toString("ascii", 0, 6) !== "<hSTCP" || header[10] !== 0 || header[11] !== 62) throw new Error("Invalid MyChron frame header");
    const size = header.readUInt32LE(6);
    if (size > MAX_FRAME) throw new Error("MyChron frame exceeds size limit");
    const payload = await this.read(size);
    const trailer = await this.read(8);
    if (trailer.toString("ascii", 0, 5) !== "<STCP" || trailer[7] !== 62 || trailer.readUInt16LE(5) !== payload.reduce((sum, byte) => (sum + byte) & 65535, 0)) {
      throw new Error("MyChron frame checksum or trailer is invalid");
    }
    return payload;
  }
  /** The MIT reference's initialization exchanges have variable reply counts. */
  async drainReply() {
    await this.readFrame();
    for (let count = 0; count < 32; count++) {
      if (!await this.available(300)) return;
      await this.readFrame();
    }
    throw new Error("Unexpected number of MyChron initialization replies");
  }
  async transfer(operation: number, flags: number, maximum: number, progress?: (received: number, total: number) => void): Promise<Buffer> {
    const first = await this.readFrame();
    const second = await this.readFrame();
    for (const header of [first, second]) {
      if (header.length !== 64 || header.readUInt16LE(8) !== operation || header.readUInt16LE(10) !== flags) throw new Error("Unexpected MyChron transfer response");
    }
    const total = second.readUInt32LE(16);
    if (total > maximum) throw new Error("MyChron transfer exceeds size limit");
    const result = Buffer.alloc(total); let received = 0;
    while (received < total) {
      this.send("STCP", offsetBytes(received));
      const chunk = await this.readFrame();
      if (chunk.length <= 4) throw new Error("MyChron sent an empty data chunk");
      if (chunk.readUInt32LE(0) !== received) throw new Error("MyChron chunk offset does not match the download position");
      if (chunk.length - 4 > total - received) throw new Error("MyChron sent more data than its declared file size");
      chunk.copy(result, received, 4); received += chunk.length - 4; progress?.(received, total);
    }
    return result;
  }
}

async function connected<T>(options: MyChronOptions, operation: (connection: Connection) => Promise<T>): Promise<T> {
  loggerHost(options.host);
  const timeout = AbortSignal.timeout(options.timeoutMs ?? 300000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const connection = new Connection(options, signal);
  try { await connection.open(); return await operation(connection); } finally { connection.close(); }
}

export async function downloadMyChron(options: MyChronOptions, filename: string, progress?: (received: number, total: number) => void): Promise<Buffer> {
  if (!/^[a-zA-Z0-9_-]+\.(xrz|xrk|drk)$/i.test(filename) || Buffer.byteLength(`1:/mem/${filename}`) > 23) throw new Error("Invalid MyChron session filename");
  return connected(options, async (connection) => {
    const payload = command(2, 4); payload.write(`1:/mem/${filename}`, 32, "ascii");
    connection.send("STNC", payload);
    const result = await connection.transfer(2, 4, MAX_FILE, progress);
    if (!result.length) throw new Error("MyChron returned an empty recording");
    return result;
  });
}

export async function listMyChron(options: MyChronOptions): Promise<DeviceSession[]> {
  return connected(options, async (connection) => {
    const init = command(0x10, 1); init.writeUInt32LE(64, 16);
    connection.send("STNC", init); await connection.drainReply();
    // Date-range request from the MIT MyChron 6 reference; not a clock setter.
    const date = Buffer.alloc(68), now = new Date();
    for (const base of [12, 44]) {
      date.writeUInt32LE(now.getFullYear(), base); date.writeUInt32LE(now.getMonth() + 1, base + 4);
      date.writeUInt32LE(1, base + 8); date.writeUInt32LE(base === 12 ? 21 : 22, base + 12); date.writeUInt32LE(7, base + 16);
    }
    connection.send("STCP", date); await connection.drainReply(); connection.send("STCP", offsetBytes(0));
    await delay(100, undefined, { signal: options.signal });
    const query = command(0x51, 2); query.writeUInt32LE(0xffffffff, 32);
    connection.send("STNC", query); await connection.drainReply();
    connection.send("STNC", command(0x24, 2));
    return parseDeviceSessions((await connection.transfer(0x24, 2, MAX_LIST)).toString("utf8"));
  });
}

export function parseDeviceSessions(input: string): DeviceSession[] {
  // Ignore the binary prefix preceding the documented CSV header, not arbitrary
  // bytes inside file payloads. Quoted commas and doubled quotes are preserved.
  const start = input.indexOf("name,size,");
  if (start < 0) throw new Error("MyChron did not return a recognized session list");
  const rows: string[][] = []; let row: string[] = [], field = "", quoted = false;
  for (const char of input.slice(start).replace(/\r\n/g, "\n")) {
    if (char === '"') { quoted = !quoted; field += char; }
    else if (!quoted && (char === "," || char === "\n")) {
      row.push(field.trim().replace(/^"|"$/g, "").replace(/""/g, '"')); field = "";
      if (char === "\n") { rows.push(row); row = []; }
    } else field += char;
  }
  if (quoted) throw new Error("MyChron returned an incomplete quoted CSV field");
  if (field || row.length) { row.push(field.trim().replace(/^"|"$/g, "").replace(/""/g, '"')); rows.push(row); }
  const fields = rows.shift() ?? [];
  return rows.filter((cells) => cells.some(Boolean)).map((cells) => {
    const get = (name: string) => cells[fields.indexOf(name)] ?? "";
    const filename = get("name"), size = Number(get("size")), laps = Number(get("nlap"));
    if (!/^[\w-]+\.(xrz|xrk|drk)$/i.test(filename) || !Number.isSafeInteger(size) || size < 0 || size > MAX_FILE || !Number.isSafeInteger(laps) || laps < 0) throw new Error("Invalid MyChron session metadata");
    return { filename, size, laps, driver: get("pilota"), track: get("track_name"), date: get("date"), time: get("hour") };
  });
}
