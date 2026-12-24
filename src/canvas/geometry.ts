import { Path } from "konva/lib/shapes/Path";
import { Line } from "konva/lib/shapes/Line";
import type { Point } from "../editor/model/document";

export type CullingBounds = { minX: number; minY: number; maxX: number; maxY: number; screenPadding: number };

export function getGeometryCullingBounds(points: Point[], smoothness: number, position: Point, rotation: number, closed: boolean): Omit<CullingBounds, "screenPadding"> {
  const coordinates = points.flatMap((point) => [point.x, point.y]);
  const line = smoothness > 0 && points.length > 2 ? new Line({ points: coordinates, tension: smoothness, closed }) : null;
  const controlPoints = line?.getTensionPoints() ?? [];
  const angle = rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const bounds = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const list of [coordinates, controlPoints]) {
    for (let index = 0; index < list.length; index += 2) {
      const x = position.x + list[index] * cosine - list[index + 1] * sine;
      const y = position.y + list[index] * sine + list[index + 1] * cosine;
      bounds.minX = Math.min(bounds.minX, x);
      bounds.minY = Math.min(bounds.minY, y);
      bounds.maxX = Math.max(bounds.maxX, x);
      bounds.maxY = Math.max(bounds.maxY, y);
    }
  }
  return bounds;
}

export function isOutsideViewport(bounds: CullingBounds, camera: { x: number; y: number; scale: number }, viewport: { width: number; height: number }): boolean {
  if (viewport.width <= 0 || viewport.height <= 0) return false;
  return camera.x + bounds.maxX * camera.scale + bounds.screenPadding < 0
    || camera.x + bounds.minX * camera.scale - bounds.screenPadding > viewport.width
    || camera.y + bounds.maxY * camera.scale + bounds.screenPadding < 0
    || camera.y + bounds.minY * camera.scale - bounds.screenPadding > viewport.height;
}

function getAreaOutline(points: Point[], smoothness: number): Point[] {
  if (points.length === 0) return [];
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
  return outline;
}

export function isPointInArea(point: Point, points: Point[], smoothness: number, position: Point, rotation: number): boolean {
  const angle = rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const deltaX = point.x - position.x;
  const deltaY = point.y - position.y;
  const localPoint = { x: deltaX * cosine + deltaY * sine, y: -deltaX * sine + deltaY * cosine };
  const outline = getAreaOutline(points, smoothness);
  if (outline.length < 3) return false;
  let winding = 0;
  for (let index = 0; index < outline.length; index += 1) {
    const start = outline[index];
    const end = outline[(index + 1) % outline.length];
    const edgeX = end.x - start.x;
    const edgeY = end.y - start.y;
    const cross = edgeX * (localPoint.y - start.y) - edgeY * (localPoint.x - start.x);
    const lengthSquared = edgeX * edgeX + edgeY * edgeY;
    const projection = (localPoint.x - start.x) * edgeX + (localPoint.y - start.y) * edgeY;
    if (lengthSquared > 0 && Math.abs(cross) <= 1e-9 * Math.sqrt(lengthSquared) && projection >= 0 && projection <= lengthSquared) return true;
    if (start.y <= localPoint.y && end.y > localPoint.y && cross > 0) winding += 1;
    if (start.y > localPoint.y && end.y <= localPoint.y && cross < 0) winding -= 1;
  }
  return winding !== 0;
}

export function getAreaScreenSize(points: Point[], smoothness: number, rotation: number, scale: number): number {
  const outline = getAreaOutline(points, smoothness);
  if (outline.length === 0) return 0;
  const angle = rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of outline) {
    const x = point.x * cosine - point.y * sine;
    const y = point.x * sine + point.y * cosine;
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  return Math.max(maxX - minX, maxY - minY) * scale;
}

export function getImageScreenSize(width: number, height: number, rotation: number, scale: number): number {
  const angle = rotation * Math.PI / 180;
  const cosine = Math.abs(Math.cos(angle));
  const sine = Math.abs(Math.sin(angle));
  return Math.max(width * cosine + height * sine, width * sine + height * cosine) * scale;
}

function getPolygonArea(points: Point[]): number {
  if (points.length < 3) return 0;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index += 1) {
    const current = points[index];
    const next = points[(index + 1) % points.length];
    twiceArea += current.x * next.y - next.x * current.y;
  }
  return Math.abs(twiceArea) / 2;
}

function clipPolygonAtBoundary(points: Point[], axis: "x" | "y", boundary: number, keepGreater: boolean): Point[] {
  if (points.length === 0) return [];
  const isInside = (point: Point) => keepGreater ? point[axis] >= boundary : point[axis] <= boundary;
  const clipped: Point[] = [];
  let previous = points[points.length - 1];
  for (const current of points) {
    const previousInside = isInside(previous);
    const currentInside = isInside(current);
    if (previousInside !== currentInside) {
      const fraction = (boundary - previous[axis]) / (current[axis] - previous[axis]);
      clipped.push({
        x: previous.x + (current.x - previous.x) * fraction,
        y: previous.y + (current.y - previous.y) * fraction,
      });
    }
    if (currentInside) clipped.push(current);
    previous = current;
  }
  return clipped;
}

export function getAreaViewportCoverage(
  points: Point[],
  smoothness: number,
  position: Point,
  rotation: number,
  camera: { x: number; y: number; scale: number },
  viewport: { width: number; height: number },
): number {
  if (viewport.width <= 0 || viewport.height <= 0) return 0;
  const radians = rotation * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  let visibleOutline = getAreaOutline(points, smoothness).map((point) => ({
    x: camera.x + (position.x + point.x * cosine - point.y * sine) * camera.scale,
    y: camera.y + (position.y + point.x * sine + point.y * cosine) * camera.scale,
  }));
  visibleOutline = clipPolygonAtBoundary(visibleOutline, "x", 0, true);
  visibleOutline = clipPolygonAtBoundary(visibleOutline, "x", viewport.width, false);
  visibleOutline = clipPolygonAtBoundary(visibleOutline, "y", 0, true);
  visibleOutline = clipPolygonAtBoundary(visibleOutline, "y", viewport.height, false);
  return Math.min(1, getPolygonArea(visibleOutline) / (viewport.width * viewport.height));
}

export function getAreaGeometry(points: Point[], smoothness: number): { area: number; center: Point } {
  if (points.length === 0) return { area: 0, center: { x: 0, y: 0 } };
  const outline = getAreaOutline(points, smoothness);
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

function sampleOpenPath(points: Point[], smoothness: number, samplesPerSegment = 32): Point[] {
  if (points.length < 2) return [];
  const line = new Line({ points: points.flatMap((point) => [point.x, point.y]), tension: smoothness });
  const tensionPoints = smoothness && points.length > 2 ? line.getTensionPoints() : [];
  const curved = smoothness !== 0 && points.length > 2 && tensionPoints.length === (points.length - 2) * 6;
  const samples: Point[] = [];

  for (let index = 0; index < points.length - 1; index += 1) {
    const start = points[index];
    const end = points[index + 1];
    for (let sample = index === 0 ? 0 : 1; sample <= samplesPerSegment; sample += 1) {
      const fraction = sample / samplesPerSegment;
      if (!curved) {
        samples.push({ x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction });
      } else if (index === 0) {
        samples.push(Path.getPointOnQuadraticBezier(fraction, start.x, start.y, tensionPoints[0], tensionPoints[1], end.x, end.y));
      } else if (index === points.length - 2) {
        const offset = tensionPoints.length - 2;
        samples.push(Path.getPointOnQuadraticBezier(fraction, start.x, start.y, tensionPoints[offset], tensionPoints[offset + 1], end.x, end.y));
      } else {
        const offset = index * 6 - 2;
        samples.push(Path.getPointOnCubicBezier(fraction, start.x, start.y, tensionPoints[offset], tensionPoints[offset + 1], tensionPoints[offset + 2], tensionPoints[offset + 3], end.x, end.y));
      }
    }
  }
  return samples;
}

export function getPathLength(points: Point[], smoothness: number): number {
  const samples = sampleOpenPath(points, smoothness);
  const distances = getPathDistances(samples);
  return distances[distances.length - 1] ?? 0;
}

function getPathDistances(points: Point[]): number[] {
  const distances = [0];
  for (let index = 1; index < points.length; index += 1) {
    distances.push(distances[index - 1] + Math.hypot(points[index].x - points[index - 1].x, points[index].y - points[index - 1].y));
  }
  return distances;
}

export function clipSelectionOutline(points: Point[], viewport: { width: number; height: number }, padding = 2): { points: Point[]; dashOffset: number }[] {
  if (viewport.width <= 0 || viewport.height <= 0) return [];
  const fragments: { points: Point[]; dashOffset: number }[] = [];
  let distance = 0;
  let fragment: { points: Point[]; dashOffset: number } | null = null;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1];
    const end = points[index];
    const deltaX = end.x - start.x;
    const deltaY = end.y - start.y;
    const length = Math.hypot(deltaX, deltaY);
    let first = 0;
    let last = 1;
    for (const [direction, offset] of [[-deltaX, start.x + padding], [deltaX, viewport.width + padding - start.x], [-deltaY, start.y + padding], [deltaY, viewport.height + padding - start.y]]) {
      if (direction === 0) {
        if (offset < 0) {
          first = 1;
          last = 0;
        }
      } else if (direction < 0) first = Math.max(first, offset / direction);
      else last = Math.min(last, offset / direction);
    }
    if (first <= last && length > 0) {
      const visibleStart = { x: start.x + first * deltaX, y: start.y + first * deltaY };
      const visibleEnd = { x: start.x + last * deltaX, y: start.y + last * deltaY };
      if (!fragment || first > 0) {
        fragment = { points: [visibleStart], dashOffset: distance + first * length };
        fragments.push(fragment);
      }
      fragment.points.push(visibleEnd);
      if (last < 1) fragment = null;
    } else fragment = null;
    distance += length;
  }
  return fragments;
}

export function getSelectionOutline(
  points: Point[],
  smoothness: number,
  closed: boolean,
  transform: { position: Point; rotation: number; camera: { x: number; y: number; scale: number }; viewport: { width: number; height: number }; clipPadding?: number },
): { points: Point[]; dashOffset: number }[] {
  if (points.length < 2) return [];
  const { position, camera, viewport } = transform;
  const clipPadding = transform.clipPadding ?? 2;
  const angle = transform.rotation * Math.PI / 180;
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const toScreen = (point: Point): Point => ({
    x: camera.x + (position.x + point.x * cosine - point.y * sine) * camera.scale,
    y: camera.y + (position.y + point.x * sine + point.y * cosine) * camera.scale,
  });
  const toLocal = (point: Point): Point => {
    const x = (point.x - camera.x) / camera.scale - position.x;
    const y = (point.y - camera.y) / camera.scale - position.y;
    return { x: x * cosine + y * sine, y: -x * sine + y * cosine };
  };
  const screenPoints = points.map(toScreen);
  const outline = [screenPoints[0]];
  const addCurve = (controlPoints: Point[], depth = 0) => {
    if (controlPoints.some((point) => !Number.isFinite(point.x) || !Number.isFinite(point.y))) return;
    const start = controlPoints[0];
    const end = controlPoints[controlPoints.length - 1];
    const outside = controlPoints.every((point) => point.x < -clipPadding) || controlPoints.every((point) => point.x > viewport.width + clipPadding)
      || controlPoints.every((point) => point.y < -clipPadding) || controlPoints.every((point) => point.y > viewport.height + clipPadding);
    const chord = Math.hypot(end.x - start.x, end.y - start.y);
    const polygonLength = controlPoints.slice(1).reduce((sum, point, index) => sum + Math.hypot(point.x - controlPoints[index].x, point.y - controlPoints[index].y), 0);
    const deviation = chord === 0 ? polygonLength : Math.max(...controlPoints.map((point) => Math.abs((end.x - start.x) * (start.y - point.y) - (start.x - point.x) * (end.y - start.y)) / chord));
    if (outside || depth >= 24 || (polygonLength - chord < 0.1 && deviation < 0.2)) {
      outline.push(end);
      return;
    }
    const levels = [controlPoints];
    while (levels[levels.length - 1].length > 1) {
      const previous = levels[levels.length - 1];
      levels.push(previous.slice(1).map((point, index) => ({ x: (previous[index].x + point.x) / 2, y: (previous[index].y + point.y) / 2 })));
    }
    addCurve(levels.map((level) => level[0]), depth + 1);
    addCurve(levels.map((level) => level[level.length - 1]).reverse(), depth + 1);
  };
  const line = new Line({ points: points.flatMap((point) => [point.x, point.y]), tension: smoothness, closed });
  const tension: number[] = smoothness && points.length > 2 ? line.getTensionPoints() : [];
  if (smoothness !== 0 && points.length > 2 && tension.length === (closed ? points.length * 6 : (points.length - 2) * 6)) {
    for (let index = 0; index < (closed ? points.length : points.length - 1); index += 1) {
      const start = screenPoints[index];
      const end = screenPoints[(index + 1) % points.length];
      const controls = closed
        ? [toScreen({ x: tension[index * 6], y: tension[index * 6 + 1] }), toScreen({ x: tension[index * 6 + 2], y: tension[index * 6 + 3] })]
        : index === 0
          ? [toScreen({ x: tension[0], y: tension[1] })]
          : index === points.length - 2
            ? [toScreen({ x: tension[tension.length - 2], y: tension[tension.length - 1] })]
            : [toScreen({ x: tension[index * 6 - 2], y: tension[index * 6 - 1] }), toScreen({ x: tension[index * 6], y: tension[index * 6 + 1] })];
      addCurve([start, ...controls, end]);
    }
  } else {
    outline.push(...screenPoints.slice(1));
    if (closed) outline.push(screenPoints[0]);
  }
  return clipSelectionOutline(outline, viewport, clipPadding).map((fragment) => ({
    points: fragment.points.map(toLocal),
    dashOffset: fragment.dashOffset / camera.scale,
  }));
}

function pointAtPathDistance(points: Point[], distances: number[], distance: number): Point {
  const found = distances.findIndex((value) => value >= distance);
  const index = Math.max(0, Math.min(points.length - 2, found < 0 ? points.length - 2 : found - 1));
  const segmentLength = distances[index + 1] - distances[index];
  const fraction = segmentLength > 0 ? (distance - distances[index]) / segmentLength : 0;
  return {
    x: points[index].x + (points[index + 1].x - points[index].x) * fraction,
    y: points[index].y + (points[index + 1].y - points[index].y) * fraction,
  };
}

export function getVisiblePathPoints(
  points: Point[],
  smoothness: number,
  transform: { position: Point; rotation: number; camera: { x: number; y: number; scale: number }; viewport: { width: number; height: number } },
): Point[] {
  if (transform.viewport.width <= 0 || transform.viewport.height <= 0) return [];
  const samples = sampleOpenPath(points, smoothness);
  const radians = transform.rotation * Math.PI / 180;
  const cosine = Math.cos(radians);
  const sine = Math.sin(radians);
  const toScreen = (point: Point) => ({
    x: transform.camera.x + (transform.position.x + point.x * cosine - point.y * sine) * transform.camera.scale,
    y: transform.camera.y + (transform.position.y + point.x * sine + point.y * cosine) * transform.camera.scale,
  });
  const fragments: Point[][] = [];
  let fragment: Point[] = [];
  const finishFragment = () => {
    if (fragment.length > 1) fragments.push(fragment);
    fragment = [];
  };

  for (let index = 0; index < samples.length - 1; index += 1) {
    const start = samples[index];
    const end = samples[index + 1];
    const screenStart = toScreen(start);
    const screenEnd = toScreen(end);
    const deltaX = screenEnd.x - screenStart.x;
    const deltaY = screenEnd.y - screenStart.y;
    let first = 0;
    let last = 1;
    let intersects = true;
    const boundaries: [number, number][] = [
      [-deltaX, screenStart.x],
      [deltaX, transform.viewport.width - screenStart.x],
      [-deltaY, screenStart.y],
      [deltaY, transform.viewport.height - screenStart.y],
    ];
    for (const [direction, distance] of boundaries) {
      if (direction === 0) {
        if (distance < 0) intersects = false;
      } else {
        const fraction = distance / direction;
        if (direction < 0) first = Math.max(first, fraction);
        else last = Math.min(last, fraction);
        if (first > last) intersects = false;
      }
    }
    if (!intersects || last - first < 1e-9) {
      finishFragment();
      continue;
    }

    const visibleStart = { x: start.x + (end.x - start.x) * first, y: start.y + (end.y - start.y) * first };
    const visibleEnd = { x: start.x + (end.x - start.x) * last, y: start.y + (end.y - start.y) * last };
    const previous = fragment[fragment.length - 1];
    if (!previous || Math.hypot(previous.x - visibleStart.x, previous.y - visibleStart.y) > 1e-5) {
      finishFragment();
      fragment.push(visibleStart);
    }
    fragment.push(visibleEnd);
    if (last < 1 - 1e-9) finishFragment();
  }
  finishFragment();

  let longest: Point[] = [];
  let longestLength = 0;
  for (const candidate of fragments) {
    const distances = getPathDistances(candidate);
    const length = distances[distances.length - 1];
    if (length > longestLength) {
      longest = candidate;
      longestLength = length;
    }
  }
  return longest;
}

export function getPathTextPoints(points: Point[], alignment: "left" | "center" | "right", halfTextWidth: number): Point[] {
  if (points.length < 2) return points;
  const distances = getPathDistances(points);
  const totalLength = distances[distances.length - 1];
  if (totalLength <= 2 * halfTextWidth) return points;
  const startDistance = alignment === "left" ? totalLength / 2 - halfTextWidth : 0;
  const endDistance = alignment === "right" ? totalLength / 2 + halfTextWidth : totalLength;
  return [
    pointAtPathDistance(points, distances, startDistance),
    ...points.filter((_, index) => distances[index] > startDistance && distances[index] < endDistance),
    pointAtPathDistance(points, distances, endDistance),
  ];
}

export function getUprightPathTextPoints(points: Point[]): Point[] {
  if (points.length < 2) return points;
  const distances = getPathDistances(points);
  const totalLength = distances[distances.length - 1];
  const midpoint = totalLength / 2;
  const offset = Math.min(midpoint, Math.max(0.5, totalLength * 0.01));
  const before = pointAtPathDistance(points, distances, midpoint - offset);
  const after = pointAtPathDistance(points, distances, midpoint + offset);
  return after.x < before.x ? [...points].reverse() : points;
}

export function getPathTextData(points: Point[], smoothness: number): string {
  if (points.length < 2) return "";
  const line = new Line({ points: points.flatMap((point) => [point.x, point.y]), tension: smoothness });
  const tensionPoints = smoothness && points.length > 2 ? line.getTensionPoints() : [];
  const curved = smoothness !== 0 && points.length > 2 && tensionPoints.length === (points.length - 2) * 6;
  let data = `M ${points[0].x} ${points[0].y}`;

  for (let index = 0; index < points.length - 1; index += 1) {
    const end = points[index + 1];
    if (!curved) {
      data += ` L ${end.x} ${end.y}`;
    } else if (index === 0) {
      data += ` Q ${tensionPoints[0]} ${tensionPoints[1]} ${end.x} ${end.y}`;
    } else if (index === points.length - 2) {
      const offset = tensionPoints.length - 2;
      data += ` Q ${tensionPoints[offset]} ${tensionPoints[offset + 1]} ${end.x} ${end.y}`;
    } else {
      const offset = index * 6 - 2;
      data += ` C ${tensionPoints[offset]} ${tensionPoints[offset + 1]} ${tensionPoints[offset + 2]} ${tensionPoints[offset + 3]} ${end.x} ${end.y}`;
    }
  }
  return data;
}

export function getPathLabelRibbon(points: Point[], smoothness: number, width: number, height: number, alignment: "left" | "center" | "right"): Point[] {
  if (points.length < 2 || width <= 0 || height <= 0) return [];
  const samples = sampleOpenPath(points, smoothness, 24);
  const distances = getPathDistances(samples);
  const totalLength = distances[distances.length - 1];
  if (totalLength === 0) return [];
  const span = Math.min(totalLength, width);
  const startDistance = alignment === "left" ? 0 : alignment === "right" ? totalLength - span : (totalLength - span) / 2;
  const endDistance = startDistance + span;
  const centerline = [pointAtPathDistance(samples, distances, startDistance), ...samples.filter((_, index) => distances[index] > startDistance && distances[index] < endDistance), pointAtPathDistance(samples, distances, endDistance)];
  const halfHeight = height / 2;
  const upper: Point[] = [];
  const lower: Point[] = [];
  for (let index = 0; index < centerline.length; index += 1) {
    const previous = centerline[Math.max(0, index - 1)];
    const next = centerline[Math.min(centerline.length - 1, index + 1)];
    const length = Math.hypot(next.x - previous.x, next.y - previous.y) || 1;
    const normal = { x: -(next.y - previous.y) / length, y: (next.x - previous.x) / length };
    upper.push({ x: centerline[index].x + normal.x * halfHeight, y: centerline[index].y + normal.y * halfHeight });
    lower.push({ x: centerline[index].x - normal.x * halfHeight, y: centerline[index].y - normal.y * halfHeight });
  }
  return [...upper, ...lower.reverse()];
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