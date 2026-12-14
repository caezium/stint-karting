import { test as base } from "@playwright/test";
export { expect, type APIRequestContext } from "@playwright/test";

export const test = base.extend<{ fakeMicrophone: void }>({
  fakeMicrophone: [async ({ page }, use) => {
    await page.addInitScript(() => {
      const getUserMedia = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        if (!constraints?.audio) return getUserMedia(constraints);
        // Chromium's "Fake Default" device can query the Mac's real default
        // output and stall. Select its named fake input so tests use no hardware.
        const devices = await navigator.mediaDevices.enumerateDevices();
        const device = devices.find((item) => item.kind === "audioinput" && item.label === "Fake Audio Input 1");
        if (!device) throw new Error("The browser test requires Chromium's fake microphone");
        return getUserMedia({ ...constraints, audio: { ...(typeof constraints.audio === "object" ? constraints.audio : {}), deviceId: { exact: device.deviceId } } });
      };
    });
    await use();
  }, { auto: true }],
});
