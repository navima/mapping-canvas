import type { ImageObject, Point, ProjectAsset } from "../editor/model/document";
import { importImageFile } from "../assets/importImage";

export type MaskBrush = { mode: "erase" | "restore"; shape: "circle" | "square"; size: number; hardness: number };

export function imageLocalPoint(image: ImageObject, point: Point): Point {
  const angle = -image.rotation * Math.PI / 180;
  const dx = point.x - image.position.x - image.width / 2;
  const dy = point.y - image.position.y - image.height / 2;
  return { x: dx * Math.cos(angle) - dy * Math.sin(angle) + image.width / 2, y: dx * Math.sin(angle) + dy * Math.cos(angle) + image.height / 2 };
}

export async function paintImageMask(image: ImageObject, asset: ProjectAsset, previous: Blob | undefined, points: Point[], brush: MaskBrush) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(asset.width));
  canvas.height = Math.max(1, Math.round(asset.height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create mask");
  if (previous) {
    const bitmap = await createImageBitmap(previous);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
  } else {
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  const stampSize = 128;
  const stamp = document.createElement("canvas");
  stamp.width = stampSize;
  stamp.height = stampSize;
  const stampContext = stamp.getContext("2d");
  if (!stampContext) throw new Error("Unable to create brush");
  const pixels = stampContext.createImageData(stampSize, stampSize);
  for (let y = 0; y < stampSize; y += 1) {
    for (let x = 0; x < stampSize; x += 1) {
      const dx = Math.abs((x + 0.5) / (stampSize / 2) - 1);
      const dy = Math.abs((y + 0.5) / (stampSize / 2) - 1);
      const distance = brush.shape === "circle" ? Math.hypot(dx, dy) : Math.max(dx, dy);
      const alpha = distance >= 1 ? 0 : distance <= brush.hardness ? 1 : (1 - distance) / (1 - brush.hardness);
      const index = (y * stampSize + x) * 4;
      pixels.data[index] = pixels.data[index + 1] = pixels.data[index + 2] = 255;
      pixels.data[index + 3] = Math.round(alpha * 255);
    }
  }
  stampContext.putImageData(pixels, 0, 0);
  context.globalCompositeOperation = brush.mode === "erase" ? "destination-out" : "source-over";
  context.scale(canvas.width / image.width, canvas.height / image.height);
  const draw = (point: Point) => context.drawImage(stamp, point.x - brush.size / 2, point.y - brush.size / 2, brush.size, brush.size);
  draw(points[0]);
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / Math.max(brush.size / 8, 1));
    for (let step = 1; step <= steps; step += 1) draw({ x: start.x + (end.x - start.x) * step / steps, y: start.y + (end.y - start.y) * step / steps });
  }
  const png = await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Unable to encode mask")), "image/png"));
  return importImageFile(new File([png], "Image mask.png", { type: "image/png" }));
}

export function maskStrokeMayTouchImage(image: ImageObject, points: Point[], size: number): boolean {
  const radius = size / 2;
  return points.some((end, index) => {
    const start = points[Math.max(0, index - 1)];
    let first = 0;
    let last = 1;
    for (const [origin, delta, minimum, maximum] of [
      [start.x, end.x - start.x, -radius, image.width + radius],
      [start.y, end.y - start.y, -radius, image.height + radius],
    ]) {
      if (delta === 0) {
        if (origin < minimum || origin > maximum) return false;
      } else {
        const from = (minimum - origin) / delta;
        const to = (maximum - origin) / delta;
        first = Math.max(first, Math.min(from, to));
        last = Math.min(last, Math.max(from, to));
        if (first > last) return false;
      }
    }
    return true;
  });
}