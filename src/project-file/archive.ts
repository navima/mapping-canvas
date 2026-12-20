import JSZip from "jszip";
import { AssetStore } from "../assets/assetStore";
import { encodeImageBitmap } from "../assets/importImage";
import { parseProjectDocument, type ProjectDocument, type ProjectFont } from "../editor/model/document";

const projectEntry = "project.json";

function getAssetPath(assetId: string): string {
  if (!/^[\w-]+$/.test(assetId)) throw new Error(`Invalid asset id: ${assetId}`);
  return `assets/${assetId}.webp`;
}

function getFontPath(font: ProjectFont): string {
  return `fonts/${font.id}.${font.format}`;
}

export async function writeProjectArchive(document: ProjectDocument, assetStore?: AssetStore): Promise<Blob> {
  const validatedDocument = parseProjectDocument(document);
  const archive = new JSZip();
  archive.file(projectEntry, JSON.stringify(validatedDocument, null, 2));
  const imageData = validatedDocument.assets.map((asset) => ({ asset, mask: assetStore?.getMask(asset.id), blob: assetStore?.get(asset.id) }));
  for (const { asset, mask, blob } of imageData) {
    const data = mask ? await encodeImageBitmap(await createImageBitmap(mask)) : blob;
    if (!data) throw new Error(`Missing image data for asset: ${asset.id}`);
    archive.file(getAssetPath(asset.id), data);
  }
  for (const font of validatedDocument.fonts ?? []) {
    const data = assetStore?.get(font.id);
    if (!data) throw new Error(`Missing font data for: ${font.id}`);
    archive.file(getFontPath(font), data);
  }
  return archive.generateAsync({ type: "blob", mimeType: "application/zip" });
}

export async function readProjectArchive(file: Blob, assetStore?: AssetStore): Promise<ProjectDocument> {
  const archive = await JSZip.loadAsync(file);
  const projectFile = archive.file(projectEntry);
  if (!projectFile) {
    throw new Error("Project archive is missing project.json");
  }

  const projectData: unknown = JSON.parse(await projectFile.async("text"));
  const document = parseProjectDocument(projectData);
  const expectedPaths = new Set([projectEntry, ...document.assets.map((asset) => getAssetPath(asset.id)), ...(document.fonts ?? []).map(getFontPath)]);
  const filePaths = Object.entries(archive.files)
    .filter(([, entry]) => !entry.dir)
    .map(([path]) => path);
  if (filePaths.some((path) => !expectedPaths.has(path)) || expectedPaths.size !== filePaths.length) {
    throw new Error("Project archive contains unexpected or missing files");
  }

  if (assetStore) {
    for (const asset of document.assets) {
      const data = await archive.file(getAssetPath(asset.id))!.async("arraybuffer");
      assetStore.set(asset.id, new Blob([data], { type: "image/webp" }));
    }
    for (const font of document.fonts ?? []) {
      const data = await archive.file(getFontPath(font))!.async("arraybuffer");
      assetStore.set(font.id, new Blob([data]));
    }
  }

  return document;
}