import { Line } from "react-konva";
import type { Point } from "../editor/model/document";
import type { CameraTransform } from "./camera";
import { getSelectionOutline } from "./geometry";

type SelectionOutlineProps = {
  points: Point[];
  smoothness?: number;
  closed?: boolean;
  position: Point;
  rotation: number;
  camera: CameraTransform;
  viewport: { width: number; height: number };
  interfaceScale: number;
};

export default function SelectionOutline({ points, smoothness = 0, closed = false, position, rotation, camera, viewport, interfaceScale }: SelectionOutlineProps) {
  const fragments = getSelectionOutline(points, smoothness, closed, { position, rotation, camera, viewport, clipPadding: Math.max(2, interfaceScale / 2 + 1) });
  return fragments.map((fragment, index) => <Line
    key={index}
    points={fragment.points.flatMap((point) => [point.x, point.y])}
    stroke="#789b50"
    strokeWidth={interfaceScale / camera.scale}
    dash={[4 * interfaceScale / camera.scale, 3 * interfaceScale / camera.scale]}
    dashOffset={fragment.dashOffset % (7 * interfaceScale / camera.scale)}
    listening={false}
  />);
}