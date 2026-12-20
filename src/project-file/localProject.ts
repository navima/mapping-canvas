import { AssetStore } from "../assets/assetStore";
import { parseProjectDocument, type ProjectDocument } from "../editor/model/document";

const database = new Promise<IDBDatabase>((resolve, reject) => {
  const request = indexedDB.open("mapping-canvas", 1);
  request.onupgradeneeded = () => request.result.createObjectStore("projects");
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
  request.onblocked = () => reject(new Error("Local project storage is blocked"));
});

export async function saveLocalProject(document: ProjectDocument, assetStore: AssetStore): Promise<void> {
  const assets = [...document.assets, ...(document.fonts ?? [])].map(({ id }) => {
    const data = assetStore.get(id);
    if (!data) throw new Error(`Missing data for asset: ${id}`);
    return { id, data };
  });
  const db = await database;
  await new Promise<void>((resolve, reject) => {
    const transaction = db.transaction("projects", "readwrite");
    transaction.objectStore("projects").put({ document, assets }, "current");
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error ?? new Error("Unable to save local project"));
    transaction.onerror = () => reject(transaction.error);
  });
}

export async function readLocalProject(): Promise<{ document: ProjectDocument; assets: AssetStore } | null> {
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
    if (!asset || typeof asset.id !== "string" || !(asset.data instanceof Blob)) throw new Error("Invalid locally saved asset");
    assets.set(asset.id, asset.data);
  }
  for (const { id } of [...document.assets, ...(document.fonts ?? [])]) {
    if (!assets.get(id)) throw new Error(`Missing data for asset: ${id}`);
  }
  return { document, assets };
}