import type { ImageObject, Point, ProjectAsset } from "../editor/model/document";

export type MaskBrush = { mode: "erase" | "restore"; shape: "circle" | "square"; size: number; hardness: number };

export function getMaskBrushInProjectSpace(brush: MaskBrush, cameraScale: number): MaskBrush {
  return { ...brush, size: brush.size / cameraScale };
}

export function imageLocalPoint(image: ImageObject, point: Point): Point {
  const angle = -image.rotation * Math.PI / 180;
  const dx = point.x - image.position.x - image.width / 2;
  const dy = point.y - image.position.y - image.height / 2;
  return { x: dx * Math.cos(angle) - dy * Math.sin(angle) + image.width / 2, y: dx * Math.sin(angle) + dy * Math.cos(angle) + image.height / 2 };
}

export function getMaskBrushStampPoints(points: Point[], size: number): Point[] {
  if (points.length === 0) return [];
  const stamps = [points[0]];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const steps = Math.ceil(Math.hypot(end.x - start.x, end.y - start.y) / Math.max(size / 8, 1));
    for (let step = 1; step <= steps; step += 1) {
      stamps.push({ x: start.x + (end.x - start.x) * step / steps, y: start.y + (end.y - start.y) * step / steps });
    }
  }
  return stamps;
}

export async function paintImageMask(image: ImageObject, asset: ProjectAsset, previous: Blob | HTMLCanvasElement | undefined, points: Point[], brush: MaskBrush) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(asset.width));
  canvas.height = Math.max(1, Math.round(asset.height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Unable to create mask");
  if (previous instanceof Blob) {
    const bitmap = await createImageBitmap(previous);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
  } else if (previous) {
    context.drawImage(previous, 0, 0, canvas.width, canvas.height);
  } else {
    context.fillStyle = "white";
    context.fillRect(0, 0, canvas.width, canvas.height);
  }

  const stamps = getMaskBrushStampPoints(points, brush.size);
  if (stamps.length > 0) {
    const radius = brush.size / 2;
    const scaleX = canvas.width / image.width;
    const scaleY = canvas.height / image.height;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const point of stamps) {
      minX = Math.min(minX, point.x - radius);
      minY = Math.min(minY, point.y - radius);
      maxX = Math.max(maxX, point.x + radius);
      maxY = Math.max(maxY, point.y + radius);
    }
    const left = Math.max(0, Math.floor(minX * scaleX));
    const top = Math.max(0, Math.floor(minY * scaleY));
    const right = Math.min(canvas.width, Math.ceil(maxX * scaleX));
    const bottom = Math.min(canvas.height, Math.ceil(maxY * scaleY));
    const width = right - left;
    const height = bottom - top;
    if (width > 0 && height > 0) {
      const coverage = new Uint8ClampedArray(width * height);
      const hardness = Math.max(0, Math.min(1, brush.hardness));
      for (const point of stamps) {
        const stampLeft = Math.max(left, Math.floor((point.x - radius) * scaleX));
        const stampTop = Math.max(top, Math.floor((point.y - radius) * scaleY));
        const stampRight = Math.min(right, Math.ceil((point.x + radius) * scaleX));
        const stampBottom = Math.min(bottom, Math.ceil((point.y + radius) * scaleY));
        for (let y = stampTop; y < stampBottom; y += 1) {
          const dy = Math.abs((y + 0.5) / scaleY - point.y) / radius;
          for (let x = stampLeft; x < stampRight; x += 1) {
            const dx = Math.abs((x + 0.5) / scaleX - point.x) / radius;
            const distance = brush.shape === "circle" ? Math.hypot(dx, dy) : Math.max(dx, dy);
            if (distance >= 1) continue;
            const alpha = distance <= hardness ? 1 : (1 - distance) / (1 - hardness);
            const index = (y - top) * width + x - left;
            coverage[index] = Math.max(coverage[index], Math.round(alpha * 255));
          }
        }
      }

      const mask = context.getImageData(left, top, width, height);
      for (let index = 0; index < coverage.length; index += 1) {
        const pixelIndex = index * 4;
        const currentAlpha = mask.data[pixelIndex + 3] / 255;
        const brushAlpha = coverage[index] / 255;
        const nextAlpha = brush.mode === "erase"
          ? currentAlpha * (1 - brushAlpha)
          : currentAlpha + (1 - currentAlpha) * brushAlpha;
        mask.data[pixelIndex] = mask.data[pixelIndex + 1] = mask.data[pixelIndex + 2] = 255;
        mask.data[pixelIndex + 3] = Math.round(nextAlpha * 255);
      }
      context.putImageData(mask, left, top);
    }
  }
  const id = crypto.randomUUID();
  return { asset: { id, name: "Image mask", mediaType: "image/webp" as const, width: canvas.width, height: canvas.height }, data: canvas };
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