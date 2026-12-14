import { test, expect, type APIRequestContext } from "./fixtures";
import { copyFile, mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const csv = (lap: number, rpm: number) => "Time,Speed [km/h],RPM,Lap\n" + Array.from({ length: lap * 3 + 1 }, (_, i) => `${i},${1200 / lap},${rpm},${Math.floor(i / lap)}`).join("\n");
async function fixture(request: APIRequestContext) {
  const { project } = await (await request.post("/api/projects", { data: { name: "Coaching browser test" } })).json();
  const base = `/api/projects/${project.id}/sessions`;
  const sessions = [];
  for (const [name, lap, rpm] of [["Run A", 20, 9000], ["Run B", 24, 12000]] as const) {
    const response = await request.post(`${base}/import`, { multipart: { name, driverName: name.replace("Run", "Driver"), track: "Test circuit", data: { name: `${name}.csv`, mimeType: "text/csv", buffer: Buffer.from(csv(lap, rpm)) } } });
    expect(response.status()).toBe(201); sessions.push((await response.json()).session);
  }
  return { project, base, a: sessions[0], b: sessions[1] };
}

test("cross-driver RPM/delta and typed debrief entries persist through reload", async ({ page }) => {
  const { project, a, b } = await fixture(page.request);
  const errors: string[] = []; page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`/p/${project.id}/sessions?session=${b.id}`);
  await page.getByRole("combobox", { name: "Reference session", exact: true }).selectOption(a.id);
  const slider = page.getByRole("slider", { name: "Lap position", exact: true }); await slider.focus(); await slider.press("End");
  await expect(page.getByLabel("Time delta", { exact: true })).toContainText("+4.000 s");
  const rpm = page.getByRole("img", { name: "RPM", exact: true });
  await expect(rpm.locator('path[stroke="#4ade80"]')).toHaveAttribute("d", /15\.00/);
  await expect(rpm.locator('path[stroke="#60a5fa"]')).toHaveAttribute("d", /130\.00/);
  await page.getByLabel("Observation", { exact: true }).fill("Carry more speed after the apex");
  await page.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(page.getByText("Carry more speed after the apex", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Entry type", exact: true }).selectOption("setup");
  await page.getByLabel("Observation", { exact: true }).fill("Rear pressure changed to 0.8 bar");
  await page.getByLabel("Took effect at", { exact: true }).fill("2026-11-18T12:30");
  await page.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(page.getByText("Rear pressure changed to 0.8 bar", { exact: true })).toBeVisible();
  await page.getByRole("combobox", { name: "Entry type", exact: true }).selectOption("reflection");
  await page.getByLabel("Observation", { exact: true }).fill("More consistent on the final run");
  await page.getByRole("button", { name: "Save entry", exact: true }).click();
  await expect(page.getByText("More consistent on the final run", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByText("Carry more speed after the apex", { exact: true })).toBeVisible();
  await expect(page.getByText("Rear pressure changed to 0.8 bar", { exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test("onboard is linked in place and becomes unavailable without losing notes", async ({ page }) => {
  const { project, base, a } = await fixture(page.request);
  const card = await mkdtemp(join(tmpdir(), "stint-browser-card-")), source = join(card, "onboard.mp4"), moved = join(card, "moved.mp4");
  try {
    await copyFile(fileURLToPath(new URL("../fixtures/video.mp4", import.meta.url)), source);
    await page.goto(`/p/${project.id}/sessions?session=${a.id}`);
    await page.getByText("Open by file path", { exact: true }).click();
    await page.getByLabel("Source path", { exact: true }).fill(source);
    await page.getByRole("button", { name: "Link source", exact: true }).click();
    await expect(page.locator("video").first()).toBeVisible();
    const offset = page.getByLabel("Video offset", { exact: true });
    const synced = page.waitForResponse((response) => response.url().endsWith("/sync") && response.request().method() === "PATCH");
    await offset.fill("2"); await offset.press("Tab"); await synced;
    await expect(page.getByRole("button", { name: "Link source", exact: true })).toBeEnabled();
    await page.locator("video").first().evaluate((video: HTMLVideoElement) => { video.currentTime = 0.5; });
    await expect(page.getByText(/Link to the current review position/)).toContainText("(-1.50 s)");
    await page.getByLabel("Observation", { exact: true }).fill("Source can be removed");
    await page.getByRole("button", { name: "Save entry", exact: true }).click();
    await expect(page.getByText("Source can be removed", { exact: true })).toBeVisible();
    const resynced = page.waitForResponse((response) => response.url().endsWith("/sync") && response.request().method() === "PATCH");
    await offset.fill("3"); await offset.press("Tab"); await resynced;
    await expect(page.getByRole("button", { name: "Link source", exact: true })).toBeEnabled();
    await page.getByRole("button", { name: "Review original onboard frame", exact: true }).click();
    await expect.poll(() => page.locator("video").first().evaluate((video: HTMLVideoElement) => video.currentTime)).toBeCloseTo(0.5, 2);
    await rename(source, moved);
    await page.getByRole("button", { name: "Refresh availability", exact: true }).click();
    await expect(page.getByText(/Source footage is unavailable/).first()).toBeVisible();
    await expect(page.getByText("Source can be removed", { exact: true })).toBeVisible();
    await page.getByLabel("Source path", { exact: true }).fill(moved);
    await page.getByRole("button", { name: "Relink same recording", exact: true }).click();
    await expect(page.locator("video").first()).toBeVisible();
    const workspace = await (await page.request.get(`${base}/${a.id}`)).json();
    expect(workspace.recordings[0].source.kind).toBe("external");
  } finally { await rm(card, { recursive: true, force: true }); }
});

test("video-only session offers one playable onboard and leaves comparison controls out", async ({ page }) => {
  const { project, base } = await fixture(page.request);
  const response = await page.request.post(base, { data: { name: "Video only" } });
  expect(response.status()).toBe(201);
  const { session } = await response.json();
  await page.goto(`/p/${project.id}/sessions?session=${session.id}`);
  await page.getByText("Open by file path", { exact: true }).click();
  await page.getByLabel("Source path", { exact: true }).fill(fileURLToPath(new URL("../fixtures/video.mp4", import.meta.url)));
  await page.getByRole("button", { name: "Link source", exact: true }).click();
  await expect(page.locator("video")).toHaveCount(1);
  await expect(page.getByRole("combobox", { name: "Reference lap", exact: true })).toHaveCount(0);
  const player = page.getByLabel("Onboard video", { exact: true });
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.readyState)).toBeGreaterThan(0);
  await player.focus();
  await player.press("Space");
  await expect.poll(() => player.evaluate((element: HTMLVideoElement) => element.currentTime)).toBeGreaterThan(0);
});

test("local debrief capture survives a session switch and stores both review contexts", async ({ page }) => {
  const { project, base, a, b } = await fixture(page.request);
  await page.goto(`/p/${project.id}/sessions?session=${a.id}`);
  await page.getByRole("button", { name: "Record debrief locally", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop debrief recording", exact: true })).toBeVisible();
  await page.getByRole("link", { name: "← Project & clip reviews", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stay in workspace", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Stay in workspace", exact: true }).click();
  await expect(page.getByRole("button", { name: "Stop debrief recording", exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Run B.*Driver B/ }).click();
  await expect(page.getByRole("heading", { name: "Run B", exact: true })).toBeVisible();
  const slider = page.getByRole("slider", { name: "Lap position", exact: true }); await slider.focus(); await slider.press("ArrowRight");
  await page.getByRole("button", { name: "Stop debrief recording", exact: true }).click();
  await page.getByRole("button", { name: "Save debrief recording", exact: true }).click();
  await expect(page.getByRole("button", { name: "Record debrief locally", exact: true })).toBeVisible();
  const debriefs = await (await page.request.get(`${base}/${a.id}/debriefs`)).json(); expect(debriefs.debriefs).toHaveLength(1);
  const timeline = await (await page.request.get(`${base}/${a.id}/debriefs/${debriefs.debriefs[0].id}/context`)).json();
  expect(timeline.contexts.some((event: { sessionId: string }) => event.sessionId === a.id)).toBe(true);
  expect(timeline.contexts.some((event: { sessionId: string }) => event.sessionId === b.id)).toBe(true);
  await page.getByRole("button", { name: /Run A.*Driver A/ }).click();
  await page.getByText("Saved debriefs (1)", { exact: true }).click();
  await expect(page.getByRole("button", { name: "Generate editable drafts", exact: true })).toBeDisabled();
});
