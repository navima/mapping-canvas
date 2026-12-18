import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Group, Layer, Line, Rect, Stage, Text } from "react-konva";
import type { Point, ProjectDocument } from "../editor/model/document";
import { pinchCameraAtPoint, screenToProject, zoomCameraAtPoint, type CameraTransform } from "./camera";

const gridSpacing = 48;

type Tool = "select" | "label" | "pan";
type PointerInteraction = {
  pointerId: number;
  tool: Tool;
  start: Point;
  objectId: string | null;
  origin: Point | null;
  cameraOrigin: CameraTransform | null;
  moved: boolean;
};
type PinchInteraction = {
  pointerIds: [number, number];
  startDistance: number;
  startScale: number;
  projectAnchor: Point;
};
type CanvasHitEvent = {
  target: {
    getClassName: () => string;
    id: () => string;
    getStage: () => { getPointerPosition: () => Point | null } | null;
  };
  currentTarget: { getClassName: () => string; id: () => string };
};

const hitLoggingEnabled = new URLSearchParams(globalThis.location.search).get("debugHits") === "1";
const textMeasurementContext = globalThis.document.createElement("canvas").getContext("2d");

function getLabelCollider(text: string, fontSize: number) {
  if (textMeasurementContext) textMeasurementContext.font = `${fontSize}px "DM Sans"`;
  const textWidth = textMeasurementContext?.measureText(text).width ?? text.length * fontSize * 0.7;
  return {
    width: Math.max(fontSize, textWidth) + 20,
    height: Math.max(fontSize * 1.5, 26) + 10,
  };
}

function logHitDetection(phase: string, event: CanvasHitEvent, activeTool: Tool, objectId?: string) {
  if (!hitLoggingEnabled) return;
  const stage = event.target.getStage();
  console.debug(`[canvas-hit] ${JSON.stringify({
    phase,
    activeTool,
    objectId: objectId ?? null,
    targetClass: event.target.getClassName(),
    targetId: event.target.id() || null,
    currentTargetClass: event.currentTarget.getClassName(),
    currentTargetId: event.currentTarget.id() || null,
    pointer: stage?.getPointerPosition() ?? null,
  })}`);
}

function logPointerHitDetection(phase: string, activeTool: Tool, pointer: Point, objectId: string | null, domTarget: string) {
  if (!hitLoggingEnabled) return;
  console.debug(`[canvas-hit] ${JSON.stringify({ phase, activeTool, objectId, domTarget, pointer })}`);
}

type CanvasViewportProps = {
  document: ProjectDocument;
  camera: CameraTransform;
  activeTool: Tool;
  selectedObjectId: string | null;
  draftText: { objectId: string; text: string } | null;
  draftRotation: { objectId: string; rotation: number } | null;
  onSelect: (objectId: string | null) => void;
  onFocusLabel: (objectId: string) => void;
  onCreateLabel: (position: Point) => void;
  onMoveObject: (objectId: string, position: Point) => void;
  onCameraChange: (camera: CameraTransform) => void;
};

export default function CanvasViewport({
  document,
  camera,
  activeTool,
  selectedObjectId,
  draftText,
  draftRotation,
  onSelect,
  onFocusLabel,
  onCreateLabel,
  onMoveObject,
  onCameraChange,
}: CanvasViewportProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [dragPreview, setDragPreview] = useState<{ objectId: string; position: Point } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const interactionRef = useRef<PointerInteraction | null>(null);
  const activeTouchPointersRef = useRef(new Map<number, Point>());
  const pinchRef = useRef<PinchInteraction | null>(null);
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      const bounds = container.getBoundingClientRect();
      const pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const currentCamera = cameraRef.current;
      const scaleFactor = Math.exp(-event.deltaY * 0.001);
      onCameraChange(zoomCameraAtPoint(currentCamera, pointer, currentCamera.scale * scaleFactor));
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [onCameraChange]);

  const gridOrigin = {
    x: Math.floor(-camera.x / camera.scale / gridSpacing) * gridSpacing,
    y: Math.floor(-camera.y / camera.scale / gridSpacing) * gridSpacing,
  };
  const verticalLines = Array.from({ length: Math.ceil(size.width / (gridSpacing * camera.scale)) + 2 }, (_, index) => {
    const x = gridOrigin.x + index * gridSpacing;
    return <Line key={`v-${index}`} points={[x, 0, x, size.height]} stroke="#e7ebe5" strokeWidth={1} listening={false} />;
  });
  const horizontalLines = Array.from({ length: Math.ceil(size.height / (gridSpacing * camera.scale)) + 2 }, (_, index) => {
    const y = gridOrigin.y + index * gridSpacing;
    return <Line key={`h-${index}`} points={[0, y, size.width, y]} stroke="#e7ebe5" strokeWidth={1} listening={false} />;
  });
  const labels = document.layers.flatMap((layer) =>
    layer.visible
      ? document.objects
          .filter((object) => object.type === "label" && object.layerId === layer.id)
          .sort((left, right) => left.zOrder - right.zOrder)
      : [],
  );
  const labelDescriptions = labels.map((object) => {
    if (object.type !== "label") return "";
    return draftText?.objectId === object.id ? draftText.text : object.text;
  }).filter(Boolean);

  function getCanvasPosition(event: ReactPointerEvent<HTMLDivElement>): Point {
    const bounds = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
  }

  function toProjectPosition(position: Point): Point {
    return screenToProject(position, camera);
  }

  function getTouchMidpoint(first: Point, second: Point): Point {
    return { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
  }

  function getTouchDistance(first: Point, second: Point): number {
    return Math.hypot(second.x - first.x, second.y - first.y);
  }

  function findLabelAtPoint(position: Point) {
    for (const layer of [...document.layers].reverse()) {
      if (!layer.visible) continue;
      const layerLabels = document.objects
        .filter((object) => object.type === "label" && object.layerId === layer.id)
        .sort((left, right) => right.zOrder - left.zOrder);

      for (const label of layerLabels) {
        if (label.type !== "label") continue;
        const text = draftText?.objectId === label.id ? draftText.text : label.text;
        const rotation = draftRotation?.objectId === label.id ? draftRotation.rotation : label.rotation;
        const collider = getLabelCollider(text, label.fontSize);
        const angle = (-rotation * Math.PI) / 180;
        const deltaX = position.x - label.position.x;
        const deltaY = position.y - label.position.y;
        const localX = deltaX * Math.cos(angle) - deltaY * Math.sin(angle);
        const localY = deltaX * Math.sin(angle) + deltaY * Math.cos(angle);

        if (localX >= -10 && localX <= collider.width - 10 && localY >= -5 && localY <= collider.height - 5) {
          return label;
        }
      }
    }
    return null;
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    const rightButtonPan = event.pointerType === "mouse" && event.button === 2;
    if (event.pointerType === "mouse" && event.button !== 0 && !rightButtonPan) return;
    const interactionTool = rightButtonPan ? "pan" : activeTool;
    const screenPosition = getCanvasPosition(event);
    if (event.pointerType === "touch") {
      activeTouchPointersRef.current.set(event.pointerId, screenPosition);
      if (pinchRef.current) {
        event.currentTarget.setPointerCapture(event.pointerId);
        return;
      }
      if (activeTouchPointersRef.current.size >= 2) {
        const pointerIds = [...activeTouchPointersRef.current.keys()].slice(0, 2) as [number, number];
        const first = activeTouchPointersRef.current.get(pointerIds[0]);
        const second = activeTouchPointersRef.current.get(pointerIds[1]);
        if (first && second) {
          const midpoint = getTouchMidpoint(first, second);
          pinchRef.current = {
            pointerIds,
            startDistance: getTouchDistance(first, second),
            startScale: camera.scale,
            projectAnchor: screenToProject(midpoint, camera),
          };
          interactionRef.current = null;
          setDragPreview(null);
          setIsPanning(false);
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }
    }
    if (pinchRef.current || interactionRef.current) return;

    const projectPosition = toProjectPosition(screenPosition);
    const hitLabel = findLabelAtPoint(projectPosition);
    logPointerHitDetection("pointerdown:manual-hit", interactionTool, projectPosition, hitLabel?.id ?? null, (event.target as HTMLElement).tagName);
    interactionRef.current = {
      pointerId: event.pointerId,
      tool: interactionTool,
      start: screenPosition,
      objectId: interactionTool === "select" ? hitLabel?.id ?? null : null,
      origin: interactionTool === "select" && hitLabel ? hitLabel.position : null,
      cameraOrigin: camera,
      moved: false,
    };
    if (interactionTool === "select" && hitLabel) onSelect(hitLabel.id);
    if (interactionTool === "pan") setIsPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const position = getCanvasPosition(event);
    if (event.pointerType === "touch" && activeTouchPointersRef.current.has(event.pointerId)) {
      activeTouchPointersRef.current.set(event.pointerId, position);
    }
    const pinch = pinchRef.current;
    if (pinch) {
      const first = activeTouchPointersRef.current.get(pinch.pointerIds[0]);
      const second = activeTouchPointersRef.current.get(pinch.pointerIds[1]);
      if (!first || !second || pinch.startDistance === 0) return;
      const distance = getTouchDistance(first, second);
      onCameraChange(pinchCameraAtPoint(
        pinch.projectAnchor,
        getTouchMidpoint(first, second),
        pinch.startScale * distance / pinch.startDistance,
      ));
      return;
    }

    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;
    if (!interaction.moved && Math.hypot(position.x - interaction.start.x, position.y - interaction.start.y) < 3) return;
    interaction.moved = true;
    if (interaction.tool === "pan" && interaction.cameraOrigin) {
      onCameraChange({
        ...interaction.cameraOrigin,
        x: interaction.cameraOrigin.x + position.x - interaction.start.x,
        y: interaction.cameraOrigin.y + position.y - interaction.start.y,
      });
    } else if (interaction.tool === "select" && interaction.objectId && interaction.origin) {
      setDragPreview({
        objectId: interaction.objectId,
        position: {
          x: interaction.origin.x + (position.x - interaction.start.x) / (interaction.cameraOrigin?.scale ?? camera.scale),
          y: interaction.origin.y + (position.y - interaction.start.y) / (interaction.cameraOrigin?.scale ?? camera.scale),
        },
      });
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (pinchRef.current) {
      activeTouchPointersRef.current.delete(event.pointerId);
      pinchRef.current = null;
      interactionRef.current = null;
      setDragPreview(null);
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    if (event.pointerType === "touch") activeTouchPointersRef.current.delete(event.pointerId);
    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;

    const position = getCanvasPosition(event);
    logPointerHitDetection("pointerup:commit", interaction.tool, toProjectPosition(position), interaction.objectId, (event.target as HTMLElement).tagName);
    interactionRef.current = null;

    if (interaction.tool === "pan" && interaction.cameraOrigin && interaction.moved) {
      onCameraChange({
        ...interaction.cameraOrigin,
        x: interaction.cameraOrigin.x + position.x - interaction.start.x,
        y: interaction.cameraOrigin.y + position.y - interaction.start.y,
      });
    } else if (interaction.tool === "label" && !interaction.moved) {
      onCreateLabel(toProjectPosition(position));
    } else if (interaction.tool === "select" && interaction.objectId && interaction.origin && interaction.moved) {
      onMoveObject(interaction.objectId, {
        x: interaction.origin.x + (position.x - interaction.start.x) / (interaction.cameraOrigin?.scale ?? camera.scale),
        y: interaction.origin.y + (position.y - interaction.start.y) / (interaction.cameraOrigin?.scale ?? camera.scale),
      });
    } else if (interaction.tool === "select" && !interaction.objectId && !interaction.moved) {
      onSelect(null);
    }

    setDragPreview(null);
    setIsPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "touch") activeTouchPointersRef.current.delete(event.pointerId);
    if (pinchRef.current) {
      pinchRef.current = null;
      interactionRef.current = null;
      setDragPreview(null);
      setIsPanning(false);
      return;
    }
    logPointerHitDetection("pointercancel", activeTool, getCanvasPosition(event), interactionRef.current?.objectId ?? null, (event.target as HTMLElement).tagName);
    const interaction = interactionRef.current;
    interactionRef.current = null;
    if (interaction?.tool === "pan" && interaction.cameraOrigin) onCameraChange(interaction.cameraOrigin);
    setDragPreview(null);
    setIsPanning(false);
  }

  return (
    <div
      className={`canvas-host ${activeTool === "pan" ? "is-pan-tool" : ""} ${isPanning ? "is-panning" : ""}`}
      ref={containerRef}
      data-canvas-host
      role="group"
      aria-label={`Map canvas${labelDescriptions.length ? `, labels: ${labelDescriptions.join(", ")}` : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onContextMenu={(event) => event.preventDefault()}
      onDoubleClick={(event) => {
        if (activeTool !== "select") return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const screenPosition = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        const position = toProjectPosition(screenPosition);
        const label = findLabelAtPoint(position);
        logPointerHitDetection("doubleclick:focus-label", activeTool, position, label?.id ?? null, (event.target as HTMLElement).tagName);
        if (!label) return;
        event.preventDefault();
        onSelect(label.id);
        onFocusLabel(label.id);
      }}
    >
      {size.width > 0 && size.height > 0 && (
        <Stage
          width={size.width}
          height={size.height}
          onMouseDown={(event) => logHitDetection("stage:mousedown", event, activeTool)}
          onTouchStart={(event) => logHitDetection("stage:touchstart", event, activeTool)}
          onClick={(event) => logHitDetection("stage:click", event, activeTool)}
          onTap={(event) => logHitDetection("stage:tap", event, activeTool)}
        >
          <Layer>
            <Group x={camera.x} y={camera.y} scaleX={camera.scale} scaleY={camera.scale}>
              {verticalLines}
              {horizontalLines}
              {labels.map((object) => {
              if (object.type !== "label") return null;
              const text = draftText?.objectId === object.id ? draftText.text : object.text;
              const rotation = draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation;
              const collider = getLabelCollider(text, object.fontSize);
              const selected = selectedObjectId === object.id;
              const position = dragPreview?.objectId === object.id ? dragPreview.position : object.position;

              return (
                <Group
                  key={object.id}
                  id={`label-${object.id}`}
                  x={position.x}
                  y={position.y}
                  rotation={rotation}
                >
                  <Rect
                    id={`label-hit-${object.id}`}
                    x={-10}
                    y={-5}
                    width={collider.width}
                    height={collider.height}
                    fill="#ffffff"
                    opacity={0}
                    hitFunc={(context, shape) => {
                      context.beginPath();
                      context.rect(0, 0, collider.width, collider.height);
                      context.closePath();
                      context.fillStrokeShape(shape);
                    }}
                    cornerRadius={2}
                  />
                  {selected && (
                    <Rect
                      x={-10}
                      y={-5}
                      width={collider.width}
                      height={collider.height}
                      fillEnabled={false}
                      stroke="#789b50"
                      strokeWidth={1}
                      dash={[4, 3]}
                      cornerRadius={2}
                      listening={false}
                    />
                  )}
                  <Text
                    text={text}
                    fontSize={object.fontSize}
                    fontFamily="DM Sans"
                    fill={object.color}
                    listening={false}
                  />
                </Group>
              );
              })}
            </Group>
          </Layer>
        </Stage>
      )}
      {document.objects.length === 0 && (
        <div className="canvas-welcome" aria-hidden="true">
          <span className="welcome-mark">+</span>
          <span>Your map starts here</span>
        </div>
      )}
      <span className="canvas-coordinate">0, 0</span>
    </div>
  );
}