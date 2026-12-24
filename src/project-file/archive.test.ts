import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { AssetStore } from "../assets/assetStore";
import { createProject } from "../editor/model/createProject";
import { createEditorState, editorReducer } from "../editor/history/history";
import { readProjectArchive, writeProjectArchive } from "./archive";

describe("project archive", () => {
  it("round-trips custom label icons and their bytes", async () => {
    const project = createProject();
    const asset = { id: "icon", mediaType: "image/webp" as const, width: 4, height: 8, labelIconName: "Marker.png" };
    const label = { id: "label", type: "label" as const, layerId: project.layers[0].id, position: { x: 1, y: 2 }, rotation: 0, zOrder: 0, styleOverrides: {}, text: "Town", fontSize: 18, color: "#000000", alignment: "left" as const, icon: { type: "asset" as const, assetId: asset.id } };
    const source = new AssetStore();
    source.set(asset.id, new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }));
    const restored = new AssetStore();
    expect(await readProjectArchive(await writeProjectArchive({ ...project, assets: [asset], objects: [label] }, source), restored)).toEqual({ ...project, assets: [asset], objects: [label] });
    expect(restored.get(asset.id)?.size).toBe(3);
  });
  it("round-trips path and area smoothness", async () => {
    const project = createProject();
    const base = { layerId: project.layers[0].id, position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {} };
    const document = { ...project, objects: [
      { ...base, id: "path", type: "path" as const, kind: "road" as const, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], smoothness: 0.25, stroke: "#000000", strokeWidth: 2, opacity: 0.4 },
      { ...base, id: "area", type: "area" as const, kind: "region" as const, points: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 10 }], smoothness: 0.8, fill: "#ffffff", fillPattern: "stripes" as const, outline: "#000000", opacity: 0.65, borderOpacity: 0.8 },
    ] };
    await expect(readProjectArchive(await writeProjectArchive(document))).resolves.toEqual(document);
  });

  it("round-trips layer order, visibility, and object membership", async () => {
    const project = createProject();
    const layers = [{ ...project.layers[1], visible: false }, project.layers[0]];
    const document = { ...project, layers, objects: [{
      id: "label-1", type: "label" as const, layerId: layers[1].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 10, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const,
    }] };

    await expect(readProjectArchive(await writeProjectArchive(document))).resolves.toEqual(document);
  });

  it("round-trips reusable label background assets", async () => {
    const project = createProject();
    const asset = { id: "tile-1", mediaType: "image/webp" as const, width: 8, height: 8, labelBackgroundName: "Tile.png" };
    const label = {
      id: "label-1", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, color: "#26332d", alignment: "left" as const,
      background: { type: "asset" as const, assetId: asset.id },
    };
    const document = { ...project, assets: [asset], objects: [label] };
    const source = new AssetStore();
    source.set(asset.id, new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }));
    const restored = new AssetStore();
    expect(await readProjectArchive(await writeProjectArchive(document, source), restored)).toEqual(document);
    expect(restored.get(asset.id)?.size).toBe(3);
  });
  it("round-trips labels using bundled cursive and sci-fi fonts", async () => {
    const project = createProject();
    const document = { ...project, objects: ["Dancing Script", "Orbitron"].map((fontFamily, index) => ({
      id: `label-${index}`, type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: index, styleOverrides: {},
      text: "Town", fontSize: 18, fontFamily, color: "#26332d", alignment: "left" as const,
    })) };
    await expect(readProjectArchive(await writeProjectArchive(document))).resolves.toEqual(document);
  });

  it("round-trips embedded project fonts and label references", async () => {
    const project = createProject();
    const font = { id: "project-font-1", name: "Map Font", format: "woff2" as const };
    const label = {
      id: "label-1", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "Town", fontSize: 18, fontFamily: font.id, color: "#26332d", alignment: "left" as const,
    };
    const document = { ...project, fonts: [font], objects: [label] };
    const source = new AssetStore();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    source.set(font.id, new Blob([bytes]));
    const archive = await writeProjectArchive(document, source);
    const restored = new AssetStore();
    expect(await readProjectArchive(archive, restored)).toEqual(document);
    expect(restored.get(font.id)?.size).toBe(bytes.length);
    const zippedFont = await (await JSZip.loadAsync(archive)).file(`fonts/${font.id}.woff2`)!.async("uint8array");
    expect(Array.from(zippedFont)).toEqual(Array.from(bytes));
    await expect(writeProjectArchive(document)).rejects.toThrow("Missing font data");
    const incomplete = await JSZip.loadAsync(archive);
    incomplete.remove(`fonts/${font.id}.woff2`);
    await expect(readProjectArchive(await incomplete.generateAsync({ type: "blob" }))).rejects.toThrow("unexpected or missing files");
  });

  it("round-trips the versioned project document", async () => {
    const project = createProject("North coast");
    const document = { ...project, objects: [{
      id: "label-1", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 10, y: 20 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "North\n\ncoast", fontSize: 36.5, fontFamily: "DM Mono" as const,
      description: "# Coast\n\nA **rocky** shore.",
      color: "#26332d", alignment: "left" as const,
    }] };
    const archive = await writeProjectArchive(document);

    await expect(readProjectArchive(archive)).resolves.toEqual(document);
  });

  it("keeps WebP assets out of JSON and restores their bytes", async () => {
    const project = createProject("Image map");
    const asset = { id: "asset-1", mediaType: "image/webp" as const, width: 2, height: 1 };
    const image = {
      id: "image-1",
      type: "image" as const,
      layerId: project.layers[0].id,
      position: { x: 10, y: 20 },
      rotation: 0,
      zOrder: 0,
      locked: true,
      styleOverrides: {},
      assetId: asset.id,
      width: asset.width,
      height: asset.height,
      opacity: 1,
    };
    const document = { ...project, assets: [asset], objects: [image] };
    const sourceAssets = new AssetStore();
    const imageBytes = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
    sourceAssets.set(asset.id, new Blob([imageBytes], { type: "image/webp" }));
    const archive = await writeProjectArchive(document, sourceAssets);
    const restoredAssets = new AssetStore();
    const restoredDocument = await readProjectArchive(archive, restoredAssets);
    const restoredAsset = restoredAssets.get(asset.id);
    const zippedAsset = await (await JSZip.loadAsync(archive)).file(`assets/${asset.id}.webp`)!.async("uint8array");

    expect(restoredDocument).toEqual(document);
    expect(restoredAsset?.type).toBe("image/webp");
    expect(restoredAsset?.size).toBe(imageBytes.length);
    expect(Array.from(zippedAsset)).toEqual(Array.from(imageBytes));
  });

  it("rejects image assets missing from the archive", async () => {
    const project = createProject();
    const document = {
      ...project,
      assets: [{ id: "missing", mediaType: "image/webp" as const, width: 1, height: 1 }],
    };

    await expect(writeProjectArchive(document)).rejects.toThrow("Missing image data");
  });

  it("omits deleted images from saved archives and restores their names and bytes after undo", async () => {
    const asset = { id: "asset-1", name: "map.png", mediaType: "image/webp" as const, width: 1, height: 1 };
    const assets = new AssetStore();
    assets.set(asset.id, new Blob([new Uint8Array([1, 2, 3])], { type: "image/webp" }));
    const initial = createEditorState({ ...createProject(), assets: [asset] });
    const removed = editorReducer(initial, { type: "execute", command: { type: "asset.remove", assetId: asset.id } });
    const archive = await writeProjectArchive(removed.document, assets);
    expect((await JSZip.loadAsync(archive)).file(`assets/${asset.id}.webp`)).toBeNull();
    expect((await readProjectArchive(archive)).assets).toEqual([]);
    const undone = editorReducer(removed, { type: "undo" });
    const restoredAssets = new AssetStore();
    expect((await readProjectArchive(await writeProjectArchive(undone.document, assets), restoredAssets)).assets).toEqual([asset]);
    expect(restoredAssets.get(asset.id)?.size).toBe(3);
  });

  it("omits deleted fonts from saved archives and restores their bytes after undo", async () => {
    const font = { id: "project-font-1", name: "Map", format: "woff2" as const };
    const assets = new AssetStore();
    assets.set(font.id, new Blob([new Uint8Array([1, 2, 3])]));
    const initial = createEditorState({ ...createProject(), fonts: [font] });
    const removed = editorReducer(initial, { type: "execute", command: { type: "font.remove", fontId: font.id } });
    const archive = await writeProjectArchive(removed.document, assets);
    expect((await JSZip.loadAsync(archive)).file(`fonts/${font.id}.woff2`)).toBeNull();
    expect((await readProjectArchive(archive)).fonts).toEqual([]);
    const undone = editorReducer(removed, { type: "undo" });
    const restoredAssets = new AssetStore();
    expect((await readProjectArchive(await writeProjectArchive(undone.document, assets), restoredAssets)).fonts).toEqual([font]);
    expect(restoredAssets.get(font.id)?.size).toBe(3);
  });
});