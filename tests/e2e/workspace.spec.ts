import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

function isRed(pixel: number[]) {
  return pixel[0] >= 254 && pixel[1] <= 1 && pixel[2] <= 1;
}

function isBlue(pixel: number[]) {
  return pixel[0] <= 1 && pixel[1] <= 1 && pixel[2] >= 254;
}

async function trackImageEncodings(page: Page) {
  await page.evaluate(() => {
    const counts = { workers: 0, blobs: 0 };
    Object.assign(window, { imageEncodingCounts: counts });
    const nativeWorker = window.Worker;
    window.Worker = new Proxy(nativeWorker, { construct(target, args) { counts.workers += 1; return Reflect.construct(target, args); } });
    const nativeToBlob = HTMLCanvasElement.prototype.toBlob;
    HTMLCanvasElement.prototype.toBlob = function (...args) { counts.blobs += 1; return nativeToBlob.apply(this, args); };
  });
}

function imageEncodingCounts(page: Page) {
  return page.evaluate(() => (window as unknown as { imageEncodingCounts: { workers: number; blobs: number } }).imageEncodingCounts);
}

function canvasCamera(page: Page) {
  return page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ x: () => number; y: () => number; scaleX: () => number }> }> } }).Konva;
    const world = konva.stages[0].find("Group")[0];
    return { x: world.x(), y: world.y(), scale: world.scaleX() };
  });
}

test("tracks unsaved changes across save, undo, reload and open", async ({ page }) => {
  await page.goto("/");
  const indicator = page.getByRole("status", { name: "Unsaved changes" });
  await expect(indicator).toHaveCount(0);
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 350, y: 220 } });
  await expect(indicator).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  const savedFile = readFileSync((await download.path())!);
  await expect(indicator).toHaveCount(0);

  const text = page.getByRole("textbox", { name: "Label text" });
  await text.fill("Harbor");
  await expect(indicator).toBeVisible();
  await text.blur();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(indicator).toHaveCount(0);
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(indicator).toBeVisible();

  await expect.poll(async () => (await localProject(page))?.document.objects[0]?.text).toBe("Harbor");
  await page.reload();
  await expect(indicator).toBeVisible();
  await page.getByLabel("Open project file").setInputFiles({ name: "saved.maproj", mimeType: "application/zip", buffer: savedFile });
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  await expect(indicator).toHaveCount(0);
});

test("keeps the unsaved indicator when a download fails", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 350, y: 220 } });
  await page.evaluate(() => {
    URL.createObjectURL = () => { throw new Error("Download unavailable"); };
  });
  await page.getByRole("button", { name: "Save project" }).click();
  await expect(page.getByText("Download unavailable")).toBeVisible();
  await expect(page.getByRole("status", { name: "Unsaved changes" })).toBeVisible();
});

test("keeps changes made while a save is finishing unsaved", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 350, y: 220 } });
  await page.evaluate(() => {
    const createObjectURL = URL.createObjectURL.bind(URL);
    URL.createObjectURL = (blob) => {
      document.querySelector<HTMLButtonElement>('button[aria-label="Undo"]')!.click();
      return createObjectURL(blob);
    };
  });
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  await download;
  const indicator = page.getByRole("status", { name: "Unsaved changes" });
  await expect(indicator).toBeVisible();
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(indicator).toHaveCount(0);
});

test("marks a saved description draft clean after reload", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 350, y: 220 } });
  await page.getByRole("button", { name: "Open description" }).click();
  const panel = page.getByRole("region", { name: "Object description" });
  await panel.getByRole("button", { name: "Edit description" }).click();
  const editor = panel.getByRole("textbox", { name: "Description markdown" });
  await editor.fill("Saved draft");
  const download = page.waitForEvent("download");
  await editor.press("Control+s");
  await download;
  const indicator = page.getByRole("status", { name: "Unsaved changes" });
  await expect(indicator).toHaveCount(0);
  await expect.poll(async () => (await localProject(page))?.savedDocument).toContain("Saved draft");
  await page.reload();
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  await expect(indicator).toHaveCount(0);
});

test("reuses and restores label icons at label positions and leader endpoints", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 350, y: 220 } });
  const icon = page.getByRole("combobox", { name: "Label icon" });
  await icon.selectOption("builtin:poi");
  const iconDetails = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ id: () => string; x: () => number; y: () => number; find: (selector: string) => unknown[] }> }> } }).Konva;
    const node = konva.stages[0].find("Group").find((group) => group.id().startsWith("label-icon-"));
    return node ? { x: node.x(), y: node.y(), images: node.find("Image").length } : null;
  });
  await expect.poll(iconDetails).not.toBeNull();
  const original = await iconDetails();
  expect(original).toMatchObject({
    x: Number(await page.getByRole("spinbutton", { name: "Position X", exact: true }).inputValue()),
    y: Number(await page.getByRole("spinbutton", { name: "Position Y", exact: true }).inputValue()),
  });
  await page.getByRole("checkbox", { name: "Label leader line" }).check();
  await expect.poll(iconDetails).not.toEqual(original);
  const endpoint = { x: Number(await page.getByRole("spinbutton", { name: "Leader endpoint X" }).inputValue()), y: Number(await page.getByRole("spinbutton", { name: "Leader endpoint Y" }).inputValue()) };
  await expect.poll(iconDetails).toEqual({ ...endpoint, images: 0 });

  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 8; image.height = 16;
    image.getContext("2d")!.fillRect(0, 0, 8, 16);
    const blob = await new Promise<Blob>((resolve, reject) => image.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await page.getByRole("button", { name: "Open project settings" }).click();
  await page.getByLabel("Add project icon").setInputFiles({ name: "Marker.png", mimeType: "image/png", buffer: Buffer.from(png) });
  await expect(icon.locator("option", { hasText: "Marker.png" })).toHaveCount(1);
  await icon.selectOption({ label: "Marker.png" });
  await expect.poll(iconDetails).toEqual({ ...endpoint, images: 1 });
  await expect(page.getByRole("button", { name: "Delete icon Marker.png" })).toBeDisabled();
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(icon).toHaveValue("builtin:poi");
  await page.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(icon.locator("option:checked")).toHaveText("Marker.png");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 500, y: 350 } });
  await page.getByRole("textbox", { name: "Label text" }).fill("Second");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await icon.selectOption({ label: "Marker.png" });
  await expect(page.getByRole("button", { name: "Delete icon Marker.png" })).toBeDisabled();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  await page.getByLabel("Open project file").setInputFiles({ name: "icons.maproj", mimeType: "application/zip", buffer: readFileSync((await download.path())!) });
  await page.getByRole("button", { name: "New label, label, Labels" }).click();
  await expect(icon.locator("option:checked")).toHaveText("Marker.png");
  await expect.poll(iconDetails).toEqual({ ...endpoint, images: 1 });
});

test("preserves the camera position and zoom across reloads", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 350, y: 220 } });
  await expect.poll(async () => (await localProject(page))?.document.objects.length).toBe(1);
  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds!.x + 250, bounds!.y + 150);
  await page.mouse.wheel(0, -250);
  await expect.poll(async () => (await canvasCamera(page)).scale).toBeGreaterThan(1);
  const camera = await canvasCamera(page);
  await expect.poll(() => page.evaluate(() => JSON.parse(sessionStorage.getItem("mapping-canvas-camera") ?? "null"))).toEqual(camera);
  await page.reload();
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  await expect.poll(() => canvasCamera(page)).toEqual(camera);
});

test("pans trackpad wheel gestures and zooms trackpad pinch gestures", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await expect(canvas).toBeVisible();
  await expect.poll(async () => (await canvasCamera(page)).scale).toBeGreaterThan(0);
  const initial = await canvasCamera(page);
  const bounds = await canvas.boundingBox();
  await canvas.dispatchEvent("wheel", {
    deltaX: 40,
    deltaY: -20,
    deltaMode: 0,
    ctrlKey: false,
    clientX: bounds!.x + 300,
    clientY: bounds!.y + 200,
  });
  const panned = await canvasCamera(page);
  expect(panned.scale).toBe(initial.scale);
  expect(panned.x).toBe(initial.x - 40);
  expect(panned.y).toBe(initial.y + 20);

  await canvas.dispatchEvent("wheel", {
    deltaX: 0,
    deltaY: -10,
    deltaMode: 0,
    ctrlKey: true,
    clientX: bounds!.x + 300,
    clientY: bounds!.y + 200,
  });
  await expect.poll(async () => (await canvasCamera(page)).scale).toBeGreaterThan(panned.scale);
});

test("fits the restored project when the saved camera is invalid", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 350, y: 220 } });
  await expect.poll(async () => (await localProject(page))?.document.objects.length).toBe(1);
  await page.evaluate(() => sessionStorage.removeItem("mapping-canvas-camera"));
  await page.reload();
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  const fittedCamera = await canvasCamera(page);
  await page.evaluate(() => sessionStorage.setItem("mapping-canvas-camera", JSON.stringify({ x: 2, y: 3, scale: 0 })));
  await page.reload();
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  await expect.poll(() => canvasCamera(page)).toEqual(fittedCamera);
});

test("edits, renders, undoes and saves object descriptions", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open description" }).click();
  const panel = page.getByRole("region", { name: "Object description" });
  await expect(panel.getByText("No object selected")).toBeVisible();
  await expect(panel.locator(".description-heading h2")).toHaveText("Description");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 350, y: 220 } });
  await expect(panel.locator(".description-heading h2")).toHaveText("New label");
  await page.getByRole("textbox", { name: "Label text" }).fill("Harbor");
  await expect(panel.locator(".description-heading h2")).toHaveText("Harbor");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await panel.getByRole("button", { name: "Edit description" }).click();
  const editor = panel.getByRole("textbox", { name: "Description markdown" });
  await expect(editor).toBeFocused();
  const markdown = "# Harbor\n\nA **busy** port.\n\n<script>alert(1)</script>";
  await editor.fill(markdown);
  await editor.blur();
  await expect(editor).toHaveCount(0);
  await expect(panel.locator(".description-content").getByRole("heading", { name: "Harbor" })).toBeVisible();
  await expect(panel.locator("strong")).toHaveText("busy");
  await expect(panel.locator("script")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(panel.getByText("No description")).toBeVisible();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(panel.locator(".description-content").getByRole("heading", { name: "Harbor" })).toBeVisible();
  await panel.getByRole("button", { name: "Edit description" }).click();
  await editor.fill(`${markdown}\n\nDraft`);
  const download = page.waitForEvent("download");
  await editor.press("Control+s");
  const projectPath = await (await download).path();
  await page.getByLabel("Open project file").setInputFiles({ name: "description.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await page.getByRole("button", { name: "Harbor, label, Labels" }).click();
  await panel.getByRole("button", { name: "Edit description" }).click();
  await expect(editor).toHaveValue(`${markdown}\n\nDraft`);
  await page.getByRole("button", { name: "Close description panel" }).click();
  await expect(panel).toHaveCount(0);
});

test("shows and updates containing areas in object descriptions", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [name, points] of [
    ["Outer", [{ x: 180, y: 120 }, { x: 520, y: 120 }, { x: 520, y: 400 }, { x: 180, y: 400 }]],
    ["Inner", [{ x: 260, y: 180 }, { x: 440, y: 180 }, { x: 440, y: 320 }, { x: 260, y: 320 }]],
  ] as const) {
    await page.getByRole("button", { name: "Draw region" }).click();
    for (const point of points.slice(0, -1)) await canvas.click({ position: point });
    await canvas.dblclick({ position: points[points.length - 1] });
    await page.getByRole("textbox", { name: "Region label", exact: true }).fill(name);
    await page.getByRole("textbox", { name: "Region label", exact: true }).blur();
  }
  await page.getByRole("button", { name: "Add empty object" }).click();
  await canvas.click({ position: { x: 350, y: 250 } });
  await page.getByRole("button", { name: "Open description" }).click();
  const panel = page.getByRole("region", { name: "Object description" });
  const hierarchy = panel.getByRole("navigation", { name: "Containing areas" });
  await expect(hierarchy.getByRole("button")).toHaveText(["Outer", "Inner"]);
  const positionX = page.getByRole("spinbutton", { name: "Empty position X" });
  await positionX.fill("210");
  await positionX.press("Enter");
  await expect(hierarchy.getByRole("button")).toHaveText(["Outer"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(hierarchy.getByRole("button")).toHaveText(["Outer", "Inner"]);
  await positionX.fill("600");
  await positionX.press("Enter");
  await expect(hierarchy).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(hierarchy.getByRole("button")).toHaveText(["Outer", "Inner"]);
  const previousView = await canvasCamera(page);
  await hierarchy.getByRole("button", { name: "Inner" }).click();
  await expect(panel.locator(".description-heading h2")).toHaveText("Inner");
  await expect(hierarchy.getByRole("button")).toHaveText(["Outer"]);
  await expect.poll(() => canvasCamera(page)).not.toEqual(previousView);
  const focusedView = await canvasCamera(page);
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(panel.locator(".description-heading h2")).toHaveText("Empty 1");
  await expect.poll(() => canvasCamera(page)).toEqual(previousView);
  await canvas.dispatchEvent("mousedown", { button: 4 });
  await expect(panel.locator(".description-heading h2")).toHaveText("Inner");
  await expect.poll(() => canvasCamera(page)).toEqual(focusedView);
  await page.getByRole("button", { name: "Inner, area, Labels" }).dblclick();
  await expect.poll(() => canvasCamera(page)).toEqual(focusedView);
});

test("keeps descriptions with their objects and restores an editing draft", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 350, y: 180 } });
  await page.getByRole("textbox", { name: "Label text" }).fill("First");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 500, y: 260 } });
  await page.getByRole("textbox", { name: "Label text" }).fill("Second");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await page.getByRole("button", { name: "Open description" }).click();
  await expect(page.locator(".description-heading h2")).toHaveText("Second");
  await page.getByRole("button", { name: "Edit description" }).click();
  const editor = page.getByRole("textbox", { name: "Description markdown" });
  await editor.fill("Second description");
  await page.getByRole("button", { name: "First, label, Labels" }).click();
  await expect(page.locator(".description-heading h2")).toHaveText("First");
  await expect(editor).toHaveCount(0);
  await page.getByRole("button", { name: "Edit description" }).click();
  await expect(editor).toHaveValue("");
  await editor.fill("First draft");
  await expect.poll(async () => {
    const saved = await localProject(page);
    const object = saved?.document.objects.find((item) => item.text === "First") as { description?: string } | undefined;
    return object?.description;
  }).toBe("First draft");
  await page.reload();
  await page.getByRole("button", { name: "Open description" }).click();
  await page.getByRole("button", { name: "First, label, Labels" }).click();
  await expect(page.getByRole("region", { name: "Object description" })).toContainText("First draft");
  await page.getByRole("button", { name: "Second, label, Labels" }).click();
  await expect(page.getByRole("region", { name: "Object description" })).toContainText("Second description");
});

test("description object links select the named object", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [index, name] of ["Harbor", "Castle"].entries()) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 350 + index * 100, y: 200 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
    if (name === "Harbor") {
      await page.getByRole("spinbutton", { name: "Position X" }).fill("5000");
      await page.getByRole("spinbutton", { name: "Position X" }).blur();
    }
  }
  await page.getByRole("button", { name: "Open description" }).click();
  const panel = page.getByRole("region", { name: "Object description" });
  await panel.getByRole("button", { name: "Edit description" }).click();
  await panel.getByRole("textbox", { name: "Description markdown" }).fill("Visit **[[harbor]]** and [[Missing]]. `[[Harbor]]` [External](https://example.com)");
  await panel.getByRole("textbox", { name: "Description markdown" }).blur();
  await expect(panel.getByRole("link", { name: "harbor" })).toHaveCount(1);
  await expect(panel.locator("code")).toHaveText("[[Harbor]]");
  await expect(panel).toContainText("[[Missing]]");
  await expect(panel.getByRole("link", { name: "External" })).toHaveAttribute("href", "https://example.com");
  await page.getByRole("button", { name: "Open objects search" }).click();
  await page.getByRole("searchbox", { name: "Search objects" }).fill("Castle");
  const castleView = await canvasCamera(page);
  await panel.getByRole("link", { name: "harbor" }).click();
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Harbor");
  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);
  const harborView = await canvasCamera(page);
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Castle");
  await expect.poll(() => canvasCamera(page)).toEqual(castleView);
  await canvas.dispatchEvent("mousedown", { button: 4 });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Harbor");
  await expect.poll(() => canvasCamera(page)).toEqual(harborView);
  await page.getByRole("textbox", { name: "Label text" }).fill("Port");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await page.getByRole("button", { name: "Castle, label, Labels" }).click();
  await expect(panel.getByRole("link", { name: "Port" })).toHaveCount(1);
  await expect(panel.locator("code")).toHaveText("[[Harbor]]");
  await page.getByRole("button", { name: "Close objects search" }).click();
  await page.getByRole("button", { name: "Port, label, Labels" }).click();
  await expect(page.getByRole("button", { name: "Port, label, Labels" })).toHaveAttribute("aria-pressed", "true");
  await expect(panel.getByText("No description")).toBeVisible();
});

test("mouse back and forward navigate selection history", async ({ page, browserName }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [index, name] of ["First", "Second", "Third"].entries()) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 300 + index * 100, y: 200 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  const navigate = async (button: number) => {
    const prevented = await canvas.evaluate((element, mouseButton) => {
      const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button: mouseButton });
      element.dispatchEvent(down);
      const up = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button: mouseButton });
      element.dispatchEvent(up);
      const auxiliary = new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: mouseButton });
      element.dispatchEvent(auxiliary);
      return [down.defaultPrevented, up.defaultPrevented, auxiliary.defaultPrevented];
    }, button);
    expect(prevented).toEqual([true, true, true]);
  };
  const selected = page.getByRole("textbox", { name: "Label text" });
  if (browserName === "chromium") {
    const session = await page.context().newCDPSession(page);
    const bounds = (await canvas.boundingBox())!;
    const position = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    for (const [button, buttons, expected] of [["back", 8, "Second"], ["forward", 16, "Third"]] as const) {
      await session.send("Input.dispatchMouseEvent", { type: "mousePressed", ...position, button, buttons, clickCount: 1 });
      await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...position, button, buttons: 0, clickCount: 1 });
      await expect(selected).toHaveValue(expected);
    }
    await session.detach();
  }
  await navigate(3);
  await expect(selected).toHaveValue("Second");
  await navigate(3);
  await expect(selected).toHaveValue("First");
  await navigate(4);
  await expect(selected).toHaveValue("Second");
  await page.getByRole("button", { name: "First, label, Labels" }).click();
  await navigate(4);
  await expect(selected).toHaveValue("First");
  await navigate(3);
  await expect(selected).toHaveValue("Second");
  await page.getByRole("button", { name: "Delete selected object" }).click();
  await navigate(3);
  await expect(selected).toHaveValue("First");
  await navigate(4);
  await expect(selected).toHaveValue("First");
});

test("selection history restores the camera position and zoom when leaving each selection", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [index, name] of ["First", "Second"].entries()) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 300 + index * 100, y: 200 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  const camera = () => canvasCamera(page);
  const changeCamera = async (delta: number, x: number, y: number) => {
    const bounds = (await canvas.boundingBox())!;
    await page.mouse.move(bounds.x + 450, bounds.y + 300);
    const previousScale = await canvasScale(page);
    await page.mouse.wheel(0, delta);
    await expect.poll(() => canvasScale(page)).not.toBe(previousScale);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(bounds.x + 450 + x, bounds.y + 300 + y);
    await page.mouse.up({ button: "right" });
  };
  await page.getByRole("button", { name: "First, label, Labels" }).click();
  await changeCamera(-250, 70, 40);
  const firstView = await camera();
  await page.getByRole("button", { name: "Second, label, Labels" }).click();
  await changeCamera(400, -35, 60);
  const secondView = await camera();
  expect(secondView).not.toEqual(firstView);
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("First");
  await expect.poll(camera).toEqual(firstView);
  await changeCamera(-150, 25, -30);
  const updatedFirstView = await camera();
  await canvas.dispatchEvent("mousedown", { button: 4 });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Second");
  await expect.poll(camera).toEqual(secondView);
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect.poll(camera).toEqual(updatedFirstView);
});

test("selection history restores multiple objects and resets when loading a project", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [index, name] of ["First", "Second"].entries()) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 300 + index * 100, y: 200 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  const first = page.getByRole("button", { name: "First, label, Labels" });
  const second = page.getByRole("button", { name: "Second, label, Labels" });
  await first.click({ modifiers: ["Control"] });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(first).toHaveAttribute("aria-pressed", "false");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await canvas.dispatchEvent("mousedown", { button: 4 });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const projectPath = await (await download).path();
  await page.getByLabel("Open project file").setInputFiles({ name: "history.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await first.click();
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "false");
});

test("creates positioned empty objects with linkable descriptions", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Open description" }).click();
  const panel = page.getByRole("region", { name: "Object description" });

  await page.getByRole("button", { name: "Add empty object" }).click();
  await canvas.click({ position: { x: 350, y: 220 } });
  const scene = canvas.locator("canvas").first();
  await expect.poll(() => scene.evaluate((element) => (element as HTMLCanvasElement).getContext("2d")!.getImageData(350, 220, 1, 1).data[3])).toBe(0);
  const emptyRow = page.getByRole("button", { name: "Empty 1, empty, Labels" });
  await expect(emptyRow).toHaveAttribute("aria-pressed", "true");
  await expect(panel.locator(".description-heading h2")).toHaveText("Empty 1");
  await page.getByRole("spinbutton", { name: "Empty position X" }).fill("123");
  await expect(page.getByRole("spinbutton", { name: "Empty position X" })).toHaveValue("123");
  await panel.getByRole("button", { name: "Edit description" }).click();
  const editor = panel.getByRole("textbox", { name: "Description markdown" });
  await editor.fill("A non-rendering reference point.");
  await editor.blur();

  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 480, y: 220 } });
  const label = page.getByRole("textbox", { name: "Label text" });
  await label.fill("Harbor");
  await label.blur();
  await panel.getByRole("button", { name: "Edit description" }).click();
  await editor.fill("Reference: [[Empty 1]]");
  await editor.blur();
  await panel.getByRole("link", { name: "Empty 1" }).click();

  await expect(panel.locator(".description-heading h2")).toHaveText("Empty 1");
  await expect(panel).toContainText("A non-rendering reference point.");
  await expect(page.getByRole("spinbutton", { name: "Empty position X" })).toHaveValue("123");
});

test("copies the visible canvas to the clipboard", async ({ page }) => {
  await page.goto("/");
  const host = page.locator("[data-canvas-host]");
  await expect(host.locator("canvas").first()).toBeVisible();
  await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ add: (shape: unknown) => void; getLayer: () => { draw: () => void } }> }>; Rect: new (attrs: object) => unknown } }).Konva;
    const group = konva.stages[0].find("Group")[0];
    group.add(new konva.Rect({ x: 25, y: 25, width: 40, height: 40, fill: "red" }));
    group.getLayer().draw();
    Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: async (items: ClipboardItem[]) => {
      const blob = await items[0].getType("image/png");
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement("canvas");
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d")!;
      context.drawImage(bitmap, 0, 0);
      Object.assign(window, { copiedCanvas: { type: blob.type, width: bitmap.width, height: bitmap.height, background: Array.from(context.getImageData(5, 5, 1, 1).data), object: Array.from(context.getImageData(40, 40, 1, 1).data) } });
    } });
  });
  await page.getByRole("button", { name: "Copy canvas to clipboard" }).click();
  await expect(page.getByRole("status")).toHaveText("Canvas copied to clipboard");
  const bounds = await host.boundingBox();
  const copied = await page.evaluate(() => (window as unknown as { copiedCanvas: { type: string; width: number; height: number; background: number[]; object: number[] } }).copiedCanvas);
  expect(copied).toEqual({ type: "image/png", width: Math.round(bounds!.width), height: Math.round(bounds!.height), background: [37, 37, 37, 255], object: [255, 0, 0, 255] });
});

test("reports clipboard write failures", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => {
    Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: () => Promise.reject(new Error("Permission denied")) });
  });
  await page.getByRole("button", { name: "Copy canvas to clipboard" }).click();
  await expect(page.getByRole("status")).toHaveText("Unable to copy canvas: Permission denied");
});

test("writes a PNG to the Chromium clipboard", async ({ page, context, browserName }) => {
  test.skip(browserName !== "chromium", "Clipboard read permissions are Chromium-specific");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await page.getByRole("button", { name: "Copy canvas to clipboard" }).click();
  await expect(page.getByRole("status")).toHaveText("Canvas copied to clipboard");
  expect(await page.evaluate(async () => (await navigator.clipboard.read())[0].types)).toContain("image/png");
});

test("paints, restores, undoes and saves selected image masks", async ({ page }) => {
  await page.goto("/");
  const host = page.locator("[data-canvas-host]");
  const bounds = await host.boundingBox();
  expect(bounds).not.toBeNull();
  const png = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 200;
    const context = canvas.getContext("2d")!;
    context.fillStyle = "red";
    context.fillRect(0, 0, 200, 200);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await host.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "mask-test.png", { type: "image/png" }));
    const rect = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: rect.left + 100, clientY: rect.top + 100 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await trackImageEncodings(page);
  const scene = host.locator("canvas").first();
  const alpha = (x: number, y: number) => scene.evaluate((element, point) => (element as HTMLCanvasElement).getContext("2d")!.getImageData(point.x, point.y, 1, 1).data[3], { x, y });
  const pixel = (x: number, y: number) => scene.evaluate((element, point) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(point.x, point.y, 1, 1).data), { x, y });
  await expect.poll(() => alpha(200, 200)).toBe(255);
  await expect(page.getByRole("region", { name: "Image mask options" })).toHaveCount(0);
  await page.getByRole("button", { name: "Paint image mask" }).click();
  const maskPanel = page.getByRole("region", { name: "Image mask options" });
  await expect(maskPanel).toHaveCSS("flex-direction", "column");
  await maskPanel.evaluate((element) => { (element as HTMLElement).style.left = "auto"; (element as HTMLElement).style.right = "14px"; });
  await page.getByRole("slider", { name: "Mask brush size" }).fill("80");
  await page.getByRole("slider", { name: "Mask brush hardness" }).fill("0");
  await page.mouse.move(bounds!.x + 70, bounds!.y + 150);
  const gradient = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ findOne: (selector: string) => { getAttr: (name: string) => unknown } | undefined }> } }).Konva;
    const preview = konva.stages[0].findOne(".mask-brush-preview");
    return preview && {
      priority: preview.getAttr("fillPriority"),
      startRadius: preview.getAttr("fillRadialGradientStartRadius"),
      endRadius: preview.getAttr("fillRadialGradientEndRadius"),
    };
  });
  await expect.poll(gradient).toEqual({ priority: "radial-gradient", startRadius: 0, endRadius: 40 });
  await page.getByRole("slider", { name: "Mask brush hardness" }).fill("0.5");
  await expect.poll(gradient).toEqual({ priority: "radial-gradient", startRadius: 20, endRadius: 40 });
  await page.getByRole("slider", { name: "Mask brush hardness" }).fill("1");
  await host.click({ position: { x: 10, y: 10 } });
  await expect(page.getByRole("button", { name: "Clear mask" })).toBeDisabled();
  await page.mouse.move(bounds!.x + 70, bounds!.y + 150);
  await expect.poll(() => alpha(70, 110)).toBeGreaterThan(0);
  await expect.poll(async () => { const [red, , blue] = await pixel(70, 150); return red > blue; }).toBe(true);
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(102, 150)).toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => alpha(102, 150)).toBe(255);
  await page.mouse.move(bounds!.x + 30, bounds!.y + 170);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 110, bounds!.y + 170, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(105, 170)).toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => alpha(105, 170)).toBe(255);
  await host.click({ position: { x: 200, y: 200 } });
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(200, 200)).toBe(0);
  expect(await alpha(230, 230)).toBe(255);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => alpha(200, 200)).toBe(255);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => alpha(200, 200)).toBe(0);
  await page.getByRole("button", { name: "Square brush" }).click();
  await page.getByRole("button", { name: "Restore with mask" }).click();
  await page.mouse.move(bounds!.x + 70, bounds!.y + 150);
  await expect.poll(async () => { const [red, , blue] = await pixel(70, 150); return blue > red; }).toBe(true);
  await host.click({ position: { x: 200, y: 200 } });
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(200, 200)).toBe(255);
  await page.getByRole("button", { name: "Hide with mask" }).click();
  await page.getByRole("slider", { name: "Mask brush hardness" }).fill("0");
  await page.mouse.move(bounds!.x + 30, bounds!.y + 170);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 110, bounds!.y + 170, { steps: 4 });
  const dragGradient = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ findOne: (selector: string) => { getAttr: (name: string) => unknown } | undefined }> } }).Konva;
    const preview = konva.stages[0].findOne(".mask-stroke-stamp");
    return preview && {
      priority: preview.getAttr("fillPriority"),
      startRadius: preview.getAttr("fillRadialGradientStartRadius"),
      endRadius: preview.getAttr("fillRadialGradientEndRadius"),
    };
  });
  await expect.poll(dragGradient).toEqual({ priority: "radial-gradient", startRadius: 0, endRadius: 40 });
  await page.mouse.up();
  await expect.poll(() => alpha(105, 135)).toBeGreaterThan(150);
  await expect.poll(() => alpha(105, 135)).toBeLessThan(255);
  await page.getByRole("button", { name: "Undo" }).click();
  await host.click({ position: { x: 200, y: 200 } });
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(200, 200)).toBeLessThan(20);
  expect(await alpha(230, 230)).toBeGreaterThan(0);
  expect(await alpha(230, 230)).toBeLessThan(255);
  const rotation = page.getByRole("slider", { name: "Image rotation" });
  await rotation.fill("90");
  await rotation.dispatchEvent("pointerup");
  await page.getByRole("slider", { name: "Mask brush hardness" }).fill("1");
  await page.getByRole("slider", { name: "Mask brush size" }).fill("20");
  await page.mouse.move(bounds!.x + 150, bounds!.y + 150);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 170, bounds!.y + 150, { steps: 4 });
  await page.mouse.up();
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(160, 150)).toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => alpha(160, 150)).toBe(255);
  await rotation.fill("0");
  await rotation.dispatchEvent("pointerup");
  expect(await imageEncodingCounts(page)).toEqual({ workers: 0, blobs: 0 });
  await expect.poll(async () => (await localProject(page))?.assets.some(({ data }) => !(data instanceof Blob) && data.kind === "mask" && data.pixels instanceof Uint8ClampedArray)).toBe(true);
  await page.reload();
  await expect.poll(() => alpha(200, 200)).toBeLessThan(20);
  await page.getByRole("button", { name: "Image 1, image, Images" }).click();
  await trackImageEncodings(page);
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  expect((await imageEncodingCounts(page)).workers).toBe(1);
  await page.getByRole("button", { name: "Clear mask" }).click();
  await expect.poll(() => alpha(200, 200)).toBe(255);
  await page.getByLabel("Open project file").setInputFiles({ name: "masked.maproj", mimeType: "application/zip", buffer: readFileSync((await download.path())!) });
  await expect(page.getByRole("status")).toContainText("Loaded masked.maproj");
  await expect.poll(() => alpha(200, 200)).toBeLessThan(20);
  await page.getByRole("button", { name: "Image 1, image, Images" }).click();
  await page.getByRole("button", { name: "Paint image mask" }).click();
  await page.getByRole("region", { name: "Image mask options" }).evaluate((element) => { (element as HTMLElement).style.left = "auto"; (element as HTMLElement).style.right = "14px"; });
  await host.click({ position: { x: 135, y: 135 } });
  await page.mouse.move(bounds!.x + 20, bounds!.y + 20);
  await expect.poll(() => alpha(135, 135)).toBe(0);
  expect((await imageEncodingCounts(page)).workers).toBe(1);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => alpha(135, 135)).toBe(255);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(() => alpha(135, 135)).toBe(0);
});

function canvasScale(page: Page) {
  return page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ scaleX: () => number }> }> } }).Konva;
    return konva.stages[0].find("Group")[0].scaleX();
  });
}

async function expectObjectCount(page: Page, count: number) {
  await expect(page.getByRole("region", { name: "Objects" }).locator(".count-badge")).toHaveText(String(count));
  await expect(page.locator(".layers-section .count-badge")).toHaveText("2");
}

async function localProject(page: Page) {
  return page.evaluate(async () => {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mapping-canvas", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ document: { objects: Array<{ type: string; text?: string }> }; assets: Array<{ id: string; data: Blob | { kind: string; pixels: Uint8ClampedArray } }>; savedDocument?: string } | undefined>((resolve, reject) => {
        const request = database.transaction("projects").objectStore("projects").get("current");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally {
      database.close();
    }
  });
}

test("restores committed edits and imported images after refresh", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.getByRole("textbox", { name: "Label text" }).fill("Harbor");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 16;
    image.height = 16;
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 200 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await expect.poll(async () => {
    const saved = await localProject(page);
    return [saved?.document.objects.find((object) => object.type === "label")?.text, saved?.document.objects.length, saved?.assets.length];
  }).toEqual(["Harbor", 2, 1]);

  await page.reload();
  await expect(page.getByRole("button", { name: "Harbor, label, Labels" })).toBeVisible();
  await expectObjectCount(page, 2);
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await page.getByRole("button", { name: "Harbor, label, Labels" }).click();
  await page.getByRole("textbox", { name: "Label text" }).fill("Harbor draft");
  await expect.poll(async () => (await localProject(page))?.document.objects.find((object) => object.type === "label")?.text).toBe("Harbor draft");
  await page.reload();
  await expect(page.getByRole("button", { name: "Harbor draft, label, Labels" })).toBeVisible();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  expect((await downloadPromise).suggestedFilename()).toMatch(/\.maproj$/);
});

test("warns when local project storage is unavailable", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, "indexedDB", { value: undefined }));
  await page.goto("/");
  await expect(page.getByRole("status")).toContainText("Unable to restore local project");
  await expect(page.getByRole("button", { name: "Add label" })).toBeEnabled();
});

function canvasFocus(page: Page) {
  return page.evaluate(() => {
    type Bounds = { x: number; y: number; width: number; height: number };
    type ObjectGroup = {
      getClientRect: (options: { relativeTo: WorldGroup }) => Bounds;
      find: (selector: string) => Array<{ id: () => string; getClientRect: (options: { relativeTo: WorldGroup }) => Bounds }>;
    };
    type WorldGroup = {
      getChildren: () => ObjectGroup[];
      scaleX: () => number;
      scaleY: () => number;
      x: () => number;
      y: () => number;
    };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => WorldGroup[] }> } }).Konva;
    const world = konva.stages[0].find("Group")[0];
    const object = world.getChildren()[0];
    const label = object.find("Group").find((node) => node.id().startsWith("label-") && !node.id().startsWith("label-icon-"));
    const bounds = (label ?? object).getClientRect({ relativeTo: world });
    const canvas = document.querySelector("[data-canvas-host]")!.getBoundingClientRect();
    return {
      scale: world.scaleX(),
      centerX: bounds.x * world.scaleX() + world.x() + bounds.width * world.scaleX() / 2,
      centerY: bounds.y * world.scaleY() + world.y() + bounds.height * world.scaleY() / 2,
      viewportCenterX: canvas.width / 2,
      viewportCenterY: canvas.height / 2,
    };
  });
}

test("mobile viewer opens and navigates a project without editing it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 700, y: 300 } });
  await page.getByRole("button", { name: "Open description" }).click();
  const editor = page.getByRole("region", { name: "Object description" });
  await editor.getByRole("button", { name: "Edit description" }).click();
  await editor.getByRole("textbox", { name: "Description markdown" }).fill("Mobile preview description.");
  await editor.getByRole("textbox", { name: "Description markdown" }).blur();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  await page.getByRole("button", { name: "Close description panel" }).click();

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Open project", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Open object description" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add label" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Save project" })).toBeHidden();
  await page.getByLabel("Open project file").setInputFiles({ name: "map.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await expect(page.getByRole("status")).toContainText("Loaded map.maproj");
  await expect(canvas).toHaveAttribute("aria-label", /New label/);
  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);

  await page.getByRole("button", { name: "Open object description" }).click();
  const mobileDescription = page.getByRole("region", { name: "Object description" });
  await expect(mobileDescription.getByText("Tap an object to view its description")).toBeVisible();
  await expect(mobileDescription.getByRole("button", { name: "Edit description" })).toHaveCount(0);
  const canvasBounds = await canvas.boundingBox();
  expect(canvasBounds).not.toBeNull();
  await canvas.evaluate((host, { left, top, x, y }) => {
    host.setPointerCapture = () => {};
    host.hasPointerCapture = () => false;
    host.dispatchEvent(new PointerEvent("pointerdown", {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: left + x, clientY: top + y, button: 0, buttons: 1,
    }));
    host.dispatchEvent(new PointerEvent("pointerup", {
      bubbles: true, cancelable: true, pointerId: 1, pointerType: "touch", clientX: left + x, clientY: top + y, button: 0, buttons: 0,
    }));
  }, { left: canvasBounds!.x, top: canvasBounds!.y, x: canvasBounds!.width / 2, y: canvasBounds!.height / 2 });
  await expect(mobileDescription.getByText("Mobile preview description.")).toBeVisible();

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await canvas.evaluate((host, { left, top }) => {
    host.setPointerCapture = () => {};
    host.hasPointerCapture = () => false;
    const send = (type: string, pointerId: number, x: number, y: number, buttons: number) => host.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId, pointerType: "touch", clientX: left + x, clientY: top + y, button: 0, buttons,
    }));
    send("pointerdown", 1, 150, 200, 1);
    send("pointermove", 1, 200, 230, 1);
    send("pointerup", 1, 200, 230, 0);
  }, { left: bounds!.x, top: bounds!.y });
  await expect.poll(async () => (await canvasFocus(page)).centerX).toBeCloseTo(bounds!.width / 2 + 50, 0);

  await canvas.evaluate((host, { left, top }) => {
    const send = (type: string, pointerId: number, x: number, buttons: number) => host.dispatchEvent(new PointerEvent(type, {
      bubbles: true, cancelable: true, pointerId, pointerType: "touch", clientX: left + x, clientY: top + 200, button: 0, buttons,
    }));
    send("pointerdown", 1, 100, 1);
    send("pointerdown", 2, 200, 1);
    send("pointermove", 2, 300, 1);
    send("pointerup", 2, 300, 0);
    send("pointerup", 1, 100, 0);
  }, { left: bounds!.x, top: bounds!.y });
  await expect.poll(() => canvasScale(page)).toBe(2);
  await page.keyboard.press("Delete");
  await page.keyboard.press("Control+z");
  await expect(canvas).toHaveAttribute("aria-label", /New label/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("fits screen-space labels beside large map images in the mobile viewer", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 80, y: 80 } });
  await page.getByRole("spinbutton", { name: "Position X" }).fill("2300");
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("2300");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 48;
    image.height = 32;
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 200 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await page.getByRole("spinbutton", { name: "Image width" }).fill("2000");
  await expect(page.getByRole("spinbutton", { name: "Image width" })).toHaveValue("2000");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const projectPath = await (await downloadPromise).path();
  expect(projectPath).not.toBeNull();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByLabel("Open project file").setInputFiles({ name: "map.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await expect(page.getByRole("status")).toContainText("Loaded map.maproj");
  await expect.poll(() => canvasScale(page)).toBeLessThan(0.5);
  const labelBounds = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      id: () => string; getClientRect: () => { x: number; width: number };
    }> }> } }).Konva;
    return konva.stages[0].find("Group").find((group) => group.id().startsWith("label-"))!.getClientRect();
  });
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  expect(labelBounds.x).toBeGreaterThanOrEqual(0);
  expect(labelBounds.x + labelBounds.width).toBeLessThanOrEqual(bounds!.width);
});

test("keeps the viewer read-only in phone landscape", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, hasTouch: true });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.getByRole("button", { name: "Open project", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add label" })).toBeHidden();
  await expect(page.locator("[data-canvas-host]")).toHaveClass(/is-pan-tool/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(844);
  await context.close();
});

test("supports undo, redo, and save keyboard shortcuts", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });

  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("New label");
  await page.keyboard.press("Control+z");
  await expect(page.getByText("Nothing selected")).toBeVisible();
  await page.keyboard.press("Control+y");
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("New label");

  const downloadPromise = page.waitForEvent("download");
  await page.keyboard.press("Control+s");
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/\.maproj$/);
});

test("canvas remains interactive to the right of the status bar", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const status = page.locator(".statusbar");
  const canvasBounds = await canvas.boundingBox();
  const statusBounds = await status.boundingBox();
  expect(canvasBounds).not.toBeNull();
  expect(statusBounds).not.toBeNull();
  expect(canvasBounds!.y + canvasBounds!.height).toBeCloseTo(statusBounds!.y + statusBounds!.height);
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: statusBounds!.width + 30, y: canvasBounds!.height - 10 } });
  await expect(page.getByRole("button", { name: "New label, label, Labels" })).toBeVisible();
});

test("double-clicking an object in the list focuses it in the canvas", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 660, y: 420 } });
  const objectRow = page.getByRole("button", { name: "New label, label, Labels" });
  await expect(objectRow).toBeVisible();
  await canvas.hover();
  await page.mouse.wheel(0, -200);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
  const bounds = await canvas.boundingBox();
  const expectedScale = Math.min(bounds!.width, bounds!.height) * 0.8 / 18;
  await objectRow.dblclick();

  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);
  await expect.poll(() => canvasScale(page)).toBeCloseTo(expectedScale, 4);
  await objectRow.dblclick();
  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);
});

test("label focus fits world size when zooming in and out and respects camera limits", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 660, y: 420 } });
  const objectRow = page.getByRole("button", { name: "New label, label, Labels" });
  const worldSize = page.getByRole("spinbutton", { name: "Label world size" });
  const bounds = await canvas.boundingBox();
  const focusDiameter = Math.min(bounds!.width, bounds!.height) * 0.8;

  for (const [size, expectedScale] of [[10, focusDiameter / 10], [1000, focusDiameter / 1000], [0.000001, 40000], [1000000000, 0.1]]) {
    await worldSize.fill(String(size));
    await worldSize.press("Enter");
    await objectRow.dblclick();
    await expect.poll(() => canvasScale(page)).toBeCloseTo(expectedScale, 4);
    await expect.poll(async () => {
      const focus = await canvasFocus(page);
      return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
    }).toBeLessThan(1);
  }

  await worldSize.fill("1000");
  await worldSize.press("Enter");
  await page.getByRole("combobox", { name: "Label icon" }).selectOption("builtin:poi");
  await page.getByRole("checkbox", { name: "Label leader line" }).check();
  await objectRow.dblclick();
  await expect.poll(() => canvasScale(page)).toBeCloseTo(focusDiameter / 1000, 4);
  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);
});

test("focus animates, yields to wheel zoom, and can restart", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 660, y: 420 } });
  const objectRow = page.getByRole("button", { name: "New label, label, Labels" });
  await expect(objectRow).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
  const initialCamera = await canvasCamera(page);
  await objectRow.dispatchEvent("dblclick");
  await page.clock.runFor(100);
  const movingCamera = await canvasCamera(page);
  expect(movingCamera).not.toEqual(initialCamera);
  const movingFocus = await canvasFocus(page);
  expect(Math.hypot(movingFocus.centerX - movingFocus.viewportCenterX, movingFocus.centerY - movingFocus.viewportCenterY)).toBeGreaterThan(1);
  await objectRow.dispatchEvent("dblclick");
  await page.clock.runFor(50);

  const canvasBounds = await canvas.boundingBox();
  await canvas.dispatchEvent("wheel", { deltaY: -120, clientX: canvasBounds!.x + 100, clientY: canvasBounds!.y + 100 });
  await page.clock.runFor(50);
  const zoomedCamera = await canvasCamera(page);
  expect(zoomedCamera.scale).toBeGreaterThan(movingCamera.scale);
  await page.clock.runFor(400);
  expect(await canvasCamera(page)).toEqual(zoomedCamera);

  await objectRow.dispatchEvent("dblclick");
  await page.clock.runFor(100);
  await page.mouse.move(canvasBounds!.x + 100, canvasBounds!.y + 100);
  await page.mouse.down({ button: "right" });
  const interruptedCamera = await canvasCamera(page);
  await page.clock.runFor(400);
  expect(await canvasCamera(page)).toEqual(interruptedCamera);
  await page.mouse.up({ button: "right" });

  await objectRow.dispatchEvent("dblclick");
  await page.clock.runFor(400);
  const focused = await canvasFocus(page);
  expect(Math.hypot(focused.centerX - focused.viewportCenterX, focused.centerY - focused.viewportCenterY)).toBeLessThan(1);
});

test("focus animates even with reduced motion enabled", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 660, y: 420 } });
  const objectRow = page.getByRole("button", { name: "New label, label, Labels" });
  await expect(objectRow).toBeVisible();
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
  const initialCamera = await canvasCamera(page);
  await objectRow.dispatchEvent("dblclick");
  await page.clock.runFor(100);
  expect(await canvasCamera(page)).not.toEqual(initialCamera);
  const movingFocus = await canvasFocus(page);
  expect(Math.hypot(movingFocus.centerX - movingFocus.viewportCenterX, movingFocus.centerY - movingFocus.viewportCenterY)).toBeGreaterThan(1);
  await page.clock.runFor(400);
  const focused = await canvasFocus(page);
  expect(Math.hypot(focused.centerX - focused.viewportCenterX, focused.centerY - focused.viewportCenterY)).toBeLessThan(1);
});

test("selection history interrupts an active focus animation", async ({ page }) => {
  await page.clock.install();
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [index, name] of ["First", "Second"].entries()) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 300 + index * 300, y: 200 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 100);
  const initialCamera = await canvasCamera(page);
  await page.getByRole("button", { name: "Second, label, Labels" }).dispatchEvent("dblclick");
  await page.clock.runFor(100);
  expect(await canvasCamera(page)).not.toEqual(initialCamera);
  await canvas.dispatchEvent("mousedown", { button: 3 });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("First");
  await page.clock.runFor(400);
  expect(await canvasCamera(page)).toEqual(initialCamera);
});

test("double-clicking an image fits 80% of the canvas", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 48;
    image.height = 32;
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 200 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  const viewport = await canvas.boundingBox();
  expect(viewport).not.toBeNull();
  const objectRow = page.getByRole("button", { name: "Image 1, image, Images" });
  await objectRow.dblclick();
  await expect.poll(() => canvasScale(page)).toBeCloseTo(Math.min(viewport!.width * 0.8 / 48, viewport!.height * 0.8 / 32), 4);
  expect(await canvasScale(page)).toBeGreaterThan(2);
  await page.getByRole("spinbutton", { name: "Image width" }).fill("2000");
  await objectRow.dblclick();

  await expect.poll(() => canvasScale(page)).toBeCloseTo(viewport!.width * 0.8 / 2000, 4);
  await expect.poll(async () => {
    const focus = await canvasFocus(page);
    return Math.hypot(focus.centerX - focus.viewportCenterX, focus.centerY - focus.viewportCenterY);
  }).toBeLessThan(1);
});

test("double-clicking a path fits its world-space geometry", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw road" }).click();
  await canvas.click({ position: { x: 200, y: 300 } });
  await canvas.dblclick({ position: { x: 400, y: 300 } });
  await expect(page.getByLabel("Path length")).toHaveText("200 canvas units");
  await page.getByRole("textbox", { name: "Path label", exact: true }).fill("A long road label");
  const viewport = await canvas.boundingBox();
  expect(viewport).not.toBeNull();
  await page.getByRole("button", { name: "A long road label, path, Labels" }).dblclick();

  await expect.poll(() => canvasScale(page)).toBeCloseTo(viewport!.width * 0.8 / 200, 4);
  await expect.poll(async () => page.evaluate(() => {
    type Bounds = { x: number; y: number; width: number; height: number };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; getClientRect: (options: { skipStroke: boolean }) => Bounds }> }> } }).Konva;
    const bounds = konva.stages[0].find("Line").find((line) => line.stroke() === "#ba6e3d")!.getClientRect({ skipStroke: true });
    const viewportBounds = document.querySelector("[data-canvas-host]")!.getBoundingClientRect();
    return Math.hypot(bounds.x + bounds.width / 2 - viewportBounds.width / 2, bounds.y + bounds.height / 2 - viewportBounds.height / 2);
  })).toBeLessThan(1);
});

test("double-clicking a region fits its world-space geometry", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  const smoothness = page.getByRole("spinbutton", { name: "Region smoothness value" });
  await smoothness.fill("0");
  await smoothness.press("Enter");
  await page.getByRole("textbox", { name: "Region label", exact: true }).fill("Meadow");
  const viewport = await canvas.boundingBox();
  expect(viewport).not.toBeNull();
  await page.getByRole("button", { name: "Meadow, area, Labels" }).dblclick();

  await expect.poll(() => canvasScale(page)).toBeCloseTo(Math.min(viewport!.width * 0.8 / 140, viewport!.height * 0.8 / 120), 4);
});

test("clicks through areas only when their zoom fade reaches zero", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const center = { x: 270, y: 220 };
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: center });
  await page.getByRole("textbox", { name: "Label text" }).fill("Underneath");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  const smoothness = page.getByRole("spinbutton", { name: "Region smoothness value" });
  await smoothness.fill("0");
  await smoothness.press("Enter");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const areaOpacity = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ closed: () => boolean; opacity: () => number }> }> } }).Konva;
    return konva.stages[0].find("Line").find((line) => line.closed())?.opacity();
  });
  const bounds = await canvas.boundingBox();
  const initialOpacity = (await areaOpacity())!;
  await page.mouse.move(bounds!.x + center.x, bounds!.y + center.y);
  await page.mouse.wheel(0, -1200);
  await expect.poll(areaOpacity).toBeLessThan(initialOpacity);
  await expect.poll(areaOpacity).toBeGreaterThan(0);
  await canvas.click({ position: center });
  await expect(page.getByRole("spinbutton", { name: "Region smoothness value" })).toBeVisible();
  await page.mouse.move(bounds!.x + center.x, bounds!.y + center.y);
  await page.mouse.wheel(0, -600);
  await expect.poll(areaOpacity).toBe(0);
  await canvas.click({ position: center });
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Underneath");
  await page.mouse.move(bounds!.x + center.x, bounds!.y + center.y);
  await page.mouse.wheel(0, 1800);
  await expect.poll(areaOpacity).toBeGreaterThan(0);
  await canvas.click({ position: center });
  await expect(page.getByRole("spinbutton", { name: "Region smoothness value" })).toBeVisible();
  const vertex = { x: 200, y: 160 };
  await page.mouse.move(bounds!.x + vertex.x, bounds!.y + vertex.y);
  await page.mouse.wheel(0, -2200);
  await expect.poll(areaOpacity).toBe(0);
  await canvas.click({ position: vertex });
  await expect(page.getByText("Nothing selected")).toBeVisible();
});

test("randomizes region fill as an undoable edit", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  const fill = page.getByLabel("Region fill", { exact: true });
  const original = await fill.inputValue();
  await page.getByRole("button", { name: "Randomize region fill color" }).click();
  const randomized = await fill.inputValue();
  expect(randomized).toMatch(/^#[0-9a-f]{6}$/);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(fill).toHaveValue(original);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(fill).toHaveValue(randomized);
});

test("renders screen-scaled stripes for areas", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  const patternSelect = page.getByRole("combobox", { name: "Region fill pattern" });
  await expect(patternSelect).toHaveValue("solid");
  await patternSelect.selectOption("stripes");
  await expect(patternSelect.locator("option:checked")).toHaveText("Stripes");

  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ getAttr: (name: string) => unknown }> }> } }).Konva;
    const patternLine = konva.stages[0].find("Line").find((line) => line.getAttr("fillPatternImage"));
    const image = patternLine?.getAttr("fillPatternImage") as HTMLCanvasElement | undefined;
    if (!image) return null;
    const pixels = image.getContext("2d")!.getImageData(0, 0, image.width, image.height).data;
    let visible = 0;
    let transparent = 0;
    let usesFillColor = false;
    for (let index = 3; index < pixels.length; index += 4) {
      if (pixels[index] > 0) {
        visible += 1;
        if (pixels[index] === 255 && pixels[index - 3] === 169 && pixels[index - 2] === 199 && pixels[index - 1] === 170) usesFillColor = true;
      }
      else transparent += 1;
    }
    const alphaAt = (x: number, y: number) => pixels[(y * image.width + x) * 4 + 3];
    return {
      width: image.width,
      height: image.height,
      visible: visible > 0,
      transparent: transparent > 0,
      usesFillColor,
      priority: patternLine?.getAttr("fillPriority"),
      bandCenter: alphaAt(64, 64),
      gap: alphaAt(0, 64),
      seamBefore: alphaAt(127, 0),
      seamAfter: alphaAt(0, 1),
    };
  })).toMatchObject({ width: 128, height: 128, visible: true, transparent: true, usesFillColor: true, priority: "pattern", bandCenter: 255, gap: 0, seamBefore: 255, seamAfter: 255 });
  const stripeScale = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ getAttr: (name: string) => unknown; scaleX: () => number }> }> } }).Konva;
    const stage = konva.stages[0];
    const patternLine = stage.find("Line").find((line) => line.getAttr("fillPatternImage"));
    return patternLine ? stage.find("Group")[0].scaleX() * Number(patternLine.getAttr("fillPatternScaleX")) : null;
  });
  await expect.poll(stripeScale).toBeCloseTo(1, 6);
  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
  await page.mouse.wheel(0, -200);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
  await expect.poll(stripeScale).toBeCloseTo(1, 6);
});

test("modifier selection moves and deletes multiple objects as single undo steps", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const [name, x] of [["First", 220], ["Second", 420]] as const) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x, y: 170 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  const first = page.getByRole("button", { name: "First, label, Labels" });
  const second = page.getByRole("button", { name: "Second, label, Labels" });
  await first.click();
  await second.click({ modifiers: ["Control"] });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("2 objects selected")).toBeVisible();
  await second.click({ modifiers: ["Shift"] });
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 422, y: 175 }, modifiers: ["Shift"] });
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await canvas.click({ position: { x: 422, y: 175 }, modifiers: ["Control"] });
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await canvas.click({ position: { x: 422, y: 175 }, modifiers: ["Control"] });
  await canvas.click({ position: { x: 600, y: 300 }, modifiers: ["Shift"] });
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "true");

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 222, bounds!.y + 175);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 262, bounds!.y + 205, { steps: 4 });
  await page.mouse.up();
  await expect(first).toHaveAttribute("aria-pressed", "true");
  await expect(second).toHaveAttribute("aria-pressed", "true");
  await first.click();
  await expect(second).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("260");
  await second.click({ modifiers: ["Control"] });
  await second.click();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("460");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("420");
  await first.click({ modifiers: ["Control"] });
  await page.getByRole("button", { name: "Delete selected objects" }).click();
  await expect(first).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await first.click();
  await second.click({ modifiers: ["Shift"] });
  await page.keyboard.press("Delete");
  await expect(first).toHaveCount(0);
  await expect(second).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  await page.getByRole("button", { name: "Lock First" }).click();
  await first.click();
  await second.click({ modifiers: ["Shift"] });
  await page.mouse.move(bounds!.x + 422, bounds!.y + 175);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 452, bounds!.y + 175, { steps: 4 });
  await page.mouse.up();
  await first.click();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("220");
  await second.click();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("450");
  await canvas.click({ position: { x: 600, y: 300 } });
  await expect(second).toHaveAttribute("aria-pressed", "false");
});

test("drag reorders objects and their canvas stacking with undo and redo", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  for (const name of ["North Alpha", "South Beta", "North Gamma"]) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 220, y: 170 } });
    await page.getByRole("textbox", { name: "Label text" }).fill(name);
    await page.getByRole("textbox", { name: "Label text" }).blur();
  }
  const list = page.getByRole("list", { name: "Objects in Labels" });
  const names = () => list.locator(".object-row-name").allTextContents();
  const alpha = page.getByRole("button", { name: "North Alpha, label, Labels" });
  const beta = page.getByRole("button", { name: "South Beta, label, Labels" });
  const gamma = page.getByRole("button", { name: "North Gamma, label, Labels" });
  await expect.poll(names).toEqual(["North Gamma", "South Beta", "North Alpha"]);
  await alpha.dragTo(gamma, { targetPosition: { x: 20, y: 4 } });
  await expect.poll(names).toEqual(["North Alpha", "North Gamma", "South Beta"]);
  await alpha.click();
  await expect(page.getByRole("spinbutton", { name: "Z-order" })).toHaveValue("2");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 222, y: 175 } });
  await expect(alpha).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(names).toEqual(["North Gamma", "South Beta", "North Alpha"]);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(names).toEqual(["North Alpha", "North Gamma", "South Beta"]);
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Open objects search" }).click();
  await page.getByRole("searchbox", { name: "Search objects" }).fill("North");
  await alpha.dragTo(gamma, { targetPosition: { x: 20, y: 4 } });
  await expect.poll(names).toEqual(["North Alpha", "North Gamma"]);
  await page.getByRole("searchbox", { name: "Search objects" }).clear();
  await expect.poll(names).toEqual(["North Alpha", "North Gamma", "South Beta"]);
  await beta.click();
  await page.getByRole("combobox", { name: "Object layer" }).selectOption({ label: "Images" });
  const movedBeta = page.getByRole("button", { name: "South Beta, label, Images" });
  await movedBeta.dragTo(alpha, { targetPosition: { x: 20, y: 4 } });
  await expect(movedBeta).toBeVisible();
  await expect.poll(names).toEqual(["North Alpha", "North Gamma"]);
});

test("empty sidebar searches close when focus leaves", async ({ page }) => {
  await page.goto("/");
  for (const section of ["objects", "properties"]) {
    const search = page.getByRole("searchbox", { name: `Search ${section}` });
    await page.getByRole("button", { name: `Open ${section} search` }).click();
    await search.blur();
    await expect(search).toHaveCount(0);

    await page.getByRole("button", { name: `Open ${section} search` }).click();
    await page.getByRole("button", { name: `Close ${section} search` }).click();
    await expect(search).toHaveCount(0);

    await page.getByRole("button", { name: `Open ${section} search` }).click();
    await search.fill("test");
    await search.blur();
    await expect(search).toHaveValue("test");
    await search.fill("   ");
    await search.blur();
    await expect(search).toHaveCount(0);
  }
});

test("sidebar searches filter their sections and headings stay visible", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await expect(page.getByRole("searchbox", { name: "Search objects" })).toHaveCount(0);
  await expect(page.getByRole("searchbox", { name: "Search properties" })).toHaveCount(0);
  for (let index = 0; index < 8; index += 1) {
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 220 + index * 10, y: 170 } });
  }

  const objectsHeading = page.locator(".objects-section .panel-heading");
  const propertiesHeading = page.locator(".properties-section .panel-heading");
  const objectTop = (await objectsHeading.boundingBox())!.y;
  const propertyTop = (await propertiesHeading.boundingBox())!.y;
  await page.locator(".object-groups").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  await page.locator(".properties-content").evaluate((element) => { element.scrollTop = element.scrollHeight; });
  expect(await page.locator(".object-groups").evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect(await page.locator(".properties-content").evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  expect((await objectsHeading.boundingBox())!.y).toBe(objectTop);
  expect((await propertiesHeading.boundingBox())!.y).toBe(propertyTop);

  await page.getByRole("button", { name: "Open properties search" }).click();
  const propertySearch = page.getByRole("searchbox", { name: "Search properties" });
  await expect(propertySearch).toBeFocused();
  await propertySearch.fill("font size");
  await expect(page.getByRole("spinbutton", { name: "Font size" })).toBeVisible();
  await page.getByRole("spinbutton", { name: "Font size" }).fill("42");
  await page.getByRole("spinbutton", { name: "Font size" }).blur();
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveCount(0);
  await propertySearch.fill("position x");
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveCount(0);
  await propertySearch.fill("not a property");
  await expect(page.getByText("No matching properties")).toBeVisible();
  await propertySearch.press("Escape");
  await expect(propertySearch).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Open properties search" })).toBeFocused();
  await expect(page.getByRole("spinbutton", { name: "Font size" })).toHaveValue("42");
  await expect(page.getByRole("textbox", { name: "Label text" })).toBeVisible();

  await page.getByRole("button", { name: "Open objects search" }).click();
  const objectSearch = page.getByRole("searchbox", { name: "Search objects" });
  await objectSearch.fill("no such object");
  await expect(page.getByText("No matching objects")).toBeVisible();
  await page.getByRole("button", { name: "Close objects search" }).click();
  await expect(objectSearch).toHaveCount(0);
  await expect(page.locator(".object-row")).toHaveCount(8);
});

test("manages layers and renders and selects objects in layer order", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.getByRole("combobox", { name: "Label background" }).selectOption({ label: "Papyrus scroll" });
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 100;
    image.height = 60;
    const context = image.getContext("2d")!;
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, image.width, image.height);
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 210, clientY: bounds.top + 160 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  const layer = page.getByRole("combobox", { name: "Object layer" });
  await expect(layer.locator("option:checked")).toHaveText("Images");
  await page.getByRole("spinbutton", { name: "Z-order" }).fill("100");
  await page.getByRole("spinbutton", { name: "Z-order" }).blur();
  await page.getByRole("button", { name: "New label, label, Labels" }).click();
  await page.getByRole("spinbutton", { name: "Z-order" }).fill("-100");
  await page.getByRole("spinbutton", { name: "Z-order" }).blur();
  const scene = canvas.locator("canvas").first();
  const pixel = () => scene.evaluate((element) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(215, 167, 1, 1).data).slice(0, 3));
  await expect.poll(async () => isRed(await pixel())).toBe(false);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 225, y: 175 } });
  await expect(layer.locator("option:checked")).toHaveText("Labels");
  await page.getByRole("button", { name: "Move Images up" }).click();
  await expect.poll(async () => isRed(await pixel())).toBe(true);
  await canvas.click({ position: { x: 225, y: 175 } });
  await expect(layer.locator("option:checked")).toHaveText("Images");
  await page.getByRole("button", { name: "Hide Images" }).click();
  await expect.poll(async () => isRed(await pixel())).toBe(false);
  await page.getByRole("button", { name: "Show Images" }).click();
  await page.getByRole("button", { name: "Add layer" }).click();
  const rename = page.getByRole("textbox", { name: "Rename Layer 3" });
  await rename.fill("Annotations");
  await rename.blur();
  await layer.selectOption({ label: "Annotations" });
  await expect(page.getByRole("button", { name: "Image 1, image, Annotations" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(layer.locator("option:checked")).toHaveText("Images");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(layer.locator("option:checked")).toHaveText("Annotations");
});

test("tiles label backgrounds and reuses dropped images", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const background = page.getByRole("combobox", { name: "Label background" });
  const scene = canvas.locator("canvas").first();
  const original = await scene.screenshot();
  const pixelBelow = await scene.evaluate((element) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(215, 196, 1, 1).data));
  await background.selectOption({ label: "Papyrus scroll" });
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  expect(await scene.evaluate((element) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(215, 196, 1, 1).data))).toEqual(pixelBelow);

  await page.locator(".background-drop").evaluate(async (element) => {
    const tile = document.createElement("canvas");
    tile.width = 8;
    tile.height = 8;
    const context = tile.getContext("2d")!;
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, 4, 8);
    context.fillStyle = "#0000ff";
    context.fillRect(4, 0, 4, 8);
    const blob = await new Promise<Blob>((resolve) => tile.toBlob((result) => resolve(result!), "image/png"));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "Stripes.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(background.locator("option:checked")).toHaveText("Stripes.png");
  const selectedTile = await background.inputValue();
  await expect.poll(async () => scene.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d")!;
    const pixel = (x: number) => Array.from(context.getImageData(x, 167, 1, 1).data).slice(0, 3);
    const pixels = [pixel(211), pixel(215), pixel(219), pixel(223)];
    return pixels.map((value) => value[0] >= 254 && value[1] <= 1 && value[2] <= 1
      ? "red"
      : value[0] <= 1 && value[1] <= 1 && value[2] >= 254
        ? "blue"
        : "other");
  })).toEqual(["red", "blue", "red", "blue"]);

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(background).toHaveValue("builtin:paper");
  await expect(background.getByText("Stripes.png")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(background).toHaveValue(selectedTile);
  await canvas.click({ position: { x: 440, y: 300 } });
  await background.selectOption({ label: "Stripes.png" });
  await expect(background).toHaveValue(selectedTile);
});

test("fits label backgrounds to text across alignments", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.evaluate(() => document.fonts.ready);
  const scene = canvas.locator("canvas").first();
  const background = page.getByRole("combobox", { name: "Label background" });
  const textWidth = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = '18px "DM Sans"';
    return context.measureText("New label").width;
  });
  for (const [alignment, offset] of [["Left", 0], ["Center", 10], ["Right", 20]] as const) {
    await page.getByRole("button", { name: `${alignment} justification` }).click();
    const inside = Math.floor(220 + textWidth + offset + 4);
    const outside = Math.ceil(220 + textWidth + offset + 25);
    const pixels = () => scene.evaluate((element, positions) => {
      const context = (element as HTMLCanvasElement).getContext("2d")!;
      return positions.map((x) => Array.from(context.getImageData(x, 167, 1, 1).data));
    }, [inside, outside]);
    const before = await pixels();
    await background.selectOption({ label: "Papyrus scroll" });
    await expect.poll(async () => (await pixels())[0]).not.toEqual(before[0]);
    expect((await pixels())[1]).toEqual(before[1]);
    await background.selectOption({ label: "None" });
  }
});

test("keeps scaled papyrus ends outside the text and selectable", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.evaluate(() => document.fonts.ready);
  const fontSize = page.getByRole("spinbutton", { name: "Font size" });
  await fontSize.fill("72");
  await fontSize.blur();
  const textWidth = await page.evaluate(() => {
    const context = document.createElement("canvas").getContext("2d")!;
    context.font = '72px "DM Sans"';
    return context.measureText("New label").width;
  });
  const scene = canvas.locator("canvas").first();
  const pixels = () => scene.evaluate((element, positions) => {
    const context = (element as HTMLCanvasElement).getContext("2d")!;
    return positions.map((x) => Array.from(context.getImageData(x, 206, 1, 1).data));
  }, [200, Math.round(220 + textWidth + 20)]);
  const before = await pixels();
  await page.getByRole("combobox", { name: "Label background" }).selectOption({ label: "Papyrus scroll" });
  await expect.poll(async () => (await pixels()).every((pixel, index) => pixel[3] > 200 && pixel[3] !== before[index][3])).toBe(true);
  const cornerAlphas = await scene.evaluate((element, positions) => {
    const context = (element as HTMLCanvasElement).getContext("2d")!;
    return positions.map((x) => context.getImageData(x, 165, 1, 1).data[3]);
  }, [207, Math.round(220 + textWidth + 13)]);
  expect(cornerAlphas).toEqual([255, 255]);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 100, y: 100 } });
  await canvas.click({ position: { x: 200, y: 206 } });
  await expect(fontSize).toHaveValue("72");
});

test("shows pointer coordinates on the canvas only", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();

  await canvas.evaluate((element) => {
    element.addEventListener("pointermove", (event) => {
      const rect = element.getBoundingClientRect();
      const position = {
        x: Math.round(event.clientX - rect.left),
        y: Math.round(event.clientY - rect.top),
      };
      document.body.dataset.pointerCoordinates = `${position.x}, ${position.y}`;
    }, { once: true });
  });
  await page.mouse.move(bounds!.x + 123.4, bounds!.y + 87.6);
  const expected = await page.locator("body").getAttribute("data-pointer-coordinates");
  expect(expected).not.toBeNull();
  await expect(canvas.locator(".canvas-coordinate")).toHaveText(expected!);
  await expect(page.locator(".statusbar")).not.toContainText("X ");

  await page.mouse.move(10, 10);
  await expect(canvas.locator(".canvas-coordinate")).toHaveText("--, --");
});

test("edits, selects, and undoes multiline labels", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const text = page.getByRole("textbox", { name: "Label text" });
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  const thirdLine = { x: bounds!.x + 220, y: bounds!.y + 206, width: 65, height: 17 };
  const before = await page.screenshot({ clip: thirdLine });
  await text.fill("North");
  await text.press("Enter");
  await text.press("Enter");
  await text.pressSequentially("Harbor");
  await expect(text).toHaveValue("North\n\nHarbor");
  await text.blur();
  await expect.poll(async () => Buffer.compare(before, await page.screenshot({ clip: thirdLine }))).not.toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(text).toHaveValue("New label");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(text).toHaveValue("North\n\nHarbor");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 600, y: 300 } });
  await expect(page.getByText("Nothing selected")).toBeVisible();
  await canvas.click({ position: { x: 225, y: 212 } });
  await expect(text).toHaveValue("North\n\nHarbor");
});

test("commits text when switching between consecutive labels", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const text = page.getByRole("textbox", { name: "Label text" });
  await text.fill("First label");
  await canvas.click({ position: { x: 400, y: 170 } });
  await text.fill("Second label");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await text.fill("Second label edited");
  await canvas.click({ position: { x: 225, y: 175 } });
  await expect(page.getByRole("button", { name: "First label, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Second label edited, label, Labels" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Second label, label, Labels" })).toBeVisible();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.getByRole("button", { name: "Second label edited, label, Labels" })).toBeVisible();
  await page.getByRole("button", { name: "Second label edited, label, Labels" }).click();
  await text.fill("Final label");
  await canvas.click({ position: { x: 600, y: 300 } });
  await expect(page.getByRole("button", { name: "Final label, label, Labels" })).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Second label edited, label, Labels" })).toBeVisible();
});

test("imports a project font for multiple labels", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project settings" }).click();
  const settings = page.getByRole("complementary", { name: "Project settings" });
  const fontData = readFileSync("node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2");
  await settings.getByLabel("Add project font").setInputFiles({ name: "Broken.woff2", mimeType: "font/woff2", buffer: Buffer.from("not a font") });
  await expect(page.getByText("Unable to load Broken.woff2")).toBeVisible();
  await settings.getByLabel("Add project font").setInputFiles({ name: "Orbitron.woff2", mimeType: "font/woff2", buffer: fontData });
  await expect(page.getByText("Font Orbitron already exists")).toBeVisible();
  await settings.getByLabel("Add project font").setInputFiles({ name: "Custom Map.woff2", mimeType: "font/woff2", buffer: fontData });
  await expect(page.getByText("Added Custom Map")).toBeVisible();
  const properties = page.getByRole("complementary", { name: "Project panels" });
  await expect(properties.locator(".font-list, .font-status")).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".font-list")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.locator(".font-list")).toContainText("Custom Map");
  await settings.getByRole("button", { name: "Close project settings" }).click();

  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const font = page.getByRole("combobox", { name: "Font" });
  const scene = canvas.locator("canvas").first();
  const original = await scene.screenshot();
  await font.selectOption({ label: "Custom Map" });
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  const selectedFont = await font.inputValue();
  expect(await page.evaluate((family) => document.fonts.check(`18px "${family}"`), selectedFont)).toBe(true);
  await canvas.click({ position: { x: 440, y: 300 } });
  await font.selectOption({ label: "Custom Map" });
  await expect(font).toHaveValue(selectedFont);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 225, y: 175 } });
  await expect(font).toHaveValue(selectedFont);
  await expect.poll(async () => {
    const saved = await localProject(page);
    return [saved?.document.objects.length, saved?.assets.length];
  }).toEqual([2, 1]);
  await page.reload();
  await expect.poll(() => page.evaluate((family) => Array.from(document.fonts).some((face) => face.family === family && face.status === "loaded"), selectedFont)).toBe(true);
  await page.getByRole("button", { name: "Open project settings" }).click();
  await expect(page.locator(".font-list")).toContainText("Custom Map");
});

test("lists project fonts and deletes only unreferenced fonts", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project settings" }).click();
  const settings = page.getByRole("complementary", { name: "Project settings" });
  const fontData = readFileSync("node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2");
  await settings.getByLabel("Add project font").setInputFiles({ name: "Custom Map.woff2", mimeType: "font/woff2", buffer: fontData });
  await expect(page.getByText("Added Custom Map")).toBeVisible();
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 220, y: 170 } });
  const fontSelector = page.getByRole("combobox", { name: "Font" });
  await fontSelector.selectOption({ label: "Custom Map" });
  const font = settings.locator("li").filter({ hasText: "Custom Map" });
  await expect(font).toContainText(/MB.*Referenced/);
  await expect(font.getByRole("button", { name: "Delete Custom Map" })).toBeDisabled();
  await fontSelector.selectOption({ label: "DM Sans" });
  await expect(font).toContainText("Not referenced");
  await font.getByRole("button", { name: "Delete Custom Map" }).click();
  await expect(settings.getByText("No project fonts")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(font).toContainText("Not referenced");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(font).toContainText("Referenced");
  await expect(font.getByRole("button", { name: "Delete Custom Map" })).toBeDisabled();
});

test("imports a dropped project font", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project settings" }).click();
  const fontData = readFileSync("node_modules/@fontsource/dm-mono/files/dm-mono-latin-400-normal.woff2");
  const canvas = page.locator("[data-canvas-host]");
  await canvas.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["invalid"], "Broken.woff2", { type: "font/woff2" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByText("Unable to load Broken.woff2")).toBeVisible();
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "Dropped Map.woff2", { type: "font/woff2" }));
    element.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, [...fontData]);
  await expect(page.getByText("Added Dropped Map")).toBeVisible();
  await expect(page.locator(".font-list")).toContainText("Dropped Map");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.locator(".font-list")).toHaveCount(0);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.locator(".font-list")).toContainText("Dropped Map");
  await page.getByRole("complementary", { name: "Project settings" }).getByRole("button", { name: "Close project settings" }).click();
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const font = page.getByRole("combobox", { name: "Font" });
  await font.selectOption({ label: "Dropped Map" });
  await expect(font.locator("option:checked")).toHaveText("Dropped Map");
});

test("edits shared property widgets and resets inherited values", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project settings" }).click();
  const scale = page.getByRole("spinbutton", { name: "Meters per canvas unit" });
  await scale.fill("2");
  await scale.press("Enter");
  await expect(page.getByText("1 unit = 2.00 m")).toBeVisible();
  await page.getByRole("button", { name: "Close project settings" }).first().click();

  await page.getByRole("button", { name: "Open label archetypes" }).click();
  await page.getByRole("spinbutton", { name: "Default label font size" }).fill("20");
  await page.getByRole("button", { name: "Add label archetype" }).click();
  const archetypeSize = page.getByRole("spinbutton", { name: "Archetype 1 font size" });
  const resetArchetypeSize = page.getByRole("button", { name: "Reset Archetype 1 font size" });
  await expect(resetArchetypeSize).toBeDisabled();
  await archetypeSize.fill("28");
  await expect(resetArchetypeSize).toBeEnabled();

  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 220, y: 170 } });
  await page.getByRole("combobox", { name: "Label archetype" }).selectOption({ label: "Archetype 1" });
  const labelSize = page.getByRole("spinbutton", { name: "Font size", exact: true });
  await expect(labelSize).toHaveValue("28");
  await labelSize.fill("36");
  await labelSize.press("Enter");
  await page.getByRole("button", { name: "Reset font size override" }).click();
  await expect(labelSize).toHaveValue("28");
  await resetArchetypeSize.click();
  await expect(labelSize).toHaveValue("20");
});

test("inherits label archetypes, resets overrides, and saves project settings", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Open project settings" }).click();
  await expect(page.getByRole("spinbutton", { name: "Default label font size" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close project settings" }).first().click();
  await page.getByRole("button", { name: "Open label archetypes" }).click();
  const defaultSize = page.getByRole("spinbutton", { name: "Default label font size" });
  await defaultSize.fill("20");
  await defaultSize.blur();

  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const labelSize = page.getByRole("spinbutton", { name: "Font size", exact: true });
  await expect(labelSize).toHaveValue("20");
  await defaultSize.fill("22");
  await defaultSize.blur();
  await expect(labelSize).toHaveValue("22");

  await expect(page.getByRole("complementary", { name: "Label archetypes" })).toHaveCount(1);
  await page.getByRole("button", { name: "Close label archetypes" }).first().click();
  await expect(page.getByRole("complementary", { name: "Label archetypes" })).toHaveCount(0);
  await page.getByRole("button", { name: "Open label archetypes" }).click();
  await page.getByRole("button", { name: "Add label archetype" }).click();
  await expect(page.getByRole("combobox", { name: "Archetype 1 parent archetype" }).locator("option:checked")).toHaveText("Project default");
  await page.getByRole("button", { name: "Collapse Archetype 1 archetype" }).click();
  await expect(page.getByRole("spinbutton", { name: "Archetype 1 font size" })).toHaveCount(0);
  await page.getByRole("button", { name: "Expand Archetype 1 archetype" }).click();
  await page.getByRole("spinbutton", { name: "Archetype 1 font size" }).fill("28");
  const archetype = page.getByRole("combobox", { name: "Label archetype" });
  await archetype.selectOption({ label: "Archetype 1" });
  await expect(labelSize).toHaveValue("28");

  await labelSize.fill("36");
  await labelSize.blur();
  await expect(labelSize).toHaveValue("36");
  await page.getByRole("button", { name: "Reset font size override" }).click();
  await expect(labelSize).toHaveValue("28");

  await page.getByRole("button", { name: "Add label archetype" }).click();
  await page.getByRole("combobox", { name: "Archetype 2 parent archetype" }).selectOption({ label: "Archetype 1" });
  await archetype.selectOption({ label: "Archetype 2" });
  await expect(labelSize).toHaveValue("28");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();
  await page.getByLabel("Open project file").setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/zip",
    buffer: readFileSync(projectPath!),
  });
  await page.getByRole("button", { name: "New label, label, Labels" }).click();
  await expect(page.getByRole("combobox", { name: "Label archetype" })).toHaveValue(await archetype.inputValue());
  await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toHaveValue("28");
});

test("deletes label archetypes and restores their references with undo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Label archetypes" }).click();
  await page.getByRole("button", { name: "Add label archetype" }).click();
  await page.getByRole("button", { name: "Add label archetype" }).click();
  await page.getByRole("combobox", { name: "Archetype 2 parent archetype" }).selectOption({ label: "Archetype 1" });
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 220, y: 170 } });
  const archetype = page.getByRole("combobox", { name: "Label archetype" });
  await archetype.selectOption({ label: "Archetype 1" });

  await page.getByRole("button", { name: "Delete Archetype 1 archetype" }).click();
  await expect(archetype.locator("option:checked")).toHaveText("Default");
  await expect(page.getByRole("combobox", { name: "Archetype 2 parent archetype" }).locator("option:checked")).toHaveText("Project default");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(archetype.locator("option:checked")).toHaveText("Archetype 1");
  await expect(page.getByRole("combobox", { name: "Archetype 2 parent archetype" }).locator("option:checked")).toHaveText("Archetype 1");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(archetype.locator("option:checked")).toHaveText("Default");
});

test("renames the current project and uses the name when saving", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Untitled map", exact: true }).click();
  const projectName = page.getByRole("textbox", { name: "Project name" });
  await projectName.fill("Harbor atlas");
  await projectName.press("Enter");
  await expect(page.getByRole("button", { name: "Harbor atlas", exact: true })).toBeVisible();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  expect((await downloadPromise).suggestedFilename()).toBe("Harbor atlas.maproj");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("button", { name: "Untitled map", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(page.getByRole("button", { name: "Harbor atlas", exact: true })).toBeVisible();
});

test("saves and reopens a self-contained project file", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const labelText = page.getByRole("textbox", { name: "Label text" });
  await labelText.fill("Harbor");
  await labelText.blur();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("Untitled map.maproj");
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();

  await page.getByRole("button", { name: "Delete selected object" }).click();
  await expectObjectCount(page, 0);
  await page.getByLabel("Open project file").setInputFiles({
    name: download.suggestedFilename(),
    mimeType: "application/zip",
    buffer: readFileSync(projectPath!),
  });

  await expect(page.getByRole("button", { name: "Harbor, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("Loaded Untitled map.maproj");

  await page.getByRole("button", { name: "Harbor, label, Labels" }).click();
  await page.getByRole("button", { name: "Delete selected object" }).click();
  await expectObjectCount(page, 0);
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "Dropped.MAPROJ", { type: "application/zip" }));
    transfer.items.add(new File(["not an image"], "image.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: transfer }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  }, Array.from(readFileSync(projectPath!)));

  await expect(page.getByRole("button", { name: "Harbor, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("Loaded Dropped.MAPROJ");
  await expectObjectCount(page, 1);

  await canvas.evaluate((element) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["invalid archive"], "invalid.maproj"));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByRole("status")).not.toContainText("Loaded Dropped.MAPROJ");
  await expect(page.getByRole("button", { name: "Harbor, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
});

test("loads a project from a query URL on launch", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.getByRole("textbox", { name: "Label text" }).fill("Harbor");
  await page.getByRole("textbox", { name: "Label text" }).blur();

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  const projectPath = await download.path();
  expect(projectPath).not.toBeNull();

  const projectUrl = new URL("/shared.maproj?source=fixture&token=public", page.url()).toString();
  await page.route((url) => url.href === projectUrl, (route) => route.fulfill({
    status: 200,
    contentType: "application/zip",
    body: readFileSync(projectPath!),
  }));
  await page.goto(`/?projectUrl=${encodeURIComponent(projectUrl)}`);

  await expect(page.getByRole("button", { name: "Harbor, label, Labels" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Undo" })).toBeDisabled();
  await expect(page.getByRole("status")).toContainText("Loaded shared.maproj");
  await page.getByRole("button", { name: "Harbor, label, Labels" }).click();
  await page.getByRole("textbox", { name: "Label text" }).fill("Edited harbor");
  await page.getByRole("textbox", { name: "Label text" }).blur();
  await expect.poll(async () => (await localProject(page))?.document.objects[0]?.text).toBe("Edited harbor");
  await page.reload();
  await expect(page.getByRole("button", { name: "Edited harbor, label, Labels" })).toBeVisible();
});

test("locks object dragging and restores movement when unlocked", async ({ page }) => {
  await page.goto("/");
  const canvasHost = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvasHost.click({ position: { x: 240, y: 180 } });
  await page.getByRole("button", { name: "Select", exact: true }).click();

  const lock = page.locator(".object-lock-button");
  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  await lock.click();
  const bounds = await canvasHost.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 245, bounds!.y + 185);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 285, bounds!.y + 205);
  await page.mouse.up();
  await expect(positionX).toHaveValue("240");
  await expect(lock).toHaveAttribute("aria-pressed", "true");

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await lock.click();
  await page.mouse.move(bounds!.x + 245, bounds!.y + 185);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 285, bounds!.y + 205);
  await page.mouse.up();
  await expect(positionX).toHaveValue("280");
});

test("inserts on a rotated path at the zoomed cursor position", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw road" }).click();
  await canvas.click({ position: { x: 200, y: 300 } });
  await canvas.click({ position: { x: 300, y: 200 } });
  await canvas.dblclick({ position: { x: 400, y: 300 } });
  await page.getByRole("spinbutton", { name: "Path rotation" }).fill("90");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 275, bounds!.y + 350);
  await page.mouse.wheel(0, -250);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
  await canvas.dblclick({ position: { x: 275, y: 350 } });
  const points = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; points: () => number[] }> }> } }).Konva;
    return konva.stages[0].find("Line").find((line) => line.stroke() === "#ba6e3d")!.points();
  });
  expect(points).toHaveLength(8);
  expect(points[2]).toBeCloseTo(50, 0);
  expect(points[3]).toBeCloseTo(-75, 0);
  await canvas.dblclick({ position: { x: 275, y: 350 } });
  const remaining = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; points: () => number[] }> }> } }).Konva;
    return konva.stages[0].find("Line").find((line) => line.stroke() === "#ba6e3d")!.points();
  });
  expect(remaining).toEqual([...points.slice(0, 2), ...points.slice(4)]);
  await page.getByRole("button", { name: "Undo" }).click();
  const restored = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; points: () => number[] }> }> } }).Konva;
    return konva.stages[0].find("Line").find((line) => line.stroke() === "#ba6e3d")!.points();
  });
  expect(restored).toEqual(points);
});

test("lays an optional road label along its smoothed path", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw road" }).click();
  await canvas.click({ position: { x: 180, y: 340 } });
  await canvas.click({ position: { x: 260, y: 260 } });
  await canvas.click({ position: { x: 340, y: 320 } });
  await canvas.dblclick({ position: { x: 420, y: 240 } });

  await page.getByRole("slider", { name: "Path opacity" }).evaluate((element: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, "0.4");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; opacity: () => number }> }> } }).Konva;
    return konva.stages[0].find("Line").find((line) => line.stroke() === "#ba6e3d")?.opacity();
  })).toBe(0.4);

  await page.getByRole("textbox", { name: "Path label", exact: true }).fill("Old Road");
  await expect(page.getByRole("button", { name: "Old Road, path, Labels" })).toBeVisible();
  await page.getByRole("combobox", { name: "Path label font" }).selectOption("DM Mono");
  const fontSize = page.getByRole("spinbutton", { name: "Path label font size" });
  await fontSize.fill("24");
  await fontSize.press("Enter");
  await page.getByRole("spinbutton", { name: "Path label letter spacing" }).fill("2");
  await page.getByLabel("Path label color", { exact: true }).fill("#123456");
  await page.getByRole("checkbox", { name: "Path label glow" }).check();
  await page.getByRole("combobox", { name: "Path label background" }).selectOption("builtin:paper");
  const renderedLabels = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ text: () => string; data: () => string; fontFamily: () => string; fontSize: () => number; letterSpacing: () => number; fill: () => string; shadowEnabled: () => boolean; opacity: () => number }> }> } }).Konva;
    return konva.stages[0].find("TextPath").map((label) => ({ text: label.text(), data: label.data(), fontFamily: label.fontFamily(), fontSize: label.fontSize(), letterSpacing: label.letterSpacing(), fill: label.fill(), shadowEnabled: label.shadowEnabled(), opacity: label.opacity() }));
  });
  expect(renderedLabels).toHaveLength(1);
  expect(renderedLabels[0].text).toBe("Old Road");
  expect(renderedLabels[0].data).toContain(" L ");
  expect(renderedLabels[0]).toMatchObject({ fontFamily: "DM Mono", fontSize: 24, letterSpacing: 2, fill: "#123456", shadowEnabled: true, opacity: 1 });
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ fillPatternImage: () => CanvasImageSource | undefined; getAbsoluteOpacity: () => number }> }> } }).Konva;
    return konva.stages[0].find("Line").filter((line) => Boolean(line.fillPatternImage())).map((line) => line.getAbsoluteOpacity());
  })).toEqual([1]);

  await page.getByRole("textbox", { name: "Path label", exact: true }).fill("");
  await expect(page.getByRole("button", { name: "Path 1, path, Labels" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => unknown[] }> } }).Konva;
    return konva.stages[0].find("TextPath").length;
  })).toBe(0);
});

for (const shape of [
  { name: "path", tool: "Draw road", stroke: "#ba6e3d", points: [{ x: 200, y: 300 }, { x: 300, y: 200 }, { x: 400, y: 300 }], click: { x: 250, y: 225 }, insertIndex: 1 },
  { name: "region", tool: "Draw region", stroke: "#47624d", points: [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }, { x: 200, y: 280 }], click: { x: 176, y: 220 }, insertIndex: 4 },
]) {
  test(`inserts a control point on a curved ${shape.name} with undo`, async ({ page }) => {
    await page.goto("/");
    const canvas = page.locator("[data-canvas-host]");
    await page.getByRole("button", { name: shape.tool }).click();
    for (const point of shape.points.slice(0, -1)) await canvas.click({ position: point });
    await canvas.dblclick({ position: shape.points[shape.points.length - 1] });
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const coordinates = () => page.evaluate((stroke) => {
      const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; points: () => number[] }> }> } }).Konva;
      return konva.stages[0].find("Line").find((line) => line.stroke() === stroke)!.points();
    }, shape.stroke);
    const original = await coordinates();
    if (shape.name === "region") {
      await canvas.dblclick({ position: { x: 270, y: 220 } });
      expect(await coordinates()).toEqual(original);
    }
    const lock = page.locator(".object-lock-button");
    await lock.click();
    await canvas.dblclick({ position: shape.click });
    expect(await coordinates()).toEqual(original);
    await lock.click();
    await canvas.dblclick({ position: shape.click });
    const inserted = await coordinates();
    expect(inserted).toHaveLength(original.length + 2);
    expect(inserted[shape.insertIndex * 2] + shape.points[0].x).toBeCloseTo(shape.click.x, 0);
    expect(inserted[shape.insertIndex * 2 + 1] + shape.points[0].y).toBeCloseTo(shape.click.y, 0);
    expect([...inserted.slice(0, shape.insertIndex * 2), ...inserted.slice(shape.insertIndex * 2 + 2)]).toEqual(original);
    await page.getByRole("button", { name: "Undo" }).click();
    expect(await coordinates()).toEqual(original);
    await page.getByRole("button", { name: "Redo" }).click();
    expect(await coordinates()).toEqual(inserted);
    const bounds = await canvas.boundingBox();
    expect(bounds).not.toBeNull();
    await page.mouse.move(bounds!.x + shape.click.x, bounds!.y + shape.click.y);
    await page.mouse.down();
    await page.mouse.move(bounds!.x + shape.click.x + 20, bounds!.y + shape.click.y + 10);
    await page.mouse.up();
    const moved = await coordinates();
    expect(moved[shape.insertIndex * 2]).toBeCloseTo(inserted[shape.insertIndex * 2] + 20, 0);
    expect(moved[shape.insertIndex * 2 + 1]).toBeCloseTo(inserted[shape.insertIndex * 2 + 1] + 10, 0);
    await page.getByRole("button", { name: "Undo" }).click();
    expect(await coordinates()).toEqual(inserted);
  });
}

for (const shape of [
  { name: "path", tool: "Draw road", stroke: "#ba6e3d", points: [{ x: 200, y: 300 }, { x: 300, y: 200 }, { x: 400, y: 300 }], minimum: 2 },
  { name: "region", tool: "Draw region", stroke: "#47624d", points: [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }, { x: 200, y: 280 }], minimum: 3 },
]) {
  test(`deletes a ${shape.name} control point with undo and respects minimum geometry`, async ({ page }) => {
    await page.goto("/");
    const canvas = page.locator("[data-canvas-host]");
    await page.getByRole("button", { name: shape.tool }).click();
    for (const point of shape.points.slice(0, -1)) await canvas.click({ position: point });
    await canvas.dblclick({ position: shape.points[shape.points.length - 1] });
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const coordinates = () => page.evaluate((stroke) => {
      const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ stroke: () => string; points: () => number[] }> }> } }).Konva;
      return konva.stages[0].find("Line").find((line) => line.stroke() === stroke)!.points();
    }, shape.stroke);
    const original = await coordinates();
    const lock = page.locator(".object-lock-button");
    await lock.click();
    await canvas.dblclick({ position: shape.points[1] });
    expect(await coordinates()).toEqual(original);
    await lock.click();
    await canvas.dblclick({ position: shape.points[1] });
    const reduced = await coordinates();
    expect(reduced).toEqual([...original.slice(0, 2), ...original.slice(4)]);
    expect(reduced).toHaveLength(shape.minimum * 2);
    await page.getByRole("button", { name: "Undo" }).click();
    expect(await coordinates()).toEqual(original);
    await page.getByRole("button", { name: "Redo" }).click();
    expect(await coordinates()).toEqual(reduced);
    await canvas.dblclick({ position: shape.points[0] });
    expect(await coordinates()).toEqual(reduced);
    await page.getByRole("button", { name: "Undo" }).click();
    expect(await coordinates()).toEqual(original);
  });
}

for (const shape of [
  { name: "path", tool: "Draw road", label: "Path smoothness", points: [{ x: 200, y: 300 }, { x: 300, y: 200 }, { x: 400, y: 300 }], curvedPoint: { x: 225, y: 225 } },
  { name: "region", tool: "Draw region", label: "Region smoothness", points: [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }, { x: 200, y: 280 }], curvedPoint: { x: 270, y: 120 } },
]) {
  test(`adjusts and selects a curved ${shape.name}`, async ({ page }) => {
    await page.goto("/");
    const canvas = page.locator("[data-canvas-host]");
    await page.getByRole("button", { name: shape.tool }).click();
    for (const point of shape.points.slice(0, -1)) await canvas.click({ position: point });
    await canvas.dblclick({ position: shape.points[shape.points.length - 1] });
    const slider = page.getByRole("slider", { name: shape.label });
    await expect(slider).toHaveValue("0.5");
    const scene = canvas.locator("canvas").first();
    const initial = await scene.screenshot();
    await slider.scrollIntoViewIfNeeded();
    const bounds = await slider.boundingBox();
    expect(bounds).not.toBeNull();
    await page.mouse.move(bounds!.x + bounds!.width / 2, bounds!.y + bounds!.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds!.x + bounds!.width - 1, bounds!.y + bounds!.height / 2, { steps: 10 });
    await page.mouse.up();
    await expect(slider).toHaveValue("1");
    await expect.poll(async () => Buffer.compare(initial, await scene.screenshot())).not.toBe(0);
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(slider).toHaveValue("0.5");
    await page.getByRole("button", { name: "Redo" }).click();
    await expect(slider).toHaveValue("1");
    const number = page.getByRole("spinbutton", { name: `${shape.label} value` });
    await expect(number).toHaveValue("100");
    await number.fill("37");
    await number.press("Enter");
    await expect(slider).toHaveValue("0.37");
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(slider).toHaveValue("1");
    await page.getByRole("button", { name: "Select", exact: true }).click();
    await canvas.click({ position: { x: 500, y: 350 } });
    await expect(slider).toHaveCount(0);
    await canvas.click({ position: shape.curvedPoint });
    await expect(slider).toHaveValue("1");
  });
}

for (const shape of [
  { name: "line", tool: "Draw road", position: "Path", body: { x: 270, y: 160 } },
  { name: "region", tool: "Draw region", position: "Region", body: { x: 270, y: 200 } },
]) {
  test(`locks ${shape.name} body and vertex dragging`, async ({ page }) => {
    await page.goto("/");
    const canvasHost = page.locator("[data-canvas-host]");
    await page.getByRole("button", { name: shape.tool }).click();
    await canvasHost.click({ position: { x: 200, y: 160 } });
    if (shape.name === "region") {
      await canvasHost.click({ position: { x: 340, y: 160 } });
      await canvasHost.click({ position: { x: 340, y: 280 } });
      await canvasHost.dblclick({ position: { x: 200, y: 280 } });
    } else {
      await canvasHost.dblclick({ position: { x: 340, y: 160 } });
    }
    await page.getByRole("button", { name: "Select", exact: true }).click();
    const lock = page.locator(".object-lock-button");
    const positionX = page.getByRole("spinbutton", { name: `${shape.position} position X` });
    const positionY = page.getByRole("spinbutton", { name: `${shape.position} position Y` });
    await lock.click();
    const bounds = await canvasHost.boundingBox();
    expect(bounds).not.toBeNull();
    for (const point of [shape.body, { x: 202, y: 162 }]) {
      await page.mouse.move(bounds!.x + point.x, bounds!.y + point.y);
      await page.mouse.down();
      await page.mouse.move(bounds!.x + point.x + 40, bounds!.y + point.y + 20);
      await page.mouse.up();
      await expect(positionX).toHaveValue("200");
      await expect(positionY).toHaveValue("160");
    }
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(lock).toHaveAttribute("aria-pressed", "false");
    await page.getByRole("button", { name: "Redo" }).click();
    await expect(lock).toHaveAttribute("aria-pressed", "true");
    await lock.click();
    await page.mouse.move(bounds!.x + shape.body.x, bounds!.y + shape.body.y);
    await page.mouse.down();
    await page.mouse.move(bounds!.x + shape.body.x + 40, bounds!.y + shape.body.y + 20);
    await page.mouse.up();
    await expect(positionX).toHaveValue("240");
    await expect(positionY).toHaveValue("180");
  });
}

test("sets slider rotation explicitly as one undoable edit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 240, y: 180 } });
  const slider = page.getByRole("slider", { name: "Rotation" });
  const number = page.getByRole("spinbutton", { name: "Rotation value" });
  await number.fill("45");
  await number.press("Enter");
  await expect(slider).toHaveValue("45");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(slider).toHaveValue("0");
  await expect(number).toHaveValue("0");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(number).toHaveValue("45");
});

test("changes an object type and restores it with undo and redo", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 240, y: 180 } });

  const objectType = page.getByRole("combobox", { name: "Object type" });
  await expect(objectType).toHaveValue("label");
  await objectType.selectOption("path");
  await expect(objectType).toHaveValue("path");
  await expect(page.getByRole("combobox", { name: "Path kind" })).toBeVisible();
  await expect(page.getByRole("button", { name: "New label, path, Labels" })).toBeVisible();

  await page.getByRole("button", { name: "Undo" }).click();
  await expect(objectType).toHaveValue("label");
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("New label");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(objectType).toHaveValue("path");
  await expect(page.getByRole("combobox", { name: "Path kind" })).toBeVisible();
});

test("creates and edits a label with undo and redo", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("link", { name: "Mapping Canvas home" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Layers" })).toBeVisible();
  await expect(page.getByText("Your map starts here")).toBeVisible();

  await page.getByRole("button", { name: "Add label" }).click();
  const canvasHost = page.locator("[data-canvas-host]");
  await canvasHost.click({ position: { x: 240, y: 180 } });
  const labelText = page.getByRole("textbox", { name: "Label text" });
  await expect(labelText).toHaveValue("New label");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvasHost.click({ position: { x: 600, y: 300 } });
  await expect(page.getByText("Nothing selected")).toBeVisible();
  await canvasHost.click({ position: { x: 325, y: 190 } });
  await expect(labelText).toHaveValue("New label");

  const canvasBounds = await canvasHost.boundingBox();
  expect(canvasBounds).not.toBeNull();
  await page.mouse.move(canvasBounds!.x + 242, canvasBounds!.y + 185);
  await page.mouse.down();
  await page.mouse.move(canvasBounds!.x + 282, canvasBounds!.y + 205);
  await page.mouse.up();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("280");

  const sceneCanvas = page.locator("[data-canvas-host] canvas").first();
  const originalCanvas = await sceneCanvas.screenshot();
  await labelText.fill("Harbor");
  const updatedCanvas = await sceneCanvas.screenshot();
  expect(Buffer.compare(originalCanvas, updatedCanvas)).not.toBe(0);
  await labelText.blur();
  await expect(labelText).toHaveValue("Harbor");

  const rotation = page.getByRole("slider", { name: "Rotation" });
  await rotation.press("ArrowRight");
  await expect(rotation).toHaveValue("1");

  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  await positionX.fill("44");
  await positionX.press("Enter");
  await expect(positionX).toHaveValue("44");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(positionX).not.toHaveValue("44");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(positionX).toHaveValue("44");

  const zOrder = page.getByRole("spinbutton", { name: "Z-order" });
  await zOrder.fill("3");
  await zOrder.press("Enter");
  await expect(zOrder).toHaveValue("3");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(zOrder).toHaveValue("0");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(zOrder).toHaveValue("3");

  await page.keyboard.press("Delete");
  await expectObjectCount(page, 0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expectObjectCount(page, 1);
});

test("selects either label when multiple labels are on the canvas", async ({ page }) => {
  const hitLogs: string[] = [];
  page.on("console", (message) => {
    if (message.text().includes("[canvas-hit]")) hitLogs.push(message.text());
  });
  await page.goto("/?debugHits=1");
  const canvasHost = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvasHost.click({ position: { x: 180, y: 140 } });
  await canvasHost.click({ position: { x: 500, y: 340 } });
  await page.getByRole("button", { name: "Select", exact: true }).click();

  await canvasHost.click({ position: { x: 265, y: 150 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await canvasHost.click({ position: { x: 585, y: 350 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("500");
  await canvasHost.click({ position: { x: 265, y: 150 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await canvasHost.click({ position: { x: 585, y: 350 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("500");
  expect(hitLogs.some((log) => log.includes("pointerdown:manual-hit"))).toBe(true);
});

test("adds and selects labels when their hit boxes overlap", async ({ page }) => {
  await page.goto("/");
  const canvasHost = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvasHost.click({ position: { x: 180, y: 140 } });
  await canvasHost.click({ position: { x: 185, y: 145 } });
  await expectObjectCount(page, 2);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  await canvasHost.click({ position: { x: 171, y: 136 } });
  await expect(positionX).toHaveValue("180");
  await canvasHost.click({ position: { x: 190, y: 150 } });
  await expect(positionX).toHaveValue("185");
});

test("double-clicking a label focuses its text field", async ({ page }) => {
  await page.goto("/");
  const canvasHost = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvasHost.click({ position: { x: 220, y: 170 } });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvasHost.dblclick({ position: { x: 225, y: 175 } });

  const textInput = page.getByRole("textbox", { name: "Label text" });
  await expect(textInput).toBeFocused();
  await expect(textInput).toHaveJSProperty("selectionStart", 0);
  await expect(textInput).toHaveJSProperty("selectionEnd", "New label".length);
});

test("changes label font size with undo and redo", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const fontSize = page.getByRole("spinbutton", { name: "Font size" });
  const scene = canvas.locator("canvas").first();
  await expect(fontSize).toHaveValue("18");
  const original = await scene.screenshot();
  await fontSize.fill("36");
  await fontSize.press("Enter");
  await expect(fontSize).toHaveValue("36");
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  await fontSize.fill("0");
  await fontSize.press("Enter");
  await expect(fontSize).toHaveValue("36");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(fontSize).toHaveValue("18");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(fontSize).toHaveValue("36");
  const letterSpacing = page.getByRole("spinbutton", { name: "Label letter spacing" });
  await letterSpacing.fill("3");
  const renderedSpacing = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      text: () => string; letterSpacing: () => number; getAbsoluteScale: () => { x: number };
    }> }> } }).Konva;
    const label = konva.stages[0].find("Text").find((text) => text.text() === "New label")!;
    return label.letterSpacing() * label.getAbsoluteScale().x;
  });
  await expect.poll(renderedSpacing).toBeCloseTo(6, 3);
  await page.getByRole("button", { name: "Right justification" }).click();
  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  const originalX = Number(await positionX.inputValue());
  const widths = await page.evaluate(async () => {
    await document.fonts.ready;
    const context = document.createElement("canvas").getContext("2d")!;
    const width = (size: number) => {
      context.font = `${size}px "DM Sans"`;
      return Math.max(size, context.measureText("New label").width + 8 * 3 * size / 18) + 20;
    };
    return { before: width(36), after: width(24), reset: width(18) };
  });
  await fontSize.fill("24");
  await fontSize.press("Enter");
  expect(Number(await positionX.inputValue()) + widths.after).toBeCloseTo(originalX + widths.before, 2);
  await expect.poll(renderedSpacing).toBeCloseTo(4, 3);
  await expect(letterSpacing).toHaveValue("3");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(fontSize).toHaveValue("36");
  await expect.poll(renderedSpacing).toBeCloseTo(6, 3);
  await page.getByRole("button", { name: "Reset font size override" }).click();
  await expect(fontSize).toHaveValue("18");
  await expect.poll(renderedSpacing).toBeCloseTo(3, 3);
  expect(Number(await positionX.inputValue()) + widths.reset).toBeCloseTo(originalX + widths.before, 2);
});

test("changes label font with undo and redo", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const font = page.getByRole("combobox", { name: "Font" });
  const scene = canvas.locator("canvas").first();
  await expect(font).toHaveValue("DM Sans");
  await page.evaluate(() => document.fonts.ready);
  const original = await scene.screenshot();
  await font.selectOption("DM Mono");
  await expect(font).toHaveValue("DM Mono");
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(font).toHaveValue("DM Sans");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(font).toHaveValue("DM Mono");
});

test("renders and operates filled sliders without handles", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 220, y: 170 } });
  const slider = page.getByRole("slider", { name: "Rotation", exact: true });
  await expect(slider).toHaveValue("0");
  const image = Array.from(await slider.screenshot());
  const pixels = await page.evaluate(async (bytes) => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: "image/png" }));
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d")!;
    context.drawImage(bitmap, 0, 0);
    return [0.25, 0.75].map((fraction) => Array.from(context.getImageData(Math.floor(bitmap.width * fraction), Math.floor(bitmap.height / 2), 1, 1).data).slice(0, 3));
  }, image);
  expect(pixels).toEqual([[195, 226, 118], [60, 73, 65]]);

  const bounds = await slider.boundingBox();
  expect(bounds).not.toBeNull();
  await slider.click({ position: { x: bounds!.width * 0.75, y: bounds!.height / 2 } });
  expect(Number(await slider.inputValue())).toBeGreaterThanOrEqual(80);
  expect(Number(await slider.inputValue())).toBeLessThanOrEqual(100);
  await slider.press("Home");
  await expect(slider).toHaveValue("-180");
  await expect(slider).toHaveCSS("--slider-fill", "0%");
  await slider.press("End");
  await expect(slider).toHaveValue("180");
  await expect(slider).toHaveCSS("--slider-fill", "100%");
  await page.getByRole("spinbutton", { name: "Rotation value" }).fill("0");
  await page.getByRole("spinbutton", { name: "Rotation value" }).blur();
  await expect(slider).toHaveValue("0");
  await expect(slider).toHaveCSS("--slider-fill", "50%");
});

test("drags numeric properties as one undoable edit", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Add label" }).click();
  await page.locator("[data-canvas-host]").click({ position: { x: 220, y: 170 } });

  const scene = page.locator("[data-canvas-host] canvas").first();
  const dragInput = async (input: ReturnType<Page["getByRole"]>, distance: number, preview?: string, canvasPreview = false, previewText?: string) => {
    await input.scrollIntoViewIfNeeded();
    const original = canvasPreview ? await scene.screenshot() : null;
    const bounds = await input.boundingBox();
    expect(bounds).not.toBeNull();
    const startX = bounds!.x + 12;
    const startY = bounds!.y + bounds!.height / 2;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + distance, startY, { steps: 5 });
    if (preview !== undefined) await expect(input).toHaveValue(preview);
    if (original) await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
    if (previewText) await expect(page.getByText(previewText)).toBeVisible();
    await page.mouse.up();
  };

  const position = page.getByRole("spinbutton", { name: "Position X" });
  await expect(position).toHaveValue("220");
  await dragInput(position, 40, "230", true);
  await expect(position).toHaveValue("230");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(position).toHaveValue("220");
  await position.scrollIntoViewIfNeeded();
  await position.evaluate((input) => input.addEventListener("pointerdown", (event) => { input.dataset.pointerId = String(event.pointerId); }, { once: true }));
  const positionBounds = await position.boundingBox();
  expect(positionBounds).not.toBeNull();
  await page.mouse.move(positionBounds!.x + 12, positionBounds!.y + positionBounds!.height / 2);
  const original = await scene.screenshot();
  await page.mouse.down();
  await page.mouse.move(positionBounds!.x + 52, positionBounds!.y + positionBounds!.height / 2);
  await expect(position).toHaveValue("230");
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  await page.mouse.move(positionBounds!.x + 12, positionBounds!.y + positionBounds!.height / 2);
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).toBe(0);
  await page.mouse.move(positionBounds!.x + 52, positionBounds!.y + positionBounds!.height / 2);
  const pointerId = Number(await position.getAttribute("data-pointer-id"));
  await position.dispatchEvent("pointercancel", { pointerId });
  await page.mouse.up();
  await expect(position).toHaveValue("220");
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).toBe(0);

  const spacing = page.getByRole("spinbutton", { name: "Label letter spacing" });
  await expect(spacing).toHaveValue("0");
  await dragInput(spacing, 40, "5", true);
  await expect(spacing).toHaveValue("5");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(spacing).toHaveValue("0");

  await page.getByRole("checkbox", { name: "Label glow" }).check();
  const glowSize = page.getByRole("spinbutton", { name: "Label glow size" });
  await dragInput(glowSize, -80);
  await expect(glowSize).toHaveValue("0");
  await glowSize.fill("3");
  await expect(glowSize).toHaveValue("3");

  await page.getByRole("button", { name: "Open project settings" }).click();
  const scale = page.getByRole("spinbutton", { name: "Meters per canvas unit" });
  await dragInput(scale, 40, "10", false, "1 unit = 10.0 m");
  await expect(page.getByText("1 unit = 10.0 m")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(scale).toHaveValue("");
});

test("label justification options update selection and canvas rendering", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const justification = page.getByRole("group", { name: "Text justification" });
  const left = page.getByRole("button", { name: "Left justification" });
  const center = page.getByRole("button", { name: "Center justification" });
  const right = page.getByRole("button", { name: "Right justification" });
  const reset = page.getByRole("button", { name: "Reset justification override" });
  const sceneCanvas = page.locator("[data-canvas-host] canvas").first();

  await expect(justification).toBeVisible();
  const rightBounds = await right.boundingBox();
  const resetBounds = await reset.boundingBox();
  expect(rightBounds).not.toBeNull();
  expect(resetBounds).not.toBeNull();
  expect(resetBounds!.y).toBeCloseTo(rightBounds!.y);
  expect(resetBounds!.x).toBeGreaterThanOrEqual(rightBounds!.x + rightBounds!.width);
  await expect(left).toHaveAttribute("aria-pressed", "true");
  const leftImage = await sceneCanvas.screenshot();
  await center.click();
  await expect(center).toHaveAttribute("aria-pressed", "true");
  const centerImage = await sceneCanvas.screenshot();
  expect(Buffer.compare(leftImage, centerImage)).not.toBe(0);

  await right.click();
  await expect(right).toHaveAttribute("aria-pressed", "true");
  const rightImage = await sceneCanvas.screenshot();
  expect(Buffer.compare(centerImage, rightImage)).not.toBe(0);
});

test("right justification keeps the right edge anchored while editing longer text", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });

  const labelInput = page.getByRole("textbox", { name: "Label text" });
  await labelInput.fill("Hi");
  await labelInput.blur();
  await page.getByRole("button", { name: "Right justification" }).click();
  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  const positionY = page.getByRole("spinbutton", { name: "Position Y" });
  const originalX = Number(await positionX.inputValue());
  const originalY = Number(await positionY.inputValue());
  const widths = await page.evaluate(async () => {
    await document.fonts.ready;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("Canvas text measurement unavailable");
    context.font = '18px "DM Sans"';
    const width = (text: string) => Math.max(18, context.measureText(text).width) + 20;
    return { original: width("Hi"), next: width("A much longer label") };
  });

  await labelInput.fill("A much longer label");
  await expect(page.getByRole("group", { name: "Map canvas, labels: A much longer label" })).toBeVisible();
  await labelInput.blur();

  expect(Number(await positionX.inputValue()) + widths.next).toBeCloseTo(originalX + widths.original, 2);
  expect(Number(await positionY.inputValue())).toBeCloseTo(originalY, 2);
  await expect(page.getByRole("button", { name: "Right justification" })).toHaveAttribute("aria-pressed", "true");
});

test("adds an optional leader line to a label", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });

  const scene = canvas.locator("canvas").first();
  const original = await scene.screenshot();
  const leaderLine = page.getByRole("checkbox", { name: "Label leader line" });
  await leaderLine.check();
  const endpointX = page.getByRole("spinbutton", { name: "Leader endpoint X" });
  const endpointY = page.getByRole("spinbutton", { name: "Leader endpoint Y" });
  await expect(endpointX).toBeVisible();
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);

  await endpointX.fill("475");
  await endpointY.fill("250");
  await expect(endpointX).toHaveValue("475");
  await expect(endpointY).toHaveValue("250");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  const handle = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ getAbsolutePosition: () => { x: number; y: number } }> }> } }).Konva;
    return konva.stages[0].find("Circle")[0].getAbsolutePosition();
  });
  const scale = await canvasScale(page);
  await page.mouse.move(bounds!.x + handle.x, bounds!.y + handle.y);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + handle.x + 30, bounds!.y + handle.y + 20);
  await page.mouse.up();
  expect(Number(await endpointX.inputValue())).toBeCloseTo(475 + 30 / scale, 2);
  expect(Number(await endpointY.inputValue())).toBeCloseTo(250 + 20 / scale, 2);

  const withLeaderLine = await scene.screenshot();
  await leaderLine.uncheck();
  await expect(endpointX).toHaveCount(0);
  await expect.poll(async () => Buffer.compare(withLeaderLine, await scene.screenshot())).not.toBe(0);
});

test("right-justified labels rotate around their right edge", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const labelInput = page.getByRole("textbox", { name: "Label text" });
  await labelInput.fill("Right anchor");
  await labelInput.blur();
  await page.getByRole("button", { name: "Right justification" }).click();

  const positionX = Number(await page.getByRole("spinbutton", { name: "Position X" }).inputValue());
  const positionY = Number(await page.getByRole("spinbutton", { name: "Position Y" }).inputValue());
  const textWidth = await page.evaluate(async () => {
    await document.fonts.ready;
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("Canvas text measurement unavailable");
    context.font = '18px "DM Sans"';
    return Math.max(18, context.measureText("Right anchor").width) + 20;
  });
  const rotation = page.getByRole("slider", { name: "Rotation" });
  await rotation.evaluate((element) => {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    valueSetter?.call(element, "90");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await rotation.dispatchEvent("pointerup");
  await expect(rotation).toHaveValue("90");

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: positionX + textWidth, y: positionY } });
  await expect(labelInput).toHaveValue("Right anchor");
});

test("outliner lists objects and selects them", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const addLabel = page.getByRole("button", { name: "Add label" });
  await addLabel.click();
  await canvas.click({ position: { x: 180, y: 140 } });
  const labelInput = page.getByRole("textbox", { name: "Label text" });
  await labelInput.fill("North Shore");
  await labelInput.blur();

  await canvas.click({ position: { x: 420, y: 300 } });
  await labelInput.fill("Old Harbor");
  await labelInput.blur();

  const firstObject = page.getByRole("button", { name: "North Shore, label, Labels" });
  const secondObject = page.getByRole("button", { name: "Old Harbor, label, Labels" });
  await expect(firstObject).toBeVisible();
  await expect(secondObject).toHaveAttribute("aria-pressed", "true");

  await firstObject.click();
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("North Shore");
  await expect(firstObject).toHaveAttribute("aria-pressed", "true");
  await expect(secondObject).toHaveAttribute("aria-pressed", "false");

  await secondObject.click();
  await expect(page.getByRole("textbox", { name: "Label text" })).toHaveValue("Old Harbor");

  const secondObjectLock = page.getByRole("button", { name: "Lock Old Harbor" });
  await secondObjectLock.click();
  await expect(page.getByRole("button", { name: "Unlock Old Harbor" })).toHaveAttribute("aria-pressed", "true");
  await expect(secondObject).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("checkbox", { name: "Lock position" })).toHaveCount(0);
});

test("toggles object visibility from the outliner", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });
  const labelInput = page.getByRole("textbox", { name: "Label text" });
  await labelInput.fill("North Shore");
  await labelInput.blur();
  await canvas.click({ position: { x: 420, y: 300 } });
  await labelInput.fill("Old Harbor");
  await labelInput.blur();

  const worldObjectCount = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ getChildren: () => unknown[] }> }> } }).Konva;
    return konva.stages[0].find("Group")[0].getChildren().length;
  });
  const northShoreVisibility = page.getByRole("button", { name: "Hide North Shore" });
  await expect.poll(worldObjectCount).toBe(2);
  await northShoreVisibility.click();
  await expect(page.getByRole("button", { name: "Show North Shore" })).toBeVisible();
  await expect(page.getByRole("button", { name: "North Shore, label, Labels" })).toHaveClass(/is-hidden/);
  await expect.poll(worldObjectCount).toBe(1);

  await page.getByRole("button", { name: "Show North Shore" }).click();
  await expect.poll(worldObjectCount).toBe(2);
  await expect(page.getByRole("button", { name: "Hide North Shore" })).toHaveAttribute("aria-pressed", "true");
});

test("drops a PNG, embeds it as WebP, renders it, and exposes image properties", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 80, y: 80 } });
  const labelInput = page.getByRole("textbox", { name: "Label text" });
  await labelInput.fill("Anchor");
  await labelInput.blur();
  const beforeDrop = await canvas.screenshot();

  const pngBytes = await page.evaluate(async () => {
    const source = document.createElement("canvas");
    source.width = 48;
    source.height = 32;
    const context = source.getContext("2d");
    if (!context) throw new Error("Canvas context unavailable");
    context.fillStyle = "#e84b2a";
    context.fillRect(0, 0, source.width, source.height);
    const blob = await new Promise<Blob>((resolve, reject) => source.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.evaluate(({ bytes, left, top }) => {
    const host = document.querySelector<HTMLElement>("[data-canvas-host]");
    if (!host) throw new Error("Canvas host not found");
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array(bytes)], "overlay.png", { type: "image/png" }));
    const init = { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: left + 300, clientY: top + 200 };
    host.dispatchEvent(new DragEvent("dragenter", init));
    host.dispatchEvent(new DragEvent("dragover", init));
    host.dispatchEvent(new DragEvent("drop", init));
  }, { bytes: pngBytes, left: bounds!.x, top: bounds!.y });

  await expect(page.getByText("Added 2 images")).toBeVisible();
  const imageRows = page.getByRole("button", { name: /Image [12], image, Images/ });
  await expect(imageRows).toHaveCount(2);
  const imageRow = page.getByRole("button", { name: "Image 1, image, Images" });
  await expect(imageRow).toBeVisible();
  await imageRow.click();
  const imageName = page.getByRole("textbox", { name: "Image name" });
  await expect(imageName).toHaveValue("overlay.png");
  await imageName.fill("World atlas");
  await expect(imageName).toHaveValue("World atlas");
  await expect(page.getByRole("button", { name: "World atlas, image, Images" })).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Image width" })).toHaveValue("48");
  await expect(page.getByRole("spinbutton", { name: "Image height" })).toHaveValue("32");

  await page.getByRole("button", { name: "Anchor, label, Labels" }).click();
  const afterDrop = await canvas.screenshot();
  expect(Buffer.compare(beforeDrop, afterDrop)).not.toBe(0);
});

test("preserves image ratio when scaling either dimension", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 100;
    image.height = 60;
    image.getContext("2d")!.fillRect(0, 0, image.width, image.height);
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 100, clientY: bounds.top + 100 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  const width = page.getByRole("spinbutton", { name: "Image width" });
  const height = page.getByRole("spinbutton", { name: "Image height" });
  const lock = page.getByRole("button", { name: "Preserve image ratio" });
  await expect(lock).toHaveAttribute("aria-pressed", "false");
  await width.fill("200");
  await expect(height).toHaveValue("60");
  await lock.click();
  await expect(lock).toHaveAttribute("aria-pressed", "true");
  await width.fill("100");
  await expect(height).toHaveValue("30");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(width).toHaveValue("200");
  await expect(height).toHaveValue("60");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(width).toHaveValue("100");
  await expect(height).toHaveValue("30");
  await height.fill("60");
  await expect(width).toHaveValue("200");
  const bounds = await width.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 12, bounds!.y + bounds!.height / 2);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 52, bounds!.y + bounds!.height / 2, { steps: 5 });
  await expect(width).toHaveValue("210");
  await expect(height).toHaveValue("63");
  await page.mouse.up();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(width).toHaveValue("200");
  await expect(height).toHaveValue("60");
  await lock.click();
  await height.fill("40");
  await expect(width).toHaveValue("200");
});

test("rotates images around their center and keeps them selectable", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 100;
    image.height = 60;
    const context = image.getContext("2d")!;
    context.fillStyle = "#ff0000";
    context.fillRect(0, 0, image.width, image.height);
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 210, clientY: bounds.top + 160 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  const scene = canvas.locator("canvas").first();
  const pixel = (x: number, y: number) => scene.evaluate((element, point) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(point.x, point.y, 1, 1).data).slice(0, 3), { x, y });
  await expect.poll(async () => isRed(await pixel(260, 190))).toBe(true);
  const rotation = page.getByRole("slider", { name: "Image rotation" });
  for (const value of ["45", "90"]) {
    await rotation.evaluate((element, next) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(element, next);
      element.dispatchEvent(new Event("input", { bubbles: true }));
    }, value);
  }
  await rotation.dispatchEvent("pointerup");
  await expect(rotation).toHaveValue("90");
  await expect.poll(async () => isRed(await pixel(260, 145))).toBe(true);
  await expect.poll(async () => isRed(await pixel(215, 165))).toBe(false);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(rotation).toHaveValue("0");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(rotation).toHaveValue("90");
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 400, y: 300 } });
  await canvas.click({ position: { x: 260, y: 145 } });
  await expect(rotation).toHaveValue("90");
  await expect(page.getByRole("spinbutton", { name: "Image position X" })).toHaveValue("210");
  await expect(page.getByRole("spinbutton", { name: "Image position Y" })).toHaveValue("160");
});

test("lists project images and deletes only unreferenced images", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = 20;
    image.height = 20;
    image.getContext("2d")!.fillRect(0, 0, 20, 20);
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 100, clientY: bounds.top + 100 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await page.getByRole("button", { name: "Open project settings" }).click();
  const settings = page.getByRole("complementary", { name: "Project settings" });
  const image = settings.locator("li").filter({ hasText: "map.png" });
  await expect(image).toContainText(/MB.*Referenced/);
  await expect(image.getByRole("button", { name: "Delete map.png" })).toBeDisabled();
  await page.keyboard.press("Delete");
  await expect(image).toContainText("Not referenced");
  await image.getByRole("button", { name: "Delete map.png" }).click();
  await expect(settings.getByText("No images")).toBeVisible();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(image).toContainText("Not referenced");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(image).toContainText("Referenced");
  await expect(image.getByRole("button", { name: "Delete map.png" })).toBeDisabled();
});

test("replaces an image in place and supports undo and redo", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const images = await page.evaluate(async () => {
    async function png(color: string, width: number, height: number) {
      const source = document.createElement("canvas");
      source.width = width;
      source.height = height;
      const context = source.getContext("2d");
      if (!context) throw new Error("Canvas context unavailable");
      context.fillStyle = color;
      context.fillRect(0, 0, width, height);
      const blob = await new Promise<Blob>((resolve, reject) => source.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    }
    return { original: await png("red", 48, 32), replacement: await png("blue", 16, 20) };
  });
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.evaluate(({ bytes, left, top }) => {
    const host = document.querySelector<HTMLElement>("[data-canvas-host]");
    if (!host) throw new Error("Canvas host not found");
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "original.png", { type: "image/png" }));
    host.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: left + 300, clientY: top + 200 }));
  }, { bytes: images.original, left: bounds!.x, top: bounds!.y });
  await expect(page.getByText("Added 1 image")).toBeVisible();

  await page.getByRole("spinbutton", { name: "Image width" }).fill("80");
  await page.getByRole("spinbutton", { name: "Image height" }).fill("60");
  const rotation = page.getByRole("slider", { name: "Image rotation" });
  await rotation.fill("15");
  await rotation.dispatchEvent("pointerup");
  const scene = canvas.locator("canvas").first();
  const centerPixel = () => scene.evaluate((element) => Array.from((element as HTMLCanvasElement).getContext("2d")!.getImageData(340, 230, 1, 1).data).slice(0, 3));
  await expect.poll(async () => isRed(await centerPixel())).toBe(true);
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Replace image" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles({ name: "replacement.png", mimeType: "image/png", buffer: Buffer.from(images.replacement) });
  await expect(page.getByText("Image replaced")).toBeVisible();
  await expect(page.getByRole("spinbutton", { name: "Image position X" })).toHaveValue("300");
  await expect(page.getByRole("spinbutton", { name: "Image position Y" })).toHaveValue("200");
  await expect(page.getByRole("spinbutton", { name: "Image width" })).toHaveValue("80");
  await expect(page.getByRole("spinbutton", { name: "Image height" })).toHaveValue("60");
  await expect(rotation).toHaveValue("15");
  await expect(page.getByRole("list", { name: "Objects in Images" }).getByRole("listitem")).toHaveCount(1);
  await expect.poll(async () => isBlue(await centerPixel())).toBe(true);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(async () => isRed(await centerPixel())).toBe(true);
  await page.getByRole("button", { name: "Redo" }).click();
  await expect.poll(async () => isBlue(await centerPixel())).toBe(true);

  await page.locator(".object-lock-button").click();
  await page.mouse.move(bounds!.x + 340, bounds!.y + 230);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 380, bounds!.y + 250);
  await page.mouse.up();
  await expect(page.getByRole("spinbutton", { name: "Image position X" })).toHaveValue("300");
  await expect(page.getByRole("spinbutton", { name: "Image position Y" })).toHaveValue("200");
});

test("shows image processing until imports and replacements finish or fail", async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.createImageBitmap.bind(window);
    const gates: { release: () => void; fail: () => void }[] = [];
    Object.assign(window, { imageDecodeGates: gates });
    window.createImageBitmap = ((...args: Parameters<typeof createImageBitmap>) => new Promise<ImageBitmap>((resolve, reject) => {
      gates.push({ release: () => { void original(...args).then(resolve, reject); }, fail: () => reject(new Error("Decode failed")) });
    })) as typeof createImageBitmap;
  });
  await page.goto("/");
  const pngBytes = await page.evaluate(async () => {
    const canvas = document.createElement("canvas");
    canvas.width = 16;
    canvas.height = 16;
    const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  const canvas = page.locator("[data-canvas-host]");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.evaluate(({ bytes, left, top }) => {
    const host = document.querySelector<HTMLElement>("[data-canvas-host]");
    if (!host) throw new Error("Canvas host not found");
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "first.png", { type: "image/png" }));
    transfer.items.add(new File([new Uint8Array(bytes)], "second.png", { type: "image/png" }));
    host.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: left + 100, clientY: top + 100 }));
  }, { bytes: pngBytes, left: bounds!.x, top: bounds!.y });
  const status = page.locator(".statusbar").getByRole("status");
  const gateCount = () => page.evaluate(() => (window as unknown as { imageDecodeGates: unknown[] }).imageDecodeGates.length);
  const release = (index: number, fail = false) => page.evaluate(({ index, fail }) => {
    const gate = (window as unknown as { imageDecodeGates: { release: () => void; fail: () => void }[] }).imageDecodeGates[index];
    if (fail) gate.fail(); else gate.release();
  }, { index, fail });
  const progress = page.getByRole("progressbar", { name: "Processing images" });
  await expect.poll(gateCount).toBe(1);
  await expect(status).toHaveText("Processing images...");
  await expect(progress).toBeVisible();
  await expect(progress).not.toHaveAttribute("aria-valuenow");
  const indicator = progress.locator(".image-progress-indicator");
  const transform = () => indicator.evaluate((element) => getComputedStyle(element).transform);
  const initialTransform = await transform();
  await expect.poll(transform).not.toBe(initialTransform);
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reducedMotionTransform = await transform();
  await expect.poll(transform).not.toBe(reducedMotionTransform);
  const progressBounds = await progress.boundingBox();
  const viewport = page.viewportSize();
  expect(progressBounds).not.toBeNull();
  expect(viewport).not.toBeNull();
  expect(progressBounds!.x + progressBounds!.width / 2).toBeCloseTo(viewport!.width / 2, 0);
  await release(0);
  await expect.poll(gateCount).toBe(2);
  await expect(status).toHaveText("Processing images...");
  await page.getByLabel("Choose replacement image").setInputFiles({ name: "replacement.png", mimeType: "image/png", buffer: Buffer.from(pngBytes) });
  await expect.poll(gateCount).toBe(3);
  await release(1);
  await expectObjectCount(page, 2);
  await expect(status).toHaveText("Processing images...");
  await expect(progress).toBeVisible();
  await release(2);
  await expect(status).toHaveText("Image replaced");
  await expect(progress).toHaveCount(0);

  await page.getByLabel("Choose replacement image").setInputFiles({ name: "broken.png", mimeType: "image/png", buffer: Buffer.from(pngBytes) });
  await expect.poll(gateCount).toBe(4);
  await expect(status).toHaveText("Processing images...");
  await expect(progress).toBeVisible();
  await release(3, true);
  await expect(status).toHaveText("Decode failed");
  await expect(progress).toHaveCount(0);
});

test("object outliner scrolls with a thin scrollbar when full", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  for (let index = 0; index < 12; index += 1) {
    await canvas.click({ position: { x: 300, y: 200 } });
  }

  const objectList = page.locator(".object-groups");
  await expectObjectCount(page, 12);
  const scrollbar = await objectList.evaluate((element) => ({
    overflows: element.scrollHeight > element.clientHeight,
    color: getComputedStyle(element).scrollbarColor,
  }));
  expect(scrollbar.overflows).toBe(true);
  expect(scrollbar.color).toContain("83, 102, 91");
});

test("pans the canvas without changing project coordinates", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });

  await page.getByRole("button", { name: "Pan", exact: true }).click();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 600, bounds!.y + 300);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 680, bounds!.y + 350);
  await page.mouse.up();

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 260, y: 190 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("140");

  await page.mouse.move(bounds!.x + 265, bounds!.y + 195);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 295, bounds!.y + 210);
  await page.mouse.up();
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("210");
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("155");
});

test("right-button drag pans while Add Label remains active", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const addLabel = page.getByRole("button", { name: "Add label" });
  await addLabel.click();
  await canvas.click({ position: { x: 180, y: 140 } });

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 185, bounds!.y + 145);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(bounds!.x + 255, bounds!.y + 190);
  await page.mouse.up({ button: "right" });

  await expect(addLabel).toHaveAttribute("aria-pressed", "true");
  await expectObjectCount(page, 1);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 250, y: 185 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("140");
});

test("keeps label selection close to the background", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });
  await page.getByRole("combobox", { name: "Label background" }).selectOption({ label: "Papyrus scroll" });
  await page.getByRole("textbox", { name: "Label text" }).fill("Town\nHarbor");
  await page.getByRole("textbox", { name: "Label text" }).blur();

  const spacing = () => page.evaluate(() => {
    type Rectangle = {
      x: () => number;
      y: () => number;
      width: () => number;
      height: () => number;
      stroke: () => string;
      fillPatternImage: () => HTMLImageElement | undefined;
      getAbsoluteScale: () => { x: number };
      getParent: () => { find: (selector: string) => Rectangle[] };
    };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Rectangle[] }> } }).Konva;
    const outline = konva.stages[0].find("Rect").find((shape) => shape.stroke() === "#789b50");
    const background = outline?.getParent().find("Rect").find((shape) => shape.fillPatternImage());
    const edges = outline?.getParent().find("Rect").filter((shape) => shape.stroke() === "#9e784b");
    if (!outline || !background || !edges || edges.length !== 2) return null;
    const scale = outline.getAbsoluteScale().x;
    const left = Math.min(...edges.map((edge) => edge.x()));
    const right = Math.max(...edges.map((edge) => edge.x() + edge.width()));
    const margins = [
      (left - outline.x()) * scale,
      (background.y() - outline.y()) * scale,
      (outline.x() + outline.width() - right) * scale,
      (outline.y() + outline.height() - background.y() - background.height()) * scale,
    ].map((value) => Number(value.toFixed(5)));
    return { scale, margins };
  });

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  for (const delta of [0, -700]) {
    if (delta) {
      await page.mouse.move(bounds!.x + 180, bounds!.y + 140);
      await page.mouse.wheel(0, delta);
      await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
    }
    for (const alignment of ["Left", "Center", "Right"]) {
      await page.getByRole("button", { name: `${alignment} justification` }).click();
      await expect.poll(async () => (await spacing())?.margins).toEqual([2, 2, 2, 2]);
    }
  }
});

test("scales selection outlines with the interface while keeping them consistent across zoom levels", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });
  await page.getByRole("spinbutton", { name: "Label world size" }).fill("100");
  await page.getByRole("spinbutton", { name: "Label world size" }).press("Enter");

  const pngBytes = await page.evaluate(async () => {
    const source = document.createElement("canvas");
    source.width = 48;
    source.height = 32;
    const blob = await new Promise<Blob>((resolve, reject) => source.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "map.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 200 }));
  }, pngBytes);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 180 }, { x: 250, y: 180 }, { x: 250, y: 230 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 230 } });
  await page.getByRole("button", { name: "Draw road" }).click();
  await canvas.click({ position: { x: 200, y: 260 } });
  await canvas.dblclick({ position: { x: 280, y: 260 } });

  const outline = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      stroke: () => string;
      strokeWidth: () => number;
      dash: () => number[];
      cornerRadius?: () => number;
      getAbsoluteScale: () => { x: number };
    }> }> } }).Konva;
    const rect = konva.stages[0].find("Rect, Line").find((shape) => shape.stroke() === "#789b50");
    if (!rect) return null;
    const scale = rect.getAbsoluteScale().x;
    return {
      scale,
      strokeWidth: rect.strokeWidth() * scale,
      dash: rect.dash().map((length) => length * scale),
      cornerRadius: (rect.cornerRadius?.() ?? 0) * scale,
    };
  });

  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  const circleOutline = () => page.evaluate(() => {
    type Circle = { strokeWidth: () => number; dash: () => number[]; radius: () => number; getAbsoluteScale: () => { x: number } };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Circle[] }> } }).Konva;
    const circle = konva.stages[0].find(".label-world-size-indicator")[0];
    if (!circle) return null;
    const scale = circle.getAbsoluteScale().x;
    return { strokeWidth: Number((circle.strokeWidth() * scale).toFixed(5)), dash: circle.dash().map((length) => Number((length * scale).toFixed(5))), radius: circle.radius() };
  });
  for (const fontSize of [24, 32, 16]) {
    await page.evaluate((size) => { document.documentElement.style.fontSize = `${size}px`; }, fontSize);
    const factor = fontSize / 16;
    for (const [name, cornerRadius] of [["New label, label, Labels", 2], ["Image 1, image, Images", 0], ["Area 1, area, Labels", 0], ["Path 1, path, Labels", 0]] as const) {
      await page.getByRole("button", { name }).click();
      await expect.poll(async () => {
        const result = await outline();
        return result && {
          strokeWidth: Number(result.strokeWidth.toFixed(5)),
          dash: result.dash.map((length) => Number(length.toFixed(5))),
          cornerRadius: Number(result.cornerRadius.toFixed(5)),
        };
      }).toEqual({ strokeWidth: factor, dash: [4 * factor, 3 * factor], cornerRadius: cornerRadius * factor });
      if (cornerRadius) await expect.poll(circleOutline).toEqual({ strokeWidth: factor, dash: [4 * factor, 3 * factor], radius: 50 });
    }
  }
  await page.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  for (const delta of [0, -700, 1400]) {
    if (delta !== 0) {
      await page.mouse.move(bounds!.x + 300, bounds!.y + 200);
      await page.mouse.wheel(0, delta);
      if (delta < 0) await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
      else await expect.poll(() => canvasScale(page)).toBeLessThan(1);
    }
    for (const [name, cornerRadius] of [["New label, label, Labels", 2], ["Image 1, image, Images", 0]] as const) {
      await page.getByRole("button", { name }).click();
      await expect.poll(async () => {
        const result = await outline();
        return result && {
          strokeWidth: Number(result.strokeWidth.toFixed(5)),
          dash: result.dash.map((length) => Number(length.toFixed(5))),
          cornerRadius: Number(result.cornerRadius.toFixed(5)),
        };
      }).toEqual({ strokeWidth: 1.5, dash: [6, 4.5], cornerRadius: cornerRadius * 1.5 });
      if (cornerRadius) await expect.poll(circleOutline).toEqual({ strokeWidth: 1.5, dash: [6, 4.5], radius: 50 });
    }
  }
});

test("clips oversized image selection outlines to the canvas while zooming", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const pngBytes = await page.evaluate(async () => {
    const source = document.createElement("canvas");
    source.width = source.height = 16;
    const blob = await new Promise<Blob>((resolve, reject) => source.toBlob((result) => result ? resolve(result) : reject(new Error("PNG encoding failed")), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "large.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 100, clientY: bounds.top + 100 }));
  }, pngBytes);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  const ratio = page.getByRole("button", { name: "Preserve image ratio" });
  if (await ratio.getAttribute("aria-pressed") === "true") await ratio.click();
  await page.getByRole("spinbutton", { name: "Image position X" }).fill("0");
  await page.getByRole("spinbutton", { name: "Image position Y" }).fill("100");
  await page.getByRole("spinbutton", { name: "Image width" }).fill("1000000");
  await page.getByRole("spinbutton", { name: "Image height" }).fill("100");

  const outlines = () => page.evaluate(() => {
    const stage = (window as unknown as { Konva: { stages: Array<{
      width: () => number;
      height: () => number;
      find: (selector: string) => Array<{ stroke: () => string; points: () => number[]; getAbsoluteTransform: () => { point: (point: { x: number; y: number }) => { x: number; y: number } } }>;
    }> } }).Konva.stages[0];
    return stage.find("Line").filter((line) => line.stroke() === "#789b50").map((line) => {
      const points = line.points();
      const transform = line.getAbsoluteTransform();
      return Array.from({ length: points.length / 2 }, (_, index) => transform.point({ x: points[index * 2], y: points[index * 2 + 1] }));
    }).flat().every((point) => point.x >= -2.01 && point.x <= stage.width() + 2.01 && point.y >= -2.01 && point.y <= stage.height() + 2.01) && stage.find("Line").some((line) => line.stroke() === "#789b50");
  });
  await expect.poll(outlines).toBe(true);
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 300, bounds!.y + 100);
  await page.mouse.wheel(0, -1700);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(5);
  await expect.poll(outlines).toBe(true);
});

test("culls off-screen objects and restores them on focus", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 180 }, { x: 250, y: 180 }, { x: 250, y: 230 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 230 } });
  await page.getByRole("button", { name: "Draw road" }).click();
  await canvas.click({ position: { x: 200, y: 260 } });
  await canvas.dblclick({ position: { x: 280, y: 260 } });
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = image.height = 20;
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "viewport.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 260 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 300, y: 200 } });
  const labelRow = page.getByRole("button", { name: "New label, label, Labels" });
  const indicators = page.locator(".object-culling-indicator");
  await expect(indicators).toHaveCount(0);
  await page.getByRole("button", { name: "Pan", exact: true }).click();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  async function panAcross(direction: "left" | "right") {
    for (let index = 0; index < 5; index += 1) {
      await page.mouse.move(bounds!.x + (direction === "right" ? 80 : bounds!.width - 80), bounds!.y + 100);
      await page.mouse.down();
      await page.mouse.move(bounds!.x + (direction === "right" ? bounds!.width - 80 : 80), bounds!.y + 100);
      await page.mouse.up();
    }
  }
  await panAcross("right");
  await expect(indicators).toHaveCount(4);
  await expect(labelRow).toHaveAttribute("aria-description", "Culled at current view");
  await expect(labelRow.locator(".lucide-ghost")).toHaveCount(1);
  await panAcross("left");
  await expect(indicators).toHaveCount(0);
  await panAcross("right");
  await expect(indicators).toHaveCount(4);
  const pathRow = page.getByRole("button", { name: "Path 1, path, Labels" });
  await expect(pathRow).toHaveAttribute("aria-description", "Culled at current view");
  await pathRow.dblclick();
  await expect(pathRow).not.toHaveAttribute("aria-description");
  await labelRow.dblclick();
  await expect(labelRow).not.toHaveAttribute("aria-description");
  await expect(labelRow.locator(".lucide-ghost")).toHaveCount(0);
});

test("shows the selected label's world size at its anchor only in the editor", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 300, y: 200 } });
  const indicator = () => page.evaluate(() => {
    type Circle = { x: () => number; y: () => number; radius: () => number; listening: () => boolean; visible: () => boolean; getAbsoluteScale: () => { x: number } };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Circle[] }> } }).Konva;
    const circle = konva.stages[0].find(".label-world-size-indicator")[0];
    return circle ? { x: circle.x(), y: circle.y(), radius: circle.radius(), listening: circle.listening(), visible: circle.visible(), scale: circle.getAbsoluteScale().x } : null;
  });
  const anchor = {
    x: Number(await page.getByRole("spinbutton", { name: "Position X", exact: true }).inputValue()),
    y: Number(await page.getByRole("spinbutton", { name: "Position Y", exact: true }).inputValue()),
  };
  await expect.poll(indicator).toMatchObject({ ...anchor, radius: 9, listening: false });
  const worldSize = page.getByRole("spinbutton", { name: "Label world size" });
  await worldSize.fill("100");
  await worldSize.press("Enter");
  await expect.poll(indicator).toMatchObject({ ...anchor, radius: 50, visible: true });
  await page.evaluate(() => {
    type Stage = { find: (selector: string) => Array<{ visible: () => boolean }>; toCanvas: (options: { pixelRatio: number }) => HTMLCanvasElement };
    const stage = (window as unknown as { Konva: { stages: Stage[] } }).Konva.stages[0];
    const toCanvas = stage.toCanvas.bind(stage);
    stage.toCanvas = (options) => {
      Object.assign(window, { indicatorVisibleInCopy: stage.find(".label-world-size-indicator")[0].visible() });
      return toCanvas(options);
    };
    Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: async (items: ClipboardItem[]) => { await items[0].getType("image/png"); } });
  });
  await page.getByRole("button", { name: "Copy canvas to clipboard" }).click();
  await expect(page.getByRole("status")).toHaveText("Canvas copied to clipboard");
  expect(await page.evaluate(() => (window as unknown as { indicatorVisibleInCopy: boolean }).indicatorVisibleInCopy)).toBe(false);
  await expect.poll(indicator).toMatchObject({ ...anchor, radius: 50, visible: true });
  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds!.x + 300, bounds!.y + 200);
  await page.mouse.wheel(0, -250);
  await expect.poll(async () => (await indicator())!.scale).toBeGreaterThan(1);
  expect((await indicator())!.radius).toBe(50);

  await page.getByRole("combobox", { name: "Label icon" }).selectOption("builtin:poi");
  await page.getByRole("checkbox", { name: "Label leader line" }).check();
  const endpoint = {
    x: Number(await page.getByRole("spinbutton", { name: "Leader endpoint X" }).inputValue()),
    y: Number(await page.getByRole("spinbutton", { name: "Leader endpoint Y" }).inputValue()),
  };
  await expect.poll(indicator).toMatchObject({ ...endpoint, radius: 50 });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 100, y: 100 } });
  await expect.poll(indicator).toBeNull();
  await page.getByRole("button", { name: "New label, label, Labels" }).click();
  await expect.poll(indicator).not.toBeNull();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("button", { name: "Add label" })).toBeHidden();
  await expect.poll(indicator).toBeNull();
});

test("culls small areas, images and labels while keeping focus and editing usable", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 250, y: 200 }, { x: 265, y: 200 }, { x: 265, y: 215 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 250, y: 215 } });
  await page.getByRole("spinbutton", { name: "Region smoothness value" }).fill("0");
  await page.getByRole("spinbutton", { name: "Region smoothness value" }).press("Enter");
  const png = await page.evaluate(async () => {
    const image = document.createElement("canvas");
    image.width = image.height = 12;
    const blob = await new Promise<Blob>((resolve) => image.toBlob((result) => resolve(result!), "image/png"));
    return Array.from(new Uint8Array(await blob.arrayBuffer()));
  });
  await canvas.evaluate((element, bytes) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(bytes)], "small.png", { type: "image/png" }));
    const bounds = element.getBoundingClientRect();
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer, clientX: bounds.left + 300, clientY: bounds.top + 200 }));
  }, png);
  await expect(page.getByText("Added 1 image")).toBeVisible();
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 200, y: 200 } });
  const worldSize = page.getByRole("spinbutton", { name: "Label world size" });
  await worldSize.fill("10");
  await worldSize.press("Enter");
  await expect(worldSize).toHaveValue("10");
  const visibility = () => page.evaluate(() => {
    type Node = { id: () => string; closed: () => boolean; isVisible: () => boolean };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Node[] }> } }).Konva;
    const stage = konva.stages[0];
    return {
      label: stage.find("Rect").find((node) => node.id().startsWith("label-hit-"))?.isVisible(),
      area: stage.find("Line").find((node) => node.closed())?.isVisible(),
      image: stage.find("Image")[0]?.isVisible(),
    };
  });
  await expect.poll(visibility).toEqual({ label: true, area: true, image: true });
  const culledIndicators = page.locator(".object-culling-indicator");
  const labelRow = page.getByRole("button", { name: "New label, label, Labels" });
  await expect(culledIndicators).toHaveCount(0);
  await page.evaluate(() => { document.documentElement.style.fontSize = "32px"; });
  await expect.poll(visibility).toEqual({ label: false, area: false, image: false });
  await expect(culledIndicators).toHaveCount(3);
  await expect(labelRow).toHaveAttribute("aria-description", "Culled at current view");
  await page.evaluate(() => { document.documentElement.style.fontSize = "16px"; });
  await expect.poll(visibility).toEqual({ label: true, area: true, image: true });
  await expect(culledIndicators).toHaveCount(0);
  const bounds = await canvas.boundingBox();
  await page.mouse.move(bounds!.x + 200, bounds!.y + 200);
  await page.mouse.wheel(0, 700);
  await expect.poll(() => canvasScale(page)).toBeCloseTo(Math.exp(-0.7), 3);
  await expect.poll(visibility).toEqual({ label: false, area: false, image: false });
  await expect(culledIndicators).toHaveCount(3);
  await page.getByRole("button", { name: "Hide New label" }).click();
  await expect(culledIndicators).toHaveCount(2);
  await expect(labelRow).not.toHaveAttribute("aria-description");
  await page.getByRole("button", { name: "Show New label" }).click();
  await expect(culledIndicators).toHaveCount(3);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 200, y: 200 } });
  await expect(page.getByText("Nothing selected")).toBeVisible();
  await page.evaluate(() => { document.documentElement.style.fontSize = "24px"; });
  await expect.poll(visibility).toEqual({ label: false, area: false, image: false });
  await labelRow.dblclick();
  await expect.poll(() => canvasScale(page)).toBeGreaterThanOrEqual(1.2);
  await expect.poll(async () => (await visibility()).label).toBe(true);
  await expect(labelRow).not.toHaveAttribute("aria-description");
  await expect(worldSize).toHaveValue("10");
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(worldSize).toHaveValue("18");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(worldSize).toHaveValue("10");
  await page.getByRole("button", { name: "Redo" }).click();
  await page.getByRole("button", { name: "Redo" }).click();
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const download = await downloadPromise;
  await page.getByLabel("Open project file").setInputFiles({ name: "culling.maproj", mimeType: "application/zip", buffer: readFileSync((await download.path())!) });
  await page.getByRole("button", { name: "New label, label, Labels" }).click();
  await expect(worldSize).toHaveValue("10");
});

test("keeps existing labels screen sized and selectable while zooming", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.getByRole("spinbutton", { name: "Label letter spacing" }).fill("3");
  const dimensions = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      id: () => string; stroke: () => string; width: () => number; height: () => number; getAbsoluteScale: () => { x: number };
    }> }> } }).Konva;
    const rectangles = konva.stages[0].find("Rect");
    const hit = rectangles.find((rectangle) => rectangle.id().startsWith("label-hit-"))!;
    const outline = rectangles.find((rectangle) => rectangle.stroke() === "#789b50")!;
    return [hit.width(), hit.height(), outline.width(), outline.height()].map((value) => value * hit.getAbsoluteScale().x);
  });
  const original = await dimensions();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.getByRole("button", { name: "Select", exact: true }).click();
  for (const delta of [-700, 1400]) {
    const previousScale = await canvasScale(page);
    await page.mouse.move(bounds!.x + 220, bounds!.y + 170);
    await page.mouse.wheel(0, delta);
    await expect.poll(() => canvasScale(page)).not.toBe(previousScale);
    const current = await dimensions();
    current.forEach((value, index) => expect(value).toBeCloseTo(original[index], 3));
    await canvas.click({ position: { x: 400, y: 300 } });
    await expect(page.getByText("Nothing selected")).toBeVisible();
    await canvas.click({ position: { x: 230, y: 175 } });
    await expect(page.getByRole("spinbutton", { name: "Font size", exact: true })).toHaveValue("18");
  }
});

test("edits and drags rotated screen-space labels with leader lines while zoomed", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  await page.getByRole("button", { name: "Right justification" }).click();
  const rotation = page.getByRole("slider", { name: "Rotation" });
  await rotation.evaluate((element) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(element, "90");
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await rotation.dispatchEvent("pointerup");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 220, bounds!.y + 170);
  await page.mouse.wheel(0, -700);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
  const scale = await canvasScale(page);
  await page.getByRole("checkbox", { name: "Label leader line" }).check();
  expect(Number(await page.getByRole("spinbutton", { name: "Leader endpoint X" }).inputValue())).toBeCloseTo(220 + 80 / scale, 2);
  expect(Number(await page.getByRole("spinbutton", { name: "Leader endpoint Y" }).inputValue())).toBeCloseTo(170 + 50 / scale, 2);

  const geometry = () => page.evaluate(() => {
    type Point = { x: number; y: number };
    type Node = {
      id: () => string; stroke: () => string; text: () => string; points: () => number[];
      width: () => number; height: () => number; getAbsolutePosition: () => Point;
      getAbsoluteTransform: () => { point: (point: Point) => Point };
    };
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Node[] }> } }).Konva;
    const stage = konva.stages[0];
    const group = stage.find("Group").find((node) => node.id().startsWith("label-"))!;
    const text = stage.find("Text").find((node) => node.text().includes("label"))!;
    const line = stage.find("Line").find((node) => node.stroke() === "#45584b")!;
    const points = line.points();
    return {
      anchor: group.getAbsolutePosition(),
      center: text.getAbsoluteTransform().point({ x: text.width() / 2, y: text.height() / 2 }),
      lineStart: line.getAbsoluteTransform().point({ x: points[0], y: points[1] }),
    };
  });
  const before = await geometry();
  expect(before.lineStart.x).toBeCloseTo(before.center.x, 1);
  expect(before.lineStart.y).toBeCloseTo(before.center.y, 1);
  const text = page.getByRole("textbox", { name: "Label text" });
  await text.fill("A longer label");
  await text.blur();
  const after = await geometry();
  expect(after.anchor.x).toBeCloseTo(before.anchor.x, 3);
  expect(after.anchor.y).toBeCloseTo(before.anchor.y, 3);
  expect(after.lineStart.x).toBeCloseTo(after.center.x, 1);
  expect(after.lineStart.y).toBeCloseTo(after.center.y, 1);

  const positionX = page.getByRole("spinbutton", { name: "Position X" });
  const positionY = page.getByRole("spinbutton", { name: "Position Y" });
  const originalX = Number(await positionX.inputValue());
  const originalY = Number(await positionY.inputValue());
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.move(bounds!.x + after.center.x, bounds!.y + after.center.y);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + after.center.x + 20, bounds!.y + after.center.y + 10);
  await page.mouse.up();
  expect(Number(await positionX.inputValue())).toBeCloseTo(originalX + 20 / scale, 2);
  expect(Number(await positionY.inputValue())).toBeCloseTo(originalY + 10 / scale, 2);
});

test("keeps very small label sizes screen relative when zoomed in", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label", exact: true }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const fontSize = page.getByRole("spinbutton", { name: "Font size", exact: true });
  await fontSize.fill("0.001");
  await fontSize.press("Enter");
  await expect(fontSize).toHaveValue("0.001");
  await page.getByRole("spinbutton", { name: "Label letter spacing" }).fill("2");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.mouse.move(bounds!.x + 220, bounds!.y + 170);
  await page.mouse.wheel(0, -9800);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(17000);
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      text: () => string; letterSpacing: () => number; getAbsoluteScale: () => { x: number };
    }> }> } }).Konva;
    const label = konva.stages[0].find("Text").find((text) => text.text() === "New label")!;
    return label.letterSpacing() * label.getAbsoluteScale().x;
  })).toBeCloseTo(2 * 0.001 / 18, 6);
  const labelBounds = await page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
      id: () => string; stroke: () => string; width: () => number; height: () => number; getAbsoluteScale: () => { x: number };
    }> }> } }).Konva;
    const rectangles = konva.stages[0].find("Rect");
    const hit = rectangles.find((rectangle) => rectangle.id().startsWith("label-hit-"))!;
    const outline = rectangles.find((rectangle) => rectangle.stroke() === "#789b50")!;
    const scale = hit.getAbsoluteScale().x;
    return { hitWidth: hit.width() * scale, hitHeight: hit.height() * scale, outlineWidth: outline.width() * scale, outlineHeight: outline.height() * scale };
  });
  expect(labelBounds.hitWidth).toBeLessThan(1);
  expect(labelBounds.hitHeight).toBeLessThan(1);
  expect(labelBounds.outlineWidth).toBeLessThan(5);
  expect(labelBounds.outlineHeight).toBeLessThan(5);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 400, y: 300 } });
  await expect(page.getByText("Nothing selected")).toBeVisible();
  await canvas.click({ position: { x: 220, y: 170 } });
  await expect(fontSize).toHaveValue("0.001");
  await page.getByRole("combobox", { name: "Label background" }).selectOption({ label: "Papyrus scroll" });
  for (const alignment of ["Left", "Center", "Right"]) {
    await page.getByRole("button", { name: `${alignment} justification` }).click();
    await canvas.click({ position: { x: 400, y: 300 } });
    await expect(page.getByText("Nothing selected")).toBeVisible();
    await canvas.click({ position: { x: 220, y: 170 } });
    await expect(fontSize).toHaveValue("0.001");
  }
});

test("creates labels at a consistent screen size across zoom levels", async ({ page }) => {
  for (const delta of [-250, 250]) {
    await page.goto("/");
    await page.getByRole("button", { name: "Open label archetypes" }).click();
    await page.getByRole("spinbutton", { name: "Default label font size" }).fill("24");
    await page.getByRole("spinbutton", { name: "Default label letter spacing" }).fill("3");
    await page.getByRole("button", { name: "Close label archetypes" }).first().click();
    const canvas = page.locator("[data-canvas-host]");
    const bounds = await canvas.boundingBox();
    expect(bounds).not.toBeNull();
    await page.mouse.move(bounds!.x + 220, bounds!.y + 170);
    await page.mouse.wheel(0, delta);
    await expect.poll(() => canvasScale(page)).not.toBe(1);
    await page.getByRole("button", { name: "Add label", exact: true }).click();
    await canvas.click({ position: { x: 220, y: 170 } });
    const fontSize = page.getByRole("spinbutton", { name: "Font size", exact: true });
    await expect(fontSize).toHaveValue("24");
    await expect(page.getByRole("spinbutton", { name: "Label letter spacing" })).toHaveValue("3");
    await expect.poll(() => page.evaluate(() => {
      const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{
        text: () => string; letterSpacing: () => number; getAbsoluteScale: () => { x: number };
      }> }> } }).Konva;
      const label = konva.stages[0].find("Text").find((text) => text.text() === "New label")!;
      return label.letterSpacing() * label.getAbsoluteScale().x;
    })).toBeCloseTo(4, 3);
    await expect(page.getByRole("button", { name: "Reset font size override" })).toBeDisabled();
  }
});

test("zooms around the mouse wheel position", async ({ page }) => {
  const passiveWheelErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && message.text().includes("passive event listener")) {
      passiveWheelErrors.push(message.text());
    }
  });
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();

  await page.mouse.move(bounds!.x + 300, bounds!.y + 200);
  await page.mouse.wheel(0, -250);
  expect(passiveWheelErrors).toEqual([]);
  await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
  const scale = await canvasScale(page);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 300 + (180 - 300) * scale, y: 200 + (140 - 200) * scale } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("140");
});

test("keeps wheel zoom and its anchor while continuing to pan", async ({ page }) => {
  for (const button of ["left", "right"] as const) {
    await page.goto("/");
    const canvas = page.locator("[data-canvas-host]");
    await page.getByRole("button", { name: "Add label" }).click();
    await canvas.click({ position: { x: 180, y: 140 } });
    if (button === "left") await page.getByRole("button", { name: "Pan", exact: true }).click();
    const bounds = await canvas.boundingBox();
    expect(bounds).not.toBeNull();

    await page.mouse.move(bounds!.x + 300, bounds!.y + 200);
    await page.mouse.down({ button });
    await page.mouse.move(bounds!.x + 340, bounds!.y + 220);
    await page.mouse.wheel(0, -250);
    await expect.poll(() => canvasScale(page)).toBeGreaterThan(1);
    const scale = await canvasScale(page);
    await page.mouse.move(bounds!.x + 380, bounds!.y + 250);
    await page.mouse.up({ button });
    expect(await canvasScale(page)).toBeCloseTo(scale);

    await page.getByRole("button", { name: "Select", exact: true }).click();
    await canvas.click({ position: { x: 380 + (220 - 340) * scale, y: 250 + (160 - 220) * scale } });
    await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
    await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("140");
  }
});

test("pinch zooms around the touch midpoint", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 180, y: 140 } });
  await page.getByRole("button", { name: "Select", exact: true }).click();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();

  await page.evaluate(({ left, top }) => {
    const host = document.querySelector<HTMLElement>("[data-canvas-host]");
    if (!host) throw new Error("Canvas host not found");
    host.setPointerCapture = () => {};
    host.hasPointerCapture = () => false;
    host.releasePointerCapture = () => {};
    const sendPointer = (type: string, pointerId: number, x: number, y: number, buttons: number) => {
      host.dispatchEvent(new PointerEvent(type, {
        bubbles: true,
        cancelable: true,
        pointerId,
        pointerType: "touch",
        isPrimary: pointerId === 1,
        clientX: left + x,
        clientY: top + y,
        button: 0,
        buttons,
      }));
    };
    sendPointer("pointerdown", 1, 50, 100, 1);
    sendPointer("pointerdown", 2, 150, 100, 1);
    sendPointer("pointermove", 2, 250, 100, 1);
    sendPointer("pointerup", 2, 250, 100, 0);
    sendPointer("pointerup", 1, 50, 100, 0);
  }, { left: bounds!.x, top: bounds!.y });

  await expect.poll(() => canvasScale(page)).toBe(2);
  await canvas.click({ position: { x: 310, y: 180 } });
  await expect(page.getByRole("spinbutton", { name: "Position X" })).toHaveValue("180");
  await expect(page.getByRole("spinbutton", { name: "Position Y" })).toHaveValue("140");
});

test("labels regions and reports their calibrated area", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  const smoothness = page.getByRole("spinbutton", { name: "Region smoothness value" });
  await smoothness.fill("0");
  await smoothness.press("Enter");
  await expect(page.getByLabel("Region area")).toHaveText("16,800 canvas units²");
  const label = page.getByRole("textbox", { name: "Region label", exact: true });
  await label.fill("Meadow");
  await expect(page.getByRole("button", { name: "Meadow, area, Labels" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ id: () => string; text: () => string; x: () => number; y: () => number }> }> } }).Konva;
    const text = konva.stages[0].find("Text").find((node) => node.id().startsWith("area-label-"));
    return text ? { text: text.text(), x: text.x(), y: text.y() } : null;
  })).toEqual({ text: "Meadow", x: 70, y: 60 });
  await label.blur();
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(label).toHaveValue("");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(label).toHaveValue("Meadow");
  await page.locator(".top-actions").getByRole("button", { name: /^(Open|Close) project settings$/ }).click();
  const scale = page.getByRole("spinbutton", { name: "Meters per canvas unit" });
  await scale.fill("2");
  await scale.press("Enter");
  await expect(page.getByLabel("Region area")).toHaveText("67,200 m²");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const projectPath = await (await downloadPromise).path();
  expect(projectPath).not.toBeNull();
  await page.getByLabel("Open project file").setInputFiles({ name: "area.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await expect(page.getByRole("status")).toContainText("Loaded area.maproj");
  await expect.poll(() => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ id: () => string; text: () => string }> }> } }).Konva;
    return konva.stages[0].find("Text").find((node) => node.id().startsWith("area-label-"))?.text();
  })).toBe("Meadow");
});

test("formats area labels and preserves styles in saved projects", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Draw region" }).click();
  for (const point of [{ x: 200, y: 160 }, { x: 340, y: 160 }, { x: 340, y: 280 }]) await canvas.click({ position: point });
  await canvas.dblclick({ position: { x: 200, y: 280 } });
  await page.getByRole("textbox", { name: "Region label", exact: true }).fill("North\nMeadow");
  await page.getByRole("combobox", { name: "Region label font", exact: true }).selectOption("DM Mono");
  const size = page.getByRole("spinbutton", { name: "Region label font size" });
  await size.fill("32");
  await size.press("Enter");
  await page.getByRole("spinbutton", { name: "Region label letter spacing" }).fill("3");
  await page.getByLabel("Region label color", { exact: true }).fill("#123456");
  await page.getByRole("checkbox", { name: "Region label glow" }).check();
  await page.getByLabel("Region label glow color", { exact: true }).fill("#ff0000");
  await page.getByRole("combobox", { name: "Region label background" }).selectOption("builtin:paper");
  await page.getByRole("group", { name: "Region label justification" }).getByRole("button", { name: "Right justification" }).click();
  const labelStyle = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ find: (selector: string) => Array<{ id: () => string; text: () => string; fontFamily: () => string; fontSize: () => number; letterSpacing: () => number; fill: () => string; align: () => string; shadowEnabled: () => boolean; shadowColor: () => string }> }> } }).Konva;
    const node = konva.stages[0].find("Text").find((item) => item.id().startsWith("area-label-"));
    return node && { text: node.text(), font: node.fontFamily(), size: node.fontSize(), spacing: node.letterSpacing(), color: node.fill(), align: node.align(), glow: node.shadowEnabled(), glowColor: node.shadowColor() };
  });
  const expected = { text: "North\nMeadow", font: "DM Mono", size: 32, spacing: 16 / 3, color: "#123456", align: "right", glow: true, glowColor: "#ff0000" };
  await expect.poll(labelStyle).toEqual(expected);
  await page.getByRole("button", { name: "Reset color override" }).click();
  await expect(page.getByLabel("Region label color", { exact: true })).toHaveValue("#e8eee8");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect.poll(labelStyle).toEqual(expected);
  await page.locator(".background-drop").evaluate(async (element) => {
    const tile = document.createElement("canvas");
    tile.width = 8;
    tile.height = 8;
    tile.getContext("2d")!.fillRect(0, 0, 8, 8);
    const blob = await new Promise<Blob>((resolve) => tile.toBlob((result) => resolve(result!), "image/png"));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "Region tile.png", { type: "image/png" }));
    element.dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }));
  });
  await expect(page.getByRole("combobox", { name: "Region label background" }).locator("option:checked")).toHaveText("Region tile.png");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save project" }).click();
  const projectPath = await (await downloadPromise).path();
  expect(projectPath).not.toBeNull();
  await page.getByLabel("Open project file").setInputFiles({ name: "styled-area.maproj", mimeType: "application/zip", buffer: readFileSync(projectPath!) });
  await expect(page.locator(".statusbar").getByRole("status")).toContainText("Loaded styled-area.maproj");
  await expect.poll(labelStyle).toEqual(expected);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await canvas.click({ position: { x: 270, y: 220 } });
  await expect(page.getByRole("combobox", { name: "Region label background" }).locator("option:checked")).toHaveText("Region tile.png");
});

test("draws a transient freehand stroke without changing the project", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  const strokePoints = () => page.evaluate(() => {
    const konva = (window as unknown as { Konva: { stages: Array<{ findOne: (selector: string) => { points: () => number[] } | undefined }> } }).Konva;
    return konva.stages[0]?.findOne("#freehand-stroke")?.points() ?? null;
  });

  await page.getByRole("button", { name: "Draw freehand" }).click();
  await page.mouse.move(bounds!.x + 150, bounds!.y + 200);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 200, bounds!.y + 230);
  await page.mouse.move(bounds!.x + 250, bounds!.y + 200);
  await expect.poll(strokePoints).toHaveLength(6);
  await page.mouse.up();
  await expect.poll(strokePoints).toHaveLength(8);
  const firstStroke = await strokePoints();
  await page.mouse.move(bounds!.x + 300, bounds!.y + 250);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 350, bounds!.y + 270);
  await page.mouse.up();
  await expect.poll(strokePoints).toHaveLength(6);
  expect(await strokePoints()).not.toEqual(firstStroke);
  const replacementStroke = await strokePoints();
  await page.mouse.wheel(0, -250);
  await expect.poll(async () => (await canvasCamera(page)).scale).toBeGreaterThan(1);
  expect(await strokePoints()).toEqual(replacementStroke);
  await page.getByRole("button", { name: "Select", exact: true }).click();
  await expect.poll(strokePoints).toHaveLength(6);
  await expect(page.getByRole("button", { name: "Undo", exact: true })).toBeDisabled();
  expect((await localProject(page))?.document.objects.length ?? 0).toBe(0);

  await page.getByRole("button", { name: "Draw freehand" }).click();
  await canvas.click({ position: { x: 300, y: 200 } });
  await expect.poll(strokePoints).toBeNull();
  await page.mouse.move(bounds!.x + 150, bounds!.y + 200);
  await page.mouse.down();
  await page.mouse.move(bounds!.x + 200, bounds!.y + 230);
  await page.mouse.up();
  await expect.poll(strokePoints).not.toBeNull();
  await page.reload();
  await expect(canvas).toBeVisible();
  await expect.poll(strokePoints).toBeNull();
});

test("edits project scale and measures from tool clicks and middle-button drags", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const settingsButton = page.locator(".top-actions").getByRole("button", { name: /^(Open|Close) project settings$/ });
  await expect(settingsButton).toHaveAttribute("aria-expanded", "false");
  await expect(page.getByRole("heading", { name: "Project Settings" })).toBeHidden();
  await settingsButton.click();
  await expect(settingsButton).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByRole("heading", { name: "Project Settings" })).toBeVisible();
  await expect(page.getByText("Scale", { exact: true })).toBeVisible();
  const scaleInput = page.getByRole("spinbutton", { name: "Meters per canvas unit" });
  await scaleInput.fill("2.5");
  await scaleInput.press("Enter");
  await expect(page.getByText("1 unit = 2.50 m")).toBeVisible();
  await settingsButton.click();
  await expect(page.getByRole("heading", { name: "Project Settings" })).toBeHidden();
  await settingsButton.click();
  await expect(page.getByRole("heading", { name: "Project Settings" })).toBeVisible();
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();

  await page.getByRole("button", { name: "Measure", exact: true }).click();
  await canvas.click({ position: { x: 150, y: 200 } });
  const sceneCanvas = canvas.locator("canvas").first();
  const startingMeasurement = await sceneCanvas.screenshot();
  await page.mouse.move(bounds!.x + 250, bounds!.y + 200);
  const liveMeasurement = await sceneCanvas.screenshot();
  expect(Buffer.compare(startingMeasurement, liveMeasurement)).not.toBe(0);
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 250\.00 m, segments: 250\.00 m/);
  const firstSegmentLabel = await sceneCanvas.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (!context) throw new Error("Canvas context unavailable");
    return Array.from(context.getImageData(120, 176, 150, 18).data);
  });
  await canvas.click({ position: { x: 250, y: 200 } });
  await page.mouse.move(bounds!.x + 250, bounds!.y + 240);
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 350\.00 m, segments: 250\.00 m, 100\.00 m/);
  const retainedSegmentLabel = await sceneCanvas.evaluate((element) => {
    const context = (element as HTMLCanvasElement).getContext("2d");
    if (!context) throw new Error("Canvas context unavailable");
    return Array.from(context.getImageData(120, 176, 150, 18).data);
  });
  expect(retainedSegmentLabel).toEqual(firstSegmentLabel);
  await canvas.click({ position: { x: 250, y: 240 } });
  await canvas.click({ position: { x: 250, y: 240 } });
  await page.mouse.move(bounds!.x + 350, bounds!.y + 340);
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 350\.00 m, segments: 250\.00 m, 100\.00 m/);

  await page.getByRole("button", { name: "Select", exact: true }).click();
  await page.mouse.move(bounds!.x + 100, bounds!.y + 300);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(bounds!.x + 200, bounds!.y + 300);
  await page.mouse.up({ button: "middle" });
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 250\.00 m/);

  await page.mouse.move(bounds!.x + 400, bounds!.y + 300);
  for (let index = 0; index < 12; index++) await page.mouse.wheel(0, -250);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(bounds!.x + 420, bounds!.y + 300);
  await page.mouse.up({ button: "middle" });
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 2\.49 m/);

  await page.mouse.move(bounds!.x + 420, bounds!.y + 300);
  await page.mouse.down({ button: "middle" });
  await page.mouse.up({ button: "middle" });
  await expect(canvas).not.toHaveAttribute("aria-label", /measurement:/);
});

test("measurement remains visible against contrasting backgrounds", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  const bounds = await canvas.boundingBox();
  expect(bounds).not.toBeNull();
  await page.getByRole("button", { name: "Measure", exact: true }).click();
  await canvas.click({ position: { x: 150, y: 200 } });
  await page.mouse.move(bounds!.x + 250, bounds!.y + 200);
  await expect(canvas).toHaveAttribute("aria-label", /measurement: 100\.0 canvas units/);

  const visiblePixels = () => canvas.locator("canvas").first().evaluate((element) => {
    const source = element as HTMLCanvasElement;
    const backgrounds = ["#477562", "#ffffff", "#000000"];
    const regions = [
      { x: 170, y: 197, width: 20, height: 6 },
      { x: 144, y: 194, width: 12, height: 12 },
      { x: 160, y: 176, width: 80, height: 18 },
    ];
    return backgrounds.map((background) => {
      const composite = document.createElement("canvas");
      composite.width = source.width;
      composite.height = source.height;
      const context = composite.getContext("2d");
      if (!context) throw new Error("Canvas context unavailable");
      context.fillStyle = background;
      context.fillRect(0, 0, composite.width, composite.height);
      context.drawImage(source, 0, 0);
      const backgroundPixel = context.getImageData(1, 1, 1, 1).data;
      return regions.map((region) => {
        const pixels = context.getImageData(region.x, region.y, region.width, region.height).data;
        let count = 0;
        for (let index = 0; index < pixels.length; index += 4) {
          const difference = Math.abs(pixels[index] - backgroundPixel[0])
            + Math.abs(pixels[index + 1] - backgroundPixel[1])
            + Math.abs(pixels[index + 2] - backgroundPixel[2]);
          if (difference > 150) count += 1;
        }
        return count;
      });
    });
  });
  await expect.poll(async () => Math.min(...(await visiblePixels()).flat())).toBeGreaterThan(10);
});

test("renders bundled cursive and sci-fi label fonts", async ({ page }) => {
  await page.goto("/");
  const canvas = page.locator("[data-canvas-host]");
  await page.getByRole("button", { name: "Add label" }).click();
  await canvas.click({ position: { x: 220, y: 170 } });
  const font = page.getByRole("combobox", { name: "Font" });
  const scene = canvas.locator("canvas").first();
  const original = await scene.screenshot();
  await font.selectOption("Dancing Script");
  await expect(font).toHaveValue("Dancing Script");
  await expect.poll(async () => Buffer.compare(original, await scene.screenshot())).not.toBe(0);
  const cursive = await scene.screenshot();
  await font.selectOption("Orbitron");
  await expect(font).toHaveValue("Orbitron");
  await expect.poll(async () => Buffer.compare(cursive, await scene.screenshot())).not.toBe(0);
  for (const family of ["Dancing Script", "Orbitron"]) {
    expect(await page.evaluate((name) => [...document.fonts].some((face) => face.family === name && face.status === "loaded"), family)).toBe(true);
  }
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(font).toHaveValue("Dancing Script");
  await page.getByRole("button", { name: "Redo" }).click();
  await expect(font).toHaveValue("Orbitron");
});