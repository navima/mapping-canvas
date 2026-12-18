import type { ProjectAsset } from "../editor/model/document";

const supportedImageTypes = new Set(["image/png", "image/jpeg", "image/webp"]);
const supportedImageExtensions = new Set(["png", "jpg", "jpeg", "webp"]);

export type ImportedImage = {
  asset: ProjectAsset;
  data: Blob;
};

export function isSupportedImageFile(file: File): boolean {
  if (supportedImageTypes.has(file.type.toLowerCase())) return true;
  const extension = file.name.split(".").pop()?.toLowerCase();
  return extension !== undefined && supportedImageExtensions.has(extension);
}

export async function importImageFile(file: File): Promise<ImportedImage> {
  if (!isSupportedImageFile(file)) {
    throw new Error(`Unsupported image type: ${file.name}`);
  }

  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to prepare image for WebP encoding");
    context.drawImage(bitmap, 0, 0);

    const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const encoded = await new Promise<ArrayBuffer>((resolve, reject) => {
      const worker = new Worker(new URL("./encodeImage.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (event: MessageEvent<{ data?: ArrayBuffer; error?: string }>) => {
        worker.terminate();
        if (event.data.data) resolve(event.data.data);
        else reject(new Error(event.data.error ?? "Unable to encode image"));
      };
      worker.onerror = () => {
        worker.terminate();
        reject(new Error("Unable to encode image"));
      };
      worker.postMessage(imageData, [imageData.data.buffer]);
    });
    const id = crypto.randomUUID();
    return {
      asset: { id, mediaType: "image/webp", width: bitmap.width, height: bitmap.height },
      data: new Blob([encoded], { type: "image/webp" }),
    };
  } finally {
    bitmap.close();
  }
}