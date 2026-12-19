import { describe, expect, it } from "vitest";
import { Line } from "konva/lib/shapes/Line";
import { Path } from "konva/lib/shapes/Path";
import { nearestGeometrySegment } from "./geometry";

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