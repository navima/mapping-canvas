import { describe, expect, it } from "vitest";
import { Line } from "konva/lib/shapes/Line";
import { Path } from "konva/lib/shapes/Path";
import { getAreaGeometry, getAreaViewportCoverage, nearestGeometrySegment } from "./geometry";

describe("area geometry", () => {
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