import { Children, cloneElement, isValidElement, useEffect, useMemo, useReducer, useRef, useState, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import type { Root } from "mdast";
import { ALargeSmall, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Brush, Camera, ChevronDown, ChevronRight, Circle, CircleDot, Compass, Dices, Eraser, Eye, EyeOff, FileText, FolderOpen, Ghost, GripVertical, Hand, Image as ImageIcon, ImagePlus, Layers3, Link2, Link2Off, Lock, MousePointer2, Pencil, Plus, Redo2, RotateCcw, Route, Ruler, Save, Search, Settings2, Shapes, Square, Trash2, Type, Undo2, Unlock, Waves, X } from "lucide-react";
import type { Stage as KonvaStage } from "konva/lib/Stage";
import CanvasViewport from "../canvas/CanvasViewport";
import { maximumCameraScale, minimumCameraScale, type CameraTransform } from "../canvas/camera";
import { getAreaGeometry, getPathLength, isPointInArea } from "../canvas/geometry";
import { paintImageMask, type MaskBrush } from "../canvas/imageMask";
import { getPositionPreservingLabelAnchor } from "../canvas/labelLayout";
import { AssetStore } from "../assets/assetStore";
import { importImageFile, isSupportedImageFile } from "../assets/importImage";
import { applyCommand, type EditorCommand } from "../editor/commands/applyCommand";
import { builtInLabelFonts, isAssetReferenced, isFontReferenced, resolveAreaLabelStyle, resolveLabelArchetypeStyle, resolveLabelStyle, resolvePathLabelStyle, type CanvasObject, type ImageObject, type LabelAlignment, type LabelFont, type LabelStyle, type Point, type ProjectDocument } from "../editor/model/document";
import { createProject } from "../editor/model/createProject";
import { createEditorState, editorReducer } from "../editor/history/history";
import { readProjectArchive, writeProjectArchive } from "../project-file/archive";
import { readLocalProject, saveLocalProject } from "../project-file/localProject";
import { CheckboxInput, ChooserInput, ColorInput, DropdownInput, MultilineInput, NumericDragProvider, NumericInput, SliderInput, TextInput } from "./PropertyInputs";

type Tool = "select" | "label" | "empty" | "road" | "river" | "region" | "pan" | "measure" | "freehand" | "mask";
const mobileViewQuery = "(max-width: 700px), (max-width: 1000px) and (max-height: 500px) and (pointer: coarse)";
const maxRemoteProjectSize = 100 * 1024 * 1024;
const cameraStorageKey = "mapping-canvas-camera";

function readSessionCamera(): CameraTransform | null {
  try {
    const stored: unknown = JSON.parse(window.sessionStorage.getItem(cameraStorageKey) ?? "null");
    if (!stored || typeof stored !== "object" || !("x" in stored) || !("y" in stored) || !("scale" in stored)) return null;
    const { x, y, scale } = stored;
    if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)
      || typeof scale !== "number" || !Number.isFinite(scale) || scale < minimumCameraScale || scale > maximumCameraScale) return null;
    return { x, y, scale };
  } catch {
    return null;
  }
}

function objectLinkPlugin(objects: Map<string, string>) {
  return () => (tree: Root) => {
    type Node = { type: string; value?: string; children?: Node[]; url?: string; data?: { hProperties: Record<string, string> } };
    function transform(node: Node) {
      if (!node.children || node.type === "link" || node.type === "linkReference") return;
      node.children = node.children.flatMap((child) => {
        if (child.type !== "text" || child.value === undefined) {
          transform(child);
          return [child];
        }
        const parts: Node[] = [];
        let offset = 0;
        for (const match of child.value.matchAll(/\[\[([^\]\n[]+)\]\]/g)) {
          const objectId = objects.get(match[1].trim().toLocaleLowerCase());
          if (!objectId) continue;
          if (match.index > offset) parts.push({ type: "text", value: child.value.slice(offset, match.index) });
          parts.push({ type: "link", url: "#object", data: { hProperties: { "data-object-id": objectId } }, children: [{ type: "text", value: match[1] }] });
          offset = match.index + match[0].length;
        }
        if (offset === 0) return [child];
        if (offset < child.value.length) parts.push({ type: "text", value: child.value.slice(offset) });
        return parts;
      });
    }
    transform(tree as unknown as Node);
  };
}

function withDescriptionDraft(snapshot: ProjectDocument, draft: { objectId: string; text: string } | null) {
  const object = snapshot.objects.find((item) => item.id === draft?.objectId);
  return draft && object && draft.text !== (object.description ?? "")
    ? applyCommand(snapshot, { type: "object.update", objectId: object.id, updates: { description: draft.text } })
    : snapshot;
}

function serializeDocument(document: ProjectDocument): string {
  return JSON.stringify(document, (_key, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value)
      ? Object.fromEntries(Object.entries(value).sort(([left], [right]) => left.localeCompare(right)))
      : value);
}

function formatAssetSize(size: number | undefined): string {
  return size === undefined ? "Size unavailable" : size > 0 && size < 1000 ? "< 0.001 MB" : `${(size / 1000000).toFixed(3)} MB`;
}

function formatArea(area: number, scale: { canvasDistance: number; meters: number } | null): string {
  const squareMeters = scale ? area * (scale.meters / scale.canvasDistance) ** 2 : null;
  const value = squareMeters === null ? area : squareMeters >= 1000000 ? squareMeters / 1000000 : squareMeters;
  const unit = squareMeters === null ? "canvas units²" : squareMeters >= 1000000 ? "km²" : "m²";
  return `${Number(value.toPrecision(4)).toLocaleString(undefined, { maximumSignificantDigits: 4 })} ${unit}`;
}

function formatLength(length: number, scale: { canvasDistance: number; meters: number } | null): string {
  const meters = scale ? length * scale.meters / scale.canvasDistance : null;
  if (meters === null) return `${Number(length.toPrecision(4)).toLocaleString(undefined, { maximumSignificantDigits: 4 })} canvas units`;
  if (meters >= 1000) return `${(meters / 1000).toLocaleString(undefined, { maximumFractionDigits: 2 })} km`;
  if (meters >= 1) return `${meters.toLocaleString(undefined, { maximumFractionDigits: 2 })} m`;
  if (meters >= 0.01) return `${(meters * 100).toLocaleString(undefined, { maximumFractionDigits: 1 })} cm`;
  return `${(meters * 1000).toLocaleString(undefined, { maximumFractionDigits: 1 })} mm`;
}

function ObjectTypeIcon({ type }: { type: CanvasObject["type"] }) {
  if (type === "image") return <ImageIcon size={14} />;
  if (type === "label") return <Type size={14} />;
  if (type === "area") return <Shapes size={14} />;
  if (type === "empty") return <CircleDot size={14} />;
  return <Route size={14} />;
}

function filterProperties(children: ReactNode, query: string): ReactNode[] {
  return Children.toArray(children).flatMap((child) => {
    if (!isValidElement<{ children?: ReactNode; label?: ReactNode; "aria-label"?: string; className?: string }>(child)) return [];
    const { label, children: nested, className } = child.props;
    const text = child.type === "button" ? Children.toArray(nested).filter((part) => typeof part === "string").join(" ") : "";
    const name = [typeof label === "string" ? label : "", child.props["aria-label"] ?? "", text].join(" ").trim().toLocaleLowerCase();
    if (name) return name.includes(query) ? [child] : [];
    if (className === "background-drop") return "background image".includes(query) ? [child] : [];
    if (className === "property-field") {
      const fieldNames = Children.toArray(nested).flatMap((part) => {
        if (!isValidElement<{ children?: ReactNode; "aria-label"?: string }>(part)) return [];
        return [typeof part.props.children === "string" ? part.props.children : "", part.props["aria-label"] ?? ""];
      }).join(" ").toLocaleLowerCase();
      return fieldNames.includes(query) ? [child] : [];
    }
    const matches = filterProperties(nested, query);
    return matches.length ? [cloneElement(child, undefined, matches)] : [];
  });
}

function PropertyResults({ children, query }: { children: ReactNode; query: string }) {
  const normalized = query.trim().toLocaleLowerCase();
  if (!normalized) return children;
  const matches = filterProperties(children, normalized);
  return matches.length ? matches : <p className="empty-object-list">No matching properties</p>;
}

function PanelSearch({ label, query, onChange }: { label: string; query: string; onChange: (value: string) => void }) {
  const [isOpen, setIsOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  return <div className="panel-search">
    {isOpen && <div className="panel-search-input"><input autoFocus type="search" aria-label={`Search ${label}`} placeholder="Search" value={query} onChange={(event) => onChange(event.currentTarget.value)} onBlur={(event) => { if (!event.currentTarget.value.trim() && event.relatedTarget !== toggleRef.current) { onChange(""); setIsOpen(false); } }} onKeyDown={(event) => { if (event.key === "Escape") { onChange(""); setIsOpen(false); toggleRef.current?.focus(); } }} /></div>}
    <button ref={toggleRef} className="small-icon-button" type="button" title={`${isOpen ? "Close" : "Open"} ${label} search`} aria-label={`${isOpen ? "Close" : "Open"} ${label} search`} aria-expanded={isOpen} onClick={() => { if (isOpen) onChange(""); setIsOpen(!isOpen); }}>{isOpen ? <X size={14} /> : <Search size={14} />}</button>
  </div>;
}

export default function App() {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => createEditorState(createProject()));
  const [isMobileView, setIsMobileView] = useState(() => window.matchMedia(mobileViewQuery).matches);
  const { document } = state;
  const [savedDocument, setSavedDocument] = useState(() => serializeDocument(document));
  const projectGeneration = useRef(0);
  const [numericPreview, setNumericPreview] = useState<typeof document | null>(null);
  const isNumericPreview = useRef(false);
  const defaultLayers = useRef({ image: document.layers[0].id, label: document.layers[document.layers.length - 1].id });
  const [selectedObjectIds, setSelectedObjectIds] = useState<string[]>([]);
  const selectionHistory = useRef<{ entries: { objectIds: string[]; camera: CameraTransform }[]; index: number }>({ entries: [], index: -1 });
  const selectedObjectId = selectedObjectIds.length === 1 ? selectedObjectIds[0] : null;
  const setSelectedObjectId = (objectId: string | null) => setSelectedObjectIds(objectId ? [objectId] : []);
  const [culledObjectIds, setCulledObjectIds] = useState<Set<string>>(() => new Set());
  const [objectSearchQuery, setObjectSearchQuery] = useState("");
  const [propertySearchQuery, setPropertySearchQuery] = useState("");
  const [isDescriptionOpen, setIsDescriptionOpen] = useState(false);
  const [descriptionMode, setDescriptionMode] = useState<"display" | "edit">("display");
  const [descriptionDraft, setDescriptionDraft] = useState<{ objectId: string; text: string } | null>(null);
  const descriptionDraftRef = useRef(descriptionDraft);
  const draggedObject = useRef<{ id: string; layerId: string } | null>(null);
  const [objectDropTarget, setObjectDropTarget] = useState<{ id: string; position: "before" | "after" } | null>(null);
  const [activeTool, setActiveTool] = useState<Tool>("select");
  const [maskBrush, setMaskBrush] = useState<MaskBrush>({ mode: "erase", shape: "circle", size: 50, hardness: 1 });
  const [maskBusy, setMaskBusy] = useState(false);
  const maskBusyRef = useRef(false);
  const [isProjectSettingsOpen, setIsProjectSettingsOpen] = useState(false);
  const [isLabelArchetypesOpen, setIsLabelArchetypesOpen] = useState(false);
  const [collapsedArchetypeIds, setCollapsedArchetypeIds] = useState<Set<string>>(() => new Set());
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState(document.name);
  const [restoredCamera] = useState(readSessionCamera);
  const [camera, setCamera] = useState<CameraTransform>(() => restoredCamera ?? { x: 0, y: 0, scale: 1 });
  const [fitRequest, setFitRequest] = useState(0);
  const [focusRequest, setFocusRequest] = useState<{ objectId: string; requestId: number } | null>(null);
  const focusRequestSequence = useRef(0);
  const [assetStore] = useState(() => new AssetStore());
  const [imageImportStatus, setImageImportStatus] = useState<string | null>(null);
  const [preserveImageRatio, setPreserveImageRatio] = useState(false);
  const [pendingImageOperations, setPendingImageOperations] = useState(0);
  const [fontImportStatus, setFontImportStatus] = useState<string | null>(null);
  const [isImportingFont, setIsImportingFont] = useState(false);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  const [isRestoringProject, setIsRestoringProject] = useState(true);
  const [localStorageError, setLocalStorageError] = useState<string | null>(null);
  const [canSaveLocally, setCanSaveLocally] = useState(true);
  const [textDraft, setTextDraft] = useState<{ objectId: string; text: string } | null>(null);
  const [rotationDraft, setRotationDraft] = useState<{ objectId: string; rotation: number } | null>(null);
  const [smoothnessDraft, setSmoothnessDraft] = useState<{ objectId: string; smoothness: number } | null>(null);
  const [pendingTextFocusId, setPendingTextFocusId] = useState<string | null>(null);
  const labelTextInputRef = useRef<HTMLTextAreaElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const backgroundInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const projectNameInputRef = useRef<HTMLInputElement>(null);
  const stageRef = useRef<KonvaStage>(null);
  const fontImportingRef = useRef(false);
  const fontSelectionRef = useRef(0);
  const documentRef = useRef(document);
  const saveProjectRef = useRef<() => Promise<void>>(async () => {});
  const loadProjectRef = useRef<(source: File | string) => Promise<void>>(async () => {});
  const hasStartedProjectRestore = useRef(false);
  const selectedObject = document.objects.find((object) => object.id === selectedObjectId);
  const documentWithDescriptionDraft = useMemo(() => serializeDocument(withDescriptionDraft(document, descriptionDraft)), [document, descriptionDraft]);
  const textDraftObject = document.objects.find((object) => object.id === textDraft?.objectId);
  const hasTextDraft = textDraft && (textDraftObject?.type === "label" ? textDraft.text !== textDraftObject.text
    : textDraftObject?.type === "area" ? textDraft.text !== (textDraftObject.label ?? "") : false);
  const hasUnsavedChanges = documentWithDescriptionDraft !== savedDocument || hasTextDraft
    || (isRenamingProject && !!projectNameDraft.trim() && projectNameDraft.trim() !== document.name);
  const selectedLabel = selectedObject?.type === "label" ? selectedObject : null;
  const selectedLabelStyle = selectedLabel ? resolveLabelStyle(document, selectedLabel) : null;
  const selectedImage = selectedObject?.type === "image" ? selectedObject : null;
  const previewImage = numericPreview?.objects.find((object) => object.id === selectedImage?.id && object.type === "image");
  const selectedPath = selectedObject?.type === "path" ? selectedObject : null;
  const selectedPathLabelStyle = selectedPath ? resolvePathLabelStyle(document, selectedPath) : null;
  const selectedArea = selectedObject?.type === "area" ? selectedObject : null;
  const selectedAreaLabelStyle = selectedArea ? resolveAreaLabelStyle(document, selectedArea) : null;
  const normalizedObjectSearch = objectSearchQuery.trim().toLocaleLowerCase();
  const allObjectGroups = [...document.layers].reverse().map((layer) => {
    const typeCounts: Record<CanvasObject["type"], number> = { image: 0, label: 0, area: 0, path: 0, empty: 0 };
    const objects = document.objects
      .filter((object) => object.layerId === layer.id)
      .sort((left, right) => right.zOrder - left.zOrder)
      .map((object) => {
        typeCounts[object.type] += 1;
        const typeName = object.type[0].toUpperCase() + object.type.slice(1);
        const fallbackName = `${typeName} ${typeCounts[object.type]}`;
        const labelText = textDraft?.objectId === object.id ? textDraft.text : object.type === "label" ? object.text : object.type === "area" || object.type === "path" ? object.label ?? "" : "";
        const name = (object.type === "area" || object.type === "image" || object.type === "empty" ? object.name?.trim() : undefined) || labelText.trim() || fallbackName;
        return { object, name };
      });
    return { layer, objects };
  });
  const descriptionObjectNames = new Map<string, string>();
  let selectedObjectName = "Description";
  for (const { objects } of allObjectGroups) {
    for (const { object, name } of objects) {
      if (object.id === selectedObjectId) selectedObjectName = name;
      const key = name.toLocaleLowerCase();
      if (!descriptionObjectNames.has(key)) descriptionObjectNames.set(key, object.id);
    }
  }
  const hierarchyDocument = numericPreview ?? document;
  const containingAreaIds = useMemo(() => {
    const hierarchyObject = hierarchyDocument.objects.find((object) => object.id === selectedObjectId);
    if (!isDescriptionOpen || isMobileView || !hierarchyObject) return [];
    return hierarchyDocument.objects.flatMap((area) => area.type === "area" && area.id !== hierarchyObject.id
      && isPointInArea(hierarchyObject.position, area.points, area.smoothness, area.position, area.rotation)
      ? [{ id: area.id, size: getAreaGeometry(area.points, area.smoothness).area }]
      : []).sort((left, right) => right.size - left.size).map((area) => area.id);
  }, [hierarchyDocument.objects, selectedObjectId, isDescriptionOpen, isMobileView]);
  const objectNames = new Map(allObjectGroups.flatMap(({ objects }) => objects.map(({ object, name }) => [object.id, name] as const)));
  const containingAreas = containingAreaIds.map((id) => ({ id, name: objectNames.get(id) ?? "Area" }));
  const objectGroups = allObjectGroups.map(({ layer, objects }) => ({
    layer,
    objects: objects.filter(({ object, name }) => !normalizedObjectSearch
        || name.toLocaleLowerCase().includes(normalizedObjectSearch)
        || object.type.includes(normalizedObjectSearch)
        || layer.name.toLocaleLowerCase().includes(normalizedObjectSearch)),
  }));

  useEffect(() => {
    documentRef.current = document;
  }, [document]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(cameraStorageKey, JSON.stringify(camera));
    } catch {
      return;
    }
  }, [camera]);

  useEffect(() => {
    setSelectedObjectIds((current) => {
      const remaining = current.filter((id) => document.objects.some((object) => object.id === id));
      return remaining.length === current.length ? current : remaining;
    });
  }, [document.objects]);

  useEffect(() => {
    if (selectedObjectIds.length === 0 || selectedObjectIds.some((id) => !document.objects.some((object) => object.id === id))) return;
    const history = selectionHistory.current;
    const current = history.entries[history.index];
    if (current && current.objectIds.length === selectedObjectIds.length && current.objectIds.every((id, index) => id === selectedObjectIds[index])) return;
    history.entries = [...history.entries.slice(0, history.index + 1), { objectIds: selectedObjectIds, camera }];
    history.index = history.entries.length - 1;
  }, [selectedObjectIds, document.objects, camera]);

  useEffect(() => {
    const history = selectionHistory.current;
    const current = history.entries[history.index];
    if (current && current.objectIds.length === selectedObjectIds.length && current.objectIds.every((id, index) => id === selectedObjectIds[index])) {
      current.camera = camera;
    }
  }, [camera, selectedObjectIds]);

  useEffect(() => {
    const referencedMasks = new Set<string>();
    for (const snapshot of [state.document, ...state.past, ...state.future]) {
      for (const object of snapshot.objects) {
        if (object.type === "image" && object.maskAssetId) referencedMasks.add(object.maskAssetId);
      }
    }
    assetStore.retainMasks(referencedMasks);
  }, [assetStore, state]);

  useEffect(() => {
    const query = window.matchMedia(mobileViewQuery);
    const update = () => setIsMobileView(query.matches);
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);

  useEffect(() => {
    if (!isRenamingProject) return;
    projectNameInputRef.current?.focus();
    projectNameInputRef.current?.select();
  }, [isRenamingProject]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (isMobileView) return;
      const target = event.target;
      const isEditable = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
      const modifier = event.ctrlKey || event.metaKey;

      if (modifier) {
        const key = event.key.toLowerCase();
        if (key === "s") {
          event.preventDefault();
          if (!maskBusyRef.current) void saveProjectRef.current();
          return;
        }
        if (!isEditable && (key === "z" || key === "y")) {
          event.preventDefault();
          if (maskBusyRef.current) return;
          if (key === "y" || event.shiftKey) dispatch({ type: "redo" });
          else dispatch({ type: "undo" });
          return;
        }
      }

      const selectedObjects = documentRef.current.objects.filter((object) => selectedObjectIds.includes(object.id));
      if (event.key !== "Delete" || isEditable || selectedObjects.length === 0) return;
      event.preventDefault();
      dispatch({ type: "execute", command: { type: "batch", commands: selectedObjects.map((object) => ({ type: "object.remove", objectId: object.id })) } });
      setSelectedObjectId(null);
      setTextDraft(null);
      setRotationDraft(null);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isMobileView, selectedObjectIds]);

  useEffect(() => {
    if (!pendingTextFocusId || selectedLabel?.id !== pendingTextFocusId) return;
    labelTextInputRef.current?.focus();
    labelTextInputRef.current?.select();
    setPendingTextFocusId(null);
  }, [pendingTextFocusId, selectedLabel?.id]);

  function execute(command: EditorCommand) {
    if (isNumericPreview.current) setNumericPreview(applyCommand(document, command));
    else dispatch({ type: "execute", command });
  }

  function commitMaskStroke(image: ImageObject, points: Point[], brush: MaskBrush) {
    const asset = document.assets.find((item) => item.id === image.assetId);
    if (!asset || maskBusyRef.current) return;
    maskBusyRef.current = true;
    setMaskBusy(true);
    void trackImageOperation(async () => {
      try {
        const result = await paintImageMask(image, asset, image.maskAssetId ? assetStore.getMask(image.maskAssetId) ?? assetStore.get(image.maskAssetId) : undefined, points, brush);
        const current = documentRef.current.objects.find((item) => item.id === image.id);
        if (documentRef.current.id !== document.id || current?.type !== "image" || current.assetId !== image.assetId || current.maskAssetId !== image.maskAssetId) return;
        assetStore.setMask(result.asset.id, result.data);
        dispatch({ type: "execute", command: { type: "image.mask", objectId: image.id, asset: result.asset } });
      } catch (error) {
        setImageImportStatus(error instanceof Error ? error.message : "Unable to paint mask");
      } finally {
        maskBusyRef.current = false;
        setMaskBusy(false);
      }
    });
  }

  function commitProjectName() {
    execute({ type: "project.rename", name: projectNameDraft });
    setProjectNameDraft(projectNameDraft.trim() || document.name);
    setIsRenamingProject(false);
  }

  function createLabel(position: Point) {
    commitTextDraft();
    const layer = document.layers.find((item) => item.id === defaultLayers.current.label) ?? document.layers[document.layers.length - 1];
    const topZOrder = document.objects
      .filter((object) => object.layerId === layer.id)
      .reduce((highest, object) => Math.max(highest, object.zOrder), -1);
    const archetypeId = document.labelArchetypes?.find((archetype) => archetype.id === "default")?.id;
    const fontSize = resolveLabelArchetypeStyle(document, archetypeId).fontSize;
    const label: CanvasObject = {
      id: crypto.randomUUID(),
      type: "label",
      layerId: layer.id,
      position,
      rotation: 0,
      zOrder: topZOrder + 1,
      styleOverrides: {},
      archetypeId,
      text: "New label",
      fontSize,
      cullingSize: fontSize,
      color: document.styles.label.color,
      alignment: document.styles.label.alignment,
    };
    execute({ type: "object.add", object: label });
    setSelectedObjectId(label.id);
    setDescriptionMode("display");
  }

  function createEmpty(position: Point) {
    commitTextDraft();
    const layer = document.layers.find((item) => item.id === defaultLayers.current.label) ?? document.layers[document.layers.length - 1];
    const topZOrder = document.objects
      .filter((object) => object.layerId === layer.id)
      .reduce((highest, object) => Math.max(highest, object.zOrder), -1);
    const empty: CanvasObject = {
      id: crypto.randomUUID(),
      type: "empty",
      layerId: layer.id,
      position,
      rotation: 0,
      zOrder: topZOrder + 1,
      styleOverrides: {},
    };
    execute({ type: "object.add", object: empty });
    setSelectedObjectId(empty.id);
    setDescriptionMode("display");
  }

  function createPath(kind: "road" | "river", absolutePoints: Point[]) {
    const uniquePoints = absolutePoints.filter((point, index, points) => index === 0
      || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1);
    if (uniquePoints.length > 1 && Math.hypot(uniquePoints[uniquePoints.length - 1].x - uniquePoints[0].x, uniquePoints[uniquePoints.length - 1].y - uniquePoints[0].y) <= 1) uniquePoints.pop();
    if (uniquePoints.length < 2) return;
    const layer = document.layers.find((item) => item.id === defaultLayers.current.label) ?? document.layers[document.layers.length - 1];
    const topZOrder = document.objects.filter((object) => object.layerId === layer.id).reduce((highest, object) => Math.max(highest, object.zOrder), -1);
    const origin = uniquePoints[0];
    const path: CanvasObject = {
      id: crypto.randomUUID(),
      type: "path",
      kind,
      layerId: layer.id,
      position: origin,
      rotation: 0,
      zOrder: topZOrder + 1,
      styleOverrides: {},
      points: uniquePoints.map((point) => ({ x: point.x - origin.x, y: point.y - origin.y })),
      smoothness: 0.5,
      stroke: kind === "river" ? "#5f86a6" : document.styles.path.stroke,
      strokeWidth: kind === "river" ? 8 : document.styles.path.strokeWidth,
      opacity: 1,
    };
    execute({ type: "object.add", object: path });
    setSelectedObjectId(path.id);
    setDescriptionMode("display");
  }

  function createRegion(absolutePoints: Point[]) {
    const uniquePoints = absolutePoints.filter((point, index, points) => index === 0
      || Math.hypot(point.x - points[index - 1].x, point.y - points[index - 1].y) > 1);
    if (uniquePoints.length > 1 && Math.hypot(uniquePoints[uniquePoints.length - 1].x - uniquePoints[0].x, uniquePoints[uniquePoints.length - 1].y - uniquePoints[0].y) <= 1) uniquePoints.pop();
    if (uniquePoints.length < 3) return;
    const layer = document.layers.find((item) => item.id === defaultLayers.current.label) ?? document.layers[document.layers.length - 1];
    const topZOrder = document.objects.filter((object) => object.layerId === layer.id).reduce((highest, object) => Math.max(highest, object.zOrder), -1);
    const origin = uniquePoints[0];
    const area: CanvasObject = {
      id: crypto.randomUUID(),
      type: "area",
      kind: "region",
      layerId: layer.id,
      position: origin,
      rotation: 0,
      zOrder: topZOrder + 1,
      styleOverrides: {},
      points: uniquePoints.map((point) => ({ x: point.x - origin.x, y: point.y - origin.y })),
      smoothness: 0.5,
      fill: document.styles.area.fill,
      fillPattern: document.styles.area.fillPattern,
      outline: document.styles.area.outline,
      opacity: document.styles.area.opacity,
      borderOpacity: document.styles.area.borderOpacity,
    };
    execute({ type: "object.add", object: area });
    setSelectedObjectId(area.id);
    setDescriptionMode("display");
  }

  async function trackImageOperation(operation: () => Promise<void>) {
    setPendingImageOperations((count) => count + 1);
    try {
      await operation();
    } finally {
      setPendingImageOperations((count) => count - 1);
    }
  }

  async function saveProject() {
    try {
      const snapshot = withDescriptionDraft(document, descriptionDraftRef.current);
      const generation = projectGeneration.current;
      commitDescriptionDraft();
      const archive = await writeProjectArchive(snapshot, assetStore);
      const url = URL.createObjectURL(archive);
      const link = globalThis.document.createElement("a");
      const safeName = document.name
        .replace(/[<>:"/\\|?*]/g, "_")
        .split("")
        .filter((character) => character.charCodeAt(0) >= 32)
        .join("")
        .trim() || "map";
      link.href = url;
      link.download = `${safeName}.maproj`;
      globalThis.document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      if (projectGeneration.current === generation) setSavedDocument(serializeDocument(snapshot));
      setImageImportStatus("Project saved");
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : "Unable to save project");
    }
  }
  saveProjectRef.current = saveProject;

  async function loadProject(source: File | string) {
    if (isLoadingProject || pendingImageOperations > 0 || isImportingFont) return;
    setIsLoadingProject(true);
    const restoredAssets = new AssetStore();
    let fileName = typeof source === "string" ? "Remote project.maproj" : source.name;
    try {
      let projectBlob: Blob;
      if (typeof source === "string") {
        const projectUrl = new URL(source, window.location.href);
        if (projectUrl.protocol !== "http:" && projectUrl.protocol !== "https:") {
          throw new Error("Project URL must use HTTP or HTTPS");
        }
        const urlFileName = projectUrl.pathname.split("/").pop();
        if (urlFileName) {
          try {
            fileName = decodeURIComponent(urlFileName);
          } catch {
            fileName = urlFileName;
          }
        }
        setImageImportStatus(`Loading ${fileName}...`);
        const response = await fetch(projectUrl);
        if (!response.ok) throw new Error(`Unable to fetch project (${response.status})`);
        const contentLength = Number(response.headers.get("content-length"));
        if (Number.isFinite(contentLength) && contentLength > maxRemoteProjectSize) {
          throw new Error("Remote project exceeds the 100 MiB size limit");
        }
        const reader = response.body?.getReader();
        if (!reader) throw new Error("Project response has no body");
        const chunks: Uint8Array[] = [];
        let totalSize = 0;
        try {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            totalSize += value.byteLength;
            if (totalSize > maxRemoteProjectSize) {
              await reader.cancel();
              throw new Error("Remote project exceeds the 100 MiB size limit");
            }
            chunks.push(value);
          }
        } finally {
          reader.releaseLock();
        }
        projectBlob = new Blob(chunks, { type: response.headers.get("content-type") ?? "application/zip" });
      } else {
        projectBlob = source;
      }

      const archivedDocument = await readProjectArchive(projectBlob, restoredAssets);
      const loadedDocument = {
        ...archivedDocument,
        labelArchetypes: archivedDocument.labelArchetypes ?? [{ id: "default", name: "Default", parentId: null, style: {} }],
      };
      const loadedFaces = await Promise.all((loadedDocument.fonts ?? []).map(async (font) => {
        const data = restoredAssets.get(font.id);
        if (!data) throw new Error(`Missing font data for: ${font.id}`);
        return new FontFace(font.id, await data.arrayBuffer()).load();
      }));
      assetStore.replaceWith(restoredAssets);
      loadedFaces.forEach((face) => globalThis.document.fonts.add(face));
      projectGeneration.current += 1;
      setSavedDocument(serializeDocument(loadedDocument));
      dispatch({ type: "reset", document: loadedDocument });
      defaultLayers.current = {
        image: loadedDocument.layers[0].id,
        label: loadedDocument.layers[loadedDocument.layers.length - 1].id,
      };
      selectionHistory.current = { entries: [], index: -1 };
      setSelectedObjectId(null);
      setDescriptionMode("display");
      setTextDraft(null);
      descriptionDraftRef.current = null;
      setDescriptionDraft(null);
      setRotationDraft(null);
      setCamera({ x: 0, y: 0, scale: 1 });
      setFitRequest((request) => request + 1);
      setImageImportStatus(`Loaded ${fileName}`);
      setFontImportStatus(null);
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to load ${fileName}`);
    } finally {
      setIsLoadingProject(false);
    }
  }
  loadProjectRef.current = loadProject;

  useEffect(() => {
    if (hasStartedProjectRestore.current) return;
    hasStartedProjectRestore.current = true;
    void (async () => {
      const projectUrl = new URLSearchParams(window.location.search).get("projectUrl");
      const navigation = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
      try {
        const saved = await readLocalProject();
        if (saved) {
          const faces = await Promise.all((saved.document.fonts ?? []).map(async (font) => {
            const data = saved.assets.get(font.id)!;
            return new FontFace(font.id, await data.arrayBuffer()).load();
          }));
          assetStore.replaceWith(saved.assets);
          faces.forEach((face) => globalThis.document.fonts.add(face));
          defaultLayers.current = {
            image: saved.document.layers[0].id,
            label: saved.document.layers[saved.document.layers.length - 1].id,
          };
          projectGeneration.current += 1;
          setSavedDocument(saved.savedDocument ?? serializeDocument(saved.document));
          dispatch({ type: "reset", document: saved.document });
          if (!restoredCamera) setFitRequest((request) => request + 1);
        }
        if (projectUrl && (navigation?.type !== "reload" || !saved)) {
          await loadProjectRef.current(projectUrl);
        }
      } catch {
        setCanSaveLocally(false);
        setLocalStorageError("Unable to restore local project. Download a project file to save your work.");
        if (projectUrl) await loadProjectRef.current(projectUrl);
      } finally {
        setIsRestoringProject(false);
      }
    })();
  }, [assetStore, restoredCamera]);

  useEffect(() => {
    if (isRestoringProject || !canSaveLocally || isLoadingProject) return;
    let snapshot = withDescriptionDraft(document, descriptionDraft);
    const textObject = document.objects.find((object) => object.id === textDraft?.objectId);
    if (textDraft && textObject?.type === "label") {
      const style = resolveLabelStyle(document, textObject);
      snapshot = applyCommand(snapshot, { type: "object.update", objectId: textObject.id, updates: {
        text: textDraft.text,
        position: getPositionPreservingLabelAnchor({ ...textObject, ...style }, textDraft.text, undefined, style.fontSize, style.letterSpacing, camera.scale),
      } });
    } else if (textDraft && textObject?.type === "area") {
      snapshot = applyCommand(snapshot, { type: "object.update", objectId: textObject.id, updates: { label: textDraft.text } });
    }
    if (isRenamingProject && projectNameDraft.trim()) {
      snapshot = applyCommand(snapshot, { type: "project.rename", name: projectNameDraft });
    }
    void saveLocalProject(snapshot, assetStore, savedDocument).then(
      () => setLocalStorageError(null),
      () => setLocalStorageError("Unable to save locally. Download a project file to save your work."),
    );
  }, [assetStore, camera.scale, canSaveLocally, descriptionDraft, document, isLoadingProject, isRenamingProject, isRestoringProject, projectNameDraft, savedDocument, textDraft]);

  async function importFont(file: File) {
    if (fontImportingRef.current) return;
    const match = /^(.*)\.(woff2?|ttf|otf)$/i.exec(file.name);
    if (!match || !match[1].trim()) {
      setFontImportStatus("Choose a WOFF, WOFF2, TTF, or OTF font");
      return;
    }
    const projectId = document.id;
    const font = { id: `project-font-${crypto.randomUUID()}`, name: match[1].trim(), format: match[2].toLowerCase() as "woff" | "woff2" | "ttf" | "otf" };
    fontImportingRef.current = true;
    setIsImportingFont(true);
    try {
      const face = new FontFace(font.id, await file.arrayBuffer());
      await face.load();
      if (documentRef.current.id !== projectId) return;
      if ([...builtInLabelFonts, ...(documentRef.current.fonts ?? []).map((item) => item.name)].some((name) => name.toLowerCase() === font.name.toLowerCase())) {
        setFontImportStatus(`Font ${font.name} already exists`);
        return;
      }
      globalThis.document.fonts.add(face);
      assetStore.set(font.id, file);
      execute({ type: "font.add", font });
      setFontImportStatus(`Added ${font.name}`);
    } catch {
      setFontImportStatus(`Unable to load ${file.name}`);
    } finally {
      fontImportingRef.current = false;
      setIsImportingFont(false);
    }
  }

  async function importDroppedImages(files: File[], position: Point) {
    const supportedFiles = files.filter(isSupportedImageFile);
    if (supportedFiles.length === 0) {
      setImageImportStatus("Drop a PNG, JPEG, or WebP image");
      return;
    }

    const layer = document.layers.find((item) => item.id === defaultLayers.current.image) ?? document.layers[0];
    const topZOrder = document.objects
      .filter((object) => object.layerId === layer.id)
      .reduce((highest, object) => Math.max(highest, object.zOrder), -1);
    let importedCount = 0;

    for (const [index, file] of supportedFiles.entries()) {
      try {
        const imported = await importImageFile(file);
        assetStore.set(imported.asset.id, imported.data);
        const image: ImageObject = {
          id: crypto.randomUUID(),
          type: "image",
          layerId: layer.id,
          position: { x: position.x + index * 24, y: position.y + index * 24 },
          rotation: 0,
          zOrder: topZOrder + index + 1,
          styleOverrides: {},
          assetId: imported.asset.id,
          width: imported.asset.width,
          height: imported.asset.height,
          opacity: document.styles.image.opacity,
        };
        try {
          execute({ type: "image.add", object: image, asset: imported.asset });
        } catch (error) {
          assetStore.delete(imported.asset.id);
          throw error;
        }
        setSelectedObjectId(image.id);
        setDescriptionMode("display");
        importedCount += 1;
      } catch (error) {
        setImageImportStatus(error instanceof Error ? error.message : `Unable to import ${file.name}`);
      }
    }

    if (importedCount > 0) {
      setImageImportStatus(`Added ${importedCount} ${importedCount === 1 ? "image" : "images"}`);
    }
  }

  async function replaceImage(file: File, objectId: string) {
    try {
      const imported = await importImageFile(file);
      if (!documentRef.current.objects.some((object) => object.id === objectId && object.type === "image")) return;
      assetStore.set(imported.asset.id, imported.data);
      execute({ type: "image.replace", objectId, asset: imported.asset });
      setImageImportStatus("Image replaced");
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to import ${file.name}`);
    }
  }

  async function importLabelBackground(file: File, objectId: string) {
    const projectId = document.id;
    try {
      const imported = await importImageFile(file);
      if (documentRef.current.id !== projectId || !documentRef.current.objects.some((object) => object.id === objectId && (object.type === "label" || object.type === "area" || object.type === "path"))) return;
      assetStore.set(imported.asset.id, imported.data);
      execute({ type: "label-background.add", objectId, asset: { ...imported.asset, labelBackgroundName: file.name } });
      setImageImportStatus(`Added background ${file.name}`);
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to import ${file.name}`);
    }
  }

  async function importLabelIcon(file: File) {
    const projectId = document.id;
    try {
      const imported = await importImageFile(file);
      if (documentRef.current.id !== projectId) return;
      assetStore.set(imported.asset.id, imported.data);
      try {
        execute({ type: "asset.add", asset: { ...imported.asset, labelIconName: file.name } });
      } catch (error) {
        assetStore.delete(imported.asset.id);
        throw error;
      }
      setImageImportStatus(`Added icon ${file.name}`);
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to import ${file.name}`);
    }
  }

  function commitDescriptionDraft() {
    const draft = descriptionDraftRef.current;
    descriptionDraftRef.current = null;
    setDescriptionDraft(null);
    const object = document.objects.find((item) => item.id === draft?.objectId);
    if (draft && object && draft.text !== (object.description ?? "")) {
      execute({ type: "object.update", objectId: object.id, updates: { description: draft.text } });
    }
  }

  function commitTextDraft() {
    if (selectedArea && textDraft?.objectId === selectedArea.id) {
      if (textDraft.text !== (selectedArea.label ?? "")) execute({ type: "object.update", objectId: selectedArea.id, updates: { label: textDraft.text } });
      setTextDraft(null);
      return;
    }
    if (!selectedLabel || textDraft?.objectId !== selectedLabel.id) return;
    if (textDraft.text !== selectedLabel.text) {
      const style = resolveLabelStyle(document, selectedLabel);
      execute({
        type: "object.update",
        objectId: selectedLabel.id,
        updates: {
          text: textDraft.text,
          position: getPositionPreservingLabelAnchor({ ...selectedLabel, ...style }, textDraft.text, undefined, style.fontSize, style.letterSpacing, camera.scale),
        },
      });
    }
    setTextDraft(null);
  }

  function applySelection(nextSelection: string[]) {
    if (nextSelection.length !== 1 || nextSelection[0] !== selectedObjectId) {
      commitTextDraft();
      commitDescriptionDraft();
      setDescriptionMode("display");
    }
    setSelectedObjectIds(nextSelection);
  }

  function selectObject(objectId: string | null, additive = false) {
    const nextSelection = additive
      ? objectId ? selectedObjectIds.includes(objectId) ? selectedObjectIds.filter((id) => id !== objectId) : [...selectedObjectIds, objectId] : selectedObjectIds
      : objectId ? [objectId] : [];
    applySelection(nextSelection);
  }

  function focusObject(objectId: string) {
    focusRequestSequence.current += 1;
    setFocusRequest({ objectId, requestId: focusRequestSequence.current });
  }

  function navigateSelection(direction: -1 | 1) {
    const history = selectionHistory.current;
    for (let index = history.index + direction; index >= 0 && index < history.entries.length; index += direction) {
      const entry = history.entries[index];
      const selection = entry.objectIds.filter((id) => document.objects.some((object) => object.id === id));
      if (selection.length === 0) continue;
      const current = history.entries[history.index];
      if (current && current.objectIds.length === selectedObjectIds.length && current.objectIds.every((id, selectionIndex) => id === selectedObjectIds[selectionIndex])) current.camera = camera;
      history.index = index;
      entry.objectIds = selection;
      applySelection(selection);
      setCamera({ ...entry.camera });
      return;
    }
  }

  function updateLabelPosition(labelId: string, property: "x" | "y", rawValue: string) {
    if (rawValue.trim() === "") return;
    const value = Number(rawValue);
    if (!Number.isFinite(value)) return;
    const currentLabel = document.objects.find((object) => object.id === labelId);
    if (currentLabel?.type !== "label") return;
    execute({
      type: "object.update",
      objectId: labelId,
      updates: { position: { ...currentLabel.position, [property]: value } },
    });
  }

  function updateLabelLeaderEnd(labelId: string, leaderEnd: Point | null) {
    execute({ type: "object.update", objectId: labelId, updates: { leaderEnd } });
  }

  function updateLabelAlignment(labelId: string, alignment: LabelAlignment) {
    updateLabelStyle(labelId, "alignment", alignment);
  }

  function getLegacyLabelOverrides(label: Extract<CanvasObject, { type: "label" }>): LabelStyle {
    return label.archetypeId ? label.styleOverrides : {
      fontSize: label.fontSize,
      fontFamily: label.fontFamily,
      letterSpacing: label.letterSpacing ?? 0,
      color: label.color,
      alignment: label.alignment,
      background: label.background ?? null,
      glowEnabled: label.glowEnabled ?? false,
      glowColor: label.glowColor ?? "#ffffff",
      glowSize: label.glowSize ?? 2,
      glowStrength: label.glowStrength ?? 1,
      glowBlur: label.glowBlur ?? 8,
    };
  }

  function updateLabelStyle(labelId: string, property: keyof LabelStyle, value: LabelStyle[keyof LabelStyle]) {
    const label = document.objects.find((object) => object.id === labelId);
    if (label?.type === "area" || label?.type === "path") {
      execute({ type: "object.update", objectId: labelId, updates: { labelStyle: { ...label.labelStyle, [property]: value } } });
      return;
    }
    if (label?.type !== "label") return;
    let position: Point | undefined;
    if (property === "letterSpacing" && typeof value === "number") {
      const style = resolveLabelStyle(document, label);
      position = getPositionPreservingLabelAnchor({ ...label, ...style }, label.text, undefined, style.fontSize, value, camera.scale);
    }
    execute({
      type: "object.update",
      objectId: labelId,
      updates: {
        archetypeId: label.archetypeId ?? "default",
        styleOverrides: { ...getLegacyLabelOverrides(label), [property]: value },
        [property]: value,
        ...(position ? { position } : {}),
      },
    });
  }

  function resetLabelStyle(labelId: string, property: keyof LabelStyle) {
    const label = document.objects.find((object) => object.id === labelId);
    if (label?.type === "area" || label?.type === "path") {
      const labelStyle = { ...label.labelStyle };
      delete labelStyle[property];
      execute({ type: "object.update", objectId: labelId, updates: { labelStyle } });
      return;
    }
    if (label?.type !== "label") return;
    const styleOverrides = { ...getLegacyLabelOverrides(label) };
    delete styleOverrides[property];
    const archetypeId = label.archetypeId ?? "default";
    let position: Point | undefined;
    if (property === "fontSize") {
      const currentStyle = resolveLabelStyle(document, label);
      const inheritedStyle = resolveLabelArchetypeStyle(document, archetypeId);
      position = getPositionPreservingLabelAnchor(
        { ...label, ...currentStyle },
        label.text,
        undefined,
        inheritedStyle.fontSize,
        currentStyle.letterSpacing,
        camera.scale,
      );
    }
    if (property === "letterSpacing") {
      const currentStyle = resolveLabelStyle(document, label);
      const inheritedStyle = resolveLabelArchetypeStyle(document, archetypeId);
      position = getPositionPreservingLabelAnchor({ ...label, ...currentStyle }, label.text, undefined, currentStyle.fontSize, inheritedStyle.letterSpacing, camera.scale);
    }
    execute({
      type: "object.update",
      objectId: labelId,
      updates: { archetypeId, styleOverrides, ...(position ? { position } : {}) },
    });
  }

  function areaLabelReset(property: keyof LabelStyle, name: string) {
    return { label: `Reset ${name} override`, disabled: !selectedArea?.labelStyle || !Object.hasOwn(selectedArea.labelStyle, property), onReset: () => { if (selectedArea) resetLabelStyle(selectedArea.id, property); } };
  }

  function pathLabelReset(property: keyof LabelStyle, name: string) {
    return { label: `Reset ${name} override`, disabled: !selectedPath?.labelStyle || !Object.hasOwn(selectedPath.labelStyle, property), onReset: () => { if (selectedPath) resetLabelStyle(selectedPath.id, property); } };
  }

  function updateLabelFontSize(labelId: string, rawValue: string): boolean {
    const value = Number(rawValue);
    const label = document.objects.find((object) => object.id === labelId);
    if (label?.type === "area" || label?.type === "path") {
      if (!rawValue.trim() || !Number.isFinite(value) || value <= 0) return false;
      const currentStyle = label.type === "area" ? resolveAreaLabelStyle(document, label) : resolvePathLabelStyle(document, label);
      if (value !== currentStyle.fontSize) updateLabelStyle(labelId, "fontSize", value);
      return true;
    }
    if (!rawValue.trim() || !Number.isFinite(value) || value <= 0 || label?.type !== "label") return false;
    const style = resolveLabelStyle(document, label);
    if (value !== style.fontSize) {
      execute({
        type: "object.update",
        objectId: labelId,
        updates: {
          archetypeId: label.archetypeId ?? "default",
          styleOverrides: { ...getLegacyLabelOverrides(label), fontSize: value },
          fontSize: value,
          position: getPositionPreservingLabelAnchor({ ...label, ...style }, label.text, undefined, value, style.letterSpacing, camera.scale),
        },
      });
    }
    return true;
  }

  async function updateLabelFont(labelId: string, fontFamily: LabelFont) {
    const request = ++fontSelectionRef.current;
    const projectId = document.id;
    try {
      if (fontFamily === "Dancing Script" || fontFamily === "Orbitron") {
        await globalThis.document.fonts.load(`18px "${fontFamily}"`);
      }
      if (request !== fontSelectionRef.current || documentRef.current.id !== projectId || !documentRef.current.objects.some((object) => object.id === labelId && (object.type === "label" || object.type === "area" || object.type === "path"))) return;
      updateLabelStyle(labelId, "fontFamily", fontFamily);
    } catch {
      setFontImportStatus(`Unable to load ${fontFamily}`);
    }
  }

  function updateImagePosition(imageId: string, axis: "x" | "y", rawValue: string) {
    const value = Number(rawValue);
    const image = document.objects.find((object) => object.id === imageId);
    if (!Number.isFinite(value) || image?.type !== "image") return;
    execute({ type: "object.update", objectId: imageId, updates: { position: { ...image.position, [axis]: value } } });
  }

  function updateImageProperty(imageId: string, property: "rotation" | "width" | "height" | "opacity", rawValue: string) {
    const value = Number(rawValue);
    if (!Number.isFinite(value)) return;
    if ((property === "width" || property === "height") && value <= 0) return;
    if (property === "opacity" && (value < 0 || value > 1)) return;
    if (preserveImageRatio && (property === "width" || property === "height")) {
      const image = document.objects.find((object) => object.id === imageId);
      if (image?.type !== "image") return;
      const otherValue = property === "width" ? value / image.width * image.height : value / image.height * image.width;
      if (!Number.isFinite(otherValue) || otherValue <= 0) return;
      execute({ type: "object.update", objectId: imageId, updates: property === "width" ? { width: value, height: otherValue } : { width: otherValue, height: value } });
      return;
    }
    execute({ type: "object.update", objectId: imageId, updates: { [property]: value } });
  }

  function updateObjectZOrder(objectId: string, rawValue: string): number | null {
    const value = Number(rawValue);
    const object = document.objects.find((item) => item.id === objectId);
    if (!rawValue.trim() || !Number.isSafeInteger(value) || !object) return null;
    if (value !== object.zOrder) {
      execute({ type: "object.update", objectId, updates: { zOrder: value } });
    }
    return value;
  }

  function commitRotationDraft() {
    const object = document.objects.find((item) => item.id === rotationDraft?.objectId);
    if (!rotationDraft || !object || (object.type !== "label" && object.type !== "image")) return;
    if (rotationDraft.rotation !== object.rotation) {
      execute({ type: "object.update", objectId: object.id, updates: { rotation: rotationDraft.rotation } });
    }
    setRotationDraft(null);
  }

  function commitSmoothnessDraft() {
    const object = document.objects.find((item) => item.id === smoothnessDraft?.objectId);
    if (smoothnessDraft && object && (object.type === "path" || object.type === "area") && object.smoothness !== smoothnessDraft.smoothness) {
      execute({ type: "object.update", objectId: object.id, updates: { smoothness: smoothnessDraft.smoothness } });
    }
    setSmoothnessDraft(null);
  }

  function updateProjectLabelDefault(property: keyof LabelStyle, value: LabelStyle[keyof LabelStyle]) {
    execute({ type: "label-default.update", updates: { [property]: value } });
  }

  function addLabelArchetype() {
    const archetypes = document.labelArchetypes ?? [];
    execute({
      type: "label-archetype.add",
      archetype: { id: crypto.randomUUID(), name: `Archetype ${archetypes.length}`, parentId: null, style: {} },
    });
  }

  function updateArchetypeStyle(archetypeId: string, property: keyof LabelStyle, value: LabelStyle[keyof LabelStyle]) {
    execute({ type: "label-archetype.update", archetypeId, updates: { style: { [property]: value } } });
  }

  function resetArchetypeStyle(archetypeId: string, property: keyof LabelStyle) {
    execute({ type: "label-archetype.style-reset", archetypeId, property });
  }

  function updateArchetypeParent(archetypeId: string, parentId: string) {
    execute({ type: "label-archetype.update", archetypeId, updates: { parentId: parentId || null } });
  }

  function toggleArchetypeCollapsed(archetypeId: string) {
    setCollapsedArchetypeIds((current) => {
      const next = new Set(current);
      if (next.has(archetypeId)) next.delete(archetypeId);
      else next.add(archetypeId);
      return next;
    });
  }

  function canUseAsArchetypeParent(archetypeId: string, candidateId: string): boolean {
    let current = document.labelArchetypes?.find((item) => item.id === candidateId);
    while (current) {
      if (current.id === archetypeId) return false;
      current = current.parentId ? document.labelArchetypes?.find((item) => item.id === current?.parentId) : undefined;
    }
    return true;
  }

  function updateScaleMetersPerCanvasUnit(rawValue: string) {
    if (rawValue.trim() === "") {
      if (document.scale) execute({ type: "scale.set", scale: null });
      return;
    }
    const meters = Number(rawValue);
    if (!Number.isFinite(meters) || meters <= 0) return;
    const currentMetersPerUnit = document.scale ? document.scale.meters / document.scale.canvasDistance : null;
    if (currentMetersPerUnit === meters) return;
    execute({ type: "scale.set", scale: { canvasDistance: 1, meters } });
  }

  async function copyCanvas() {
    try {
      if (!stageRef.current || !navigator.clipboard?.write || typeof ClipboardItem === "undefined") throw new Error("Image clipboard is unavailable");
      const indicators = stageRef.current.find(".label-world-size-indicator");
      const visibility = indicators.map((indicator) => indicator.visible());
      let canvas: HTMLCanvasElement;
      try {
        indicators.forEach((indicator) => indicator.visible(false));
        canvas = stageRef.current.toCanvas({ pixelRatio: 1 });
      } finally {
        indicators.forEach((indicator, index) => indicator.visible(visibility[index]));
      }
      const context = canvas.getContext("2d");
      if (!context) throw new Error("Unable to capture canvas");
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = document.canvas.background;
      context.fillRect(0, 0, canvas.width, canvas.height);
      const image = new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Unable to capture canvas")), "image/png"));
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      setImageImportStatus("Canvas copied to clipboard");
    } catch (error) {
      setImageImportStatus(error instanceof Error ? `Unable to copy canvas: ${error.message}` : "Unable to copy canvas");
    }
  }

  if (isRestoringProject) return <main className="workspace" aria-busy="true">Restoring project...</main>;

  return (
    <NumericDragProvider value={{ preview: (update) => { setNumericPreview(null); isNumericPreview.current = true; try { update(); } finally { isNumericPreview.current = false; } }, clear: () => setNumericPreview(null) }}><main className="workspace" onMouseDownCapture={(event) => { if (!isMobileView && (event.button === 3 || event.button === 4)) { event.preventDefault(); navigateSelection(event.button === 3 ? -1 : 1); } }} onMouseUpCapture={(event) => { if (!isMobileView && (event.button === 3 || event.button === 4)) event.preventDefault(); }} onAuxClickCapture={(event) => { if (!isMobileView && (event.button === 3 || event.button === 4)) event.preventDefault(); }}>
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Mapping Canvas home">
          <span className="brand-icon"><Compass size={18} strokeWidth={1.8} /></span>
          <span>Mapping <strong>Canvas</strong></span>
        </a>
        <div className="project-title">
          <span className="project-dot" />
          {isMobileView ? <span className="mobile-project-name">{document.name}</span> : isRenamingProject ? <input
            ref={projectNameInputRef}
            className="project-name-input"
            aria-label="Project name"
            value={projectNameDraft}
            onChange={(event) => setProjectNameDraft(event.currentTarget.value)}
            onBlur={commitProjectName}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitProjectName();
              if (event.key === "Escape") {
                setProjectNameDraft(document.name);
                setIsRenamingProject(false);
              }
            }}
          /> : <button className="project-name-button" type="button" title="Rename project" onClick={() => {
            setProjectNameDraft(document.name);
            setIsRenamingProject(true);
          }}>{document.name}</button>}
          <span className="save-state">.maproj</span>
          {hasUnsavedChanges && <span className="unsaved-indicator" role="status" aria-label="Unsaved changes" title="Unsaved changes"><span aria-hidden="true">Unsaved changes</span></span>}
        </div>
        <div className="top-actions">
          <button className="top-action" type="button" title="Open project" aria-label="Open project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => projectInputRef.current?.click()}>
            <FolderOpen size={16} />
          </button>
          <button className="top-action" type="button" title="Save project" aria-label="Save project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => void saveProject()}>
            <Save size={16} />
          </button>
          <button className="top-action" type="button" title="Copy canvas to clipboard" aria-label="Copy canvas to clipboard" onClick={() => void copyCanvas()}>
            <Camera size={16} />
          </button>
          <button className={`top-action${isProjectSettingsOpen ? " is-active" : ""}`} type="button" title={isProjectSettingsOpen ? "Close project settings" : "Open project settings"} aria-label={isProjectSettingsOpen ? "Close project settings" : "Open project settings"} aria-expanded={isProjectSettingsOpen} aria-controls={isProjectSettingsOpen ? "project-settings" : undefined} onClick={() => setIsProjectSettingsOpen((isOpen) => !isOpen)}>
            <Settings2 size={17} />
          </button>
          <button className={`top-action${isLabelArchetypesOpen ? " is-active" : ""}`} type="button" title={isLabelArchetypesOpen ? "Close label archetypes" : "Open label archetypes"} aria-label={isLabelArchetypesOpen ? "Close label archetypes" : "Open label archetypes"} aria-expanded={isLabelArchetypesOpen} aria-controls={isLabelArchetypesOpen ? "label-archetypes" : undefined} onClick={() => setIsLabelArchetypesOpen((isOpen) => !isOpen)}>
            <ALargeSmall size={17} />
          </button>
        </div>
        <input ref={projectInputRef} className="project-file-input" type="file" accept=".maproj,application/zip" aria-label="Open project file" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (file) void loadProject(file);
        }} />
      </header>

      <div className="work-area" id="workspace">
        <aside className="tool-rail" aria-label="Canvas tools">
          <div className="tool-group">
            <button className={`tool-button ${activeTool === "select" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("select")} title="Select" aria-label="Select" aria-pressed={activeTool === "select"}>
              <MousePointer2 size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="tool-group">
            <button className={`tool-button ${activeTool === "pan" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("pan")} title="Pan" aria-label="Pan" aria-pressed={activeTool === "pan"}>
              <Hand size={18} />
            </button>
            <button className={`tool-button ${activeTool === "measure" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("measure")} title="Measure" aria-label="Measure" aria-pressed={activeTool === "measure"}>
              <Ruler size={18} />
            </button>
            <button className={`tool-button ${activeTool === "freehand" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("freehand")} title="Draw freehand" aria-label="Draw freehand" aria-pressed={activeTool === "freehand"}>
              <Pencil size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="tool-group">
            <button className={`tool-button ${activeTool === "label" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("label")} title="Add label" aria-label="Add label" aria-pressed={activeTool === "label"}>
              <Type size={18} />
            </button>
            <button className={`tool-button ${activeTool === "empty" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("empty")} title="Add empty object" aria-label="Add empty object" aria-pressed={activeTool === "empty"}>
              <CircleDot size={18} />
            </button>
            <button className={`tool-button ${activeTool === "road" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("road")} title="Draw road" aria-label="Draw road" aria-pressed={activeTool === "road"}>
              <Route size={18} />
            </button>
            <button className={`tool-button ${activeTool === "river" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("river")} title="Draw river" aria-label="Draw river" aria-pressed={activeTool === "river"}>
              <Waves size={18} />
            </button>
            <button className={`tool-button ${activeTool === "region" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("region")} title="Draw region" aria-label="Draw region" aria-pressed={activeTool === "region"}>
              <Shapes size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="tool-group">
            <button className={`tool-button ${activeTool === "mask" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("mask")} title="Paint image mask" aria-label="Paint image mask" aria-pressed={activeTool === "mask"} disabled={!selectedImage}>
              <Brush size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="tool-group">
            <button className={`tool-button ${isDescriptionOpen ? "is-active" : ""}`} type="button" title={`${isDescriptionOpen ? "Close" : "Open"} description`} aria-label={`${isDescriptionOpen ? "Close" : "Open"} description`} aria-expanded={isDescriptionOpen} aria-controls={isDescriptionOpen ? "description-panel" : undefined} onClick={() => { commitDescriptionDraft(); setDescriptionMode("display"); setIsDescriptionOpen((isOpen) => !isOpen); }}>
              <FileText size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="rail-bottom">
            <div className="history-actions rail-history-actions">
              <button className="tool-button" type="button" title="Undo" aria-label="Undo" onClick={() => dispatch({ type: "undo" })} disabled={maskBusy || state.past.length === 0}><Undo2 size={18} /></button>
              <button className="tool-button" type="button" title="Redo" aria-label="Redo" onClick={() => dispatch({ type: "redo" })} disabled={maskBusy || state.future.length === 0}><Redo2 size={18} /></button>
            </div>
          </div>
        </aside>

        <section className={`canvas-column${isDescriptionOpen ? " has-description-panel" : ""}`} aria-label="Editor">
          <CanvasViewport
            key={isMobileView ? "viewer" : "editor"}
            stageRef={stageRef}
            document={isMobileView ? document : numericPreview ?? document}
            camera={camera}
            assetStore={assetStore}
            activeTool={isMobileView ? "pan" : activeTool}
            readOnly={isMobileView}
            fitRequest={isMobileView ? fitRequest : undefined}
            selectedObjectId={isMobileView ? null : selectedObjectId}
            selectedObjectIds={isMobileView ? [] : selectedObjectIds}
            maskBrush={maskBrush}
            maskBusy={maskBusy}
            onPaintMask={commitMaskStroke}
            focusRequest={isMobileView ? null : focusRequest}
            draftText={isMobileView ? null : textDraft}
            draftRotation={isMobileView ? null : rotationDraft}
            draftSmoothness={isMobileView ? null : smoothnessDraft}
            onSelect={selectObject}
            onFocusLabel={setPendingTextFocusId}
            onCreateLabel={createLabel}
            onCreateEmpty={createEmpty}
            onCreatePath={createPath}
            onCreateArea={createRegion}
            onMoveObject={(objectId, position) => {
              const origin = document.objects.find((object) => object.id === objectId);
              if (!origin) return;
              const delta = { x: position.x - origin.position.x, y: position.y - origin.position.y };
              const objects = selectedObjectIds.includes(objectId) ? document.objects.filter((object) => selectedObjectIds.includes(object.id) && !object.locked) : [origin];
              execute({ type: "batch", commands: objects.map((object) => ({ type: "object.update", objectId: object.id, updates: { position: { x: object.position.x + delta.x, y: object.position.y + delta.y } } })) });
            }}
            onUpdateObjectPoints={(objectId, points) => execute({ type: "object.update", objectId, updates: { points } })}
            onUpdateLabelLeaderEnd={updateLabelLeaderEnd}
            onCameraChange={setCamera}
            onCulledObjectsChange={setCulledObjectIds}
            onDropFiles={(files, position) => {
              const projectFile = files.find((file) => /\.maproj$/i.test(file.name));
              if (projectFile) {
                void loadProject(projectFile);
                return;
              }
              if (isMobileView) return;
              const fontFiles = files.filter((file) => /\.(woff2?|ttf|otf)$/i.test(file.name));
              const imageFiles = files.filter(isSupportedImageFile);
              if (imageFiles.length > 0 || fontFiles.length === 0) void trackImageOperation(() => importDroppedImages(files, position));
              if (fontFiles.length > 0) void (async () => { for (const file of fontFiles) await importFont(file); })();
            }}
          />
          {!isMobileView && isDescriptionOpen && (
            <section id="description-panel" className="description-panel" aria-label="Object description">
              <div className="description-heading">
                <div className="panel-title"><FileText size={15} /><h2 title={selectedObjectName}>{selectedObjectName}</h2></div>
                <button className="small-icon-button" type="button" title="Edit description" aria-label="Edit description" disabled={!selectedObject || descriptionMode === "edit"} onClick={() => setDescriptionMode("edit")}><Pencil size={14} /></button>
                <button className="small-icon-button" type="button" title="Close description" aria-label="Close description panel" onClick={() => { commitDescriptionDraft(); setDescriptionMode("display"); setIsDescriptionOpen(false); }}><X size={14} /></button>
              </div>
              {selectedObject ? <>
                {containingAreas.length > 0 && <nav className="area-hierarchy" aria-label="Containing areas">
                  {containingAreas.map((area, index) => <span key={area.id}>{index > 0 && <ChevronRight size={12} aria-hidden="true" />}<button type="button" onClick={() => { selectObject(area.id); focusObject(area.id); }}>{area.name}</button></span>)}
                </nav>}
                {descriptionMode === "edit" ? <textarea autoFocus aria-label="Description markdown" value={descriptionDraft?.objectId === selectedObject.id ? descriptionDraft.text : selectedObject.description ?? ""} onChange={(event) => { const draft = { objectId: selectedObject.id, text: event.currentTarget.value }; descriptionDraftRef.current = draft; setDescriptionDraft(draft); }} onBlur={() => { commitDescriptionDraft(); setDescriptionMode("display"); }} /> :
                  <div className="description-content">{selectedObject.description ? <ReactMarkdown skipHtml remarkPlugins={[objectLinkPlugin(descriptionObjectNames)]} components={{ a: ({ children, node, ...props }) => {
                    const objectId = node?.properties["data-object-id"];
                    return typeof objectId === "string" ? <a {...props} onClick={(event) => { event.preventDefault(); selectObject(objectId); focusObject(objectId); }}>{children}</a> : <a {...props} target="_blank" rel="noopener noreferrer">{children}</a>;
                  }, img: ({ alt }) => <span>{alt}</span> }}>{selectedObject.description}</ReactMarkdown> : <p className="description-empty">No description</p>}</div>}
              </> : <p className="description-empty">{selectedObjectIds.length > 1 ? `${selectedObjectIds.length} objects selected` : "No object selected"}</p>}
            </section>
          )}
          {!isMobileView && activeTool === "mask" && selectedImage && (
            <section className="mask-options-panel" aria-label="Image mask options">
              <div className="mask-options-heading"><Brush size={15} /><h2>Image mask</h2></div>
              <ChooserInput label="Mask brush" className="justification-control" role="group" aria-label="Mask brush mode" value={maskBrush.mode} options={[{ value: "erase", label: "Hide with mask", icon: <Eraser size={15} /> }, { value: "restore", label: "Restore with mask", icon: <Brush size={15} /> }]} onChange={(mode) => { setMaskBrush((current) => ({ ...current, mode })); setActiveTool("mask"); }} />
              <ChooserInput label="Brush shape" className="justification-control" role="group" aria-label="Mask brush shape" value={maskBrush.shape} options={[{ value: "circle", label: "Circular brush", icon: <Circle size={15} /> }, { value: "square", label: "Square brush", icon: <Square size={15} /> }]} onChange={(shape) => setMaskBrush((current) => ({ ...current, shape }))} />
              <SliderInput label="Brush size" aria-label="Mask brush size" min="1" max="500" step="1" value={maskBrush.size} onChange={(event) => { const size = Number(event.currentTarget.value); setMaskBrush((current) => ({ ...current, size })); }} />
              <SliderInput label="Hardness (%)" aria-label="Mask brush hardness" min="0" max="1" step="0.01" displayScale={100} value={maskBrush.hardness} onChange={(event) => { const hardness = Number(event.currentTarget.value); setMaskBrush((current) => ({ ...current, hardness })); }} />
            </section>
          )}
          {pendingImageOperations > 0 && (
            <div className="image-progress-overlay">
              <div className="image-progress-panel">
                <span>Processing images...</span>
                <div className="image-progress-track" role="progressbar" aria-label="Processing images">
                  <span className="image-progress-indicator" />
                </div>
              </div>
            </div>
          )}
          <footer className="statusbar">
            <span role="status" aria-live="polite">{pendingImageOperations > 0 ? <><span className="image-throbber" aria-hidden="true" />Processing images...</> : <><span className="status-led" aria-hidden="true" />{localStorageError ?? imageImportStatus ?? "Ready"}</>}</span>
          </footer>
        </section>

        <aside className="inspector" aria-label="Project panels">
          <section className="panel-section layers-section">
            <div className="panel-heading">
              <div className="panel-title"><Layers3 size={15} /><h2>Layers</h2><span className="count-badge">{document.layers.length}</span></div>
              <button className="small-icon-button" type="button" title="Add layer" aria-label="Add layer" onClick={() => execute({ type: "layer.add", layer: { id: crypto.randomUUID(), name: `Layer ${document.layers.length + 1}`, visible: true } })}><Plus size={16} /></button>
            </div>
            <div className="layer-list">
              {[...document.layers].reverse().map((layer, index) => (
                <div className="layer-row" key={layer.id}>
                  <input className="layer-name" aria-label={`Rename ${layer.name}`} key={`${layer.id}-${layer.name}`} defaultValue={layer.name} onBlur={(event) => { const name = event.currentTarget.value.trim(); if (name && name !== layer.name) execute({ type: "layer.update", layerId: layer.id, updates: { name } }); else event.currentTarget.value = layer.name; }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                  <button className="small-icon-button" type="button" title={`Move ${layer.name} up`} aria-label={`Move ${layer.name} up`} disabled={index === 0} onClick={() => execute({ type: "layer.move", layerId: layer.id, direction: "up" })}><ArrowUp size={14} /></button>
                  <button className="small-icon-button" type="button" title={`Move ${layer.name} down`} aria-label={`Move ${layer.name} down`} disabled={index === document.layers.length - 1} onClick={() => execute({ type: "layer.move", layerId: layer.id, direction: "down" })}><ArrowDown size={14} /></button>
                  <button className="small-icon-button" type="button" title={`${layer.visible ? "Hide" : "Show"} ${layer.name}`} aria-label={`${layer.visible ? "Hide" : "Show"} ${layer.name}`} onClick={() => execute({ type: "layer.update", layerId: layer.id, updates: { visible: !layer.visible } })}>{layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
                </div>
              ))}
            </div>
          </section>
          <section className="panel-section objects-section" aria-labelledby="objects-heading">
            <div className="panel-heading">
              <div className="panel-title"><Shapes size={15} /><h2 id="objects-heading">Objects</h2><span className="count-badge">{document.objects.length}</span></div>
              <PanelSearch label="objects" query={objectSearchQuery} onChange={setObjectSearchQuery} />
            </div>
            {document.objects.length === 0 ? (
              <p className="empty-object-list">No objects</p>
            ) : !objectGroups.some(({ objects }) => objects.length > 0) ? (
              <p className="empty-object-list">No matching objects</p>
            ) : (
              <div className="object-groups">
                {objectGroups.map(({ layer, objects }) => objects.length > 0 && (
                  <section className="object-group" aria-label={`${layer.name} objects`} key={layer.id}>
                    <h3 className="object-group-title">{layer.name}</h3>
                    <ul className="object-items" aria-label={`Objects in ${layer.name}`}>
                      {objects.map(({ object, name }) => (
                        <li
                          className={`object-list-entry ${objectDropTarget?.id === object.id ? `drop-${objectDropTarget.position}` : ""}`}
                          key={object.id}
                          onDragOver={(event) => {
                            if (!draggedObject.current || draggedObject.current.layerId !== layer.id || draggedObject.current.id === object.id) return;
                            event.preventDefault();
                            event.dataTransfer.dropEffect = "move";
                            const bounds = event.currentTarget.getBoundingClientRect();
                            const position = event.clientY < bounds.top + bounds.height / 2 ? "before" : "after";
                            setObjectDropTarget((current) => current?.id === object.id && current.position === position ? current : { id: object.id, position });
                          }}
                          onDragLeave={(event) => {
                            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setObjectDropTarget(null);
                          }}
                          onDrop={(event) => {
                            const dragged = draggedObject.current;
                            if (!dragged || dragged.layerId !== layer.id || dragged.id === object.id) return;
                            event.preventDefault();
                            const bounds = event.currentTarget.getBoundingClientRect();
                            execute({ type: "object.reorder", objectId: dragged.id, targetId: object.id, position: event.clientY < bounds.top + bounds.height / 2 ? "before" : "after" });
                            draggedObject.current = null;
                            setObjectDropTarget(null);
                          }}
                        >
                          <button
                            className={`object-row ${selectedObjectIds.includes(object.id) ? "is-selected" : ""} ${object.visible === false ? "is-hidden" : ""}`}
                            type="button"
                            aria-label={`${name}, ${object.type}, ${layer.name}`}
                            aria-description={culledObjectIds.has(object.id) ? "Culled at current view" : undefined}
                            aria-pressed={selectedObjectIds.includes(object.id)}
                            draggable
                            title="Drag to reorder within this layer"
                            onDragStart={(event) => {
                              draggedObject.current = { id: object.id, layerId: layer.id };
                              event.dataTransfer.effectAllowed = "move";
                              event.dataTransfer.setData("text/plain", object.id);
                            }}
                            onDragEnd={() => { draggedObject.current = null; setObjectDropTarget(null); }}
                            onClick={(event) => {
                              setActiveTool("select");
                              selectObject(object.id, event.ctrlKey || event.metaKey || event.shiftKey);
                            }}
                            onDoubleClick={(event) => {
                              if (event.ctrlKey || event.metaKey || event.shiftKey) return;
                              setActiveTool("select");
                              selectObject(object.id);
                              focusObject(object.id);
                            }}
                          >
                            <GripVertical className="object-drag-handle" size={14} aria-hidden="true" />
                            <ObjectTypeIcon type={object.type} />
                            <span className="object-row-name">{name}</span>
                            {culledObjectIds.has(object.id) && <span className="object-culling-indicator" title="Culled at current view" aria-hidden="true"><Ghost size={13} /></span>}
                          </button>
                          <button
                            className="small-icon-button object-visibility-button"
                            type="button"
                            title={`${object.visible === false ? "Show" : "Hide"} ${name}`}
                            aria-label={`${object.visible === false ? "Show" : "Hide"} ${name}`}
                            aria-pressed={object.visible !== false}
                            onClick={() => execute({ type: "object.update", objectId: object.id, updates: { visible: object.visible === false } })}
                          >
                            {object.visible === false ? <EyeOff size={13} /> : <Eye size={13} />}
                          </button>
                          <button
                            className="small-icon-button object-lock-button"
                            type="button"
                            title={`${object.locked ? "Unlock" : "Lock"} ${name}`}
                            aria-label={`${object.locked ? "Unlock" : "Lock"} ${name}`}
                            aria-pressed={object.locked ?? false}
                            onClick={() => execute({ type: "object.update", objectId: object.id, updates: { locked: !object.locked } })}
                          >
                            {object.locked ? <Lock size={13} /> : <Unlock size={13} />}
                          </button>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </section>
          <section className="panel-section properties-section">
            <div className="panel-heading"><div className="panel-title"><Settings2 size={15} /><h2>Properties</h2></div><PanelSearch label="properties" query={propertySearchQuery} onChange={setPropertySearchQuery} /></div>
            <div className="properties-content">
            <PropertyResults query={selectedObject ? propertySearchQuery : ""}>
            {selectedObject && (
              <DropdownInput label="Object type" className="z-order-property" aria-label="Object type" value={selectedObject.type} onChange={(event) => execute({ type: "object.convert", objectId: selectedObject.id, targetType: event.currentTarget.value as CanvasObject["type"] })}>
                <option value="image" disabled={document.assets.length === 0}>Image</option>
                <option value="label">Label</option>
                <option value="path">Path</option>
                <option value="area">Region</option>
                <option value="empty">Empty</option>
              </DropdownInput>
            )}
            {selectedObject && (
              <DropdownInput label="Layer" className="z-order-property" aria-label="Object layer" value={selectedObject.layerId} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { layerId: event.currentTarget.value } })}>{[...document.layers].reverse().map((layer) => <option key={layer.id} value={layer.id}>{layer.name}</option>)}</DropdownInput>
            )}
            {selectedObject && (
              <NumericInput label="Z-order" className="z-order-property" key={`${selectedObject.id}-z-order-${selectedObject.zOrder}`} aria-label="Z-order" step="1" defaultValue={selectedObject.zOrder} onDragPreview={(value) => { updateObjectZOrder(selectedObject.id, value); }} onBlur={(event) => { const value = updateObjectZOrder(selectedObject.id, event.currentTarget.value); event.currentTarget.value = String(value ?? selectedObject.zOrder); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
            )}
            {selectedLabel ? (
              <div className="properties-form">
                <DropdownInput label="Archetype" aria-label="Label archetype" value={selectedLabel.archetypeId ?? "default"} onChange={(event) => execute({ type: "object.update", objectId: selectedLabel.id, updates: { archetypeId: event.currentTarget.value, styleOverrides: {} } })}>{(document.labelArchetypes ?? []).map((archetype) => <option key={archetype.id} value={archetype.id}>{archetype.name}</option>)}</DropdownInput>
                <div className="property-row">
                  <NumericInput label="X" key={`${selectedLabel.id}-x-${selectedLabel.position.x}`} aria-label="Position X" step="1" defaultValue={selectedLabel.position.x} onDragPreview={(value) => updateLabelPosition(selectedLabel.id, "x", value)} onBlur={(event) => updateLabelPosition(selectedLabel.id, "x", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                  <NumericInput label="Y" key={`${selectedLabel.id}-y-${selectedLabel.position.y}`} aria-label="Position Y" step="1" defaultValue={selectedLabel.position.y} onDragPreview={(value) => updateLabelPosition(selectedLabel.id, "y", value)} onBlur={(event) => updateLabelPosition(selectedLabel.id, "y", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                </div>
                <CheckboxInput label="Leader line" aria-label="Label leader line" checked={Boolean(selectedLabel.leaderEnd)} onChange={(event) => updateLabelLeaderEnd(selectedLabel.id, event.currentTarget.checked ? { x: selectedLabel.position.x + 80 / camera.scale, y: selectedLabel.position.y + 50 / camera.scale } : null)} />
                {selectedLabel.leaderEnd && <div className="property-row">
                  <NumericInput label="Endpoint X" aria-label="Leader endpoint X" step="1" value={selectedLabel.leaderEnd.x} onChange={(event) => { const x = Number(event.currentTarget.value); if (Number.isFinite(x)) updateLabelLeaderEnd(selectedLabel.id, { ...selectedLabel.leaderEnd!, x }); }} />
                  <NumericInput label="Endpoint Y" aria-label="Leader endpoint Y" step="1" value={selectedLabel.leaderEnd.y} onChange={(event) => { const y = Number(event.currentTarget.value); if (Number.isFinite(y)) updateLabelLeaderEnd(selectedLabel.id, { ...selectedLabel.leaderEnd!, y }); }} />
                </div>}
                <DropdownInput label="Icon" aria-label="Label icon" value={selectedLabel.icon?.type === "builtin" ? "builtin:poi" : selectedLabel.icon?.type === "asset" ? selectedLabel.icon.assetId : "none"} onChange={(event) => {
                  const value = event.currentTarget.value;
                  execute({ type: "object.update", objectId: selectedLabel.id, updates: { icon: value === "none" ? null : value === "builtin:poi" ? { type: "builtin", name: "poi" } : { type: "asset", assetId: value } } });
                }}><option value="none">None</option><option value="builtin:poi">Point of interest</option>{document.assets.filter((asset) => asset.labelIconName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelIconName}</option>)}</DropdownInput>
                <SliderInput label="Rotation" aria-label="Rotation" min="-180" max="180" step="1" value={rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation} onChange={(event) => setRotationDraft({ objectId: selectedLabel.id, rotation: Number(event.currentTarget.value) })} onPointerUp={commitRotationDraft} onKeyUp={commitRotationDraft} onBlur={commitRotationDraft} />
                <MultilineInput label="Text" ref={labelTextInputRef} aria-label="Label text" rows={3} value={textDraft?.objectId === selectedLabel.id ? textDraft.text : selectedLabel.text} onChange={(event) => setTextDraft({ objectId: selectedLabel.id, text: event.currentTarget.value })} onBlur={commitTextDraft} />
                <NumericInput label="World size" aria-label="Label world size" key={`${selectedLabel.id}-culling-size-${selectedLabel.cullingSize ?? selectedLabel.fontSize}`} min="0" step="any" defaultValue={selectedLabel.cullingSize ?? selectedLabel.fontSize} onBlur={(event) => { const value = event.currentTarget.valueAsNumber; if (Number.isFinite(value) && value > 0) execute({ type: "object.update", objectId: selectedLabel.id, updates: { cullingSize: value } }); else event.currentTarget.value = String(selectedLabel.cullingSize ?? selectedLabel.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                <DropdownInput label="Font" reset={{ label: "Reset font override", title: "Reset font override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "fontFamily") : false, onReset: () => resetLabelStyle(selectedLabel.id, "fontFamily") }} aria-label="Font" value={selectedLabelStyle!.fontFamily} onChange={(event) => { void updateLabelFont(selectedLabel.id, event.currentTarget.value); }}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</DropdownInput>
                <NumericInput label="Font size" reset={{ label: "Reset font size override", title: "Reset font size override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "fontSize") : false, onReset: () => resetLabelStyle(selectedLabel.id, "fontSize") }} aria-label="Font size" key={`${selectedLabel.id}-size-${selectedLabelStyle!.fontSize}`} min="0" step="any" defaultValue={selectedLabelStyle!.fontSize} onDragPreview={(value) => { updateLabelFontSize(selectedLabel.id, value); }} onBlur={(event) => { if (!updateLabelFontSize(selectedLabel.id, event.currentTarget.value)) event.currentTarget.value = String(selectedLabelStyle!.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                <NumericInput label="Letter spacing" reset={{ label: "Reset letter spacing override", title: "Reset letter spacing override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "letterSpacing") : false, onReset: () => resetLabelStyle(selectedLabel.id, "letterSpacing") }} aria-label="Label letter spacing" step="0.5" value={selectedLabelStyle!.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateLabelStyle(selectedLabel.id, "letterSpacing", value); }} />
                <ColorInput label="Color" reset={{ label: "Reset color override", title: "Reset color override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "color") : false, onReset: () => resetLabelStyle(selectedLabel.id, "color") }} aria-label="Label color" value={selectedLabelStyle!.color} onChange={(event) => updateLabelStyle(selectedLabel.id, "color", event.currentTarget.value)} />
                <CheckboxInput label="Glow" reset={{ label: "Reset glow override", title: "Reset glow override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowEnabled") : false, onReset: () => resetLabelStyle(selectedLabel.id, "glowEnabled") }} aria-label="Label glow" checked={selectedLabelStyle!.glowEnabled} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowEnabled", event.currentTarget.checked)} />
                {selectedLabelStyle!.glowEnabled && <div className="property-row">
                  <ColorInput label="Glow color" reset={{ label: "Reset glow color override", title: "Reset glow color override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowColor") : false, onReset: () => resetLabelStyle(selectedLabel.id, "glowColor") }} aria-label="Label glow color" value={selectedLabelStyle!.glowColor} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowColor", event.currentTarget.value)} />
                  <NumericInput label="Glow size" reset={{ label: "Reset glow size override", title: "Reset glow size override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowSize") : false, onReset: () => resetLabelStyle(selectedLabel.id, "glowSize") }} aria-label="Label glow size" min="0" step="1" value={selectedLabelStyle!.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedLabel.id, "glowSize", value); }} />
                  <SliderInput label="Glow strength (%)" reset={{ label: "Reset glow strength override", title: "Reset glow strength override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowStrength") : false, onReset: () => resetLabelStyle(selectedLabel.id, "glowStrength") }} aria-label="Label glow strength" min="0" max="500" step="1" value={Math.round(selectedLabelStyle!.glowStrength * 100)} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowStrength", Number(event.currentTarget.value) / 100)} />
                  <NumericInput label="Glow blur" reset={{ label: "Reset glow blur override", title: "Reset glow blur override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowBlur") : false, onReset: () => resetLabelStyle(selectedLabel.id, "glowBlur") }} aria-label="Label glow blur" min="0" step="1" value={selectedLabelStyle!.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedLabel.id, "glowBlur", value); }} />
                </div>}
                <DropdownInput label="Background" reset={{ label: "Reset background override", title: "Reset background override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "background") : false, onReset: () => resetLabelStyle(selectedLabel.id, "background") }} aria-label="Label background" value={selectedLabelStyle!.background?.type === "builtin" ? "builtin:paper" : selectedLabelStyle!.background?.type === "asset" ? selectedLabelStyle!.background.assetId : "none"} onChange={(event) => {
                  const value = event.currentTarget.value;
                  updateLabelStyle(selectedLabel.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value });
                }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</DropdownInput>
                <div className="background-drop" onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }} onDrop={(event) => {
                  event.preventDefault();
                  const file = event.dataTransfer.files[0];
                  if (file) void trackImageOperation(() => importLabelBackground(file, selectedLabel.id));
                }}>
                  <span>Drop background image</span>
                  <input ref={backgroundInputRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Choose label background image" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void trackImageOperation(() => importLabelBackground(file, selectedLabel.id)); }} />
                  <button className="replace-image" type="button" onClick={() => backgroundInputRef.current?.click()}><ImagePlus size={14} />Choose image</button>
                </div>
                <ChooserInput label="Justification" className="justification-control" role="group" aria-label="Text justification" value={selectedLabelStyle!.alignment} options={[{ value: "left", label: "Left justification", icon: <AlignLeft size={15} /> }, { value: "center", label: "Center justification", icon: <AlignCenter size={15} /> }, { value: "right", label: "Right justification", icon: <AlignRight size={15} /> }]} onChange={(value) => updateLabelAlignment(selectedLabel.id, value)} reset={{ label: "Reset justification override", disabled: selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "alignment") : false, onReset: () => resetLabelStyle(selectedLabel.id, "alignment") }} />
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedLabel.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete label</button>
              </div>
            ) : selectedImage ? (
              <div className="properties-form">
                <TextInput label="Name" aria-label="Image name" value={selectedImage.name ?? document.assets.find((asset) => asset.id === selectedImage.assetId)?.name ?? "Image"} onChange={(event) => execute({ type: "object.update", objectId: selectedImage.id, updates: { name: event.currentTarget.value } })} />
                <div className="property-row">
                  <NumericInput label="X" aria-label="Image position X" step="1" value={selectedImage.position.x} onChange={(event) => updateImagePosition(selectedImage.id, "x", event.currentTarget.value)} />
                  <NumericInput label="Y" aria-label="Image position Y" step="1" value={selectedImage.position.y} onChange={(event) => updateImagePosition(selectedImage.id, "y", event.currentTarget.value)} />
                </div>
                <SliderInput label="Rotation" aria-label="Image rotation" min="-180" max="180" step="1" value={rotationDraft?.objectId === selectedImage.id ? rotationDraft.rotation : selectedImage.rotation} onChange={(event) => setRotationDraft({ objectId: selectedImage.id, rotation: Number(event.currentTarget.value) })} onPointerUp={commitRotationDraft} onKeyUp={commitRotationDraft} onBlur={commitRotationDraft} />
                <div className="property-row image-scale-row">
                  <NumericInput label="Width" aria-label="Image width" min="1" step="1" value={previewImage?.type === "image" ? previewImage.width : selectedImage.width} onChange={(event) => updateImageProperty(selectedImage.id, "width", event.currentTarget.value)} />
                  <NumericInput label="Height" aria-label="Image height" min="1" step="1" value={previewImage?.type === "image" ? previewImage.height : selectedImage.height} onChange={(event) => updateImageProperty(selectedImage.id, "height", event.currentTarget.value)} />
                  <button className={`image-ratio-toggle${preserveImageRatio ? " is-active" : ""}`} type="button" title="Preserve image ratio" aria-label="Preserve image ratio" aria-pressed={preserveImageRatio} onClick={() => setPreserveImageRatio((current) => !current)}>{preserveImageRatio ? <Link2 size={15} /> : <Link2Off size={15} />}</button>
                </div>
                <SliderInput label="Opacity (%)" aria-label="Image opacity" min="0" max="1" step="0.01" displayScale={100} value={selectedImage.opacity} onChange={(event) => updateImageProperty(selectedImage.id, "opacity", event.currentTarget.value)} />
                <button className="replace-image" type="button" disabled={!selectedImage.maskAssetId || maskBusy} onClick={() => execute({ type: "image.mask", objectId: selectedImage.id, asset: null })}><RotateCcw size={14} />Clear mask</button>
                <span className="asset-type-note">Embedded WebP image</span>
                <input ref={replacementInputRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Choose replacement image" hidden onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = "";
                  if (file) void trackImageOperation(() => replaceImage(file, selectedImage.id));
                }} />
                <button className="replace-image" type="button" onClick={() => replacementInputRef.current?.click()}><ImagePlus size={14} />Replace image</button>
                <button className="delete-object" type="button" aria-label="Delete selected image" onClick={() => { execute({ type: "object.remove", objectId: selectedImage.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete image</button>
              </div>
            ) : selectedPath ? (
              <div className="properties-form">
                <TextInput label="Label" aria-label="Path label" value={selectedPath.label ?? ""} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { label: event.currentTarget.value || undefined } })} />
                <div className="property-field"><span>Length</span><output aria-label="Path length">{formatLength(getPathLength(selectedPath.points, smoothnessDraft?.objectId === selectedPath.id ? smoothnessDraft.smoothness : selectedPath.smoothness), document.scale)}</output></div>
                <DropdownInput label="Archetype" aria-label="Path label archetype" value={selectedPath.labelArchetypeId ?? "default"} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { labelArchetypeId: event.currentTarget.value, labelStyle: {} } })}>{(document.labelArchetypes ?? []).map((archetype) => <option key={archetype.id} value={archetype.id}>{archetype.name}</option>)}</DropdownInput>
                <DropdownInput label="Font" aria-label="Path label font" reset={pathLabelReset("fontFamily", "font")} value={selectedPathLabelStyle!.fontFamily} onChange={(event) => { void updateLabelFont(selectedPath.id, event.currentTarget.value); }}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</DropdownInput>
                <NumericInput label="Font size" aria-label="Path label font size" reset={pathLabelReset("fontSize", "font size")} key={`${selectedPath.id}-label-size-${selectedPathLabelStyle!.fontSize}`} min="0" step="any" defaultValue={selectedPathLabelStyle!.fontSize} onDragPreview={(value) => { updateLabelFontSize(selectedPath.id, value); }} onBlur={(event) => { if (!updateLabelFontSize(selectedPath.id, event.currentTarget.value)) event.currentTarget.value = String(selectedPathLabelStyle!.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                <NumericInput label="Letter spacing" aria-label="Path label letter spacing" reset={pathLabelReset("letterSpacing", "letter spacing")} step="0.5" value={selectedPathLabelStyle!.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateLabelStyle(selectedPath.id, "letterSpacing", value); }} />
                <ColorInput label="Color" aria-label="Path label color" reset={pathLabelReset("color", "color")} value={selectedPathLabelStyle!.color} onChange={(event) => updateLabelStyle(selectedPath.id, "color", event.currentTarget.value)} />
                <CheckboxInput label="Glow" aria-label="Path label glow" reset={pathLabelReset("glowEnabled", "glow")} checked={selectedPathLabelStyle!.glowEnabled} onChange={(event) => updateLabelStyle(selectedPath.id, "glowEnabled", event.currentTarget.checked)} />
                {selectedPathLabelStyle!.glowEnabled && <div className="property-row">
                  <ColorInput label="Glow color" aria-label="Path label glow color" reset={pathLabelReset("glowColor", "glow color")} value={selectedPathLabelStyle!.glowColor} onChange={(event) => updateLabelStyle(selectedPath.id, "glowColor", event.currentTarget.value)} />
                  <NumericInput label="Glow size" aria-label="Path label glow size" reset={pathLabelReset("glowSize", "glow size")} min="0" step="1" value={selectedPathLabelStyle!.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedPath.id, "glowSize", value); }} />
                  <SliderInput label="Glow strength (%)" aria-label="Path label glow strength" reset={pathLabelReset("glowStrength", "glow strength")} min="0" max="500" step="1" value={Math.round(selectedPathLabelStyle!.glowStrength * 100)} onChange={(event) => updateLabelStyle(selectedPath.id, "glowStrength", Number(event.currentTarget.value) / 100)} />
                  <NumericInput label="Glow blur" aria-label="Path label glow blur" reset={pathLabelReset("glowBlur", "glow blur")} min="0" step="1" value={selectedPathLabelStyle!.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedPath.id, "glowBlur", value); }} />
                </div>}
                <DropdownInput label="Background" aria-label="Path label background" reset={pathLabelReset("background", "background")} value={selectedPathLabelStyle!.background?.type === "builtin" ? "builtin:paper" : selectedPathLabelStyle!.background?.type === "asset" ? selectedPathLabelStyle!.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateLabelStyle(selectedPath.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</DropdownInput>
                <div className="background-drop" onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void trackImageOperation(() => importLabelBackground(file, selectedPath.id)); }}>
                  <span>Drop background image</span>
                  <input ref={backgroundInputRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Choose path label background image" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void trackImageOperation(() => importLabelBackground(file, selectedPath.id)); }} />
                  <button className="replace-image" type="button" onClick={() => backgroundInputRef.current?.click()}><ImagePlus size={14} />Choose image</button>
                </div>
                <ChooserInput label="Justification" className="justification-control" role="group" aria-label="Path label justification" value={selectedPathLabelStyle!.alignment} options={[{ value: "left", label: "Left justification", icon: <AlignLeft size={15} /> }, { value: "center", label: "Center justification", icon: <AlignCenter size={15} /> }, { value: "right", label: "Right justification", icon: <AlignRight size={15} /> }]} onChange={(value) => updateLabelStyle(selectedPath.id, "alignment", value)} reset={pathLabelReset("alignment", "justification")} />
                <div className="property-row">
                  <NumericInput label="X" aria-label="Path position X" step="1" value={selectedPath.position.x} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { position: { ...selectedPath.position, x: Number(event.currentTarget.value) } } })} />
                  <NumericInput label="Y" aria-label="Path position Y" step="1" value={selectedPath.position.y} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { position: { ...selectedPath.position, y: Number(event.currentTarget.value) } } })} />
                </div>
                <DropdownInput label="Type" aria-label="Path kind" value={selectedPath.kind} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { kind: event.currentTarget.value as "road" | "river", stroke: event.currentTarget.value === "river" ? "#5f86a6" : document.styles.path.stroke, strokeWidth: event.currentTarget.value === "river" ? 8 : document.styles.path.strokeWidth } })}><option value="road">Road</option><option value="river">River</option></DropdownInput>
                <ColorInput label="Color" aria-label="Path color" value={selectedPath.stroke} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { stroke: event.currentTarget.value } })} />
                <NumericInput label="Width" aria-label="Path width" min="1" step="1" value={selectedPath.strokeWidth} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { strokeWidth: Math.max(1, Number(event.currentTarget.value)) } })} />
                <SliderInput label="Opacity (%)" aria-label="Path opacity" min="0" max="1" step="0.01" displayScale={100} value={selectedPath.opacity} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { opacity: Number(event.currentTarget.value) } })} />
                <SliderInput label="Smoothness (%)" aria-label="Path smoothness" min="0" max="1" step="0.01" displayScale={100} value={smoothnessDraft?.objectId === selectedPath.id ? smoothnessDraft.smoothness : selectedPath.smoothness} onChange={(event) => setSmoothnessDraft({ objectId: selectedPath.id, smoothness: Number(event.currentTarget.value) })} onPointerUp={commitSmoothnessDraft} onKeyUp={commitSmoothnessDraft} onBlur={commitSmoothnessDraft} />
                <NumericInput label="Rotation" aria-label="Path rotation" step="1" value={selectedPath.rotation} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { rotation: Number(event.currentTarget.value) } })} />
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedPath.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete path</button>
              </div>
            ) : selectedArea ? (
              <div className="properties-form">
                <TextInput label="Name" aria-label="Region name" value={selectedArea.name ?? ""} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { name: event.currentTarget.value } })} />
                <MultilineInput label="Label" aria-label="Region label" rows={3} value={textDraft?.objectId === selectedArea.id ? textDraft.text : selectedArea.label ?? ""} onChange={(event) => setTextDraft({ objectId: selectedArea.id, text: event.currentTarget.value })} onBlur={commitTextDraft} />
                <div className="property-field"><span>Area</span><output aria-label="Region area">{formatArea(getAreaGeometry(selectedArea.points, smoothnessDraft?.objectId === selectedArea.id ? smoothnessDraft.smoothness : selectedArea.smoothness).area, document.scale)}</output></div>
                <DropdownInput label="Archetype" aria-label="Region label archetype" value={selectedArea.labelArchetypeId ?? "default"} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { labelArchetypeId: event.currentTarget.value, labelStyle: {} } })}>{(document.labelArchetypes ?? []).map((archetype) => <option key={archetype.id} value={archetype.id}>{archetype.name}</option>)}</DropdownInput>
                <DropdownInput label="Font" aria-label="Region label font" reset={areaLabelReset("fontFamily", "font")} value={selectedAreaLabelStyle!.fontFamily} onChange={(event) => { void updateLabelFont(selectedArea.id, event.currentTarget.value); }}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</DropdownInput>
                <NumericInput label="Font size" aria-label="Region label font size" reset={areaLabelReset("fontSize", "font size")} key={`${selectedArea.id}-label-size-${selectedAreaLabelStyle!.fontSize}`} min="0" step="any" defaultValue={selectedAreaLabelStyle!.fontSize} onDragPreview={(value) => { updateLabelFontSize(selectedArea.id, value); }} onBlur={(event) => { if (!updateLabelFontSize(selectedArea.id, event.currentTarget.value)) event.currentTarget.value = String(selectedAreaLabelStyle!.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                <NumericInput label="Letter spacing" aria-label="Region label letter spacing" reset={areaLabelReset("letterSpacing", "letter spacing")} step="0.5" value={selectedAreaLabelStyle!.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateLabelStyle(selectedArea.id, "letterSpacing", value); }} />
                <ColorInput label="Color" aria-label="Region label color" reset={areaLabelReset("color", "color")} value={selectedAreaLabelStyle!.color} onChange={(event) => updateLabelStyle(selectedArea.id, "color", event.currentTarget.value)} />
                <CheckboxInput label="Glow" aria-label="Region label glow" reset={areaLabelReset("glowEnabled", "glow")} checked={selectedAreaLabelStyle!.glowEnabled} onChange={(event) => updateLabelStyle(selectedArea.id, "glowEnabled", event.currentTarget.checked)} />
                {selectedAreaLabelStyle!.glowEnabled && <div className="property-row">
                  <ColorInput label="Glow color" aria-label="Region label glow color" reset={areaLabelReset("glowColor", "glow color")} value={selectedAreaLabelStyle!.glowColor} onChange={(event) => updateLabelStyle(selectedArea.id, "glowColor", event.currentTarget.value)} />
                  <NumericInput label="Glow size" aria-label="Region label glow size" reset={areaLabelReset("glowSize", "glow size")} min="0" step="1" value={selectedAreaLabelStyle!.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedArea.id, "glowSize", value); }} />
                  <SliderInput label="Glow strength (%)" aria-label="Region label glow strength" reset={areaLabelReset("glowStrength", "glow strength")} min="0" max="500" step="1" value={Math.round(selectedAreaLabelStyle!.glowStrength * 100)} onChange={(event) => updateLabelStyle(selectedArea.id, "glowStrength", Number(event.currentTarget.value) / 100)} />
                  <NumericInput label="Glow blur" aria-label="Region label glow blur" reset={areaLabelReset("glowBlur", "glow blur")} min="0" step="1" value={selectedAreaLabelStyle!.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedArea.id, "glowBlur", value); }} />
                </div>}
                <DropdownInput label="Background" aria-label="Region label background" reset={areaLabelReset("background", "background")} value={selectedAreaLabelStyle!.background?.type === "builtin" ? "builtin:paper" : selectedAreaLabelStyle!.background?.type === "asset" ? selectedAreaLabelStyle!.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateLabelStyle(selectedArea.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</DropdownInput>
                <div className="background-drop" onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }} onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void trackImageOperation(() => importLabelBackground(file, selectedArea.id)); }}>
                  <span>Drop background image</span>
                  <input ref={backgroundInputRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Choose label background image" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void trackImageOperation(() => importLabelBackground(file, selectedArea.id)); }} />
                  <button className="replace-image" type="button" onClick={() => backgroundInputRef.current?.click()}><ImagePlus size={14} />Choose image</button>
                </div>
                <ChooserInput label="Justification" className="justification-control" role="group" aria-label="Region label justification" value={selectedAreaLabelStyle!.alignment} options={[{ value: "left", label: "Left justification", icon: <AlignLeft size={15} /> }, { value: "center", label: "Center justification", icon: <AlignCenter size={15} /> }, { value: "right", label: "Right justification", icon: <AlignRight size={15} /> }]} onChange={(value) => updateLabelAlignment(selectedArea.id, value)} reset={areaLabelReset("alignment", "justification")} />
                <div className="property-row">
                  <NumericInput label="X" aria-label="Region position X" step="1" value={selectedArea.position.x} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { position: { ...selectedArea.position, x: Number(event.currentTarget.value) } } })} />
                  <NumericInput label="Y" aria-label="Region position Y" step="1" value={selectedArea.position.y} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { position: { ...selectedArea.position, y: Number(event.currentTarget.value) } } })} />
                </div>
                <div className="region-fill-row">
                  <ColorInput label="Fill" aria-label="Region fill" value={selectedArea.fill} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { fill: event.currentTarget.value } })} />
                  <button className="style-reset" type="button" title="Randomize region fill color" aria-label="Randomize region fill color" onClick={() => execute({ type: "object.update", objectId: selectedArea.id, updates: { fill: `#${Math.floor(Math.random() * 0x1000000).toString(16).padStart(6, "0")}` } })}><Dices size={14} /></button>
                </div>
                <DropdownInput label="Fill pattern" aria-label="Region fill pattern" value={selectedArea.fillPattern} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { fillPattern: event.currentTarget.value === "stripes" ? "stripes" : "solid" } })}><option value="solid">Solid</option><option value="stripes">Stripes</option></DropdownInput>
                <ColorInput label="Outline" aria-label="Region outline" value={selectedArea.outline} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { outline: event.currentTarget.value } })} />
                <SliderInput label="Fill opacity (%)" aria-label="Region fill opacity" min="0" max="1" step="0.01" displayScale={100} value={selectedArea.opacity} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { opacity: Number(event.currentTarget.value) } })} />
                <SliderInput label="Border opacity (%)" aria-label="Region border opacity" min="0" max="1" step="0.01" displayScale={100} value={selectedArea.borderOpacity} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { borderOpacity: Number(event.currentTarget.value) } })} />
                <SliderInput label="Smoothness (%)" aria-label="Region smoothness" min="0" max="1" step="0.01" displayScale={100} value={smoothnessDraft?.objectId === selectedArea.id ? smoothnessDraft.smoothness : selectedArea.smoothness} onChange={(event) => setSmoothnessDraft({ objectId: selectedArea.id, smoothness: Number(event.currentTarget.value) })} onPointerUp={commitSmoothnessDraft} onKeyUp={commitSmoothnessDraft} onBlur={commitSmoothnessDraft} />
                <NumericInput label="Rotation" aria-label="Region rotation" step="1" value={selectedArea.rotation} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { rotation: Number(event.currentTarget.value) } })} />
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedArea.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete region</button>
              </div>
            ) : selectedObject?.type === "empty" ? (
              <div className="properties-form">
                <TextInput label="Name" aria-label="Empty object name" value={selectedObject.name ?? ""} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { name: event.currentTarget.value } })} />
                <div className="property-row">
                  <NumericInput label="X" aria-label="Empty position X" step="1" value={selectedObject.position.x} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { position: { ...selectedObject.position, x: Number(event.currentTarget.value) } } })} />
                  <NumericInput label="Y" aria-label="Empty position Y" step="1" value={selectedObject.position.y} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { position: { ...selectedObject.position, y: Number(event.currentTarget.value) } } })} />
                </div>
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedObject.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete empty object</button>
              </div>
            ) : !selectedObject ? (
              <div className="empty-properties">
                <span className="empty-ring"><MousePointer2 size={16} /></span>
                <strong>{selectedObjectIds.length > 1 ? `${selectedObjectIds.length} objects selected` : "Nothing selected"}</strong>
                {selectedObjectIds.length > 1 ? <button className="delete-object" type="button" onClick={() => {
                  execute({ type: "batch", commands: document.objects.filter((object) => selectedObjectIds.includes(object.id)).map((object) => ({ type: "object.remove", objectId: object.id })) });
                  setSelectedObjectId(null);
                }}><Trash2 size={14} />Delete selected objects</button> : <span>Select an object to inspect its properties.</span>}
              </div>
            ) : null}
            </PropertyResults>
            </div>
          </section>
          <input
            className="project-font-input"
            type="file"
            accept=".woff,.woff2,.ttf,.otf"
            aria-label="Add project font"
            disabled={isImportingFont}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importFont(file);
            }}
          />
        </aside>
        {isProjectSettingsOpen && <aside className="project-settings-column" aria-label="Project settings">
          <section className="project-settings" id="project-settings" aria-labelledby="project-settings-heading">
            <div className="panel-heading">
              <div className="panel-title"><Settings2 size={15} /><h2 id="project-settings-heading">Project Settings</h2></div>
              <button className="small-icon-button" type="button" title="Close project settings" aria-label="Close project settings" onClick={() => setIsProjectSettingsOpen(false)}><X size={15} /></button>
            </div>
            <div className="setting-item">
              <span className="setting-name">Canvas</span>
              <ColorInput label="Background" aria-label="Canvas background color" value={document.canvas.background} onChange={(event) => execute({ type: "canvas.update", background: event.currentTarget.value })} />
            </div>
            <div className="setting-item font-setting">
              <span className="setting-name">Fonts</span>
              <label className="font-import">{isImportingFont ? "Loading font..." : "Add font"}<input type="file" accept=".woff,.woff2,.ttf,.otf" aria-label="Add project font" disabled={isImportingFont} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void importFont(file); }} /></label>
              {(document.fonts?.length ?? 0) === 0 ? <span className="image-list-empty">No project fonts</span> : <ul className="font-list image-list">
                {document.fonts?.map((font) => {
                  const referenced = isFontReferenced(document, font.id);
                  return <li key={font.id}>
                    <div className="image-list-details"><span className="image-list-name" title={font.name}>{font.name}</span><span>{formatAssetSize(assetStore.get(font.id)?.size)} · {referenced ? "Referenced" : "Not referenced"}</span></div>
                    <button className="small-icon-button" type="button" title={referenced ? "Referenced fonts cannot be deleted" : `Delete ${font.name}`} aria-label={`Delete ${font.name}`} disabled={referenced} onClick={() => execute({ type: "font.remove", fontId: font.id })}><Trash2 size={15} /></button>
                  </li>;
                })}
              </ul>}
              {fontImportStatus && <span className="font-status" role="status">{fontImportStatus}</span>}
            </div>
            <div className="setting-item image-setting">
              <span className="setting-name">Images</span>
              {document.assets.length === 0 ? <span className="image-list-empty">No images</span> : <ul className="image-list">
                {document.assets.map((asset) => {
                  const name = asset.name ?? asset.labelBackgroundName ?? asset.id;
                  const referenced = isAssetReferenced(document, asset.id);
                  return <li key={asset.id}>
                    <div className="image-list-details"><span className="image-list-name" title={name}>{name}</span><span>{formatAssetSize(assetStore.get(asset.id)?.size ?? (assetStore.getMask(asset.id) ? asset.width * asset.height * 4 : undefined))} · {referenced ? "Referenced" : "Not referenced"}</span></div>
                    <button className="small-icon-button" type="button" title={referenced ? "Referenced images cannot be deleted" : `Delete ${name}`} aria-label={`Delete ${name}`} disabled={referenced} onClick={() => execute({ type: "asset.remove", assetId: asset.id })}><Trash2 size={15} /></button>
                  </li>;
                })}
              </ul>}
            </div>
            <div className="setting-item image-setting">
              <span className="setting-name">Label icons</span>
              <label className="font-import">Add icon<input type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Add project icon" onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void trackImageOperation(() => importLabelIcon(file)); }} /></label>
              {document.assets.filter((asset) => asset.labelIconName).length === 0 ? <span className="image-list-empty">No custom icons</span> : <ul className="image-list">
                {document.assets.filter((asset) => asset.labelIconName).map((asset) => {
                  const referenced = isAssetReferenced(document, asset.id);
                  return <li key={asset.id}>
                    <div className="image-list-details"><span className="image-list-name" title={asset.labelIconName}>{asset.labelIconName}</span><span>{formatAssetSize(assetStore.get(asset.id)?.size)} · {referenced ? "Referenced" : "Not referenced"}</span></div>
                    <button className="small-icon-button" type="button" title={referenced ? "Referenced icons cannot be deleted" : `Delete icon ${asset.labelIconName}`} aria-label={`Delete icon ${asset.labelIconName}`} disabled={referenced} onClick={() => execute({ type: "asset.remove", assetId: asset.id })}><Trash2 size={15} /></button>
                  </li>;
                })}
              </ul>}
            </div>
            <div className="setting-item">
              <span className="setting-name">Scale</span>
              <span className="scale-value">{(numericPreview ?? document).scale ? `1 unit = ${((numericPreview ?? document).scale!.meters / (numericPreview ?? document).scale!.canvasDistance).toPrecision(3)} m` : "Not set"}</span>
              <NumericInput label="m / unit" className="scale-input-field" inline
                  key={document.scale ? `${document.scale.canvasDistance}-${document.scale.meters}` : "unset"}
                  aria-label="Meters per canvas unit"
                  min="0.000001"
                  step="any"
                  placeholder="Not set"
                  defaultValue={document.scale ? document.scale.meters / document.scale.canvasDistance : ""}
                  onDragPreview={updateScaleMetersPerCanvasUnit}
                  onBlur={(event) => updateScaleMetersPerCanvasUnit(event.currentTarget.value)}
                  onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                />
            </div>
          </section>
        </aside>}
        {isLabelArchetypesOpen && <aside className="project-settings-column label-archetypes-column" aria-label="Label archetypes">
          <section className="project-settings label-archetypes-panel" id="label-archetypes" aria-labelledby="label-archetypes-heading">
            <div className="panel-heading">
              <div className="panel-title"><ALargeSmall size={15} /><h2 id="label-archetypes-heading">Label Archetypes</h2></div>
              <div className="panel-actions">
                <button className="small-icon-button" type="button" title="Add label archetype" aria-label="Add label archetype" onClick={addLabelArchetype}><Plus size={15} /></button>
                <button className="small-icon-button" type="button" title="Close label archetypes" aria-label="Close label archetypes" onClick={() => setIsLabelArchetypesOpen(false)}><X size={15} /></button>
              </div>
            </div>
            <div className="setting-item label-default-setting">
              <span className="setting-name">Default label</span>
              <DropdownInput label="Font" value={document.styles.label.fontFamily ?? "DM Sans"} onChange={(event) => updateProjectLabelDefault("fontFamily", event.currentTarget.value)}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</DropdownInput>
              <div className="property-row">
                <NumericInput label="Size" aria-label="Default label font size" min="1" step="any" value={document.styles.label.fontSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value > 0) updateProjectLabelDefault("fontSize", value); }} />
                <NumericInput label="Letter spacing" aria-label="Default label letter spacing" step="0.5" value={document.styles.label.letterSpacing ?? 0} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateProjectLabelDefault("letterSpacing", value); }} />
                <ColorInput label="Color" aria-label="Default label color" value={document.styles.label.color} onChange={(event) => updateProjectLabelDefault("color", event.currentTarget.value)} />
              </div>
              <DropdownInput label="Justification" value={document.styles.label.alignment} onChange={(event) => updateProjectLabelDefault("alignment", event.currentTarget.value as LabelAlignment)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></DropdownInput>
              <CheckboxInput label="Glow" aria-label="Default label glow" checked={document.styles.label.glowEnabled ?? false} onChange={(event) => updateProjectLabelDefault("glowEnabled", event.currentTarget.checked)} />
              {(document.styles.label.glowEnabled ?? false) && <div className="property-row">
                <ColorInput label="Glow color" aria-label="Default label glow color" value={document.styles.label.glowColor ?? "#ffffff"} onChange={(event) => updateProjectLabelDefault("glowColor", event.currentTarget.value)} />
                <NumericInput label="Glow size" aria-label="Default label glow size" min="0" step="1" value={document.styles.label.glowSize ?? 2} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateProjectLabelDefault("glowSize", value); }} />
                <SliderInput label="Glow strength (%)" aria-label="Default label glow strength" min="0" max="500" step="1" value={Math.round((document.styles.label.glowStrength ?? 1) * 100)} onChange={(event) => updateProjectLabelDefault("glowStrength", Number(event.currentTarget.value) / 100)} />
                <NumericInput label="Glow blur" aria-label="Default label glow blur" min="0" step="1" value={document.styles.label.glowBlur ?? 8} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateProjectLabelDefault("glowBlur", value); }} />
              </div>}
              <DropdownInput label="Background" value={document.styles.label.background?.type === "builtin" ? "builtin:paper" : document.styles.label.background?.type === "asset" ? document.styles.label.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateProjectLabelDefault("background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</DropdownInput>
            </div>
            <div className="setting-item archetype-setting">
              {(document.labelArchetypes ?? []).filter((archetype) => archetype.id !== "default").map((archetype) => {
                const inheritedStyle = resolveLabelArchetypeStyle(document, archetype.id);
                const canReset = (property: keyof LabelStyle) => Object.hasOwn(archetype.style, property);
                const isCollapsed = collapsedArchetypeIds.has(archetype.id);
                return <div className="archetype-editor" key={archetype.id}>
                  <div className="setting-heading">
                    <button className="archetype-collapse" type="button" title={`${isCollapsed ? "Expand" : "Collapse"} ${archetype.name} archetype`} aria-label={`${isCollapsed ? "Expand" : "Collapse"} ${archetype.name} archetype`} aria-expanded={!isCollapsed} onClick={() => toggleArchetypeCollapsed(archetype.id)}>{isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}<span className="setting-name">{archetype.name}</span></button>
                    <button className="small-icon-button" type="button" title={`Delete ${archetype.name} archetype`} aria-label={`Delete ${archetype.name} archetype`} onClick={() => execute({ type: "label-archetype.remove", archetypeId: archetype.id })}><Trash2 size={15} /></button>
                  </div>
                  {!isCollapsed && <>
                  <TextInput label="Name" key={`${archetype.id}-${archetype.name}`} aria-label={`${archetype.name} archetype name`} defaultValue={archetype.name} onBlur={(event) => { const name = event.currentTarget.value.trim(); if (name && name !== archetype.name) execute({ type: "label-archetype.update", archetypeId: archetype.id, updates: { name } }); else event.currentTarget.value = archetype.name; }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} />
                  <DropdownInput label="Parent" aria-label={`${archetype.name} parent archetype`} value={archetype.parentId ?? ""} onChange={(event) => updateArchetypeParent(archetype.id, event.currentTarget.value)}><option value="">Project default</option>{(document.labelArchetypes ?? []).filter((candidate) => candidate.id !== archetype.id && canUseAsArchetypeParent(archetype.id, candidate.id)).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}</DropdownInput>
                  <DropdownInput label="Font" reset={{ label: `Reset ${archetype.name} font`, title: "Reset archetype font", disabled: !canReset("fontFamily"), onReset: () => resetArchetypeStyle(archetype.id, "fontFamily") }} aria-label={`${archetype.name} font`} value={inheritedStyle.fontFamily} onChange={(event) => updateArchetypeStyle(archetype.id, "fontFamily", event.currentTarget.value)}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</DropdownInput>
                  <div className="property-row">
                    <NumericInput label="Size" reset={{ label: `Reset ${archetype.name} font size`, title: "Reset archetype font size", disabled: !canReset("fontSize"), onReset: () => resetArchetypeStyle(archetype.id, "fontSize") }} aria-label={`${archetype.name} font size`} min="1" step="any" value={inheritedStyle.fontSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value > 0) updateArchetypeStyle(archetype.id, "fontSize", value); }} />
                    <NumericInput label="Letter spacing" reset={{ label: `Reset ${archetype.name} letter spacing`, title: "Reset archetype letter spacing", disabled: !canReset("letterSpacing"), onReset: () => resetArchetypeStyle(archetype.id, "letterSpacing") }} aria-label={`${archetype.name} letter spacing`} step="0.5" value={inheritedStyle.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateArchetypeStyle(archetype.id, "letterSpacing", value); }} />
                    <ColorInput label="Color" reset={{ label: `Reset ${archetype.name} color`, title: "Reset archetype color", disabled: !canReset("color"), onReset: () => resetArchetypeStyle(archetype.id, "color") }} aria-label={`${archetype.name} color`} value={inheritedStyle.color} onChange={(event) => updateArchetypeStyle(archetype.id, "color", event.currentTarget.value)} />
                  </div>
                  <DropdownInput label="Justification" reset={{ label: `Reset ${archetype.name} justification`, title: "Reset archetype justification", disabled: !canReset("alignment"), onReset: () => resetArchetypeStyle(archetype.id, "alignment") }} aria-label={`${archetype.name} justification`} value={inheritedStyle.alignment} onChange={(event) => updateArchetypeStyle(archetype.id, "alignment", event.currentTarget.value as LabelAlignment)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></DropdownInput>
                  <CheckboxInput label="Glow" reset={{ label: `Reset ${archetype.name} glow`, title: "Reset archetype glow", disabled: !canReset("glowEnabled"), onReset: () => resetArchetypeStyle(archetype.id, "glowEnabled") }} aria-label={`${archetype.name} glow`} checked={inheritedStyle.glowEnabled} onChange={(event) => updateArchetypeStyle(archetype.id, "glowEnabled", event.currentTarget.checked)} />
                  {inheritedStyle.glowEnabled && <div className="property-row">
                    <ColorInput label="Glow color" reset={{ label: `Reset ${archetype.name} glow color`, title: "Reset archetype glow color", disabled: !canReset("glowColor"), onReset: () => resetArchetypeStyle(archetype.id, "glowColor") }} aria-label={`${archetype.name} glow color`} value={inheritedStyle.glowColor} onChange={(event) => updateArchetypeStyle(archetype.id, "glowColor", event.currentTarget.value)} />
                    <NumericInput label="Glow size" reset={{ label: `Reset ${archetype.name} glow size`, title: "Reset archetype glow size", disabled: !canReset("glowSize"), onReset: () => resetArchetypeStyle(archetype.id, "glowSize") }} aria-label={`${archetype.name} glow size`} min="0" step="1" value={inheritedStyle.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateArchetypeStyle(archetype.id, "glowSize", value); }} />
                    <SliderInput label="Glow strength (%)" reset={{ label: `Reset ${archetype.name} glow strength`, title: "Reset archetype glow strength", disabled: !canReset("glowStrength"), onReset: () => resetArchetypeStyle(archetype.id, "glowStrength") }} aria-label={`${archetype.name} glow strength`} min="0" max="500" step="1" value={Math.round(inheritedStyle.glowStrength * 100)} onChange={(event) => updateArchetypeStyle(archetype.id, "glowStrength", Number(event.currentTarget.value) / 100)} />
                    <NumericInput label="Glow blur" reset={{ label: `Reset ${archetype.name} glow blur`, title: "Reset archetype glow blur", disabled: !canReset("glowBlur"), onReset: () => resetArchetypeStyle(archetype.id, "glowBlur") }} aria-label={`${archetype.name} glow blur`} min="0" step="1" value={inheritedStyle.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateArchetypeStyle(archetype.id, "glowBlur", value); }} />
                  </div>}
                  <DropdownInput label="Background" reset={{ label: `Reset ${archetype.name} background`, title: "Reset archetype background", disabled: !canReset("background"), onReset: () => resetArchetypeStyle(archetype.id, "background") }} aria-label={`${archetype.name} background`} value={inheritedStyle.background?.type === "builtin" ? "builtin:paper" : inheritedStyle.background?.type === "asset" ? inheritedStyle.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateArchetypeStyle(archetype.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</DropdownInput>
                  </>}
                </div>;
              })}
            </div>
          </section>
        </aside>}
      </div>
    </main></NumericDragProvider>
  );
}