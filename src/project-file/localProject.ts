import { AssetStore } from "../assets/assetStore";
import { parseProjectDocument, type ProjectDocument } from "../editor/model/document";

const database = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("mapping-canvas", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("projects");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error("Local project storage is blocked"));
});

export async function saveLocalProject(document: ProjectDocument, assetStore: AssetStore, savedDocument: string): Promise<void> {
  const assets = [...document.assets, ...(document.fonts ?? [])].map(({ id }) => {
    const mask = assetStore.getMask(id);
    if (mask) {
      const context = mask.getContext("2d");
      if (!context) throw new Error(`Unable to read mask: ${id}`);
      return { id, data: { kind: "mask", width: mask.width, height: mask.height, pixels: context.getImageData(0, 0, mask.width, mask.height).data } };
    }
    const data = assetStore.get(id);
    if (!data) throw new Error(`Missing data for asset: ${id}`);
    return { id, data };
  });
  const db = await database;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("projects", "readwrite");
    transaction.objectStore("projects").put({ document, assets, savedDocument }, "current");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Unable to save local project"));
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function readLocalProject(): Promise<{ document: ProjectDocument; assets: AssetStore; savedDocument: string | null } | null> {
  const db = await database;
  const value = await new Promise<unknown>((resolve, reject) => {
    const request = db.transaction("projects", "readonly").objectStore("projects").get("current");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || !("document" in value) || !("assets" in value) || !Array.isArray(value.assets)) {
    throw new Error("Invalid locally saved project");
  }
  const document = parseProjectDocument(value.document);
  const assets = new AssetStore();
  for (const asset of value.assets) {
    if (!asset || typeof asset.id !== "string") throw new Error("Invalid locally saved asset");
    if (asset.data instanceof Blob) {
      assets.set(asset.id, asset.data);
    } else {
      const data = asset.data;
      const metadata = document.assets.find((item) => item.id === asset.id);
      if (!data || data.kind !== "mask" || !metadata || !document.objects.some((object) => object.type === "image" && object.maskAssetId === asset.id) || !Number.isSafeInteger(data.width) || !Number.isSafeInteger(data.height) || data.width !== metadata.width || data.height !== metadata.height || !(data.pixels instanceof Uint8ClampedArray) || data.pixels.length !== data.width * data.height * 4) throw new Error("Invalid locally saved mask");
      const canvas = globalThis.document.createElement("canvas");
      canvas.width = data.width;
      canvas.height = data.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to restore mask");
      const pixels = context.createImageData(data.width, data.height);
      pixels.data.set(data.pixels);
      context.putImageData(pixels, 0, 0);
      assets.setMask(asset.id, canvas);
    }
  }
  for (const { id } of [...document.assets, ...(document.fonts ?? [])]) {
    if (!assets.get(id) && !assets.getMask(id)) throw new Error(`Missing data for asset: ${id}`);
  }
  return { document, assets, savedDocument: "savedDocument" in value && typeof value.savedDocument === "string" ? value.savedDocument : null };
}