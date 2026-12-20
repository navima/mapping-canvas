import { Path } from "konva/lib/shapes/Path";
import { Line } from "konva/lib/shapes/Line";
import type { Point } from "../editor/model/document";

export function getAreaGeometry(points: Point[], smoothness: number): { area: number; center: Point } {
  if (points.length === 0) return { area: 0, center: { x: 0, y: 0 } };
  const line = new Line({ points: points.flatMap((point) => [point.x, point.y]), closed: true, tension: smoothness });
  const tensionPoints: number[] = smoothness && points.length > 2 ? line.getTensionPoints() : [];
  const curved = tensionPoints.length === points.length * 6;
  const outline: Point[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    const samples = curved ? 32 : 1;
    for (let sample = 0; sample < samples; sample += 1) {
      const offset = index * 6;
      outline.push(curved
        ? Path.getPointOnCubicBezier(sample / samples, start.x, start.y, tensionPoints[offset], tensionPoints[offset + 1], tensionPoints[offset + 2], tensionPoints[offset + 3], end.x, end.y)
        : start);
    }
  }
  let twiceArea = 0;
  let centerX = 0;
  let centerY = 0;
  const origin = outline[0];
  for (let index = 0; index < outline.length; index += 1) {
    const current = { x: outline[index].x - origin.x, y: outline[index].y - origin.y };
    const nextPoint = outline[(index + 1) % outline.length];
    const next = { x: nextPoint.x - origin.x, y: nextPoint.y - origin.y };
    const cross = current.x * next.y - next.x * current.y;
    twiceArea += cross;
    centerX += (current.x + next.x) * cross;
    centerY += (current.y + next.y) * cross;
  }
  const center = twiceArea === 0
    ? { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length }
    : { x: origin.x + centerX / (3 * twiceArea), y: origin.y + centerY / (3 * twiceArea) };
  return { area: Math.abs(twiceArea) / 2, center };
}

export function nearestGeometrySegment(line: Line, position: Point): { index: number; point: Point; distance: number } | null {
  const coordinates = line.points();
  const points = Array.from({ length: coordinates.length / 2 }, (_, index) => ({ x: coordinates[index * 2], y: coordinates[index * 2 + 1] }));
  const closed = line.closed();
  const curved = line.tension() !== 0 && points.length > 2;
  const tensionPoints: number[] = curved ? line.getTensionPoints() : [];
  if (curved && tensionPoints.length !== (closed ? points.length : points.length - 2) * 6) return null;

  let nearest: { index: number; point: Point; distance: number } | null = null;
  const segmentCount = closed ? points.length : points.length - 1;
  for (let index = 0; index < segmentCount; index += 1) {
    const start = points[index];
    const end = points[(index + 1) % points.length];
    const evaluate = (fraction: number): Point => {
      if (!curved) return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
      if (!closed && (index === 0 || index === segmentCount - 1)) {
        const offset = index === 0 ? 0 : tensionPoints.length - 2;
        return Path.getPointOnQuadraticBezier(fraction, start.x, start.y, tensionPoints[offset], tensionPoints[offset + 1], end.x, end.y);
      }
      const offset = closed ? index * 6 : index * 6 - 2;
      return Path.getPointOnCubicBezier(fraction, start.x, start.y, tensionPoints[offset], tensionPoints[offset + 1], tensionPoints[offset + 2], tensionPoints[offset + 3], end.x, end.y);
    };
    const distanceSquared = (fraction: number) => {
      const point = evaluate(fraction);
      return (point.x - position.x) ** 2 + (point.y - position.y) ** 2;
    };
    const samples = 32;
    for (let sample = 0; sample <= samples; sample += 1) {
      const fraction = sample / samples;
      const distance = distanceSquared(fraction);
      if ((sample > 0 && distance > distanceSquared((sample - 1) / samples)) || (sample < samples && distance > distanceSquared((sample + 1) / samples))) continue;
      let lower = Math.max(0, (sample - 1) / samples);
      let upper = Math.min(1, (sample + 1) / samples);
      for (let iteration = 0; iteration < 24; iteration += 1) {
        const left = lower + (upper - lower) / 3;
        const right = upper - (upper - lower) / 3;
        if (distanceSquared(left) < distanceSquared(right)) upper = right;
        else lower = left;
      }
      const point = evaluate((lower + upper) / 2);
      const actualDistance = Math.hypot(point.x - position.x, point.y - position.y);
      if (Number.isFinite(actualDistance) && (!nearest || actualDistance < nearest.distance)) nearest = { index, point, distance: actualDistance };
    }
  }
  return nearest;
}