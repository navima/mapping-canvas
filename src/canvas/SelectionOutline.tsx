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
};

export default function SelectionOutline({ points, smoothness = 0, closed = false, position, rotation, camera, viewport }: SelectionOutlineProps) {
  const fragments = getSelectionOutline(points, smoothness, closed, { position, rotation, camera, viewport });
  return fragments.map((fragment, index) => <Line
    key={index}
    points={fragment.points.flatMap((point) => [point.x, point.y])}
    stroke="#789b50"
    strokeWidth={1 / camera.scale}
    dash={[4 / camera.scale, 3 / camera.scale]}
    dashOffset={fragment.dashOffset % (7 / camera.scale)}
    listening={false}
  />);
}