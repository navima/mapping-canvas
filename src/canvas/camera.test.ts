import { describe, expect, it } from "vitest";
import { centerCameraOnBounds, formatDistanceScale, getDistanceScale, getWheelZoomFactor, panCameraByPixels, pinchCameraAtPoint, screenToProject, zoomCameraAtPoint } from "./camera";

describe("canvas camera math", () => {
  it("keeps the cursor's project point fixed during wheel zoom", () => {
    const camera = { x: 30, y: -20, scale: 1.5 };
    const cursor = { x: 420, y: 260 };
    const projectPoint = screenToProject(cursor, camera);
    const zoomedCamera = zoomCameraAtPoint(camera, cursor, 2.25);

    expect(screenToProject(cursor, zoomedCamera)).toEqual(projectPoint);
  });

  it("keeps the pinch midpoint's project point fixed while zooming", () => {
    const midpoint = { x: 350, y: 190 };
    const projectAnchor = { x: 120, y: 80 };
    const camera = pinchCameraAtPoint(projectAnchor, midpoint, 2);

    expect(screenToProject(midpoint, camera)).toEqual(projectAnchor);
  });

  it("pans by trackpad pixel deltas without changing zoom", () => {
    const camera = { x: 30, y: -20, scale: 1.5 };
    const panned = panCameraByPixels(camera, { x: 24, y: -16 });

    expect(panned).toEqual({ x: 6, y: -4, scale: 1.5 });
  });

  it("makes small trackpad pinch deltas zoom comparably to a mouse-wheel notch", () => {
    expect(getWheelZoomFactor(-2, true)).toBeCloseTo(getWheelZoomFactor(-100, false));
  });

  it("centers object bounds in the viewport without changing zoom", () => {
    const camera = { x: 30, y: -20, scale: 1.5 };
    const bounds = { x: 100, y: 40, width: 80, height: 60 };
    const viewport = { width: 800, height: 600 };
    const centered = centerCameraOnBounds(camera, bounds, viewport);

    expect(centered.scale).toBe(camera.scale);
    expect(screenToProject({ x: viewport.width / 2, y: viewport.height / 2 }, centered)).toEqual({ x: 140, y: 70 });
  });

  it("clamps zoom to the supported camera range", () => {
    expect(zoomCameraAtPoint({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0 }, 400000).scale).toBe(40000);
    expect(zoomCameraAtPoint({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0 }, 0.001).scale).toBe(0.1);
  });

  it("creates a readable distance scale and formats metric units", () => {
    const scale = getDistanceScale(1, 1);

    expect(scale).toEqual({ meters: 100, width: 100 });
    expect(formatDistanceScale(100)).toBe("100 m");
    expect(formatDistanceScale(1500)).toBe("1.5 km");
  });

  it("applies meters-per-canvas-unit in the correct direction", () => {
    expect(getDistanceScale(1, 0.01)).toEqual({ meters: 1, width: 100 });
    expect(getDistanceScale(2, 0.01)).toEqual({ meters: 0.5, width: 100 });
  });

  it("does not exceed the target bar length when rounding", () => {
    expect(getDistanceScale(1, 3)).toEqual({ meters: 200, width: 200 / 3 });
  });

  it("returns no distance scale without calibration", () => {
    expect(getDistanceScale(1, null)).toBeNull();
  });
});