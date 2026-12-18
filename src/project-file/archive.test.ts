import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { AssetStore } from "../assets/assetStore";
import { createProject } from "../editor/model/createProject";
import { readProjectArchive, writeProjectArchive } from "./archive";

describe("project archive", () => {
  it("round-trips the versioned project document", async () => {
    const project = createProject("North coast");
    const document = { ...project, objects: [{
      id: "label-1", type: "label" as const, layerId: project.layers[0].id,
      position: { x: 10, y: 20 }, rotation: 0, zOrder: 0, styleOverrides: {},
      text: "North coast", fontSize: 18, fontFamily: "DM Mono" as const,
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
});