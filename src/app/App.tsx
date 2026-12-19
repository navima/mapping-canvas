import { useEffect, useReducer, useRef, useState } from "react";
import { ALargeSmall, AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Compass, Eye, EyeOff, FolderOpen, Hand, Image as ImageIcon, ImagePlus, Layers3, MousePointer2, Plus, Redo2, RotateCcw, Route, Ruler, Save, Settings2, Shapes, Trash2, Type, Undo2, Waves, X } from "lucide-react";
import CanvasViewport from "../canvas/CanvasViewport";
import type { CameraTransform } from "../canvas/camera";
import { getPositionPreservingLabelAnchor } from "../canvas/labelLayout";
import { AssetStore } from "../assets/assetStore";
import { importImageFile, isSupportedImageFile } from "../assets/importImage";
import type { EditorCommand } from "../editor/commands/applyCommand";
import { builtInLabelFonts, isAssetReferenced, isFontReferenced, resolveLabelArchetypeStyle, resolveLabelStyle, type CanvasObject, type ImageObject, type LabelAlignment, type LabelFont, type LabelStyle, type Point } from "../editor/model/document";
import { createProject } from "../editor/model/createProject";
import { createEditorState, editorReducer } from "../editor/history/history";
import { readProjectArchive, writeProjectArchive } from "../project-file/archive";

type Tool = "select" | "label" | "road" | "river" | "region" | "pan" | "measure";

function formatAssetSize(size: number | undefined): string {
  return size === undefined ? "Size unavailable" : size > 0 && size < 1000 ? "< 0.001 MB" : `${(size / 1000000).toFixed(3)} MB`;
}

function ObjectTypeIcon({ type }: { type: CanvasObject["type"] }) {
  if (type === "image") return <ImageIcon size={14} />;
  if (type === "label") return <Type size={14} />;
  if (type === "area") return <Shapes size={14} />;
  return <Route size={14} />;
}

export default function App() {
  const [state, dispatch] = useReducer(editorReducer, undefined, () => createEditorState(createProject()));
  const { document } = state;
  const defaultLayers = useRef({ image: document.layers[0].id, label: document.layers[document.layers.length - 1].id });
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<Tool>("select");
  const [isProjectSettingsOpen, setIsProjectSettingsOpen] = useState(false);
  const [isLabelArchetypesOpen, setIsLabelArchetypesOpen] = useState(false);
  const [isRenamingProject, setIsRenamingProject] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState(document.name);
  const [camera, setCamera] = useState<CameraTransform>({ x: 0, y: 0, scale: 1 });
  const [focusRequest, setFocusRequest] = useState<{ objectId: string; requestId: number } | null>(null);
  const focusRequestSequence = useRef(0);
  const [assetStore] = useState(() => new AssetStore());
  const [imageImportStatus, setImageImportStatus] = useState<string | null>(null);
  const [pendingImageOperations, setPendingImageOperations] = useState(0);
  const [fontImportStatus, setFontImportStatus] = useState<string | null>(null);
  const [isImportingFont, setIsImportingFont] = useState(false);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  const [textDraft, setTextDraft] = useState<{ objectId: string; text: string } | null>(null);
  const [rotationDraft, setRotationDraft] = useState<{ objectId: string; rotation: number } | null>(null);
  const [smoothnessDraft, setSmoothnessDraft] = useState<{ objectId: string; smoothness: number } | null>(null);
  const [pendingTextFocusId, setPendingTextFocusId] = useState<string | null>(null);
  const labelTextInputRef = useRef<HTMLTextAreaElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const backgroundInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const projectNameInputRef = useRef<HTMLInputElement>(null);
  const fontImportingRef = useRef(false);
  const fontSelectionRef = useRef(0);
  const documentRef = useRef(document);
  const saveProjectRef = useRef<() => Promise<void>>(async () => {});
  const selectedObject = document.objects.find((object) => object.id === selectedObjectId);
  const selectedLabel = selectedObject?.type === "label" ? selectedObject : null;
  const selectedLabelStyle = selectedLabel ? resolveLabelStyle(document, selectedLabel) : null;
  const selectedImage = selectedObject?.type === "image" ? selectedObject : null;
  const selectedPath = selectedObject?.type === "path" ? selectedObject : null;
  const selectedArea = selectedObject?.type === "area" ? selectedObject : null;
  const objectGroups = [...document.layers].reverse().map((layer) => {
    const typeCounts: Record<CanvasObject["type"], number> = { image: 0, label: 0, area: 0, path: 0 };
    const objects = document.objects
      .filter((object) => object.layerId === layer.id)
      .sort((left, right) => right.zOrder - left.zOrder)
      .map((object) => {
        typeCounts[object.type] += 1;
        const typeName = object.type[0].toUpperCase() + object.type.slice(1);
        const fallbackName = `${typeName} ${typeCounts[object.type]}`;
        const name = object.type === "label" ? object.text.trim() || fallbackName : fallbackName;
        return { object, name };
      });
    return { layer, objects };
  });

  useEffect(() => {
    documentRef.current = document;
  }, [document]);

  useEffect(() => {
    if (!isRenamingProject) return;
    projectNameInputRef.current?.focus();
    projectNameInputRef.current?.select();
  }, [isRenamingProject]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      const isEditable = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable);
      const modifier = event.ctrlKey || event.metaKey;

      if (modifier) {
        const key = event.key.toLowerCase();
        if (key === "s") {
          event.preventDefault();
          void saveProjectRef.current();
          return;
        }
        if (!isEditable && (key === "z" || key === "y")) {
          event.preventDefault();
          if (key === "y" || event.shiftKey) dispatch({ type: "redo" });
          else dispatch({ type: "undo" });
          return;
        }
      }

      if (event.key !== "Delete" || isEditable || !selectedObjectId) return;
      event.preventDefault();
      dispatch({ type: "execute", command: { type: "object.remove", objectId: selectedObjectId } });
      setSelectedObjectId(null);
      setTextDraft(null);
      setRotationDraft(null);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selectedObjectId]);

  useEffect(() => {
    if (!pendingTextFocusId || selectedLabel?.id !== pendingTextFocusId) return;
    labelTextInputRef.current?.focus();
    labelTextInputRef.current?.select();
    setPendingTextFocusId(null);
  }, [pendingTextFocusId, selectedLabel?.id]);

  function execute(command: EditorCommand) {
    dispatch({ type: "execute", command });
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
    const label: CanvasObject = {
      id: crypto.randomUUID(),
      type: "label",
      layerId: layer.id,
      position,
      rotation: 0,
      zOrder: topZOrder + 1,
      styleOverrides: {},
      archetypeId: document.labelArchetypes?.find((archetype) => archetype.id === "default")?.id,
      text: "New label",
      fontSize: document.styles.label.fontSize,
      color: document.styles.label.color,
      alignment: document.styles.label.alignment,
    };
    execute({ type: "object.add", object: label });
    setSelectedObjectId(label.id);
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
    };
    execute({ type: "object.add", object: path });
    setSelectedObjectId(path.id);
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
      outline: document.styles.area.outline,
    };
    execute({ type: "object.add", object: area });
    setSelectedObjectId(area.id);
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
      const archive = await writeProjectArchive(document, assetStore);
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
      setImageImportStatus("Project saved");
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : "Unable to save project");
    }
  }
  saveProjectRef.current = saveProject;

  async function loadProject(file: File) {
    if (isLoadingProject || pendingImageOperations > 0 || isImportingFont) return;
    setIsLoadingProject(true);
    const restoredAssets = new AssetStore();
    try {
      const archivedDocument = await readProjectArchive(file, restoredAssets);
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
      dispatch({ type: "reset", document: loadedDocument });
      defaultLayers.current = {
        image: loadedDocument.layers[0].id,
        label: loadedDocument.layers[loadedDocument.layers.length - 1].id,
      };
      setSelectedObjectId(null);
      setTextDraft(null);
      setRotationDraft(null);
      setCamera({ x: 0, y: 0, scale: 1 });
      setImageImportStatus(`Loaded ${file.name}`);
      setFontImportStatus(null);
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to load ${file.name}`);
    } finally {
      setIsLoadingProject(false);
    }
  }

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
      if (documentRef.current.id !== projectId || !documentRef.current.objects.some((object) => object.id === objectId && object.type === "label")) return;
      assetStore.set(imported.asset.id, imported.data);
      execute({ type: "label-background.add", objectId, asset: { ...imported.asset, labelBackgroundName: file.name } });
      setImageImportStatus(`Added background ${file.name}`);
    } catch (error) {
      setImageImportStatus(error instanceof Error ? error.message : `Unable to import ${file.name}`);
    }
  }

  function commitTextDraft() {
    if (!selectedLabel || textDraft?.objectId !== selectedLabel.id) return;
    if (textDraft.text !== selectedLabel.text) {
      const style = resolveLabelStyle(document, selectedLabel);
      execute({
        type: "object.update",
        objectId: selectedLabel.id,
        updates: {
          text: textDraft.text,
          position: getPositionPreservingLabelAnchor({ ...selectedLabel, ...style }, textDraft.text),
        },
      });
    }
    setTextDraft(null);
  }

  function selectObject(objectId: string | null) {
    if (objectId !== selectedObjectId) commitTextDraft();
    setSelectedObjectId(objectId);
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
    if (label?.type !== "label") return;
    let position: Point | undefined;
    if (property === "letterSpacing" && typeof value === "number") {
      const style = resolveLabelStyle(document, label);
      position = getPositionPreservingLabelAnchor({ ...label, ...style }, label.text, undefined, style.fontSize, value);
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
    if (label?.type !== "label") return;
    const styleOverrides = { ...getLegacyLabelOverrides(label) };
    delete styleOverrides[property];
    const archetypeId = label.archetypeId ?? "default";
    let position: Point | undefined;
    if (property === "fontSize") {
      const currentStyle = resolveLabelStyle(document, label);
      const inheritedStyle = resolveLabelArchetypeStyle(document, archetypeId);
      position = getPositionPreservingLabelAnchor(
        { ...label, fontSize: currentStyle.fontSize, fontFamily: currentStyle.fontFamily, alignment: currentStyle.alignment },
        label.text,
        undefined,
        inheritedStyle.fontSize,
      );
    }
    if (property === "letterSpacing") {
      const currentStyle = resolveLabelStyle(document, label);
      const inheritedStyle = resolveLabelArchetypeStyle(document, archetypeId);
      position = getPositionPreservingLabelAnchor({ ...label, ...currentStyle }, label.text, undefined, currentStyle.fontSize, inheritedStyle.letterSpacing);
    }
    execute({
      type: "object.update",
      objectId: labelId,
      updates: { archetypeId, styleOverrides, ...(position ? { position } : {}) },
    });
  }

  function updateLabelFontSize(labelId: string, rawValue: string): boolean {
    const value = Number(rawValue);
    const label = document.objects.find((object) => object.id === labelId);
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
          position: getPositionPreservingLabelAnchor({ ...label, fontSize: style.fontSize, fontFamily: style.fontFamily, alignment: style.alignment }, label.text, undefined, value),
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
      if (request !== fontSelectionRef.current || documentRef.current.id !== projectId || !documentRef.current.objects.some((object) => object.id === labelId && object.type === "label")) return;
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
    if (!selectedLabel || rotationDraft?.objectId !== selectedLabel.id) return;
    if (rotationDraft.rotation !== selectedLabel.rotation) {
      execute({ type: "object.update", objectId: selectedLabel.id, updates: { rotation: rotationDraft.rotation } });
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

  return (
    <main className="workspace">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Mapping Canvas home">
          <span className="brand-icon"><Compass size={18} strokeWidth={1.8} /></span>
          <span>Mapping <strong>Canvas</strong></span>
        </a>
        <div className="project-title">
          <span className="project-dot" />
          {isRenamingProject ? <input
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
        </div>
        <div className="top-actions">
          <button className="top-action" type="button" title="Open project" aria-label="Open project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => projectInputRef.current?.click()}>
            <FolderOpen size={16} />
          </button>
          <button className="top-action" type="button" title="Save project" aria-label="Save project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => void saveProject()}>
            <Save size={16} />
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
            <button className={`tool-button ${activeTool === "label" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("label")} title="Add label" aria-label="Add label" aria-pressed={activeTool === "label"}>
              <Type size={18} />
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
            <button className={`tool-button ${activeTool === "pan" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("pan")} title="Pan" aria-label="Pan" aria-pressed={activeTool === "pan"}>
              <Hand size={18} />
            </button>
            <button className={`tool-button ${activeTool === "measure" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("measure")} title="Measure" aria-label="Measure" aria-pressed={activeTool === "measure"}>
              <Ruler size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="rail-bottom">
            <div className="history-actions rail-history-actions">
              <button className="tool-button" type="button" title="Undo" aria-label="Undo" onClick={() => dispatch({ type: "undo" })} disabled={state.past.length === 0}><Undo2 size={18} /></button>
              <button className="tool-button" type="button" title="Redo" aria-label="Redo" onClick={() => dispatch({ type: "redo" })} disabled={state.future.length === 0}><Redo2 size={18} /></button>
            </div>
          </div>
        </aside>

        <section className="canvas-column" aria-label="Editor">
          <CanvasViewport
            document={document}
            camera={camera}
            assetStore={assetStore}
            activeTool={activeTool}
            selectedObjectId={selectedObjectId}
            focusRequest={focusRequest}
            draftText={textDraft}
            draftRotation={rotationDraft}
            draftSmoothness={smoothnessDraft}
            onSelect={selectObject}
            onFocusLabel={setPendingTextFocusId}
            onCreateLabel={createLabel}
            onCreatePath={createPath}
            onCreateArea={createRegion}
            onMoveObject={(objectId, position) => execute({ type: "object.update", objectId, updates: { position } })}
            onUpdateObjectPoints={(objectId, points) => execute({ type: "object.update", objectId, updates: { points } })}
            onUpdateLabelLeaderEnd={updateLabelLeaderEnd}
            onCameraChange={setCamera}
            onDropFiles={(files, position) => {
              const projectFile = files.find((file) => /\.maproj$/i.test(file.name));
              if (projectFile) {
                void loadProject(projectFile);
                return;
              }
              const fontFiles = files.filter((file) => /\.(woff2?|ttf|otf)$/i.test(file.name));
              const imageFiles = files.filter(isSupportedImageFile);
              if (imageFiles.length > 0 || fontFiles.length === 0) void trackImageOperation(() => importDroppedImages(files, position));
              if (fontFiles.length > 0) void (async () => { for (const file of fontFiles) await importFont(file); })();
            }}
          />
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
            <span role="status" aria-live="polite">{pendingImageOperations > 0 ? <><span className="image-throbber" aria-hidden="true" />Processing images...</> : <><span className="status-led" aria-hidden="true" />{imageImportStatus ?? "Ready"}</>}</span>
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
            </div>
            {document.objects.length === 0 ? (
              <p className="empty-object-list">No objects</p>
            ) : (
              <div className="object-groups">
                {objectGroups.map(({ layer, objects }) => objects.length > 0 && (
                  <section className="object-group" aria-label={`${layer.name} objects`} key={layer.id}>
                    <h3 className="object-group-title">{layer.name}</h3>
                    <ul className="object-items" aria-label={`Objects in ${layer.name}`}>
                      {objects.map(({ object, name }) => (
                        <li key={object.id}>
                          <button
                            className={`object-row ${selectedObjectId === object.id ? "is-selected" : ""}`}
                            type="button"
                            aria-label={`${name}, ${object.type}, ${layer.name}`}
                            aria-pressed={selectedObjectId === object.id}
                            onClick={() => {
                              setActiveTool("select");
                              selectObject(object.id);
                            }}
                            onDoubleClick={() => {
                              setActiveTool("select");
                              selectObject(object.id);
                              focusRequestSequence.current += 1;
                              setFocusRequest({ objectId: object.id, requestId: focusRequestSequence.current });
                            }}
                          >
                            <ObjectTypeIcon type={object.type} />
                            <span className="object-row-name">{name}</span>
                            <span className="object-row-type">{object.type}</span>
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
            <div className="panel-heading"><div className="panel-title"><Settings2 size={15} /><h2>Properties</h2></div></div>
            {selectedObject && (
              <label className="lock-property"><input type="checkbox" checked={selectedObject.locked ?? false} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { locked: event.currentTarget.checked } })} />Lock position</label>
            )}
            {selectedObject && (
              <label className="property-field z-order-property"><span>Layer</span><select aria-label="Object layer" value={selectedObject.layerId} onChange={(event) => execute({ type: "object.update", objectId: selectedObject.id, updates: { layerId: event.currentTarget.value } })}>{[...document.layers].reverse().map((layer) => <option key={layer.id} value={layer.id}>{layer.name}</option>)}</select></label>
            )}
            {selectedObject && (
              <label className="property-field z-order-property"><span>Z-order</span><input key={`${selectedObject.id}-z-order-${selectedObject.zOrder}`} aria-label="Z-order" type="number" step="1" defaultValue={selectedObject.zOrder} onBlur={(event) => { const value = updateObjectZOrder(selectedObject.id, event.currentTarget.value); event.currentTarget.value = String(value ?? selectedObject.zOrder); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
            )}
            {selectedLabel ? (
              <div className="properties-form">
                <label className="property-field"><span>Archetype</span><select aria-label="Label archetype" value={selectedLabel.archetypeId ?? "default"} onChange={(event) => execute({ type: "object.update", objectId: selectedLabel.id, updates: { archetypeId: event.currentTarget.value, styleOverrides: {} } })}>{(document.labelArchetypes ?? []).map((archetype) => <option key={archetype.id} value={archetype.id}>{archetype.name}</option>)}</select></label>
                <div className="property-row">
                  <label className="property-field"><span>X</span><input key={`${selectedLabel.id}-x-${selectedLabel.position.x}`} aria-label="Position X" type="number" step="1" defaultValue={selectedLabel.position.x} onBlur={(event) => updateLabelPosition(selectedLabel.id, "x", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                  <label className="property-field"><span>Y</span><input key={`${selectedLabel.id}-y-${selectedLabel.position.y}`} aria-label="Position Y" type="number" step="1" defaultValue={selectedLabel.position.y} onBlur={(event) => updateLabelPosition(selectedLabel.id, "y", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                </div>
                <label className="lock-property"><input aria-label="Label leader line" type="checkbox" checked={Boolean(selectedLabel.leaderEnd)} onChange={(event) => updateLabelLeaderEnd(selectedLabel.id, event.currentTarget.checked ? { x: selectedLabel.position.x + 80, y: selectedLabel.position.y + 50 } : null)} /><span>Leader line</span></label>
                {selectedLabel.leaderEnd && <div className="property-row">
                  <label className="property-field"><span>Endpoint X</span><input aria-label="Leader endpoint X" type="number" step="1" value={selectedLabel.leaderEnd.x} onChange={(event) => { const x = Number(event.currentTarget.value); if (Number.isFinite(x)) updateLabelLeaderEnd(selectedLabel.id, { ...selectedLabel.leaderEnd!, x }); }} /></label>
                  <label className="property-field"><span>Endpoint Y</span><input aria-label="Leader endpoint Y" type="number" step="1" value={selectedLabel.leaderEnd.y} onChange={(event) => { const y = Number(event.currentTarget.value); if (Number.isFinite(y)) updateLabelLeaderEnd(selectedLabel.id, { ...selectedLabel.leaderEnd!, y }); }} /></label>
                </div>}
                <label className="property-field rotation-property"><span>Rotation <output>{rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation}°</output></span><input aria-label="Rotation" type="range" min="-180" max="180" step="1" value={rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation} onChange={(event) => setRotationDraft({ objectId: selectedLabel.id, rotation: Number(event.currentTarget.value) })} onPointerUp={commitRotationDraft} onKeyUp={commitRotationDraft} onBlur={commitRotationDraft} /></label>
                <label className="property-field"><span>Text</span><textarea ref={labelTextInputRef} aria-label="Label text" rows={3} value={textDraft?.objectId === selectedLabel.id ? textDraft.text : selectedLabel.text} onChange={(event) => setTextDraft({ objectId: selectedLabel.id, text: event.currentTarget.value })} onBlur={commitTextDraft} /></label>
                <label className="property-field"><span>Font</span><div className="property-control"><select aria-label="Font" value={selectedLabelStyle!.fontFamily} onChange={(event) => { void updateLabelFont(selectedLabel.id, event.currentTarget.value); }}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</select><button className="style-reset" type="button" title="Reset font override" aria-label="Reset font override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "fontFamily") : false} onClick={() => resetLabelStyle(selectedLabel.id, "fontFamily")}><RotateCcw size={13} /></button></div></label>
                <label className="property-field"><span>Font size</span><div className="property-control"><input aria-label="Font size" key={`${selectedLabel.id}-size-${selectedLabelStyle!.fontSize}`} type="number" min="0" step="any" defaultValue={selectedLabelStyle!.fontSize} onBlur={(event) => { if (!updateLabelFontSize(selectedLabel.id, event.currentTarget.value)) event.currentTarget.value = String(selectedLabelStyle!.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /><button className="style-reset" type="button" title="Reset font size override" aria-label="Reset font size override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "fontSize") : false} onClick={() => resetLabelStyle(selectedLabel.id, "fontSize")}><RotateCcw size={13} /></button></div></label>
                <label className="property-field"><span>Letter spacing</span><div className="property-control"><input aria-label="Label letter spacing" type="number" step="0.5" value={selectedLabelStyle!.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateLabelStyle(selectedLabel.id, "letterSpacing", value); }} /><button className="style-reset" type="button" title="Reset letter spacing override" aria-label="Reset letter spacing override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "letterSpacing") : false} onClick={() => resetLabelStyle(selectedLabel.id, "letterSpacing")}><RotateCcw size={13} /></button></div></label>
                <label className="property-field"><span>Color</span><div className="property-control"><input aria-label="Label color" type="color" value={selectedLabelStyle!.color} onChange={(event) => updateLabelStyle(selectedLabel.id, "color", event.currentTarget.value)} /><button className="style-reset" type="button" title="Reset color override" aria-label="Reset color override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "color") : false} onClick={() => resetLabelStyle(selectedLabel.id, "color")}><RotateCcw size={13} /></button></div></label>
                <label className="lock-property"><input aria-label="Label glow" type="checkbox" checked={selectedLabelStyle!.glowEnabled} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowEnabled", event.currentTarget.checked)} /><span>Glow</span><button className="style-reset" type="button" title="Reset glow override" aria-label="Reset glow override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowEnabled") : false} onClick={() => resetLabelStyle(selectedLabel.id, "glowEnabled")}><RotateCcw size={13} /></button></label>
                {selectedLabelStyle!.glowEnabled && <div className="property-row">
                  <label className="property-field"><span>Glow color</span><div className="property-control"><input aria-label="Label glow color" type="color" value={selectedLabelStyle!.glowColor} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowColor", event.currentTarget.value)} /><button className="style-reset" type="button" title="Reset glow color override" aria-label="Reset glow color override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowColor") : false} onClick={() => resetLabelStyle(selectedLabel.id, "glowColor")}><RotateCcw size={13} /></button></div></label>
                  <label className="property-field"><span>Glow size</span><div className="property-control"><input aria-label="Label glow size" type="number" min="0" step="1" value={selectedLabelStyle!.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedLabel.id, "glowSize", value); }} /><button className="style-reset" type="button" title="Reset glow size override" aria-label="Reset glow size override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowSize") : false} onClick={() => resetLabelStyle(selectedLabel.id, "glowSize")}><RotateCcw size={13} /></button></div></label>
                  <label className="property-field"><span>Glow strength</span><div className="property-control"><input aria-label="Label glow strength" type="range" min="0" max="500" step="1" value={Math.round(selectedLabelStyle!.glowStrength * 100)} onChange={(event) => updateLabelStyle(selectedLabel.id, "glowStrength", Number(event.currentTarget.value) / 100)} /><button className="style-reset" type="button" title="Reset glow strength override" aria-label="Reset glow strength override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowStrength") : false} onClick={() => resetLabelStyle(selectedLabel.id, "glowStrength")}><RotateCcw size={13} /></button></div></label>
                  <label className="property-field"><span>Glow blur</span><div className="property-control"><input aria-label="Label glow blur" type="number" min="0" step="1" value={selectedLabelStyle!.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateLabelStyle(selectedLabel.id, "glowBlur", value); }} /><button className="style-reset" type="button" title="Reset glow blur override" aria-label="Reset glow blur override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "glowBlur") : false} onClick={() => resetLabelStyle(selectedLabel.id, "glowBlur")}><RotateCcw size={13} /></button></div></label>
                </div>}
                <label className="property-field"><span>Background</span><div className="property-control"><select aria-label="Label background" value={selectedLabelStyle!.background?.type === "builtin" ? "builtin:paper" : selectedLabelStyle!.background?.type === "asset" ? selectedLabelStyle!.background.assetId : "none"} onChange={(event) => {
                  const value = event.currentTarget.value;
                  updateLabelStyle(selectedLabel.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value });
                }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</select><button className="style-reset" type="button" title="Reset background override" aria-label="Reset background override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "background") : false} onClick={() => resetLabelStyle(selectedLabel.id, "background")}><RotateCcw size={13} /></button></div></label>
                <div className="background-drop" onDragOver={(event) => { if (Array.from(event.dataTransfer.types).includes("Files")) { event.preventDefault(); event.dataTransfer.dropEffect = "copy"; } }} onDrop={(event) => {
                  event.preventDefault();
                  const file = event.dataTransfer.files[0];
                  if (file) void trackImageOperation(() => importLabelBackground(file, selectedLabel.id));
                }}>
                  <span>Drop background image</span>
                  <input ref={backgroundInputRef} type="file" accept="image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp" aria-label="Choose label background image" hidden onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void trackImageOperation(() => importLabelBackground(file, selectedLabel.id)); }} />
                  <button className="replace-image" type="button" onClick={() => backgroundInputRef.current?.click()}><ImagePlus size={14} />Choose image</button>
                </div>
                <div className="property-field">
                  <span>Justification</span>
                  <div className="justification-control" role="group" aria-label="Text justification">
                    <button className={selectedLabelStyle!.alignment === "left" ? "is-active" : ""} type="button" title="Left justification" aria-label="Left justification" aria-pressed={selectedLabelStyle!.alignment === "left"} onClick={() => updateLabelAlignment(selectedLabel.id, "left")}><AlignLeft size={15} /></button>
                    <button className={selectedLabelStyle!.alignment === "center" ? "is-active" : ""} type="button" title="Center justification" aria-label="Center justification" aria-pressed={selectedLabelStyle!.alignment === "center"} onClick={() => updateLabelAlignment(selectedLabel.id, "center")}><AlignCenter size={15} /></button>
                    <button className={selectedLabelStyle!.alignment === "right" ? "is-active" : ""} type="button" title="Right justification" aria-label="Right justification" aria-pressed={selectedLabelStyle!.alignment === "right"} onClick={() => updateLabelAlignment(selectedLabel.id, "right")}><AlignRight size={15} /></button>
                    <button className="style-reset" type="button" title="Reset justification override" aria-label="Reset justification override" disabled={selectedLabel.archetypeId ? !Object.hasOwn(selectedLabel.styleOverrides, "alignment") : false} onClick={() => resetLabelStyle(selectedLabel.id, "alignment")}><RotateCcw size={13} /></button>
                  </div>
                </div>
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedLabel.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete label</button>
              </div>
            ) : selectedImage ? (
              <div className="properties-form">
                <div className="property-row">
                  <label className="property-field"><span>X</span><input aria-label="Image position X" type="number" step="1" value={selectedImage.position.x} onChange={(event) => updateImagePosition(selectedImage.id, "x", event.currentTarget.value)} /></label>
                  <label className="property-field"><span>Y</span><input aria-label="Image position Y" type="number" step="1" value={selectedImage.position.y} onChange={(event) => updateImagePosition(selectedImage.id, "y", event.currentTarget.value)} /></label>
                </div>
                <label className="property-field"><span>Rotation</span><input aria-label="Image rotation" type="number" step="1" value={selectedImage.rotation} onChange={(event) => updateImageProperty(selectedImage.id, "rotation", event.currentTarget.value)} /></label>
                <div className="property-row">
                  <label className="property-field"><span>Width</span><input aria-label="Image width" type="number" min="1" step="1" value={selectedImage.width} onChange={(event) => updateImageProperty(selectedImage.id, "width", event.currentTarget.value)} /></label>
                  <label className="property-field"><span>Height</span><input aria-label="Image height" type="number" min="1" step="1" value={selectedImage.height} onChange={(event) => updateImageProperty(selectedImage.id, "height", event.currentTarget.value)} /></label>
                </div>
                <label className="property-field rotation-property"><span>Opacity <output>{Math.round(selectedImage.opacity * 100)}%</output></span><input aria-label="Image opacity" type="range" min="0" max="1" step="0.01" value={selectedImage.opacity} onChange={(event) => updateImageProperty(selectedImage.id, "opacity", event.currentTarget.value)} /></label>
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
                <div className="property-row">
                  <label className="property-field"><span>X</span><input aria-label="Path position X" type="number" step="1" value={selectedPath.position.x} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { position: { ...selectedPath.position, x: Number(event.currentTarget.value) } } })} /></label>
                  <label className="property-field"><span>Y</span><input aria-label="Path position Y" type="number" step="1" value={selectedPath.position.y} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { position: { ...selectedPath.position, y: Number(event.currentTarget.value) } } })} /></label>
                </div>
                <label className="property-field"><span>Type</span><select aria-label="Path kind" value={selectedPath.kind} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { kind: event.currentTarget.value as "road" | "river", stroke: event.currentTarget.value === "river" ? "#5f86a6" : document.styles.path.stroke, strokeWidth: event.currentTarget.value === "river" ? 8 : document.styles.path.strokeWidth } })}><option value="road">Road</option><option value="river">River</option></select></label>
                <label className="property-field"><span>Color</span><input aria-label="Path color" type="color" value={selectedPath.stroke} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { stroke: event.currentTarget.value } })} /></label>
                <label className="property-field"><span>Width</span><input aria-label="Path width" type="number" min="1" step="1" value={selectedPath.strokeWidth} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { strokeWidth: Math.max(1, Number(event.currentTarget.value)) } })} /></label>
                <label className="property-field rotation-property"><span>Smoothness <output>{Math.round((smoothnessDraft?.objectId === selectedPath.id ? smoothnessDraft.smoothness : selectedPath.smoothness) * 100)}%</output></span><input aria-label="Path smoothness" type="range" min="0" max="1" step="0.01" value={smoothnessDraft?.objectId === selectedPath.id ? smoothnessDraft.smoothness : selectedPath.smoothness} onChange={(event) => setSmoothnessDraft({ objectId: selectedPath.id, smoothness: Number(event.currentTarget.value) })} onPointerUp={commitSmoothnessDraft} onKeyUp={commitSmoothnessDraft} onBlur={commitSmoothnessDraft} /></label>
                <label className="property-field"><span>Rotation</span><input aria-label="Path rotation" type="number" step="1" value={selectedPath.rotation} onChange={(event) => execute({ type: "object.update", objectId: selectedPath.id, updates: { rotation: Number(event.currentTarget.value) } })} /></label>
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedPath.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete path</button>
              </div>
            ) : selectedArea ? (
              <div className="properties-form">
                <div className="property-row">
                  <label className="property-field"><span>X</span><input aria-label="Region position X" type="number" step="1" value={selectedArea.position.x} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { position: { ...selectedArea.position, x: Number(event.currentTarget.value) } } })} /></label>
                  <label className="property-field"><span>Y</span><input aria-label="Region position Y" type="number" step="1" value={selectedArea.position.y} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { position: { ...selectedArea.position, y: Number(event.currentTarget.value) } } })} /></label>
                </div>
                <label className="property-field"><span>Fill</span><input aria-label="Region fill" type="color" value={selectedArea.fill} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { fill: event.currentTarget.value } })} /></label>
                <label className="property-field"><span>Outline</span><input aria-label="Region outline" type="color" value={selectedArea.outline} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { outline: event.currentTarget.value } })} /></label>
                <label className="property-field rotation-property"><span>Smoothness <output>{Math.round((smoothnessDraft?.objectId === selectedArea.id ? smoothnessDraft.smoothness : selectedArea.smoothness) * 100)}%</output></span><input aria-label="Region smoothness" type="range" min="0" max="1" step="0.01" value={smoothnessDraft?.objectId === selectedArea.id ? smoothnessDraft.smoothness : selectedArea.smoothness} onChange={(event) => setSmoothnessDraft({ objectId: selectedArea.id, smoothness: Number(event.currentTarget.value) })} onPointerUp={commitSmoothnessDraft} onKeyUp={commitSmoothnessDraft} onBlur={commitSmoothnessDraft} /></label>
                <label className="property-field"><span>Rotation</span><input aria-label="Region rotation" type="number" step="1" value={selectedArea.rotation} onChange={(event) => execute({ type: "object.update", objectId: selectedArea.id, updates: { rotation: Number(event.currentTarget.value) } })} /></label>
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedArea.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete region</button>
              </div>
            ) : !selectedObject ? (
              <div className="empty-properties">
                <span className="empty-ring"><MousePointer2 size={16} /></span>
                <strong>Nothing selected</strong>
                <span>Select an object to inspect its properties.</span>
              </div>
            ) : null}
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
              <label className="property-field"><span>Background</span><input aria-label="Canvas background color" type="color" value={document.canvas.background} onChange={(event) => execute({ type: "canvas.update", background: event.currentTarget.value })} /></label>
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
                    <div className="image-list-details"><span className="image-list-name" title={name}>{name}</span><span>{formatAssetSize(assetStore.get(asset.id)?.size)} · {referenced ? "Referenced" : "Not referenced"}</span></div>
                    <button className="small-icon-button" type="button" title={referenced ? "Referenced images cannot be deleted" : `Delete ${name}`} aria-label={`Delete ${name}`} disabled={referenced} onClick={() => execute({ type: "asset.remove", assetId: asset.id })}><Trash2 size={15} /></button>
                  </li>;
                })}
              </ul>}
            </div>
            <div className="setting-item">
              <span className="setting-name">Scale</span>
              <span className="scale-value">{document.scale ? `1 unit = ${(document.scale.meters / document.scale.canvasDistance).toPrecision(3)} m` : "Not set"}</span>
              <label className="scale-input-field">
                <input
                  key={document.scale ? `${document.scale.canvasDistance}-${document.scale.meters}` : "unset"}
                  aria-label="Meters per canvas unit"
                  type="number"
                  min="0.000001"
                  step="any"
                  placeholder="Not set"
                  defaultValue={document.scale ? document.scale.meters / document.scale.canvasDistance : ""}
                  onBlur={(event) => updateScaleMetersPerCanvasUnit(event.currentTarget.value)}
                  onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                />
                <span>m / unit</span>
              </label>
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
              <label className="property-field"><span>Font</span><select value={document.styles.label.fontFamily ?? "DM Sans"} onChange={(event) => updateProjectLabelDefault("fontFamily", event.currentTarget.value)}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</select></label>
              <div className="property-row">
                <label className="property-field"><span>Size</span><input aria-label="Default label font size" type="number" min="1" step="any" value={document.styles.label.fontSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value > 0) updateProjectLabelDefault("fontSize", value); }} /></label>
                <label className="property-field"><span>Letter spacing</span><input aria-label="Default label letter spacing" type="number" step="0.5" value={document.styles.label.letterSpacing ?? 0} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateProjectLabelDefault("letterSpacing", value); }} /></label>
                <label className="property-field"><span>Color</span><input aria-label="Default label color" type="color" value={document.styles.label.color} onChange={(event) => updateProjectLabelDefault("color", event.currentTarget.value)} /></label>
              </div>
              <label className="property-field"><span>Justification</span><select value={document.styles.label.alignment} onChange={(event) => updateProjectLabelDefault("alignment", event.currentTarget.value as LabelAlignment)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select></label>
              <label className="lock-property"><input aria-label="Default label glow" type="checkbox" checked={document.styles.label.glowEnabled ?? false} onChange={(event) => updateProjectLabelDefault("glowEnabled", event.currentTarget.checked)} /><span>Glow</span></label>
              {(document.styles.label.glowEnabled ?? false) && <div className="property-row">
                <label className="property-field"><span>Glow color</span><input aria-label="Default label glow color" type="color" value={document.styles.label.glowColor ?? "#ffffff"} onChange={(event) => updateProjectLabelDefault("glowColor", event.currentTarget.value)} /></label>
                <label className="property-field"><span>Glow size</span><input aria-label="Default label glow size" type="number" min="0" step="1" value={document.styles.label.glowSize ?? 2} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateProjectLabelDefault("glowSize", value); }} /></label>
                <label className="property-field"><span>Glow strength <output>{Math.round((document.styles.label.glowStrength ?? 1) * 100)}%</output></span><input aria-label="Default label glow strength" type="range" min="0" max="500" step="1" value={Math.round((document.styles.label.glowStrength ?? 1) * 100)} onChange={(event) => updateProjectLabelDefault("glowStrength", Number(event.currentTarget.value) / 100)} /></label>
                <label className="property-field"><span>Glow blur</span><input aria-label="Default label glow blur" type="number" min="0" step="1" value={document.styles.label.glowBlur ?? 8} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateProjectLabelDefault("glowBlur", value); }} /></label>
              </div>}
              <label className="property-field"><span>Background</span><select value={document.styles.label.background?.type === "builtin" ? "builtin:paper" : document.styles.label.background?.type === "asset" ? document.styles.label.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateProjectLabelDefault("background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</select></label>
            </div>
            <div className="setting-item archetype-setting">
              {(document.labelArchetypes ?? []).filter((archetype) => archetype.id !== "default").map((archetype) => {
                const inheritedStyle = resolveLabelArchetypeStyle(document, archetype.id);
                const canReset = (property: keyof LabelStyle) => Object.hasOwn(archetype.style, property);
                return <div className="archetype-editor" key={archetype.id}>
                  <div className="setting-heading"><span className="setting-name">{archetype.name}</span><button className="small-icon-button" type="button" title={`Delete ${archetype.name} archetype`} aria-label={`Delete ${archetype.name} archetype`} onClick={() => execute({ type: "label-archetype.remove", archetypeId: archetype.id })}><Trash2 size={15} /></button></div>
                  <label className="property-field"><span>Name</span><input key={`${archetype.id}-${archetype.name}`} aria-label={`${archetype.name} archetype name`} defaultValue={archetype.name} onBlur={(event) => { const name = event.currentTarget.value.trim(); if (name && name !== archetype.name) execute({ type: "label-archetype.update", archetypeId: archetype.id, updates: { name } }); else event.currentTarget.value = archetype.name; }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                  <label className="property-field"><span>Parent</span><select aria-label={`${archetype.name} parent archetype`} value={archetype.parentId ?? ""} onChange={(event) => updateArchetypeParent(archetype.id, event.currentTarget.value)}><option value="">Project default</option>{(document.labelArchetypes ?? []).filter((candidate) => candidate.id !== archetype.id && canUseAsArchetypeParent(archetype.id, candidate.id)).map((candidate) => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}</select></label>
                  <label className="property-field"><span>Font</span><div className="property-control"><select aria-label={`${archetype.name} font`} value={inheritedStyle.fontFamily} onChange={(event) => updateArchetypeStyle(archetype.id, "fontFamily", event.currentTarget.value)}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</select><button className="style-reset" type="button" title="Reset archetype font" aria-label={`Reset ${archetype.name} font`} disabled={!canReset("fontFamily")} onClick={() => resetArchetypeStyle(archetype.id, "fontFamily")}><RotateCcw size={13} /></button></div></label>
                  <div className="property-row">
                    <label className="property-field"><span>Size</span><div className="property-control"><input aria-label={`${archetype.name} font size`} type="number" min="1" step="any" value={inheritedStyle.fontSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value > 0) updateArchetypeStyle(archetype.id, "fontSize", value); }} /><button className="style-reset" type="button" title="Reset archetype font size" aria-label={`Reset ${archetype.name} font size`} disabled={!canReset("fontSize")} onClick={() => resetArchetypeStyle(archetype.id, "fontSize")}><RotateCcw size={13} /></button></div></label>
                    <label className="property-field"><span>Letter spacing</span><div className="property-control"><input aria-label={`${archetype.name} letter spacing`} type="number" step="0.5" value={inheritedStyle.letterSpacing} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value)) updateArchetypeStyle(archetype.id, "letterSpacing", value); }} /><button className="style-reset" type="button" title="Reset archetype letter spacing" aria-label={`Reset ${archetype.name} letter spacing`} disabled={!canReset("letterSpacing")} onClick={() => resetArchetypeStyle(archetype.id, "letterSpacing")}><RotateCcw size={13} /></button></div></label>
                    <label className="property-field"><span>Color</span><div className="property-control"><input aria-label={`${archetype.name} color`} type="color" value={inheritedStyle.color} onChange={(event) => updateArchetypeStyle(archetype.id, "color", event.currentTarget.value)} /><button className="style-reset" type="button" title="Reset archetype color" aria-label={`Reset ${archetype.name} color`} disabled={!canReset("color")} onClick={() => resetArchetypeStyle(archetype.id, "color")}><RotateCcw size={13} /></button></div></label>
                  </div>
                  <label className="property-field"><span>Justification</span><div className="property-control"><select aria-label={`${archetype.name} justification`} value={inheritedStyle.alignment} onChange={(event) => updateArchetypeStyle(archetype.id, "alignment", event.currentTarget.value as LabelAlignment)}><option value="left">Left</option><option value="center">Center</option><option value="right">Right</option></select><button className="style-reset" type="button" title="Reset archetype justification" aria-label={`Reset ${archetype.name} justification`} disabled={!canReset("alignment")} onClick={() => resetArchetypeStyle(archetype.id, "alignment")}><RotateCcw size={13} /></button></div></label>
                  <label className="lock-property"><input aria-label={`${archetype.name} glow`} type="checkbox" checked={inheritedStyle.glowEnabled} onChange={(event) => updateArchetypeStyle(archetype.id, "glowEnabled", event.currentTarget.checked)} /><span>Glow</span><button className="style-reset" type="button" title="Reset archetype glow" aria-label={`Reset ${archetype.name} glow`} disabled={!canReset("glowEnabled")} onClick={() => resetArchetypeStyle(archetype.id, "glowEnabled")}><RotateCcw size={13} /></button></label>
                  {inheritedStyle.glowEnabled && <div className="property-row">
                    <label className="property-field"><span>Glow color</span><div className="property-control"><input aria-label={`${archetype.name} glow color`} type="color" value={inheritedStyle.glowColor} onChange={(event) => updateArchetypeStyle(archetype.id, "glowColor", event.currentTarget.value)} /><button className="style-reset" type="button" title="Reset archetype glow color" aria-label={`Reset ${archetype.name} glow color`} disabled={!canReset("glowColor")} onClick={() => resetArchetypeStyle(archetype.id, "glowColor")}><RotateCcw size={13} /></button></div></label>
                    <label className="property-field"><span>Glow size</span><div className="property-control"><input aria-label={`${archetype.name} glow size`} type="number" min="0" step="1" value={inheritedStyle.glowSize} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateArchetypeStyle(archetype.id, "glowSize", value); }} /><button className="style-reset" type="button" title="Reset archetype glow size" aria-label={`Reset ${archetype.name} glow size`} disabled={!canReset("glowSize")} onClick={() => resetArchetypeStyle(archetype.id, "glowSize")}><RotateCcw size={13} /></button></div></label>
                    <label className="property-field"><span>Glow strength <output>{Math.round(inheritedStyle.glowStrength * 100)}%</output></span><div className="property-control"><input aria-label={`${archetype.name} glow strength`} type="range" min="0" max="500" step="1" value={Math.round(inheritedStyle.glowStrength * 100)} onChange={(event) => updateArchetypeStyle(archetype.id, "glowStrength", Number(event.currentTarget.value) / 100)} /><button className="style-reset" type="button" title="Reset archetype glow strength" aria-label={`Reset ${archetype.name} glow strength`} disabled={!canReset("glowStrength")} onClick={() => resetArchetypeStyle(archetype.id, "glowStrength")}><RotateCcw size={13} /></button></div></label>
                    <label className="property-field"><span>Glow blur</span><div className="property-control"><input aria-label={`${archetype.name} glow blur`} type="number" min="0" step="1" value={inheritedStyle.glowBlur} onChange={(event) => { const value = Number(event.currentTarget.value); if (Number.isFinite(value) && value >= 0) updateArchetypeStyle(archetype.id, "glowBlur", value); }} /><button className="style-reset" type="button" title="Reset archetype glow blur" aria-label={`Reset ${archetype.name} glow blur`} disabled={!canReset("glowBlur")} onClick={() => resetArchetypeStyle(archetype.id, "glowBlur")}><RotateCcw size={13} /></button></div></label>
                  </div>}
                  <label className="property-field"><span>Background</span><div className="property-control"><select aria-label={`${archetype.name} background`} value={inheritedStyle.background?.type === "builtin" ? "builtin:paper" : inheritedStyle.background?.type === "asset" ? inheritedStyle.background.assetId : "none"} onChange={(event) => { const value = event.currentTarget.value; updateArchetypeStyle(archetype.id, "background", value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value }); }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</select><button className="style-reset" type="button" title="Reset archetype background" aria-label={`Reset ${archetype.name} background`} disabled={!canReset("background")} onClick={() => resetArchetypeStyle(archetype.id, "background")}><RotateCcw size={13} /></button></div></label>
                </div>;
              })}
            </div>
          </section>
        </aside>}
      </div>
    </main>
  );
}