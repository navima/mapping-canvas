import type { Point } from "../editor/model/document";

export type CameraTransform = Point & { scale: number };

export const minimumCameraScale = 0.1;
export const maximumCameraScale = 5;

export function screenToProject(position: Point, camera: CameraTransform): Point {
  return {
    x: (position.x - camera.x) / camera.scale,
    y: (position.y - camera.y) / camera.scale,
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