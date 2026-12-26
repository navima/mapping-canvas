import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { Circle, Group, Image as KonvaImage, Layer, Line, Rect, Stage, Text, TextPath } from "react-konva";
import type { Group as KonvaGroup } from "konva/lib/Group";
import type { Line as KonvaLine } from "konva/lib/shapes/Line";
import type { Stage as KonvaStage } from "konva/lib/Stage";
import { resolveAreaLabelStyle, resolveLabelStyle, resolvePathLabelStyle, type ImageObject, type LabelAlignment, type LabelBackground, type LabelIcon, type Point, type ProjectDocument, type ResolvedLabelStyle } from "../editor/model/document";
import { AssetStore } from "../assets/assetStore";
import papyrus from "../assets/papyrus.jpg";
import { centerCameraOnBounds, formatDistanceScale, getDistanceScale, getWheelZoomFactor, maximumCameraScale, minimumCameraScale, panCameraByPixels, pinchCameraAtPoint, screenToProject, zoomCameraAtPoint, type CameraTransform } from "./camera";
import CanvasImageRenderer from "./CanvasImageRenderer";
import SelectionOutline from "./SelectionOutline";
import { getMaskBrushInProjectSpace, getMaskBrushStampPoints, imageLocalPoint, maskStrokeMayTouchImage, type MaskBrush } from "./imageMask";
import { getAreaGeometry, getAreaScreenSize, getAreaViewportCoverage, getGeometryCullingBounds, getImageScreenSize, getPathLabelRibbon, getPathTextData, getPathTextPoints, getUprightPathTextPoints, getVisiblePathPoints, isOutsideViewport, nearestGeometrySegment, type CullingBounds } from "./geometry";
import { getLabelAnchorOffset, getLabelBackgroundHeight, getLabelCenterPosition, getLabelCollider, getLabelLetterSpacing, getLabelPadding, getLabelTextCenterOffset, getLabelTextScale, getLabelVisualPosition, getPositionPreservingLabelAnchor, labelIconSize } from "./labelLayout";

const measurementEpsilon = 1;
const measurementScreenEpsilon = 15;
const areaFillFadeStartCoverage = 0.1;
const areaFillFadeEndCoverage = 0.5;
const areaPatternImages = new Map<string, HTMLCanvasElement>();

function LabelIconVisual({ icon, position, cameraScale, assetStore, id }: { icon: LabelIcon; position: Point; cameraScale: number; assetStore: AssetStore; id: string }) {
  const blob = icon.type === "asset" ? assetStore.get(icon.assetId) : undefined;
  const [loaded, setLoaded] = useState<{ source: Blob; image: HTMLImageElement } | null>(null);
  useEffect(() => {
    if (!blob) return;
    let active = true;
    const url = URL.createObjectURL(blob);
    const image = new window.Image();
    image.onload = () => { if (active) setLoaded({ source: blob, image }); };
    image.src = url;
    return () => { active = false; URL.revokeObjectURL(url); };
  }, [blob]);
  const image = loaded && loaded.source === blob ? loaded.image : null;
  const width = image ? labelIconSize * Math.min(1, image.naturalWidth / image.naturalHeight) : labelIconSize;
  const height = image ? labelIconSize * Math.min(1, image.naturalHeight / image.naturalWidth) : labelIconSize;
  return <Group id={`label-icon-${id}`} x={position.x} y={position.y} scaleX={1 / cameraScale} scaleY={1 / cameraScale} listening={false}>
    {icon.type === "builtin" ? <>
      <Circle radius={labelIconSize / 2} fill="#ffffff" stroke="#26332d" strokeWidth={2} />
      <Circle radius={4} fill="#26332d" />
    </> : image && <KonvaImage image={image} x={-width / 2} y={-height / 2} width={width} height={height} imageSmoothingEnabled />}
  </Group>;
}

function getAreaStripePattern(color: string): HTMLCanvasElement | undefined {
  const cached = areaPatternImages.get(color);
  if (cached) return cached;
  const canvas = globalThis.document.createElement("canvas");
  canvas.width = 128;
  canvas.height = 128;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.fillStyle = color;
  const halfWidth = 54 * Math.SQRT2 / 2;
  for (let center = -128; center <= 256; center += 128) {
    const lower = center - halfWidth;
    const upper = center + halfWidth;
    context.beginPath();
    context.moveTo(-128, lower + 128);
    context.lineTo(256, lower - 256);
    context.lineTo(256, upper - 256);
    context.lineTo(-128, upper + 128);
    context.closePath();
    context.fill();
  }
  areaPatternImages.set(color, canvas);
  return canvas;
}

function getAreaFillOpacity(opacity: number, coverage: number): number {
  const fade = Math.max(0, Math.min(1, (areaFillFadeEndCoverage - coverage) / (areaFillFadeEndCoverage - areaFillFadeStartCoverage)));
  return opacity * fade;
}

function getMaskBrushFillProps(brush: MaskBrush, color: readonly [number, number, number], opacity: number) {
  const [red, green, blue] = color;
  const fill = `rgba(${red}, ${green}, ${blue}, ${opacity})`;
  if (brush.hardness >= 1) return { fill };
  const radius = brush.size / 2;
  return {
    fillPriority: "radial-gradient" as const,
    fillRadialGradientStartPoint: { x: 0, y: 0 },
    fillRadialGradientStartRadius: radius * brush.hardness,
    fillRadialGradientEndPoint: { x: 0, y: 0 },
    fillRadialGradientEndRadius: radius,
    fillRadialGradientColorStops: [0, fill, 1, `rgba(${red}, ${green}, ${blue}, 0)`],
  };
}

function getLabelBounds(colliderWidth: number, alignment: LabelAlignment, fontSize: number, background: LabelBackground | null) {
  const padding = getLabelPadding(fontSize);
  const backgroundX = -padding + getLabelAnchorOffset(alignment, 2 * padding);
  const backgroundWidth = colliderWidth - 2 * padding;
  const edgeWidth = background?.type === "builtin" ? 5 * fontSize / 18 : 0;
  const hitX = Math.min(-padding, backgroundX - edgeWidth);
  const hitWidth = Math.max(-padding + colliderWidth, backgroundX + backgroundWidth + edgeWidth) - hitX;
  return { backgroundX, backgroundWidth, edgeWidth, hitX, hitWidth };
}

function AreaLabelVisual({ id, text, center, style, cameraScale, assetStore }: { id: string; text: string; center: Point; style: ResolvedLabelStyle; cameraScale: number; assetStore: AssetStore }) {
  const textScale = getLabelTextScale(style.fontSize);
  const textWidth = 2 * getLabelTextCenterOffset(text, style.fontSize, style.alignment, style.fontFamily, undefined, style.letterSpacing);
  const textHeight = text.split("\n").length * style.fontSize;
  const collider = getLabelCollider(text, style.fontSize, style.fontFamily, style.letterSpacing);
  const { backgroundX, backgroundWidth } = getLabelBounds(collider.width, style.alignment, style.fontSize, style.background);
  const glowLayerCount = style.glowEnabled ? Math.ceil(style.glowStrength) : 0;
  return <>
    {style.background && <Group x={center.x - textWidth / (2 * cameraScale)} y={center.y - textHeight / (2 * cameraScale)} scaleX={1 / cameraScale} scaleY={1 / cameraScale} listening={false}><LabelBackgroundPattern background={style.background} assetStore={assetStore} x={backgroundX} width={backgroundWidth} height={getLabelBackgroundHeight(text, style.fontSize)} fontSize={style.fontSize} /></Group>}
    {Array.from({ length: Math.max(1, glowLayerCount) }, (_, index) => <Text
      key={index} id={index === 0 ? `area-label-${id}` : undefined}
      x={center.x} y={center.y} offsetX={textWidth / (2 * textScale)} offsetY={textHeight / (2 * textScale)}
      text={text} fontSize={style.fontSize / textScale} fontFamily={style.fontFamily}
      letterSpacing={getLabelLetterSpacing(style.fontSize, style.letterSpacing) / textScale}
      scaleX={textScale / cameraScale} scaleY={textScale / cameraScale} wrap="none" align={style.alignment} fill={style.color}
      shadowEnabled={glowLayerCount > 0} shadowColor={style.glowColor} shadowBlur={(style.glowBlur + style.glowSize) / textScale}
      shadowOffsetX={0} shadowOffsetY={0} shadowOpacity={Math.max(0, Math.min(1, style.glowStrength - index))} listening={false}
    />)}
  </>;
}

function PathLabelBackground({ background, assetStore, ribbon, fontSize }: { background: LabelBackground; assetStore: AssetStore; ribbon: Point[]; fontSize: number }) {
  const blob = background.type === "asset" ? assetStore.get(background.assetId) : undefined;
  const [loaded, setLoaded] = useState<{ source: Blob | string; image: HTMLImageElement } | null>(null);
  const source = background.type === "builtin" ? papyrus : blob;
  useEffect(() => {
    if (!source) return;
    let active = true;
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    const image = new window.Image();
    image.onload = () => { if (active) setLoaded({ source, image }); };
    image.src = url;
    return () => { active = false; if (typeof source !== "string") URL.revokeObjectURL(url); };
  }, [source]);

  const image = loaded && loaded.source === source ? loaded.image : null;
  if (!image) return null;
  const patternScale = fontSize / 18;
  return <Line points={ribbon.flatMap((point) => [point.x, point.y])} closed fillPatternImage={image} fillPatternRepeat="repeat" fillPatternScaleX={patternScale} fillPatternScaleY={patternScale} stroke={background.type === "builtin" ? "#9e784b" : undefined} strokeWidth={background.type === "builtin" ? 0.6 * patternScale : 0} listening={false} />;
}

function LabelBackgroundPattern({ background, assetStore, x, width, height, fontSize }: { background: LabelBackground; assetStore: AssetStore; x: number; width: number; height: number; fontSize: number }) {
  const blob = background.type === "asset" ? assetStore.get(background.assetId) : undefined;
  const [loaded, setLoaded] = useState<{ source: Blob | string; image: HTMLImageElement } | null>(null);
  const source = background.type === "builtin" ? papyrus : blob;
  useEffect(() => {
    if (!source) return;
    let active = true;
    const url = typeof source === "string" ? source : URL.createObjectURL(source);
    const image = new window.Image();
    image.onload = () => { if (active) setLoaded({ source, image }); };
    image.src = url;
    return () => { active = false; if (typeof source !== "string") URL.revokeObjectURL(url); };
  }, [source]);

  const image = loaded && loaded.source === source ? loaded.image : null;
  if (!image) return null;
  const patternScale = fontSize / 18;
  const padding = getLabelPadding(fontSize);
  const edgeWidth = 5 * patternScale;
  const edgeOverlap = background.type === "builtin" ? edgeWidth / 2 : 0;
  return (
    <Group listening={false}>
      <Rect x={x - edgeOverlap} y={-padding / 2} width={width + 2 * edgeOverlap} height={height} fillPatternImage={image} fillPatternRepeat="repeat" fillPatternScaleX={patternScale} fillPatternScaleY={patternScale} imageSmoothingEnabled />
      {background.type === "builtin" && [x - edgeWidth, x + width].map((edge) => (
        <Rect key={edge} x={edge} y={-padding / 2} width={edgeWidth} height={height} cornerRadius={2 * patternScale} stroke="#9e784b" strokeWidth={0.5 * patternScale} fillLinearGradientStartPoint={{ x: 0, y: 0 }} fillLinearGradientEndPoint={{ x: edgeWidth, y: 0 }} fillLinearGradientColorStops={[0, "#a97947", 0.45, "#e8c99a", 1, "#a97947"]} />
      ))}
    </Group>
  );
}

type Tool = "select" | "label" | "empty" | "road" | "river" | "region" | "pan" | "measure" | "freehand" | "mask";
type PointerInteraction = {
  pointerId: number;
  tool: Tool;
  start: Point;
  lastPosition: Point;
  objectId: string | null;
  vertexIndex: number | null;
  leaderEndpoint: boolean;
  origin: Point | null;
  cameraOrigin: CameraTransform | null;
  moved: boolean;
  measurementMode: "tool" | "middle" | null;
  measurementPointCount: number;
};
type PinchInteraction = {
  pointerIds: [number, number];
  startDistance: number;
  startScale: number;
  projectAnchor: Point;
};
type Measurement = {
  points: Point[];
  cursor: Point;
  active: boolean;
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

function getMeasurementSegments(measurement: Measurement) {
  const segments = measurement.points.slice(1).map((point, index) => ({
    start: measurement.points[index],
    end: point,
  }));
  const lastPoint = measurement.points[measurement.points.length - 1];
  if (measurement.active && lastPoint && Math.hypot(measurement.cursor.x - lastPoint.x, measurement.cursor.y - lastPoint.y) > 0) {
    segments.push({ start: lastPoint, end: measurement.cursor });
  }
  return segments;
}

function getSegmentDistance(segment: { start: Point; end: Point }): number {
  return Math.hypot(segment.end.x - segment.start.x, segment.end.y - segment.start.y);
}

type CanvasViewportProps = {
  stageRef: React.RefObject<KonvaStage | null>;
  document: ProjectDocument;
  camera: CameraTransform;
  assetStore: AssetStore;
  activeTool: Tool;
  readOnly?: boolean;
  fitRequest?: number;
  selectedObjectId: string | null;
  selectedObjectIds: string[];
  maskBrush: MaskBrush;
  maskBusy: boolean;
  onPaintMask: (image: ImageObject, points: Point[], brush: MaskBrush) => void;
  focusRequest: { objectId: string; requestId: number } | null;
  draftText: { objectId: string; text: string } | null;
  draftRotation: { objectId: string; rotation: number } | null;
  draftSmoothness: { objectId: string; smoothness: number } | null;
  onSelect: (objectId: string | null, additive?: boolean) => void;
  onFocusLabel: (objectId: string) => void;
  onCreateLabel: (position: Point) => void;
  onCreateEmpty: (position: Point) => void;
  onCreatePath: (kind: "road" | "river", points: Point[]) => void;
  onCreateArea: (points: Point[]) => void;
  onMoveObject: (objectId: string, position: Point) => void;
  onUpdateObjectPoints: (objectId: string, points: Point[]) => void;
  onUpdateLabelLeaderEnd: (objectId: string, point: Point) => void;
  onCameraChange: (camera: CameraTransform) => void;
  onCulledObjectsChange: (objectIds: Set<string>) => void;
  onDropFiles?: (files: File[], position: Point) => void;
};

export default function CanvasViewport({
  stageRef,
  document,
  camera,
  assetStore,
  activeTool,
  readOnly = false,
  fitRequest,
  selectedObjectId,
  selectedObjectIds,
  maskBrush,
  maskBusy,
  onPaintMask,
  focusRequest,
  draftText,
  draftRotation,
  draftSmoothness,
  onSelect,
  onFocusLabel,
  onCreateLabel,
  onCreateEmpty,
  onCreatePath,
  onCreateArea,
  onMoveObject,
  onUpdateObjectPoints,
  onUpdateLabelLeaderEnd,
  onCameraChange,
  onCulledObjectsChange,
  onDropFiles,
}: CanvasViewportProps) {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [cullingThresholdPixels, setCullingThresholdPixels] = useState(() => {
    const fontSize = Number.parseFloat(globalThis.getComputedStyle(globalThis.document.documentElement).fontSize);
    return Number.isFinite(fontSize) && fontSize > 0 ? fontSize / 2 : 8;
  });
  const interfaceScale = cullingThresholdPixels / 8;
  const [dragPreview, setDragPreview] = useState<{ objectId: string; position: Point } | null>(null);
  const [isPanning, setIsPanning] = useState(false);
  const [measurement, setMeasurement] = useState<Measurement | null>(null);
  const [freehandStroke, setFreehandStroke] = useState<Point[] | null>(null);
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [pointerPosition, setPointerPosition] = useState<Point | null>(null);
  const [maskPreview, setMaskPreview] = useState<{ image: ImageObject; points: Point[]; brush: MaskBrush } | null>(null);
  const [draftGeometry, setDraftGeometry] = useState<{ kind: "road" | "river" | "region"; points: Point[]; cursor: Point } | null>(null);
  const draftGeometryRef = useRef<typeof draftGeometry>(null);
  const [vertexPreview, setVertexPreview] = useState<{ objectId: string; index: number; point: Point } | null>(null);
  const [leaderPreview, setLeaderPreview] = useState<{ objectId: string; point: Point } | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const cullingThresholdProbeRef = useRef<HTMLSpanElement>(null);
  const geometryRefs = useRef(new Map<string, KonvaLine>());
  const objectRefs = useRef(new Map<string, KonvaGroup>());
  const worldGroupRef = useRef<KonvaGroup | null>(null);
  const interactionRef = useRef<PointerInteraction | null>(null);
  const maskStrokeRef = useRef<{ pointerId: number; image: ImageObject; points: Point[]; brush: MaskBrush } | null>(null);
  const activeTouchPointersRef = useRef(new Map<number, Point>());
  const pinchRef = useRef<PinchInteraction | null>(null);
  const cameraRef = useRef(camera);
  const focusAnimationRef = useRef<number | null>(null);
  const focusAnimationCamerasRef = useRef(new Set<CameraTransform>());
  const documentRef = useRef(document);
  const reportedCulledObjectsRef = useRef<Set<string> | null>(null);
  const fittedRequestRef = useRef<number | null>(null);
  cameraRef.current = camera;
  documentRef.current = document;

  const cancelFocusAnimation = useCallback(() => {
    if (focusAnimationRef.current !== null) cancelAnimationFrame(focusAnimationRef.current);
    focusAnimationRef.current = null;
  }, []);

  useEffect(() => {
    if (focusAnimationRef.current !== null && !focusAnimationCamerasRef.current.has(camera)) cancelFocusAnimation();
  }, [camera, cancelFocusAnimation]);

  useEffect(() => {
    const probe = cullingThresholdProbeRef.current;
    if (!probe) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setCullingThresholdPixels(entry.contentRect.width);
    });
    observer.observe(probe);
    return () => observer.disconnect();
  }, []);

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
    if (!focusRequest || size.width <= 0 || size.height <= 0) return;
    const objectNode = objectRefs.current.get(focusRequest.objectId);
    const worldGroup = worldGroupRef.current;
    if (!objectNode || !worldGroup) return;
    const labelNode = objectNode.findOne(`#label-${focusRequest.objectId}`);
    const geometryNode = geometryRefs.current.get(focusRequest.objectId);
    const bounds = (labelNode ?? geometryNode ?? objectNode).getClientRect({ relativeTo: worldGroup, skipStroke: !labelNode, skipShadow: !labelNode });
    const fitScale = Math.min(bounds.width > 0 ? size.width * 0.8 / bounds.width : Infinity, bounds.height > 0 ? size.height * 0.8 / bounds.height : Infinity);
    const object = documentRef.current.objects.find((item) => item.id === focusRequest.objectId);
    const scale = object?.type === "label"
      ? Math.max(minimumCameraScale, Math.min(maximumCameraScale, Math.min(size.width, size.height) * 0.8 / (object.cullingSize ?? object.fontSize)))
      : !Number.isFinite(fitScale) ? cameraRef.current.scale : fitScale;
    // Label visuals stay screen-sized, so their world-space offset changes with zoom.
    const focusBounds = object?.type === "label" && labelNode
      ? {
          x: object.position.x + (bounds.x + bounds.width / 2 - object.position.x) * cameraRef.current.scale / scale,
          y: object.position.y + (bounds.y + bounds.height / 2 - object.position.y) * cameraRef.current.scale / scale,
          width: 0,
          height: 0,
        }
      : bounds;
    const focusedCamera = centerCameraOnBounds({ ...cameraRef.current, scale }, focusBounds, size);
    const startCamera = cameraRef.current;
    const viewportCenter = { x: size.width / 2, y: size.height / 2 };
    const startCenter = screenToProject(viewportCenter, startCamera);
    const targetCenter = screenToProject(viewportCenter, focusedCamera);
    focusAnimationCamerasRef.current = new Set([startCamera]);
    let startTime: number | null = null;
    const animate = (time: number) => {
      startTime ??= time;
      const progress = Math.min((time - startTime) / 250, 1);
      const eased = 1 - (1 - progress) ** 3;
      const currentScale = startCamera.scale * (focusedCamera.scale / startCamera.scale) ** eased;
      const currentCamera = progress === 1 ? focusedCamera : {
        scale: currentScale,
        x: viewportCenter.x - (startCenter.x + (targetCenter.x - startCenter.x) * eased) * currentScale,
        y: viewportCenter.y - (startCenter.y + (targetCenter.y - startCenter.y) * eased) * currentScale,
      };
      cameraRef.current = currentCamera;
      focusAnimationCamerasRef.current.add(currentCamera);
      onCameraChange(currentCamera);
      focusAnimationRef.current = progress < 1 ? requestAnimationFrame(animate) : null;
    };
    focusAnimationRef.current = requestAnimationFrame(animate);
    return cancelFocusAnimation;
  }, [cancelFocusAnimation, focusRequest, onCameraChange, size]);

  useEffect(() => {
    if (fitRequest === undefined || fittedRequestRef.current === fitRequest || size.width <= 0 || size.height <= 0) return;
    const worldGroup = worldGroupRef.current;
    if (!worldGroup) return;
    const bounds = document.objects.filter((object) => object.visible !== false && document.layers.some((layer) => layer.id === object.layerId && layer.visible)).flatMap((object) => {
      if (object.type === "image") {
        const angle = object.rotation * Math.PI / 180;
        const width = Math.abs(object.width * Math.cos(angle)) + Math.abs(object.height * Math.sin(angle));
        const height = Math.abs(object.width * Math.sin(angle)) + Math.abs(object.height * Math.cos(angle));
        return [{ x: object.position.x + (object.width - width) / 2, y: object.position.y + (object.height - height) / 2, width, height }];
      }
      const node = objectRefs.current.get(object.id);
      return node ? [node.getClientRect({ relativeTo: worldGroup })] : [];
    });
    fittedRequestRef.current = fitRequest;
    if (!bounds.length) return;
    const left = Math.min(...bounds.map((bound) => bound.x));
    const top = Math.min(...bounds.map((bound) => bound.y));
    const right = Math.max(...bounds.map((bound) => bound.x + bound.width));
    const bottom = Math.max(...bounds.map((bound) => bound.y + bound.height));
    const scale = Math.max(minimumCameraScale, Math.min(1, (size.width - 40) / Math.max(1, right - left), (size.height - 40) / Math.max(1, bottom - top)));
    const fittedCamera = centerCameraOnBounds({ ...cameraRef.current, scale }, { x: left, y: top, width: right - left, height: bottom - top }, size);
    cancelFocusAnimation();
    cameraRef.current = fittedCamera;
    onCameraChange(fittedCamera);
  }, [cancelFocusAnimation, document, fitRequest, onCameraChange, size]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleWheel = (event: WheelEvent) => {
      event.preventDefault();
      cancelFocusAnimation();
      const bounds = container.getBoundingClientRect();
      const pointer = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
      const currentCamera = cameraRef.current;
      const isTrackpadPan = event.deltaMode === 0
        && !event.ctrlKey
        && Math.max(Math.abs(event.deltaX), Math.abs(event.deltaY)) < 100;
      const isTrackpadPinch = event.deltaMode === 0 && event.ctrlKey;
      const nextCamera = isTrackpadPan
        ? panCameraByPixels(currentCamera, { x: event.deltaX, y: event.deltaY })
        : (() => {
            const scaleFactor = getWheelZoomFactor(event.deltaY, isTrackpadPinch);
            return zoomCameraAtPoint(currentCamera, pointer, currentCamera.scale * scaleFactor);
          })();
      const interaction = interactionRef.current;
      if (interaction?.tool === "pan") {
        interaction.start = interaction.lastPosition;
        interaction.cameraOrigin = nextCamera;
      }
      cameraRef.current = nextCamera;
      onCameraChange(nextCamera);
    };

    container.addEventListener("wheel", handleWheel, { passive: false });
    return () => container.removeEventListener("wheel", handleWheel);
  }, [cancelFocusAnimation, onCameraChange]);

  const renderObjects = useMemo(() => document.layers.flatMap((layer) =>
    layer.visible
      ? document.objects
          .filter((object) => object.layerId === layer.id && object.visible !== false)
          .sort((left, right) => left.zOrder - right.zOrder)
      : [],
  ), [document.layers, document.objects]);
  const objectBounds = useMemo(() => new Map(renderObjects.map((object): [string, CullingBounds] => {
    let bounds = { minX: object.position.x, minY: object.position.y, maxX: object.position.x, maxY: object.position.y };
    let screenPadding = 12;
    if (object.type === "image") {
      const angle = object.rotation * Math.PI / 180;
      const halfWidth = (object.width * Math.abs(Math.cos(angle)) + object.height * Math.abs(Math.sin(angle))) / 2;
      const halfHeight = (object.width * Math.abs(Math.sin(angle)) + object.height * Math.abs(Math.cos(angle))) / 2;
      const center = { x: object.position.x + object.width / 2, y: object.position.y + object.height / 2 };
      bounds = { minX: center.x - halfWidth, minY: center.y - halfHeight, maxX: center.x + halfWidth, maxY: center.y + halfHeight };
    } else if (object.type === "path" || object.type === "area") {
      bounds = getGeometryCullingBounds(object.points, object.smoothness, object.position, object.rotation, object.type === "area");
      if (object.type === "path") screenPadding += object.strokeWidth / 2;
      if (object.label) {
        const style = object.type === "path" ? resolvePathLabelStyle(document, object) : resolveAreaLabelStyle(document, object);
        const collider = getLabelCollider(object.label, style.fontSize, style.fontFamily, style.letterSpacing);
        screenPadding += 2 * (collider.width + collider.height + style.glowBlur + style.glowSize);
        if (object.type === "area") {
          const labelCenter = getAreaGeometry(object.points, object.smoothness).center;
          const angle = object.rotation * Math.PI / 180;
          const x = object.position.x + labelCenter.x * Math.cos(angle) - labelCenter.y * Math.sin(angle);
          const y = object.position.y + labelCenter.x * Math.sin(angle) + labelCenter.y * Math.cos(angle);
          bounds.minX = Math.min(bounds.minX, x);
          bounds.minY = Math.min(bounds.minY, y);
          bounds.maxX = Math.max(bounds.maxX, x);
          bounds.maxY = Math.max(bounds.maxY, y);
        }
      }
    } else if (object.type === "label") {
      const style = resolveLabelStyle(document, object);
      const collider = getLabelCollider(object.text, style.fontSize, style.fontFamily, style.letterSpacing);
      screenPadding += labelIconSize * 2 + 2 * (collider.width + collider.height + style.glowBlur + style.glowSize);
      if (!readOnly && selectedObjectIds.includes(object.id)) {
        const center = object.icon && object.leaderEnd ? object.leaderEnd : object.position;
        const radius = (object.cullingSize ?? object.fontSize) / 2;
        bounds.minX = Math.min(bounds.minX, center.x - radius);
        bounds.minY = Math.min(bounds.minY, center.y - radius);
        bounds.maxX = Math.max(bounds.maxX, center.x + radius);
        bounds.maxY = Math.max(bounds.maxY, center.y + radius);
      }
    }
    if (object.type === "label" && object.leaderEnd) {
      bounds.minX = Math.min(bounds.minX, object.leaderEnd.x);
      bounds.minY = Math.min(bounds.minY, object.leaderEnd.y);
      bounds.maxX = Math.max(bounds.maxX, object.leaderEnd.x);
      bounds.maxY = Math.max(bounds.maxY, object.leaderEnd.y);
    }
    return [object.id, { ...bounds, screenPadding }];
  })), [document, renderObjects, readOnly, selectedObjectIds]);
  const zoomCulledObjectIds = useMemo(() => new Set(renderObjects.filter((object) => {
    if (object.type === "image") return getImageScreenSize(object.width, object.height, draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation, camera.scale) < cullingThresholdPixels;
    if (object.type === "label") return (object.cullingSize ?? object.fontSize) * camera.scale < cullingThresholdPixels;
    if (object.type === "area") {
      const points = object.points.map((point, index) => vertexPreview?.objectId === object.id && vertexPreview.index === index ? vertexPreview.point : point);
      const smoothness = draftSmoothness?.objectId === object.id ? draftSmoothness.smoothness : object.smoothness;
      return getAreaScreenSize(points, smoothness, object.rotation, camera.scale) < cullingThresholdPixels;
    }
    return false;
  }).map((object) => object.id)), [renderObjects, vertexPreview, draftRotation, draftSmoothness, camera.scale, cullingThresholdPixels]);
  const culledObjectIds = useMemo(() => new Set(renderObjects.filter((object) => {
    if (zoomCulledObjectIds.has(object.id)) return true;
    const editing = dragPreview?.objectId === object.id || vertexPreview?.objectId === object.id || leaderPreview?.objectId === object.id
      || draftText?.objectId === object.id || draftRotation?.objectId === object.id || draftSmoothness?.objectId === object.id;
    const bounds = objectBounds.get(object.id);
    return !editing && bounds !== undefined && isOutsideViewport(bounds, camera, size);
  }).map((object) => object.id)), [renderObjects, zoomCulledObjectIds, objectBounds, dragPreview, vertexPreview, leaderPreview, draftText, draftRotation, draftSmoothness, camera, size]);
  useEffect(() => {
    const previous = reportedCulledObjectsRef.current;
    if (previous && previous.size === culledObjectIds.size && [...culledObjectIds].every((id) => previous.has(id))) return;
    reportedCulledObjectsRef.current = culledObjectIds;
    onCulledObjectsChange(culledObjectIds);
  }, [culledObjectIds, onCulledObjectsChange]);
  const labelDescriptions = renderObjects.map((object) => {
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

  function formatDistance(canvasDistance: number): string {
    if (!document.scale) return `${canvasDistance.toFixed(1)} canvas units`;
    const meters = canvasDistance * document.scale.meters / document.scale.canvasDistance;
    return meters >= 1000 ? `${(meters / 1000).toFixed(2)} km` : `${meters.toFixed(2)} m`;
  }

  function findObjectAtPoint(position: Point) {
    for (const layer of [...document.layers].reverse()) {
      if (!layer.visible) continue;
      const layerObjects = document.objects
        .filter((object) => object.layerId === layer.id)
        .sort((left, right) => right.zOrder - left.zOrder);

      for (const object of layerObjects) {
        if (object.visible === false || culledObjectIds.has(object.id)) continue;
        if (object.type === "label") {
          const text = draftText?.objectId === object.id ? draftText.text : object.text;
          const rotation = draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation;
          const style = resolveLabelStyle(document, object);
          const padding = getLabelPadding(style.fontSize);
          const collider = getLabelCollider(text, style.fontSize, style.fontFamily, style.letterSpacing);
          const { hitX, hitWidth } = getLabelBounds(collider.width, style.alignment, style.fontSize, style.background);
          const anchorPosition = getPositionPreservingLabelAnchor({ ...object, ...style }, text, undefined, style.fontSize, style.letterSpacing, camera.scale);
          const iconPosition = object.leaderEnd ?? anchorPosition;
          if (object.icon && Math.hypot(position.x - iconPosition.x, position.y - iconPosition.y) * camera.scale <= labelIconSize / 2) return object;
          const anchorOffset = getLabelAnchorOffset(style.alignment, collider.width - 2 * padding);
          const labelPosition = getLabelVisualPosition(anchorPosition, Boolean(object.icon), Boolean(object.leaderEnd), camera.scale, rotation, anchorOffset, hitX);
          const angle = (-rotation * Math.PI) / 180;
          const deltaX = (position.x - labelPosition.x) * camera.scale - anchorOffset;
          const deltaY = (position.y - labelPosition.y) * camera.scale;
          const localX = deltaX * Math.cos(angle) - deltaY * Math.sin(angle) + anchorOffset;
          const localY = deltaX * Math.sin(angle) + deltaY * Math.cos(angle);
          if (localX >= hitX && localX <= hitX + hitWidth && localY >= -padding / 2 && localY <= collider.height - padding / 2) return object;
        } else if (object.type === "image") {
          const rotation = draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation;
          const angle = (-rotation * Math.PI) / 180;
          const deltaX = position.x - object.position.x - object.width / 2;
          const deltaY = position.y - object.position.y - object.height / 2;
          const localX = deltaX * Math.cos(angle) - deltaY * Math.sin(angle) + object.width / 2;
          const localY = deltaX * Math.sin(angle) + deltaY * Math.cos(angle) + object.height / 2;
          if (localX >= 0 && localX <= object.width && localY >= 0 && localY <= object.height) return object;
        } else if (object.type === "path" || object.type === "area") {
          const screen = { x: position.x * camera.scale + camera.x, y: position.y * camera.scale + camera.y };
          const geometry = geometryRefs.current.get(object.id);
          if (geometry?.listening() && geometry.intersects(screen)) return object;
        }
      }
    }
    return null;
  }

  function findVertexAtPoint(position: Point) {
    if (activeTool !== "select" || selectedObjectIds.length > 1) return null;
    for (const object of [...document.objects].reverse()) {
      if (object.visible === false || culledObjectIds.has(object.id) || object.locked || (object.type !== "path" && object.type !== "area") || !document.layers.find((layer) => layer.id === object.layerId)?.visible || !geometryRefs.current.get(object.id)?.listening()) continue;
      const angle = (-object.rotation * Math.PI) / 180;
      const deltaX = position.x - object.position.x;
      const deltaY = position.y - object.position.y;
      const local = {
        x: deltaX * Math.cos(angle) - deltaY * Math.sin(angle),
        y: deltaX * Math.sin(angle) + deltaY * Math.cos(angle),
      };
      for (let index = 0; index < object.points.length; index += 1) {
        const point = object.points[index];
        if (Math.hypot(local.x - point.x, local.y - point.y) <= 8 / camera.scale) return { object, index };
      }
    }
    return null;
  }

  function findLabelLeaderHandle(position: Point) {
    if (activeTool !== "select" || !selectedObjectId) return null;
    const label = document.objects.find((object) => object.id === selectedObjectId);
    if (label?.type !== "label" || label.visible === false || culledObjectIds.has(label.id) || label.locked || !label.leaderEnd
      || !document.layers.find((layer) => layer.id === label.layerId)?.visible) return null;
    const endpoint = leaderPreview?.objectId === label.id ? leaderPreview.point : label.leaderEnd;
    return Math.hypot(position.x - endpoint.x, position.y - endpoint.y) <= 10 / camera.scale ? label : null;
  }

  function updateDraftGeometry(kind: "road" | "river" | "region", point: Point, addPoint: boolean) {
    const current = draftGeometryRef.current;
    const deduplicate = (points: Point[]) => points.filter((candidate, index) => index === 0
      || Math.hypot(candidate.x - points[index - 1].x, candidate.y - points[index - 1].y) > measurementEpsilon);
    const next = !current || current.kind !== kind
      ? { kind, points: addPoint ? [point] : [], cursor: point }
      : addPoint
        ? (() => {
            const points = deduplicate([...current.points, point]);
            if (kind === "region" && points.length > 1
              && Math.hypot(points[points.length - 1].x - points[0].x, points[points.length - 1].y - points[0].y) <= measurementEpsilon) points.pop();
            return { ...current, points, cursor: point };
          })()
        : { ...current, cursor: point };
    draftGeometryRef.current = next;
    setDraftGeometry(next);
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (readOnly && event.pointerType === "mouse" && event.button === 1) return;
    const rightButtonPan = event.pointerType === "mouse" && event.button === 2;
    const middleButtonMeasure = event.pointerType === "mouse" && event.button === 1;
    if (event.pointerType === "mouse" && event.button !== 0 && !rightButtonPan && !middleButtonMeasure) return;
    cancelFocusAnimation();
    if (middleButtonMeasure) event.preventDefault();
    const interactionTool = rightButtonPan ? "pan" : middleButtonMeasure ? "measure" : activeTool;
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
            startScale: cameraRef.current.scale,
            projectAnchor: screenToProject(midpoint, cameraRef.current),
          };
          interactionRef.current = null;
          maskStrokeRef.current = null;
          setFreehandStroke((current) => interactionTool === "freehand" ? null : current);
          setMaskPreview(null);
          setDragPreview(null);
          setIsPanning(false);
          event.currentTarget.setPointerCapture(event.pointerId);
          return;
        }
      }
    }
    if (pinchRef.current || interactionRef.current || maskStrokeRef.current) return;

    const projectPosition = toProjectPosition(screenPosition);
    if (interactionTool === "mask") {
      const image = document.objects.find((object) => object.id === selectedObjectId);
      if (readOnly || maskBusy || image?.type !== "image" || image.visible === false || culledObjectIds.has(image.id) || !document.layers.find((layer) => layer.id === image.layerId)?.visible) return;
      const local = imageLocalPoint(image, projectPosition);
      const projectBrush = getMaskBrushInProjectSpace(maskBrush, cameraRef.current.scale);
      maskStrokeRef.current = { pointerId: event.pointerId, image, points: [local], brush: projectBrush };
      setMaskPreview({ image, points: [local], brush: projectBrush });
      event.currentTarget.setPointerCapture(event.pointerId);
      return;
    }
    const measurementMode = middleButtonMeasure ? "middle" : interactionTool === "measure" ? "tool" : null;
    const existingPoints = measurementMode === "tool" && measurement?.active
      ? measurement.points
      : [];
    const measurementStart = existingPoints[existingPoints.length - 1] ?? projectPosition;
    const hitLeaderHandle = interactionTool === "select" ? findLabelLeaderHandle(projectPosition) : null;
    const hitObject = findObjectAtPoint(projectPosition);
    const hitVertex = findVertexAtPoint(projectPosition);
    logPointerHitDetection("pointerdown:manual-hit", interactionTool, projectPosition, hitObject?.id ?? null, (event.target as HTMLElement).tagName);
    if (interactionTool === "select" && (event.ctrlKey || event.metaKey || event.shiftKey)) {
      onSelect(hitLeaderHandle?.id ?? hitVertex?.object.id ?? hitObject?.id ?? null, true);
      return;
    }
    if (interactionTool === "road" || interactionTool === "river" || interactionTool === "region") {
      updateDraftGeometry(interactionTool, projectPosition, false);
    }
    interactionRef.current = {
      pointerId: event.pointerId,
      tool: interactionTool,
      start: screenPosition,
      lastPosition: screenPosition,
      objectId: interactionTool === "select" || readOnly && interactionTool === "pan" ? hitLeaderHandle?.id ?? hitVertex?.object.id ?? hitObject?.id ?? null : null,
      vertexIndex: interactionTool === "select" ? hitVertex?.index ?? null : null,
      leaderEndpoint: Boolean(hitLeaderHandle),
      origin: hitLeaderHandle?.leaderEnd ?? (interactionTool === "select"
        ? hitObject && !hitObject.locked ? hitObject.position : null
        : measurementMode ? measurementStart : projectPosition),
      cameraOrigin: cameraRef.current,
      moved: false,
      measurementMode,
      measurementPointCount: existingPoints.length,
    };
    if (measurementMode === "middle") {
      setMeasurement({ points: [projectPosition], cursor: projectPosition, active: true });
    } else if (measurementMode === "tool") {
      setMeasurement({
        points: existingPoints.length > 0 ? existingPoints : [projectPosition],
        cursor: projectPosition,
        active: true,
      });
    }
    if (interactionTool === "freehand") setFreehandStroke([projectPosition]);
    if (interactionTool === "select" && !(selectedObjectIds.length > 1 && hitObject && selectedObjectIds.includes(hitObject.id))) onSelect(hitLeaderHandle?.id ?? hitVertex?.object.id ?? hitObject?.id ?? null);
    if (interactionTool === "pan") setIsPanning(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const position = getCanvasPosition(event);
    setPointerPosition(toProjectPosition(position));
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
    const maskStroke = maskStrokeRef.current;
    if (maskStroke?.pointerId === event.pointerId) {
      maskStroke.points.push(imageLocalPoint(maskStroke.image, toProjectPosition(position)));
      setMaskPreview({ image: maskStroke.image, points: [...maskStroke.points], brush: maskStroke.brush });
      return;
    }
    if (!interaction) {
      if (activeTool === "road" || activeTool === "river" || activeTool === "region") {
        updateDraftGeometry(activeTool, toProjectPosition(position), false);
      }
      if (activeTool === "measure" && measurement?.active) {
        setMeasurement({ ...measurement, cursor: toProjectPosition(position) });
      }
      return;
    }
    if (interaction.pointerId !== event.pointerId) return;
    interaction.lastPosition = position;
    if (interaction.measurementMode && interaction.origin) {
      setMeasurement((current) => current ? { ...current, cursor: toProjectPosition(position) } : current);
      return;
    }
    if (interaction.tool === "freehand") {
      const point = toProjectPosition(position);
      setFreehandStroke((current) => current ? [...current, point] : current);
      return;
    }
    if (interaction.tool === "road" || interaction.tool === "river" || interaction.tool === "region") {
      updateDraftGeometry(interaction.tool, toProjectPosition(position), false);
      return;
    }
    if (!interaction.moved && Math.hypot(position.x - interaction.start.x, position.y - interaction.start.y) < 3) return;
    interaction.moved = true;
    if (interaction.tool === "pan" && interaction.cameraOrigin) {
      const pannedCamera = {
        ...interaction.cameraOrigin,
        x: interaction.cameraOrigin.x + position.x - interaction.start.x,
        y: interaction.cameraOrigin.y + position.y - interaction.start.y,
      };
      cameraRef.current = pannedCamera;
      onCameraChange(pannedCamera);
    } else if (interaction.tool === "select" && interaction.objectId && interaction.leaderEndpoint) {
      setLeaderPreview({ objectId: interaction.objectId, point: toProjectPosition(position) });
    } else if (interaction.tool === "select" && interaction.objectId && interaction.vertexIndex !== null) {
      const object = document.objects.find((item) => item.id === interaction.objectId);
      if (object && (object.type === "path" || object.type === "area")) {
        const angle = (-object.rotation * Math.PI) / 180;
        const absolute = toProjectPosition(position);
        const dx = absolute.x - object.position.x;
        const dy = absolute.y - object.position.y;
        setVertexPreview({
          objectId: object.id,
          index: interaction.vertexIndex,
          point: {
            x: dx * Math.cos(angle) - dy * Math.sin(angle),
            y: dx * Math.sin(angle) + dy * Math.cos(angle),
          },
        });
      }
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
      maskStrokeRef.current = null;
      setMaskPreview(null);
      setDragPreview(null);
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    if (event.pointerType === "touch") activeTouchPointersRef.current.delete(event.pointerId);
    const maskStroke = maskStrokeRef.current;
    if (maskStroke?.pointerId === event.pointerId) {
      maskStroke.points.push(imageLocalPoint(maskStroke.image, toProjectPosition(getCanvasPosition(event))));
      maskStrokeRef.current = null;
      setMaskPreview(null);
      if (maskStrokeMayTouchImage(maskStroke.image, maskStroke.points, maskStroke.brush.size)) onPaintMask(maskStroke.image, maskStroke.points, maskStroke.brush);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }
    const interaction = interactionRef.current;
    if (!interaction || interaction.pointerId !== event.pointerId) return;

    const position = getCanvasPosition(event);
    logPointerHitDetection("pointerup:commit", interaction.tool, toProjectPosition(position), interaction.objectId, (event.target as HTMLElement).tagName);
    interactionRef.current = null;

    if (interaction.tool === "freehand") {
      const point = toProjectPosition(position);
      setFreehandStroke((current) => {
        if (!current || Math.hypot(position.x - interaction.start.x, position.y - interaction.start.y) < 3 && current.length < 2) return null;
        return [...current, point];
      });
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    if (interaction.tool === "select" && interaction.objectId && interaction.leaderEndpoint && interaction.moved) {
      onUpdateLabelLeaderEnd(interaction.objectId, toProjectPosition(position));
      setLeaderPreview(null);
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    if (interaction.measurementMode && interaction.origin) {
      const end = toProjectPosition(position);
      const screenDistance = Math.hypot(position.x - interaction.start.x, position.y - interaction.start.y);
      if (interaction.measurementMode === "middle") {
        setMeasurement(screenDistance < measurementScreenEpsilon ? null : {
          points: [interaction.origin, end],
          cursor: end,
          active: false,
        });
      } else {
        setMeasurement((current) => {
          const points = current?.active ? current.points : [interaction.origin!];
          const lastPoint = points[points.length - 1];
          const segmentLength = lastPoint ? Math.hypot(end.x - lastPoint.x, end.y - lastPoint.y) : 0;
          if (segmentLength < measurementEpsilon) {
            if (interaction.measurementPointCount === 0 && !interaction.moved) {
              return { points, cursor: interaction.origin!, active: true };
            }
            return { points, cursor: lastPoint ?? interaction.origin!, active: false };
          }
          const nextPoints = [...points, end];
          return { points: nextPoints, cursor: end, active: true };
        });
      }
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    if (interaction.tool === "road" || interaction.tool === "river" || interaction.tool === "region") {
      const point = toProjectPosition(position);
      updateDraftGeometry(interaction.tool, point, true);
      setIsPanning(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
      return;
    }

    if (interaction.tool === "pan" && interaction.cameraOrigin && interaction.moved) {
      onCameraChange({
        ...interaction.cameraOrigin,
        x: interaction.cameraOrigin.x + position.x - interaction.start.x,
        y: interaction.cameraOrigin.y + position.y - interaction.start.y,
      });
    } else if (readOnly && interaction.tool === "pan") {
      onSelect(interaction.objectId);
    } else if (interaction.tool === "label" && !interaction.moved) {
      onCreateLabel(toProjectPosition(position));
    } else if (interaction.tool === "empty" && !interaction.moved) {
      onCreateEmpty(toProjectPosition(position));
    } else if (interaction.tool === "select" && interaction.objectId && interaction.vertexIndex !== null && interaction.moved) {
      const object = document.objects.find((item) => item.id === interaction.objectId);
      if (object && (object.type === "path" || object.type === "area") && vertexPreview?.objectId === object.id) {
        const points = object.points.map((point, index) => index === interaction.vertexIndex ? vertexPreview.point : point);
        onUpdateObjectPoints(object.id, points);
      }
    } else if (interaction.tool === "select" && interaction.objectId && interaction.origin && interaction.moved) {
      onMoveObject(interaction.objectId, {
        x: interaction.origin.x + (position.x - interaction.start.x) / (interaction.cameraOrigin?.scale ?? camera.scale),
        y: interaction.origin.y + (position.y - interaction.start.y) / (interaction.cameraOrigin?.scale ?? camera.scale),
      });
    } else if (interaction.tool === "select" && interaction.objectId && !interaction.moved && selectedObjectIds.length > 1) {
      onSelect(interaction.objectId);
    } else if (interaction.tool === "select" && !interaction.objectId && !interaction.moved) {
      onSelect(null);
    }

    setDragPreview(null);
    setVertexPreview(null);
    setLeaderPreview(null);
    setIsPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function handlePointerCancel(event: ReactPointerEvent<HTMLDivElement>) {
    if (maskStrokeRef.current?.pointerId === event.pointerId) { maskStrokeRef.current = null; setMaskPreview(null); }
    if (event.pointerType === "touch") activeTouchPointersRef.current.delete(event.pointerId);
    if (pinchRef.current) {
      pinchRef.current = null;
      interactionRef.current = null;
      setDragPreview(null);
      setLeaderPreview(null);
      setIsPanning(false);
      return;
    }
    logPointerHitDetection("pointercancel", activeTool, getCanvasPosition(event), interactionRef.current?.objectId ?? null, (event.target as HTMLElement).tagName);
    const interaction = interactionRef.current;
    interactionRef.current = null;
    if (interaction?.measurementMode) setMeasurement(null);
    if (interaction?.tool === "freehand") setFreehandStroke(null);
    if (interaction?.tool === "pan" && interaction.cameraOrigin) onCameraChange(interaction.cameraOrigin);
    setDragPreview(null);
    setLeaderPreview(null);
    setIsPanning(false);
  }

  const measurementSegments = measurement ? getMeasurementSegments(measurement) : [];
  const measurementTotal = formatDistance(measurementSegments.reduce((total, segment) => total + getSegmentDistance(segment), 0));
  const measurementEnd = measurementSegments[measurementSegments.length - 1]?.end ?? measurement?.cursor;
  const metersPerCanvasUnit = document.scale ? document.scale.meters / document.scale.canvasDistance : null;
  const distanceScale = getDistanceScale(camera.scale, metersPerCanvasUnit);
  const draftPoints = draftGeometry ? [...draftGeometry.points, draftGeometry.cursor].filter((point, index, points) => index === 0 || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1) : [];
  if (draftGeometry?.kind === "region" && draftPoints.length > 1 && Math.hypot(draftPoints[0].x - draftPoints[draftPoints.length - 1].x, draftPoints[0].y - draftPoints[draftPoints.length - 1].y) <= 1) draftPoints.pop();

  return (
    <div
      className={`canvas-host ${activeTool === "pan" ? "is-pan-tool" : ""} ${isPanning ? "is-panning" : ""} ${isFileDragOver ? "is-file-drag-over" : ""}`}
      ref={containerRef}
      data-canvas-host
      role="group"
      aria-label={`Map canvas${labelDescriptions.length ? `, labels: ${labelDescriptions.join(", ")}` : ""}${measurement ? `, measurement: ${measurementTotal}${measurementSegments.length ? `, segments: ${measurementSegments.map((segment) => formatDistance(getSegmentDistance(segment))).join(", ")}` : ""}` : ""}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => setPointerPosition(null)}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onDragEnter={(event) => {
        if (Array.from(event.dataTransfer.types).includes("Files")) setIsFileDragOver(true);
      }}
      onDragOver={(event) => {
        if (!Array.from(event.dataTransfer.types).includes("Files")) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = "copy";
        setIsFileDragOver(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setIsFileDragOver(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setIsFileDragOver(false);
        const files = Array.from(event.dataTransfer.files);
        if (files.length === 0) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        onDropFiles?.(files, toProjectPosition({ x: event.clientX - bounds.left, y: event.clientY - bounds.top }));
      }}
      style={{ backgroundColor: document.canvas.background }}
      onContextMenu={(event) => event.preventDefault()}
      onAuxClick={(event) => event.preventDefault()}
      onDoubleClick={(event) => {
        if (activeTool === "select" && (event.ctrlKey || event.metaKey || event.shiftKey)) return;
        if (activeTool === "road" || activeTool === "river") {
          event.preventDefault();
          const draft = draftGeometryRef.current;
          if (draft?.kind === activeTool && draft.points.length >= 2) onCreatePath(activeTool, draft.points);
          draftGeometryRef.current = null;
          setDraftGeometry(null);
          return;
        }
        if (activeTool === "region") {
          event.preventDefault();
          const draft = draftGeometryRef.current;
          if (draft?.kind === "region" && draft.points.length >= 3) onCreateArea(draft.points);
          draftGeometryRef.current = null;
          setDraftGeometry(null);
          return;
        }
        if (activeTool !== "select") return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const screenPosition = { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
        const position = toProjectPosition(screenPosition);
        const vertex = findLabelLeaderHandle(position) ? null : findVertexAtPoint(position);
        if (vertex) {
          event.preventDefault();
          onSelect(vertex.object.id);
          const minimumPoints = vertex.object.type === "path" ? 2 : 3;
          if (vertex.object.points.length > minimumPoints) {
            onUpdateObjectPoints(vertex.object.id, vertex.object.points.filter((_, index) => index !== vertex.index));
          }
          return;
        }
        const object = findObjectAtPoint(position);
        if (object && !object.locked && (object.type === "path" || object.type === "area")) {
          const line = geometryRefs.current.get(object.id);
          if (!line) return;
          const angle = -object.rotation * Math.PI / 180;
          const deltaX = position.x - object.position.x;
          const deltaY = position.y - object.position.y;
          const local = { x: deltaX * Math.cos(angle) - deltaY * Math.sin(angle), y: deltaX * Math.sin(angle) + deltaY * Math.cos(angle) };
          const nearest = nearestGeometrySegment(line, local);
          const threshold = (object.type === "path" ? Math.max(8, object.strokeWidth / 2 + 4) : 8) / camera.scale;
          if (!nearest || nearest.distance > threshold || object.points.some((point) => Math.hypot(point.x - local.x, point.y - local.y) <= 8 / camera.scale)) return;
          const points = [...object.points];
          points.splice(nearest.index + 1, 0, nearest.point);
          event.preventDefault();
          onSelect(object.id);
          onUpdateObjectPoints(object.id, points);
          return;
        }
        logPointerHitDetection("doubleclick:focus-label", activeTool, position, object?.id ?? null, (event.target as HTMLElement).tagName);
        if (object?.type !== "label") return;
        event.preventDefault();
        onSelect(object.id);
        onFocusLabel(object.id);
      }}
    >
      <span ref={cullingThresholdProbeRef} aria-hidden="true" style={{ position: "absolute", visibility: "hidden", pointerEvents: "none", width: "0.5rem", height: 1 }} />
      {size.width > 0 && size.height > 0 && (
        <Stage
          ref={stageRef}
          width={size.width}
          height={size.height}
          onMouseDown={(event) => logHitDetection("stage:mousedown", event, activeTool)}
          onTouchStart={(event) => logHitDetection("stage:touchstart", event, activeTool)}
          onClick={(event) => logHitDetection("stage:click", event, activeTool)}
          onTap={(event) => logHitDetection("stage:tap", event, activeTool)}
        >
          <Layer>
            <Group ref={worldGroupRef} x={camera.x} y={camera.y} scaleX={camera.scale} scaleY={camera.scale}>
              {renderObjects.map((object) => {
              const draggedObject = dragPreview && document.objects.find((item) => item.id === dragPreview.objectId);
              const groupOffset = draggedObject && selectedObjectIds.length > 1 && selectedObjectIds.includes(draggedObject.id) && selectedObjectIds.includes(object.id) && !object.locked
                ? { x: dragPreview.position.x - draggedObject.position.x, y: dragPreview.position.y - draggedObject.position.y }
                : null;
              const previewPosition = groupOffset ? { x: object.position.x + groupOffset.x, y: object.position.y + groupOffset.y } : dragPreview?.objectId === object.id ? dragPreview.position : null;
              if (object.type === "image") {
                const position = previewPosition ?? object.position;
                const rotation = draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation;
                return <CanvasImageRenderer key={object.id} object={object} assetStore={assetStore} position={position} rotation={rotation} selected={selectedObjectIds.includes(object.id)} visible={!culledObjectIds.has(object.id)} camera={camera} viewport={size} interfaceScale={interfaceScale} onNodeChange={(node) => { if (node) objectRefs.current.set(object.id, node); else objectRefs.current.delete(object.id); }} />;
              }
              if (object.type === "path" || object.type === "area") {
                const position = previewPosition ?? object.position;
                const points = object.points.map((point, index) => {
                  const preview = vertexPreview?.objectId === object.id && vertexPreview.index === index ? vertexPreview.point : point;
                  return [preview.x, preview.y];
                }).flat();
                const selected = selectedObjectIds.includes(object.id);
                const smoothness = draftSmoothness?.objectId === object.id ? draftSmoothness.smoothness : object.smoothness;
                if (culledObjectIds.has(object.id)) {
                  return <Group key={object.id} ref={(node) => { if (node) objectRefs.current.set(object.id, node); else objectRefs.current.delete(object.id); }} x={position.x} y={position.y} rotation={object.rotation} visible={false}>
                    <Line ref={(node) => { if (node) geometryRefs.current.set(object.id, node); else geometryRefs.current.delete(object.id); }} points={points} tension={smoothness} closed={object.type === "area"} />
                  </Group>;
                }
                const areaLabel = object.type === "area" ? (draftText?.objectId === object.id ? draftText.text : object.label) : undefined;
                const pathLabel = object.type === "path" ? object.label : undefined;
                const pathPoints = object.type === "path" ? Array.from({ length: points.length / 2 }, (_, index) => ({ x: points[index * 2], y: points[index * 2 + 1] })) : [];
                const pathLabelStyle = object.type === "path" && pathLabel ? resolvePathLabelStyle(document, object) : null;
                const visiblePathPoints = pathLabel ? getVisiblePathPoints(pathPoints, smoothness, { position, rotation: object.rotation, camera, viewport: size }) : [];
                const pathLabelHalfTextWidth = pathLabel && pathLabelStyle
                  ? getLabelTextCenterOffset(pathLabel, pathLabelStyle.fontSize, pathLabelStyle.alignment, pathLabelStyle.fontFamily, undefined, pathLabelStyle.letterSpacing) / camera.scale
                  : 0;
                const visiblePathLength = visiblePathPoints.slice(1).reduce((length, point, index) => length + Math.hypot(point.x - visiblePathPoints[index].x, point.y - visiblePathPoints[index].y), 0);
                const pathTextAlignment = pathLabelStyle && visiblePathLength > 2 * pathLabelHalfTextWidth ? pathLabelStyle.alignment : "center";
                const uprightPathPoints = getUprightPathTextPoints(visiblePathPoints);
                const pathTextPoints = getPathTextPoints(uprightPathPoints, pathTextAlignment, pathLabelHalfTextWidth);
                const pathTextData = pathLabel ? getPathTextData(pathTextPoints, 0) : "";
                const pathLabelFontSize = pathLabelStyle ? pathLabelStyle.fontSize / camera.scale : 0;
                const pathLabelCollider = pathLabel && pathLabelStyle ? getLabelCollider(pathLabel, pathLabelFontSize, pathLabelStyle.fontFamily, pathLabelStyle.letterSpacing / camera.scale) : null;
                const pathLabelRibbon = object.type === "path" && pathLabel && pathLabelStyle?.background && pathLabelCollider
                  ? getPathLabelRibbon(
                    visiblePathPoints,
                    0,
                    pathLabelCollider.width,
                    getLabelBackgroundHeight(pathLabel, pathLabelFontSize),
                    "center",
                  )
                  : [];
                const areaPoints = object.type === "area" ? Array.from({ length: points.length / 2 }, (_, index) => ({ x: points[index * 2], y: points[index * 2 + 1] })) : [];
                const areaCenter = areaLabel ? getAreaGeometry(areaPoints, smoothness).center : null;
                const areaFillCoverage = object.type === "area" ? getAreaViewportCoverage(areaPoints, smoothness, position, object.rotation, camera, size) : 0;
                return (
                  <Group key={object.id} ref={(node) => { if (node) objectRefs.current.set(object.id, node); else objectRefs.current.delete(object.id); }} x={position.x} y={position.y} rotation={object.rotation} visible={!culledObjectIds.has(object.id)}>
                    {object.type === "area" ? (
                      <>
                        <Line ref={(node) => { if (node) geometryRefs.current.set(object.id, node); else geometryRefs.current.delete(object.id); }} points={points} tension={smoothness} closed fill={object.fill} fillPriority={object.fillPattern === "stripes" ? "pattern" : "color"} fillPatternImage={object.fillPattern === "stripes" ? getAreaStripePattern(object.fill) as unknown as HTMLImageElement : undefined} fillPatternRepeat="repeat" fillPatternScaleX={1 / camera.scale} fillPatternScaleY={1 / camera.scale} opacity={getAreaFillOpacity(object.opacity, areaFillCoverage)} listening={areaFillCoverage < areaFillFadeEndCoverage} strokeEnabled={false} hitStrokeWidth={16 / camera.scale} lineJoin="round" />
                        <Line points={points} tension={smoothness} closed fillEnabled={false} stroke={object.outline} opacity={object.borderOpacity} strokeWidth={2 / camera.scale} hitStrokeWidth={16 / camera.scale} lineJoin="round" listening={false} />
                        {selected && <SelectionOutline points={areaPoints} smoothness={smoothness} closed position={position} rotation={object.rotation} camera={camera} viewport={size} interfaceScale={interfaceScale} />}
                        {areaLabel && areaCenter && <AreaLabelVisual id={object.id} text={areaLabel} center={areaCenter} style={resolveAreaLabelStyle(document, object)} cameraScale={camera.scale} assetStore={assetStore} />}
                      </>
                    ) : (
                      <>
                        <Line points={points} tension={smoothness} stroke="#18211d" strokeWidth={(object.strokeWidth + 4) / camera.scale} opacity={object.opacity} lineCap="round" lineJoin="round" listening={false} />
                        <Line ref={(node) => { if (node) geometryRefs.current.set(object.id, node); else geometryRefs.current.delete(object.id); }} points={points} tension={smoothness} stroke={object.stroke} strokeWidth={object.strokeWidth / camera.scale} opacity={object.opacity} hitStrokeWidth={Math.max(object.strokeWidth + 8, 16) / camera.scale} lineCap="round" lineJoin="round" />
                        {pathLabelStyle?.background && pathLabelRibbon.length > 0 && <PathLabelBackground background={pathLabelStyle.background} assetStore={assetStore} ribbon={pathLabelRibbon} fontSize={pathLabelFontSize} />}
                        {pathLabel && pathTextData && pathLabelStyle && Array.from({ length: Math.max(1, pathLabelStyle.glowEnabled ? Math.ceil(pathLabelStyle.glowStrength) : 1) }, (_, index) => <TextPath
                          key={index}
                          data={pathTextData}
                          text={pathLabel}
                          fontFamily={pathLabelStyle.fontFamily}
                          fontSize={pathLabelStyle.fontSize / camera.scale}
                          letterSpacing={pathLabelStyle.letterSpacing / camera.scale}
                          fill={pathLabelStyle.color}
                          align={pathTextAlignment}
                          shadowEnabled={pathLabelStyle.glowEnabled}
                          shadowColor={pathLabelStyle.glowColor}
                          shadowBlur={(pathLabelStyle.glowBlur + pathLabelStyle.glowSize) / camera.scale}
                          shadowOffsetX={0}
                          shadowOffsetY={0}
                          shadowOpacity={Math.max(0, Math.min(1, pathLabelStyle.glowStrength - index))}
                          listening={false}
                        />)}
                        {selected && <SelectionOutline points={pathPoints} smoothness={smoothness} position={position} rotation={object.rotation} camera={camera} viewport={size} interfaceScale={interfaceScale} />}
                      </>
                    )}
                    {selected && selectedObjectIds.length === 1 && object.points.map((point, index) => {
                      const preview = vertexPreview?.objectId === object.id && vertexPreview.index === index ? vertexPreview.point : point;
                      return (
                        <Group key={`vertex-${index}`} x={preview.x} y={preview.y}>
                          <Circle radius={6 / camera.scale} fill="#ffffff" stroke="#18211d" strokeWidth={2 / camera.scale} />
                          <Circle radius={2 / camera.scale} fill="#789b50" />
                        </Group>
                      );
                    })}
                  </Group>
                );
              }
              if (object.type === "empty") {
                return <Group key={object.id} ref={(node) => { if (node) objectRefs.current.set(object.id, node); else objectRefs.current.delete(object.id); }} x={object.position.x} y={object.position.y} listening={false} />;
              }
              if (object.type !== "label") return null;
              const text = draftText?.objectId === object.id ? draftText.text : object.text;
              const rotation = draftRotation?.objectId === object.id ? draftRotation.rotation : object.rotation;
              const style = resolveLabelStyle(document, object);
              const padding = getLabelPadding(style.fontSize);
              const collider = getLabelCollider(text, style.fontSize, style.fontFamily, style.letterSpacing);
              const { backgroundX, backgroundWidth, edgeWidth, hitX, hitWidth } = getLabelBounds(collider.width, style.alignment, style.fontSize, style.background);
              const selected = selectedObjectIds.includes(object.id);
              const labelPosition = getPositionPreservingLabelAnchor({ ...object, ...style }, text, undefined, style.fontSize, style.letterSpacing, camera.scale);
              const anchorOffset = getLabelAnchorOffset(style.alignment, collider.width - 2 * padding);
              const anchorPosition = previewPosition ?? labelPosition;
              const glowLayerCount = style.glowEnabled ? Math.ceil(style.glowStrength) : 0;
              const textScale = getLabelTextScale(style.fontSize);
              const letterSpacing = getLabelLetterSpacing(style.fontSize, style.letterSpacing) / textScale;
              const leaderEnd = leaderPreview?.objectId === object.id ? leaderPreview.point : object.leaderEnd;
              const position = getLabelVisualPosition(anchorPosition, Boolean(object.icon), Boolean(leaderEnd), camera.scale, rotation, anchorOffset, hitX);
              const labelCenter = getLabelCenterPosition(
                position,
                rotation,
                getLabelTextCenterOffset(text, style.fontSize, style.alignment, style.fontFamily, undefined, style.letterSpacing) / camera.scale,
                (getLabelBackgroundHeight(text, style.fontSize) - padding) / camera.scale,
                anchorOffset / camera.scale,
              );

              return (
                <Group key={object.id} ref={(node) => { if (node) objectRefs.current.set(object.id, node); else objectRefs.current.delete(object.id); }} visible={!culledObjectIds.has(object.id)}>
                  {!readOnly && selected && <Circle name="label-world-size-indicator" x={object.icon && leaderEnd ? leaderEnd.x : anchorPosition.x} y={object.icon && leaderEnd ? leaderEnd.y : anchorPosition.y} radius={(object.cullingSize ?? object.fontSize) / 2} stroke="#789b50" strokeWidth={interfaceScale / camera.scale} dash={[4 * interfaceScale / camera.scale, 3 * interfaceScale / camera.scale]} listening={false} />}
                  {leaderEnd && <Line points={[labelCenter.x, labelCenter.y, leaderEnd.x, leaderEnd.y]} stroke="#45584b" strokeWidth={1.5 / camera.scale} listening={false} />}
                  {object.icon && <LabelIconVisual icon={object.icon} position={leaderEnd ?? anchorPosition} cameraScale={camera.scale} assetStore={assetStore} id={object.id} />}
                  <Group
                  id={`label-${object.id}`}
                  x={position.x + anchorOffset / camera.scale}
                  y={position.y}
                  rotation={rotation}
                  offsetX={anchorOffset}
                  scaleX={1 / camera.scale}
                  scaleY={1 / camera.scale}
                >
                  <Rect
                    id={`label-hit-${object.id}`}
                    x={hitX}
                    y={-padding / 2}
                    width={hitWidth}
                    height={collider.height}
                    fill="#ffffff"
                    opacity={0}
                    hitFunc={(context, shape) => {
                      context.beginPath();
                      context.rect(0, 0, hitWidth, collider.height);
                      context.closePath();
                      context.fillStrokeShape(shape);
                    }}
                    cornerRadius={2}
                  />
                  {style.background && <LabelBackgroundPattern background={style.background} assetStore={assetStore} x={backgroundX} width={backgroundWidth} height={getLabelBackgroundHeight(text, style.fontSize)} fontSize={style.fontSize} />}
                  {selected && (
                    <Rect
                      x={backgroundX - edgeWidth - 2 * interfaceScale}
                      y={-padding / 2 - 2 * interfaceScale}
                      width={backgroundWidth + 2 * edgeWidth + 4 * interfaceScale}
                      height={getLabelBackgroundHeight(text, style.fontSize) + 4 * interfaceScale}
                      fillEnabled={false}
                      stroke="#789b50"
                      strokeWidth={interfaceScale}
                      dash={[4 * interfaceScale, 3 * interfaceScale]}
                      cornerRadius={2 * interfaceScale}
                      listening={false}
                    />
                  )}
                  {glowLayerCount > 0 && Array.from({ length: glowLayerCount }, (_, index) => {
                    const layerStrength = Math.max(0, Math.min(1, style.glowStrength - index));
                    return (
                      <Text
                        key={`glow-${index}`}
                        text={text}
                        fontSize={style.fontSize / textScale}
                        fontFamily={style.fontFamily}
                        letterSpacing={letterSpacing}
                        scaleX={textScale}
                        scaleY={textScale}
                        wrap="none"
                        align={style.alignment}
                        fill={style.color}
                        shadowEnabled
                        shadowColor={style.glowColor}
                        shadowBlur={(style.glowBlur + style.glowSize) / textScale}
                        shadowOffsetX={0}
                        shadowOffsetY={0}
                        shadowOpacity={layerStrength}
                        listening={false}
                      />
                    );
                  })}
                  {glowLayerCount === 0 && (
                    <Text
                      text={text}
                      fontSize={style.fontSize / textScale}
                      fontFamily={style.fontFamily}
                      letterSpacing={letterSpacing}
                      scaleX={textScale}
                      scaleY={textScale}
                      wrap="none"
                      align={style.alignment}
                      fill={style.color}
                      listening={false}
                    />
                  )}
                  </Group>
                  {selected && selectedObjectIds.length === 1 && leaderEnd && <Circle x={leaderEnd.x} y={leaderEnd.y} radius={5 / camera.scale} fill="#c3e276" stroke="#18211d" strokeWidth={1.5 / camera.scale} listening={false} />}
                </Group>
              );
              })}
              {draftGeometry && (
                <Group listening={false}>
                  <Line
                    points={draftPoints.flatMap((point) => [point.x, point.y])}
                    tension={0.5}
                    closed={draftGeometry.kind === "region" && draftPoints.length >= 3}
                    fill={draftGeometry.kind === "region" ? "#a9c7aa88" : undefined}
                    stroke={draftGeometry.kind === "river" ? "#5f86a6" : draftGeometry.kind === "road" ? "#ba6e3d" : "#47624d"}
                    strokeWidth={(draftGeometry.kind === "river" ? 8 : draftGeometry.kind === "road" ? 3 : 2) / camera.scale}
                    lineCap="round"
                    lineJoin="round"
                    dash={[6 / camera.scale, 4 / camera.scale]}
                  />
                  {draftGeometry.points.map((point, index) => (
                    <Circle key={`draft-${index}`} x={point.x} y={point.y} radius={4 / camera.scale} fill="#ffffff" stroke="#18211d" strokeWidth={2 / camera.scale} />
                  ))}
                </Group>
              )}
              {freehandStroke && freehandStroke.length > 1 && (
                <Group listening={false}>
                  <Line points={freehandStroke.flatMap((point) => [point.x, point.y])} stroke="#18211d" strokeWidth={6 / camera.scale} lineCap="round" lineJoin="round" />
                  <Line id="freehand-stroke" points={freehandStroke.flatMap((point) => [point.x, point.y])} stroke="#ffffff" strokeWidth={3 / camera.scale} lineCap="round" lineJoin="round" />
                </Group>
              )}
              {measurement && (
                <Group listening={false}>
                  {measurementSegments.map((segment, index) => (
                    <Group key={`measurement-segment-${index}`}>
                      <Line
                        points={[segment.start.x, segment.start.y, segment.end.x, segment.end.y]}
                        stroke="#18211d"
                        strokeWidth={6 / camera.scale}
                      />
                      <Line
                        points={[segment.start.x, segment.start.y, segment.end.x, segment.end.y]}
                        stroke="#ffffff"
                        strokeWidth={4 / camera.scale}
                      />
                      <Line
                        points={[segment.start.x, segment.start.y, segment.end.x, segment.end.y]}
                        stroke="#477562"
                        strokeWidth={2 / camera.scale}
                        dash={[6 / camera.scale, 4 / camera.scale]}
                      />
                    </Group>
                  ))}
                  {measurementSegments.map((segment, index) => (
                    <Group
                      key={`measurement-distance-${index}`}
                      x={(segment.start.x + segment.end.x) / 2}
                      y={(segment.start.y + segment.end.y) / 2}
                      scaleX={1 / camera.scale}
                      scaleY={1 / camera.scale}
                      listening={false}
                    >
                      <Text
                        x={-80}
                        y={-22}
                        width={160}
                        text={formatDistance(getSegmentDistance(segment))}
                        fontSize={12}
                        fontFamily="DM Mono"
                        fill="#18211d"
                        stroke="#ffffff"
                        strokeWidth={4}
                        fillAfterStrokeEnabled
                        align="center"
                      />
                    </Group>
                  ))}
                  {measurement.points.map((point, index) => (
                    <Group key={`measurement-point-${index}`} x={point.x} y={point.y}>
                      <Circle radius={6 / camera.scale} fill="#18211d" />
                      <Circle radius={4 / camera.scale} fill="#477562" stroke="#ffffff" strokeWidth={2 / camera.scale} />
                    </Group>
                  ))}
                  {measurement.active && (
                    <Group x={measurement.cursor.x} y={measurement.cursor.y}>
                      <Circle radius={6 / camera.scale} fill="#18211d" />
                      <Circle radius={4 / camera.scale} fill="#477562" stroke="#ffffff" strokeWidth={2 / camera.scale} />
                    </Group>
                  )}
                  {measurementEnd && (
                    <Group
                      x={measurementEnd.x}
                      y={measurementEnd.y}
                      scaleX={1 / camera.scale}
                      scaleY={1 / camera.scale}
                      listening={false}
                    >
                      <Text
                        x={10}
                        y={10}
                        text={`Total: ${measurementTotal}`}
                        fontSize={12}
                        fontFamily="DM Mono"
                        fill="#18211d"
                        stroke="#ffffff"
                        strokeWidth={4}
                        fillAfterStrokeEnabled
                      />
                    </Group>
                  )}
                </Group>
              )}
              {maskPreview && (() => {
                const radius = maskPreview.brush.size / 2;
                const color: readonly [number, number, number] = maskPreview.brush.mode === "erase" ? [18, 18, 18] : [255, 255, 255];
                const fillProps = getMaskBrushFillProps(maskPreview.brush, color, 0.35);
                return <Group x={maskPreview.image.position.x + maskPreview.image.width / 2} y={maskPreview.image.position.y + maskPreview.image.height / 2} offsetX={maskPreview.image.width / 2} offsetY={maskPreview.image.height / 2} rotation={maskPreview.image.rotation} clipX={0} clipY={0} clipWidth={maskPreview.image.width} clipHeight={maskPreview.image.height} listening={false}>
                  {getMaskBrushStampPoints(maskPreview.points, maskPreview.brush.size).map((point, index) => (
                    <Group key={index} x={point.x} y={point.y} listening={false}>
                      {maskPreview.brush.shape === "circle" ? <Circle name="mask-stroke-stamp" radius={radius} {...fillProps} /> : <Rect name="mask-stroke-stamp" x={-radius} y={-radius} width={maskPreview.brush.size} height={maskPreview.brush.size} {...fillProps} />}
                    </Group>
                  ))}
                </Group>;
              })()}
              {activeTool === "mask" && !maskPreview && pointerPosition && selectedObjectId && (() => {
                const image = document.objects.find((object) => object.id === selectedObjectId);
                if (image?.type !== "image" || image.visible === false || culledObjectIds.has(image.id) || !document.layers.find((layer) => layer.id === image.layerId)?.visible) return null;
                const projectBrush = getMaskBrushInProjectSpace(maskBrush, camera.scale);
                const radius = projectBrush.size / 2;
                const color: readonly [number, number, number] = projectBrush.mode === "erase" ? [242, 103, 78] : [90, 207, 194];
                const previewFillProps = getMaskBrushFillProps(projectBrush, color, 0.24);
                return <Group x={pointerPosition.x} y={pointerPosition.y} rotation={image.rotation} listening={false}>
                  {projectBrush.shape === "circle" ? <Circle name="mask-brush-preview" radius={radius} {...previewFillProps} stroke="#ffffff" strokeWidth={2 / camera.scale} shadowColor="#000000" shadowBlur={2 / camera.scale} /> : <Rect name="mask-brush-preview" x={-radius} y={-radius} width={projectBrush.size} height={projectBrush.size} {...previewFillProps} stroke="#ffffff" strokeWidth={2 / camera.scale} shadowColor="#000000" shadowBlur={2 / camera.scale} />}
                </Group>;
              })()}
            </Group>
          </Layer>
        </Stage>
      )}
      {isFileDragOver && (
        <div className="file-drop-overlay" aria-hidden="true">{readOnly ? "Drop project" : "Drop project, image, or font"}</div>
      )}
      <div className="canvas-distance-scale" aria-label={distanceScale ? `Distance scale: ${formatDistanceScale(distanceScale.meters)}` : "Distance scale not set"}>
        {distanceScale ? (
          <>
            <span>{formatDistanceScale(distanceScale.meters)}</span>
            <div className="distance-scale-bar" style={{ width: distanceScale.width }} aria-hidden="true" />
          </>
        ) : (
          <span>Scale not set</span>
        )}
      </div>
      {document.objects.length === 0 && (
        <div className="canvas-welcome" aria-hidden="true">
          {readOnly ? <span>No map content</span> : <>
            <span className="welcome-mark">+</span>
            <span>Your map starts here</span>
            <span>Add labels, roads, rivers, and regions · Select and edit points · Pan, zoom, and measure</span>
          </>}
        </div>
      )}
      <span className="canvas-coordinate" aria-label="Canvas coordinates">
        {pointerPosition ? `${Math.round(pointerPosition.x)}, ${Math.round(pointerPosition.y)}` : "--, --"}
      </span>
    </div>
  );
}