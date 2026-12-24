import { describe, expect, it } from "vitest";
import { Line } from "konva/lib/shapes/Line";
import { Path } from "konva/lib/shapes/Path";
import { clipSelectionOutline, getAreaGeometry, getAreaScreenSize, getAreaViewportCoverage, getGeometryCullingBounds, getImageScreenSize, getPathLabelRibbon, getPathLength, getPathTextData, getPathTextPoints, getSelectionOutline, getUprightPathTextPoints, getVisiblePathPoints, isOutsideViewport, isPointInArea, nearestGeometrySegment } from "./geometry";

describe("viewport culling", () => {
  it("bounds rotated geometry and the control points of smooth curves", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }];
    const straight = getGeometryCullingBounds(points, 0, { x: 100, y: 50 }, 90, false);
    expect(straight.minX).toBeCloseTo(90);
    expect(straight.maxX).toBeCloseTo(100);
    expect(straight.minY).toBeCloseTo(50);
    expect(straight.maxY).toBeCloseTo(70);
    const curved = getGeometryCullingBounds([{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 0 }], 1, { x: 0, y: 0 }, 0, false);
    expect(curved.maxX).toBeGreaterThan(10);
  });

  it("tests bounds against the camera and preserves touching and padded objects", () => {
    const bounds = { minX: 10, minY: 10, maxX: 20, maxY: 20, screenPadding: 5 };
    const viewport = { width: 100, height: 100 };
    expect(isOutsideViewport(bounds, { x: -26, y: 0, scale: 1 }, viewport)).toBe(true);
    expect(isOutsideViewport(bounds, { x: -25, y: 0, scale: 1 }, viewport)).toBe(false);
    expect(isOutsideViewport(bounds, { x: 0, y: 0, scale: 10 }, viewport)).toBe(false);
    expect(isOutsideViewport(bounds, { x: 0, y: 0, scale: 10 }, { width: 0, height: 0 })).toBe(false);
  });
});

describe("selection outline clipping", () => {
  it("keeps a thicker outline just outside the viewport", () => {
    const points = [{ x: -3, y: 10 }, { x: -3, y: 90 }];
    const transform = { position: { x: 0, y: 0 }, rotation: 0, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 100, height: 100 } };
    expect(getSelectionOutline(points, 0, false, transform)).toEqual([]);
    expect(getSelectionOutline(points, 0, false, { ...transform, clipPadding: 4 })).toEqual([{ points, dashOffset: 0 }]);
  });

  it("clips all visible fragments and preserves their dash offsets", () => {
    const fragments = clipSelectionOutline([{ x: -100, y: 25 }, { x: 200, y: 25 }, { x: 200, y: 75 }, { x: -100, y: 75 }], { width: 100, height: 100 });
    expect(fragments).toEqual([
      { points: [{ x: -2, y: 25 }, { x: 102, y: 25 }], dashOffset: 98 },
      { points: [{ x: 102, y: 75 }, { x: -2, y: 75 }], dashOffset: 448 },
    ]);
  });

  it("omits an outline surrounding the viewport without drawing artificial edges", () => {
    expect(clipSelectionOutline([{ x: -100, y: -100 }, { x: 200, y: -100 }, { x: 200, y: 200 }, { x: -100, y: 200 }, { x: -100, y: -100 }], { width: 100, height: 100 })).toEqual([]);
  });

  it("clips rotated outlines back into their local coordinates", () => {
    const fragments = getSelectionOutline([{ x: -1000, y: 0 }, { x: 1000, y: 0 }], 0, false, {
      position: { x: 50, y: 50 }, rotation: 90, camera: { x: 0, y: 0, scale: 1 }, viewport: { width: 100, height: 100 },
    });
    expect(fragments).toHaveLength(1);
    expect(fragments[0].points[0].x).toBeCloseTo(-52);
    expect(fragments[0].points[1].x).toBeCloseTo(52);
  });

  it("keeps visible portions of highly magnified curved paths", () => {
    const points = [{ x: -1000, y: 0 }, { x: 0, y: 100 }, { x: 1000, y: 0 }];
    const fragments = getSelectionOutline(points, 0.5, false, {
      position: { x: 0.05, y: -99.95 }, rotation: 0, camera: { x: 0, y: 0, scale: 1000 }, viewport: { width: 100, height: 100 },
    });
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.flatMap((fragment) => fragment.points).length).toBeLessThan(100);
  });
});

describe("screen-space object size", () => {
  it("measures rotated image bounds at the camera scale", () => {
    expect(getImageScreenSize(10, 2, 0, 0.1)).toBe(1);
    expect(getImageScreenSize(10, 2, 45, 1)).toBeCloseTo(12 / Math.SQRT2);
    expect(getImageScreenSize(80, 1, 0, 0.1)).toBe(8);
  });

  it("accounts for rotation and smoothing of area geometry", () => {
    const square = [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }];
    expect(getAreaScreenSize(square, 0, 45, 0.1)).toBeCloseTo(Math.SQRT2);
    expect(getAreaScreenSize(square, 0.5, 0, 1)).toBeGreaterThan(10);
  });
});

describe("path geometry", () => {
  it("measures straight and smoothed paths", () => {
    expect(getPathLength([{ x: 0, y: 0 }, { x: 300, y: 400 }], 0)).toBe(500);
    expect(getPathLength([{ x: 0, y: 0 }, { x: 100, y: 100 }, { x: 200, y: 0 }], 0.5)).toBeGreaterThan(200);
  });
});

describe("area geometry", () => {
  it("tests positions against transformed and smoothed area outlines", () => {
    const points = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];
    expect(isPointInArea({ x: 0, y: 70 }, points, 0, { x: 50, y: 20 }, 90)).toBe(true);
    expect(isPointInArea({ x: 50, y: 70 }, points, 0, { x: 50, y: 20 }, 90)).toBe(true);
    expect(isPointInArea({ x: 60, y: 70 }, points, 0, { x: 50, y: 20 }, 90)).toBe(false);
    expect(isPointInArea({ x: 50, y: -5 }, points, 0, { x: 0, y: 0 }, 0)).toBe(false);
    expect(isPointInArea({ x: 50, y: -5 }, points, 0.5, { x: 0, y: 0 }, 0)).toBe(true);
  });
  it("creates text paths that follow straight and smoothed path geometry", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }];
    const cubicPoints = [...points, { x: 30, y: 10 }];

    expect(getPathTextData(points, 0)).toBe("M 0 0 L 10 10 L 20 0");
    expect(getPathTextData(points, 0.5)).toMatch(/^M 0 0 Q .+ 10 10 Q .+ 20 0$/);
    expect(getPathTextData(cubicPoints, 0.5)).toContain(" C ");
    expect(getPathTextData([{ x: 1, y: 2 }], 0)).toBe("");
  });

  it("fits label backgrounds to their aligned span on curved paths", () => {
    const points = [{ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 20, y: 0 }, { x: 30, y: 10 }];
    const centered = getPathLabelRibbon(points, 0.5, 12, 4, "center");
    const rightAligned = getPathLabelRibbon(points, 0.5, 12, 4, "right");

    expect(centered.length).toBeGreaterThan(4);
    expect(centered.every((point) => Number.isFinite(point.x) && Number.isFinite(point.y))).toBe(true);
    expect(rightAligned[0].x).not.toBe(centered[0].x);
  });

  it("centers path text on the longest viewport-visible segment", () => {
    const visible = getVisiblePathPoints([{ x: -100, y: 50 }, { x: 200, y: 50 }], 0, {
      position: { x: 0, y: 0 },
      rotation: 0,
      camera: { x: 0, y: 0, scale: 1 },
      viewport: { width: 100, height: 100 },
    });
    const leftAligned = getPathTextPoints(visible, "left", 10);
    const rightAligned = getPathTextPoints(visible, "right", 10);

    expect(visible[0].x).toBeCloseTo(0);
    expect(visible[visible.length - 1].x).toBeCloseTo(100);
    expect(leftAligned[0].x + 10).toBeCloseTo(50);
    expect(rightAligned[rightAligned.length - 1].x - 10).toBeCloseTo(50);
  });

  it("reverses path text when its midpoint tangent points left", () => {
    const leftwardBend = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 100 }, { x: 0, y: 100 }];

    expect(getUprightPathTextPoints(leftwardBend)).toEqual([...leftwardBend].reverse());
    expect(getUprightPathTextPoints([{ x: 0, y: 0 }, { x: 100, y: 20 }])).toEqual([{ x: 0, y: 0 }, { x: 100, y: 20 }]);
  });

  const square = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 100 }, { x: 0, y: 100 }];

  it("calculates area and centroid regardless of winding", () => {
    expect(getAreaGeometry(square, 0)).toEqual({ area: 10000, center: { x: 50, y: 50 } });
    expect(getAreaGeometry([...square].reverse(), 0)).toEqual({ area: 10000, center: { x: 50, y: 50 } });
  });

  it("accounts for the smoothed outline", () => {
    const geometry = getAreaGeometry(square, 0.5);
    expect(geometry.area).toBeGreaterThan(10000);
    expect(geometry.center.x).toBeCloseTo(50);
    expect(geometry.center.y).toBeCloseTo(50);
  });

  it("handles degenerate geometry", () => {
    expect(getAreaGeometry([{ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 3, y: 3 }], 0)).toEqual({ area: 0, center: { x: 2, y: 2 } });
  });

  it("measures the portion of an Area visible in the viewport", () => {
    const camera = { x: 0, y: 0, scale: 1 };
    const viewport = { width: 100, height: 100 };
    expect(getAreaViewportCoverage(square, 0, { x: 0, y: 0 }, 0, camera, viewport)).toBe(1);
    expect(getAreaViewportCoverage(square, 0, { x: 50, y: 0 }, 0, camera, viewport)).toBe(0.5);
    expect(getAreaViewportCoverage(square, 0, { x: 101, y: 0 }, 0, camera, viewport)).toBe(0);
  });
});

describe("nearest geometry segment", () => {
  it("projects onto a straight path segment", () => {
    const line = new Line({ points: [0, 0, 100, 0, 100, 100] });
    const nearest = nearestGeometrySegment(line, { x: 70, y: 5 });
    expect(nearest?.index).toBe(0);
    expect(nearest?.point.x).toBeCloseTo(70, 3);
    expect(nearest?.point.y).toBeCloseTo(0, 3);
    expect(nearest?.distance).toBeCloseTo(5, 3);
  });

  it("finds the matching interior cubic segment", () => {
    const line = new Line({ points: [0, 0, 100, 100, 200, 0, 300, 100], tension: 0.5 });
    const tension: number[] = line.getTensionPoints();
    const target = Path.getPointOnCubicBezier(0.35, 100, 100, tension[4], tension[5], tension[6], tension[7], 200, 0);
    const nearest = nearestGeometrySegment(line, target);
    expect(nearest?.index).toBe(1);
    expect(nearest?.distance).toBeLessThan(0.001);
  });

  it("finds the closing segment of a straight area", () => {
    const line = new Line({ points: [0, 0, 100, 0, 100, 100, 0, 100], closed: true });
    const nearest = nearestGeometrySegment(line, { x: -3, y: 60 });
    expect(nearest?.index).toBe(3);
    expect(nearest?.point.x).toBeCloseTo(0, 3);
    expect(nearest?.point.y).toBeCloseTo(60, 3);
  });
});