import { encode } from "@jsquash/webp";

self.onmessage = async (event: MessageEvent<ImageBitmap>) => {
  try {
    const bitmap = event.data;
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) throw new Error("Unable to prepare image for WebP encoding");
    context.drawImage(bitmap, 0, 0);
    const imageData = context.getImageData(0, 0, bitmap.width, bitmap.height);
    bitmap.close();
    const data = await encode(imageData, { lossless: 1, exact: 1, quality: 100 });
    self.postMessage({ data }, { transfer: [data] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Unable to encode image" });
  }
};