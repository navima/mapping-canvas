import { encode } from "@jsquash/webp";

self.onmessage = async (event: MessageEvent<ImageData>) => {
  try {
    const data = await encode(event.data, { lossless: 1, exact: 1, quality: 100 });
    self.postMessage({ data }, { transfer: [data] });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : "Unable to encode image" });
  }
};