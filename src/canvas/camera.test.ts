import { describe, expect, it } from "vitest";
import { pinchCameraAtPoint, screenToProject, zoomCameraAtPoint } from "./camera";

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

  it("clamps zoom to the supported camera range", () => {
    expect(zoomCameraAtPoint({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0 }, 99).scale).toBe(5);
    expect(zoomCameraAtPoint({ x: 0, y: 0, scale: 1 }, { x: 0, y: 0 }, 0.001).scale).toBe(0.1);
  });
});