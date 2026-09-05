import { test, expect, type APIRequestContext } from "@playwright/test";
import { readFileSync } from "node:fs";

const video = readFileSync(new URL("../fixtures/video.mp4", import.meta.url));
const csv = "Time,Speed,GPS_Lat,GPS_Lon,Lap\n0,10,23.5,113.5,0\n1,20,23.5001,113.5001,1\n2,30,23.5002,113.5002,2\n3,40,23.5003,113.5003,3\n";
async function fixture(request: APIRequestContext) {
  const { project } = await (await request.post("/api/projects", { data: { name: "Browser track" } })).json();
  const { clip } = await (await request.post(`/api/projects/${project.id}/clips`, { data: { name: "Browser clip" } })).json();
  return { project, clip };
}
async function upload(request: APIRequestContext, clipId: string, field: "video" | "data", buffer: Buffer) {
  const response = await request.post(`/api/clips/${clipId}/${field}`, { multipart: { [field]: { name: field === "video" ? "test.mp4" : "test.csv", mimeType: field === "video" ? "video/mp4" : "text/csv", buffer } } });
  expect(response.ok(), await response.text()).toBeTruthy();
}
test.beforeEach(async ({ page }) => {
  await page.route("**/*", (route) => route.request().url().startsWith("http://127.0.0.1:14440/") ? route.continue() : route.abort());
  await page.addInitScript(() => {
    const state = window as typeof window & { recordings: MediaStream[]; speechStarts: number };
    state.recordings = []; state.speechStarts = 0;
    const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => { const stream = await original(constraints); state.recordings.push(stream); return stream; };
    Object.defineProperty(window, "webkitSpeechRecognition", { value: class { start() { state.speechStarts++; } stop() {} abort() {} } });
  });
});
test("video and GPS map attach after mount; frame stepping and N follow the actual playhead", async ({ page }) => {
  const { clip } = await fixture(page.request);
  await page.goto(`/c/${clip.id}`);
  await expect(page.getByText("No video yet", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "MAP", exact: true }).click();
  await upload(page.request, clip.id, "data", Buffer.from(csv));
  const canvas = page.locator("canvas").last();
  await expect.poll(() => canvas.evaluate((el) => { const c = el as HTMLCanvasElement; return c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data.some((value) => value !== 0); })).toBe(true);
  await upload(page.request, clip.id, "video", video);
  await expect(page.locator("video")).toBeVisible();
  await page.locator("video").evaluate(async (el: HTMLVideoElement) => { await el.play(); });
  await expect.poll(() => page.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime)).toBeGreaterThan(0.3);
  await expect(page.getByLabel("Playback time")).not.toHaveText("00:00.0");
  await page.locator("video").evaluate((el: HTMLVideoElement) => { el.pause(); el.currentTime = 1; });
  await expect.poll(() => page.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime)).toBe(1);
  await page.getByRole("button", { name: "Next frame", exact: true }).click();
  await expect.poll(() => page.locator("video").evaluate((el: HTMLVideoElement) => el.currentTime)).toBeCloseTo(1 + 1 / 24, 3);
  await page.locator("body").click({ position: { x: 4, y: 4 } });
  await page.keyboard.press("n");
  await expect(page.locator("textarea")).toBeFocused();
  await page.locator("textarea").fill("Apex note");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Apex note", { exact: true }).first()).toBeVisible();
  const comments = (await (await page.request.get(`/api/clips/${clip.id}/comments`)).json()).comments;
  expect(comments[0].t).toBeCloseTo(1 + 1 / 24, 3);
});
test("recording settings do not record; navigation releases the microphone", async ({ page }) => {
  const { project, clip } = await fixture(page.request);
  await page.goto(`/c/${clip.id}`);
  const settings = page.getByRole("button", { name: "Recording settings" });
  await settings.focus(); await page.keyboard.press("Enter");
  await expect(page.getByText("Transcribe voice notes")).toBeVisible();
  expect(await page.evaluate(() => (window as any).recordings.length)).toBe(0);
  await page.locator("body").click({ position: { x: 20, y: 400 } });
  await page.getByRole("button", { name: /Record Feedback/ }).click();
  await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  expect(await page.evaluate(() => (window as any).speechStarts)).toBe(0);
  await page.getByRole("link", { name: project.name, exact: true }).click();
  await expect(page).toHaveURL(`/p/${project.id}`);
  await expect.poll(() => page.evaluate(() => (window as any).recordings.flatMap((s: MediaStream) => s.getTracks()).every((t: MediaStreamTrack) => t.readyState === "ended"))).toBe(true);
});
test("guest posts render when WebSockets are unavailable", async ({ browser, page }) => {
  const { project, clip } = await fixture(page.request);
  const guest = await browser.newContext({ baseURL: "http://127.0.0.1:14440", viewport: { width: 1440, height: 1000 } });
  try {
    await guest.routeWebSocket(/\/ws\//, (socket) => socket.close());
    const tab = await guest.newPage();
    await tab.goto(`/c/${clip.id}?t=${project.shareToken}`);
    await tab.getByPlaceholder("What's your name?").fill("Guest");
    await tab.getByRole("button", { name: "Join session" }).click();
    await tab.getByRole("button", { name: /start typing/ }).click();
    await tab.locator("textarea").fill("Guest without socket");
    await tab.getByRole("button", { name: "Send", exact: true }).click();
    await expect(tab.getByText("Guest without socket", { exact: false }).first()).toBeVisible();
    await page.goto(`/c/${clip.id}`);
    await expect(page.getByText("Guest without socket", { exact: false }).first()).toBeVisible();
  } finally { await guest.close(); }
});

test("a dropped live connection catches up without reloading the page", async ({ page }) => {
  const { clip } = await fixture(page.request);
  await page.addInitScript(() => {
    const Original = WebSocket;
    (window as any).sockets = [];
    window.WebSocket = class extends Original { constructor(url: string | URL, protocols?: string | string[]) { super(url, protocols); (window as any).sockets.push(this); } };
  });
  await page.goto(`/c/${clip.id}`);
  await expect.poll(() => page.evaluate(() => (window as any).sockets.some((s: WebSocket) => s.readyState === WebSocket.OPEN))).toBe(true);
  await page.evaluate(() => (window as any).sockets.forEach((socket: WebSocket) => socket.close()));
  await page.request.post(`/api/clips/${clip.id}/comments`, { data: { body: "Arrived while disconnected" } });
  await expect(page.getByText("Arrived while disconnected", { exact: true })).toBeVisible();
});

test("recording setup failure releases its stream and reports the error", async ({ page }) => {
  const { clip } = await fixture(page.request);
  await page.goto(`/c/${clip.id}`);
  await page.evaluate(() => { window.AudioContext = class { constructor() { throw new Error("Audio setup failed"); } } as unknown as typeof AudioContext; });
  await page.getByRole("button", { name: /Record Feedback/ }).click();
  await expect(page.getByRole("alert")).toHaveText("Audio setup failed");
  expect(await page.evaluate(() => (window as any).recordings.flatMap((s: MediaStream) => s.getTracks()).every((track: MediaStreamTrack) => track.readyState === "ended"))).toBe(true);
});
test("a voice note saves and plays through the real browser and media endpoint", async ({ page }) => {
  const { clip } = await fixture(page.request);
  await page.goto(`/c/${clip.id}`);
  await page.getByRole("button", { name: /Record Feedback/ }).click();
  await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await expect(page.getByText("0:01", { exact: true }).first()).toBeVisible();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByRole("listitem").locator("audio")).toHaveCount(1);
  await expect.poll(() => page.getByRole("listitem").locator("audio").evaluate((audio: HTMLAudioElement) => audio.readyState)).toBeGreaterThan(0);
  await page.getByRole("listitem").locator("audio").evaluate(async (audio: HTMLAudioElement) => { await audio.play(); });
  await expect.poll(() => page.getByRole("listitem").locator("audio").evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(0);
  const rows = (await (await page.request.get(`/api/clips/${clip.id}/comments`)).json()).comments;
  expect(rows).toHaveLength(1); expect(rows[0].audio.duration).toBeGreaterThan(0.5);
});

test("a cancelled stop completion cannot steal the next recording's microphone", async ({ page }) => {
  const { project, clip } = await fixture(page.request);
  await page.addInitScript(() => {
    const add = MediaRecorder.prototype.addEventListener;
    let first = true;
    MediaRecorder.prototype.addEventListener = function(type: string, listener: any, options?: any) {
      if (type === "stop" && first) {
        first = false;
        return add.call(this, type, (event: Event) => { (window as any).releaseOldStop = () => listener.call(this, event); }, options);
      }
      return add.call(this, type, listener, options);
    };
  });
  await page.goto(`/c/${clip.id}`);
  await page.getByRole("button", { name: /Record Feedback/ }).click();
  await page.getByRole("button", { name: "Stop recording" }).click();
  await expect.poll(() => page.evaluate(() => typeof (window as any).releaseOldStop)).toBe("function");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await page.getByRole("button", { name: /Record Feedback/ }).click();
  await expect(page.getByRole("button", { name: "Stop recording" })).toBeVisible();
  await page.evaluate(() => (window as any).releaseOldStop());
  await page.getByRole("link", { name: project.name, exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).recordings.flatMap((s: MediaStream) => s.getTracks()).every((t: MediaStreamTrack) => t.readyState === "ended"))).toBe(true);
});
test("telemetry upload and removal reconcile laps without a live socket", async ({ page }) => {
  const { clip } = await fixture(page.request);
  await page.routeWebSocket(/\/ws\//, (socket) => socket.close());
  await page.goto(`/c/${clip.id}`);
  await page.getByRole("button", { name: "LAPS", exact: true }).click();
  await expect(page.getByText("No laps yet.")).toBeVisible();
  await page.locator('input[type="file"][accept*="csv"]').setInputFiles({ name: "laps.csv", mimeType: "text/csv", buffer: Buffer.from(csv) });
  await expect(page.locator('[title^="Jump to lap"]')).toHaveCount(4);
  page.on("dialog", (dialog) => dialog.accept());
  await page.getByTitle("Remove telemetry", { exact: true }).click();
  await expect(page.getByText("No laps yet.")).toBeVisible();
  await expect(page.locator('[title^="Jump to lap"]')).toHaveCount(0);
});
test("an older project refresh cannot restore a clip deleted while its response was delayed", async ({ page }) => {
  const { project, clip } = await fixture(page.request);
  let calls = 0, held = false;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**/api/projects/${project.id}/clips`, async (route) => {
    if (route.request().method() !== "GET" || ++calls !== 2) return route.continue();
    const response = await route.fetch(); held = true;
    await gate;
    await route.fulfill({ response });
  });
  await page.goto(`/p/${project.id}`);
  await expect.poll(() => held).toBe(true);
  await page.request.delete(`/api/clips/${clip.id}`);
  await expect(page.getByText(clip.name, { exact: true })).toHaveCount(0);
  release();
  await expect.poll(() => calls).toBeGreaterThan(2);
  await expect(page.getByText(clip.name, { exact: true })).toHaveCount(0);
});
test("a delayed comment acknowledgement cannot resurrect a subsequently deleted comment", async ({ page }) => {
  const { clip } = await fixture(page.request);
  let commentId = "";
  let release!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(`**/api/clips/${clip.id}/comments`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const response = await route.fetch(); commentId = (await response.json()).comment.id;
    await gate; await route.fulfill({ response });
  });
  await page.goto(`/c/${clip.id}`);
  await page.getByRole("button", { name: /start typing/ }).click();
  await page.locator("textarea").fill("Deleted before acknowledgement");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect.poll(() => commentId).not.toBe("");
  await expect(page.getByRole("listitem").filter({ hasText: "Deleted before acknowledgement" })).toBeVisible();
  await page.request.delete(`/api/clips/${clip.id}/comments/${commentId}`);
  await expect(page.getByRole("listitem").filter({ hasText: "Deleted before acknowledgement" })).toHaveCount(0);
  release();
  await expect(page.getByRole("button", { name: /start typing/ })).toBeVisible();
  await expect(page.getByRole("listitem").filter({ hasText: "Deleted before acknowledgement" })).toHaveCount(0);
});
test("guests can keep working when local preference storage rejects writes", async ({ page }) => {
  const { project, clip } = await fixture(page.request);
  await page.context().clearCookies();
  await page.addInitScript(() => { Storage.prototype.setItem = () => { throw new Error("Storage full"); }; });
  await page.goto(`/c/${clip.id}?t=${project.shareToken}`);
  await page.getByPlaceholder("What's your name?").fill("Session guest");
  await page.getByRole("button", { name: "Join session" }).click();
  await page.getByRole("button", { name: /start typing/ }).click();
  await page.locator("textarea").fill("Storage is optional");
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByText("Storage is optional", { exact: false }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Join session" })).toHaveCount(0);
});

test("owner recovery restores the browser cookie and removes the secret fragment", async ({ page }) => {
  const { project, ownerKey } = await (await page.request.post("/api/projects", { data: { name: "Recovered owner" } })).json();
  await page.context().clearCookies();
  await page.goto(`/restore/${project.id}#key=${ownerKey}`);
  await expect(page).toHaveURL(`/p/${project.id}`);
  await expect(page.getByText(project.name, { exact: true }).first()).toBeVisible();
  expect((await (await page.request.get(`/api/projects/${project.id}`)).json()).role).toBe("owner");
  expect((await page.context().cookies()).find((cookie) => cookie.name === `owner_${project.id}`)?.httpOnly).toBe(true);
});
