import { describe, expect, it } from "vitest";
import { getMaskBrushInProjectSpace, getMaskBrushStampPoints, imageLocalPoint, maskStrokeMayTouchImage } from "./imageMask";
import type { ImageObject } from "../editor/model/document";
import { AssetStore } from "../assets/assetStore";

describe("image mask coordinates", () => {
  it("converts screen brush size to project units at the current zoom", () => {
    const brush = { mode: "erase" as const, shape: "circle" as const, size: 50, hardness: 1 };
    expect(getMaskBrushInProjectSpace(brush, 1).size).toBe(50);
    expect(getMaskBrushInProjectSpace(brush, 2).size).toBe(25);
    expect(getMaskBrushInProjectSpace(brush, 0.5).size).toBe(100);
  });

  it("spaces brush stamps consistently along a stroke", () => {
    expect(getMaskBrushStampPoints([{ x: 0, y: 0 }, { x: 10, y: 0 }], 16)).toEqual([
      { x: 0, y: 0 },
      { x: 2, y: 0 },
      { x: 4, y: 0 },
      { x: 6, y: 0 },
      { x: 8, y: 0 },
      { x: 10, y: 0 },
    ]);
  });

  it("keeps in-memory mask versions in the asset store", () => {
    const source = new AssetStore();
    const canvas = {} as HTMLCanvasElement;
    source.setMask("mask", canvas);
    source.setMask("discarded", {} as HTMLCanvasElement);
    source.retainMasks(new Set(["mask"]));
    expect(source.getMask("discarded")).toBeUndefined();
    const restored = new AssetStore();
    restored.replaceWith(source);
    expect(restored.getMask("mask")).toBe(canvas);
    expect(restored.delete("mask")).toBe(true);
    expect(restored.getMask("mask")).toBeUndefined();
  });
  it("inverts image rotation around its center", () => {
    const image: ImageObject = { id: "image", type: "image", layerId: "layer", position: { x: 100, y: 200 }, rotation: 90, zOrder: 0, styleOverrides: {}, assetId: "asset", width: 100, height: 50, opacity: 1 };
    const point = imageLocalPoint(image, { x: 175, y: 175 });
    expect(point.x).toBeCloseTo(0);
    expect(point.y).toBeCloseTo(0);
  });

  it("detects brush strokes crossing or overlapping an image from outside", () => {
    const image: ImageObject = { id: "image", type: "image", layerId: "layer", position: { x: 0, y: 0 }, rotation: 0, zOrder: 0, styleOverrides: {}, assetId: "asset", width: 100, height: 50, opacity: 1 };
    expect(maskStrokeMayTouchImage(image, [{ x: -40, y: 25 }, { x: 140, y: 25 }], 10)).toBe(true);
    expect(maskStrokeMayTouchImage(image, [{ x: -4, y: 25 }], 10)).toBe(true);
    expect(maskStrokeMayTouchImage(image, [{ x: -40, y: -40 }, { x: -20, y: -20 }], 10)).toBe(false);
    expect(maskStrokeMayTouchImage(image, [{ x: -20, y: 40 }, { x: 10, y: 80 }], 10)).toBe(false);
  });
});