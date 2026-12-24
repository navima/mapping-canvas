import type { Point } from "../editor/model/document";

export type CameraTransform = Point & { scale: number };

export const minimumCameraScale = 0.1;
export const maximumCameraScale = 40000;

export type DistanceScale = {
  meters: number;
  width: number;
};

export function getDistanceScale(cameraScale: number, metersPerCanvasUnit: number | null, targetWidth = 100): DistanceScale | null {
  if (!metersPerCanvasUnit || !Number.isFinite(metersPerCanvasUnit) || metersPerCanvasUnit <= 0) return null;
  const rawCanvasUnits = targetWidth / cameraScale;
  const rawMeters = rawCanvasUnits * metersPerCanvasUnit;
  const exponent = Math.floor(Math.log10(rawMeters));
  const fraction = rawMeters / (10 ** exponent);
  const niceFraction = fraction < 2 ? 1 : fraction < 5 ? 2 : fraction < 10 ? 5 : 10;
  const meters = niceFraction * (10 ** exponent);
  return { meters, width: meters / metersPerCanvasUnit * cameraScale };
}

export function formatDistanceScale(meters: number): string {
  if (meters >= 1000) return `${(meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} km`;
  if (meters >= 1) return `${meters.toLocaleString(undefined, { maximumFractionDigits: 2 })} m`;
  if (meters >= 0.01) return `${(meters * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} cm`;
  return `${(meters * 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} mm`;
}

export function screenToProject(position: Point, camera: CameraTransform): Point {
  return {
    x: (position.x - camera.x) / camera.scale,
    y: (position.y - camera.y) / camera.scale,
  };
}

export function centerCameraOnBounds(
  camera: CameraTransform,
  bounds: { x: number; y: number; width: number; height: number },
  viewport: { width: number; height: number },
): CameraTransform {
  return {
    ...camera,
    x: viewport.width / 2 - (bounds.x + bounds.width / 2) * camera.scale,
    y: viewport.height / 2 - (bounds.y + bounds.height / 2) * camera.scale,
  };
}

export function zoomCameraAtPoint(
  camera: CameraTransform,
  screenPoint: Point,
  requestedScale: number,
): CameraTransform {
  const scale = Math.max(minimumCameraScale, Math.min(maximumCameraScale, requestedScale));
  const projectPoint = screenToProject(screenPoint, camera);
  return {
    scale,
    x: screenPoint.x - projectPoint.x * scale,
    y: screenPoint.y - projectPoint.y * scale,
  };
}

export function getWheelZoomFactor(deltaY: number, isTrackpadPinch: boolean): number {
  return Math.exp(-deltaY * (isTrackpadPinch ? 0.05 : 0.001));
}

export function panCameraByPixels(
  camera: CameraTransform,
  delta: Point,
): CameraTransform {
  return {
    ...camera,
    x: camera.x - delta.x,
    y: camera.y - delta.y,
  };
}

export function pinchCameraAtPoint(
  projectAnchor: Point,
  screenMidpoint: Point,
  requestedScale: number,
): CameraTransform {
  const scale = Math.max(minimumCameraScale, Math.min(maximumCameraScale, requestedScale));
  return {
    scale,
    x: screenMidpoint.x - projectAnchor.x * scale,
    y: screenMidpoint.y - projectAnchor.y * scale,
  };
}