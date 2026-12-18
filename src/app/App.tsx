import { useEffect, useReducer, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, ArrowDown, ArrowUp, Compass, Eye, EyeOff, FolderOpen, Hand, Image as ImageIcon, ImagePlus, Layers3, MousePointer2, Plus, Redo2, Route, Ruler, Save, Settings2, Shapes, Trash2, Type, Undo2, X } from "lucide-react";
import CanvasViewport from "../canvas/CanvasViewport";
import type { CameraTransform } from "../canvas/camera";
import { getPositionPreservingLabelAnchor } from "../canvas/labelLayout";
import { AssetStore } from "../assets/assetStore";
import { importImageFile, isSupportedImageFile } from "../assets/importImage";
import type { EditorCommand } from "../editor/commands/applyCommand";
import { builtInLabelFonts, type CanvasObject, type ImageObject, type LabelAlignment, type LabelFont, type Point } from "../editor/model/document";
import { createProject } from "../editor/model/createProject";
import { createEditorState, editorReducer } from "../editor/history/history";
import { readProjectArchive, writeProjectArchive } from "../project-file/archive";

type Tool = "select" | "label" | "pan" | "measure";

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
  const [camera, setCamera] = useState<CameraTransform>({ x: 0, y: 0, scale: 1 });
  const [assetStore] = useState(() => new AssetStore());
  const [imageImportStatus, setImageImportStatus] = useState<string | null>(null);
  const [pendingImageOperations, setPendingImageOperations] = useState(0);
  const [fontImportStatus, setFontImportStatus] = useState<string | null>(null);
  const [isImportingFont, setIsImportingFont] = useState(false);
  const [isLoadingProject, setIsLoadingProject] = useState(false);
  const [textDraft, setTextDraft] = useState<{ objectId: string; text: string } | null>(null);
  const [rotationDraft, setRotationDraft] = useState<{ objectId: string; rotation: number } | null>(null);
  const [pendingTextFocusId, setPendingTextFocusId] = useState<string | null>(null);
  const labelTextInputRef = useRef<HTMLTextAreaElement>(null);
  const replacementInputRef = useRef<HTMLInputElement>(null);
  const backgroundInputRef = useRef<HTMLInputElement>(null);
  const projectInputRef = useRef<HTMLInputElement>(null);
  const fontImportingRef = useRef(false);
  const fontSelectionRef = useRef(0);
  const documentRef = useRef(document);
  const selectedObject = document.objects.find((object) => object.id === selectedObjectId);
  const selectedLabel = selectedObject?.type === "label" ? selectedObject : null;
  const selectedImage = selectedObject?.type === "image" ? selectedObject : null;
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
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete") return;
      const target = event.target;
      if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || (target instanceof HTMLElement && target.isContentEditable)) return;
      if (!selectedObjectId) return;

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

  function createLabel(position: Point) {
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
      text: "New label",
      fontSize: document.styles.label.fontSize,
      color: document.styles.label.color,
      alignment: document.styles.label.alignment,
    };
    execute({ type: "object.add", object: label });
    setSelectedObjectId(label.id);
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

  async function loadProject(file: File) {
    if (isLoadingProject || pendingImageOperations > 0 || isImportingFont) return;
    setIsLoadingProject(true);
    const restoredAssets = new AssetStore();
    try {
      const loadedDocument = await readProjectArchive(file, restoredAssets);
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
      execute({
        type: "object.update",
        objectId: selectedLabel.id,
        updates: {
          text: textDraft.text,
          position: getPositionPreservingLabelAnchor(selectedLabel, textDraft.text),
        },
      });
    }
    setTextDraft(null);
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

  function updateLabelAlignment(labelId: string, alignment: LabelAlignment) {
    execute({ type: "object.update", objectId: labelId, updates: { alignment } });
  }

  function updateLabelFontSize(labelId: string, rawValue: string): boolean {
    const value = Number(rawValue);
    const label = document.objects.find((object) => object.id === labelId);
    if (!rawValue.trim() || !Number.isFinite(value) || value <= 0 || label?.type !== "label") return false;
    if (value !== label.fontSize) {
      execute({ type: "object.update", objectId: labelId, updates: { fontSize: value, position: getPositionPreservingLabelAnchor(label, label.text, undefined, value) } });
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
      execute({ type: "object.update", objectId: labelId, updates: { fontFamily } });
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
          <span>{document.name}</span>
          <span className="save-state">.maproj</span>
        </div>
        <div className="top-actions">
          <button className="top-action" type="button" title="Open project" aria-label="Open project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => projectInputRef.current?.click()}>
            <FolderOpen size={16} />
          </button>
          <button className="top-action" type="button" title="Save project" aria-label="Save project" disabled={isLoadingProject || pendingImageOperations > 0 || isImportingFont} onClick={() => void saveProject()}>
            <Save size={16} />
          </button>
          <button className="top-action" type="button" title="Project settings" aria-label="Project settings" aria-expanded={isProjectSettingsOpen} aria-controls={isProjectSettingsOpen ? "project-settings" : undefined} onClick={() => setIsProjectSettingsOpen((isOpen) => !isOpen)}>
            <Settings2 size={17} />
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
            <button className={`tool-button ${activeTool === "pan" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("pan")} title="Pan" aria-label="Pan" aria-pressed={activeTool === "pan"}>
              <Hand size={18} />
            </button>
            <button className={`tool-button ${activeTool === "measure" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("measure")} title="Measure" aria-label="Measure" aria-pressed={activeTool === "measure"}>
              <Ruler size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <div className="rail-bottom"><span className="keyboard-hint">M</span></div>
        </aside>

        <section className="canvas-column" aria-label="Editor">
          <div className="canvas-toolbar">
            <div className="tool-label">
              <span className="tool-indicator" />
              <span>{activeTool === "select" ? "Select" : activeTool === "label" ? "Add label" : activeTool === "pan" ? "Pan" : "Measure"}</span>
            </div>
            <div className="canvas-actions">
              <button className="canvas-action" type="button" title="Undo" aria-label="Undo" onClick={() => dispatch({ type: "undo" })} disabled={state.past.length === 0}><Undo2 size={15} /></button>
              <button className="canvas-action" type="button" title="Redo" aria-label="Redo" onClick={() => dispatch({ type: "redo" })} disabled={state.future.length === 0}><Redo2 size={15} /></button>
              <span className="meta-divider" />
              <span aria-label="Zoom level">{Math.round(camera.scale * 100)}%</span><span className="meta-divider" /><span>{document.name}</span>
            </div>
          </div>
          <CanvasViewport
            document={document}
            camera={camera}
            assetStore={assetStore}
            activeTool={activeTool}
            selectedObjectId={selectedObjectId}
            draftText={textDraft}
            draftRotation={rotationDraft}
            onSelect={setSelectedObjectId}
            onFocusLabel={setPendingTextFocusId}
            onCreateLabel={createLabel}
            onMoveObject={(objectId, position) => execute({ type: "object.update", objectId, updates: { position } })}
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
            <span>{document.objects.length} {document.objects.length === 1 ? "object" : "objects"} <span className="status-separator">|</span> {document.layers.length} {document.layers.length === 1 ? "layer" : "layers"}</span>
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
                              setSelectedObjectId(object.id);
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
                <div className="property-row">
                  <label className="property-field"><span>X</span><input key={`${selectedLabel.id}-x-${selectedLabel.position.x}`} aria-label="Position X" type="number" step="1" defaultValue={selectedLabel.position.x} onBlur={(event) => updateLabelPosition(selectedLabel.id, "x", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                  <label className="property-field"><span>Y</span><input key={`${selectedLabel.id}-y-${selectedLabel.position.y}`} aria-label="Position Y" type="number" step="1" defaultValue={selectedLabel.position.y} onBlur={(event) => updateLabelPosition(selectedLabel.id, "y", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                </div>
                <label className="property-field rotation-property"><span>Rotation <output>{rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation}°</output></span><input aria-label="Rotation" type="range" min="-180" max="180" step="1" value={rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation} onChange={(event) => setRotationDraft({ objectId: selectedLabel.id, rotation: Number(event.currentTarget.value) })} onPointerUp={commitRotationDraft} onKeyUp={commitRotationDraft} onBlur={commitRotationDraft} /></label>
                <label className="property-field"><span>Text</span><textarea ref={labelTextInputRef} aria-label="Label text" rows={3} value={textDraft?.objectId === selectedLabel.id ? textDraft.text : selectedLabel.text} onChange={(event) => setTextDraft({ objectId: selectedLabel.id, text: event.currentTarget.value })} onBlur={commitTextDraft} /></label>
                <label className="property-field"><span>Font</span><select value={selectedLabel.fontFamily ?? "DM Sans"} onChange={(event) => { void updateLabelFont(selectedLabel.id, event.currentTarget.value); }}>{builtInLabelFonts.map((font) => <option key={font} value={font}>{font}</option>)}{document.fonts?.map((font) => <option key={font.id} value={font.id}>{font.name}</option>)}</select></label>
                <label className="property-field"><span>Font size</span><input key={`${selectedLabel.id}-size-${selectedLabel.fontSize}`} type="number" min="0" step="any" defaultValue={selectedLabel.fontSize} onBlur={(event) => { if (!updateLabelFontSize(selectedLabel.id, event.currentTarget.value)) event.currentTarget.value = String(selectedLabel.fontSize); }} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                <label className="property-field"><span>Background</span><select aria-label="Label background" value={selectedLabel.background?.type === "builtin" ? "builtin:paper" : selectedLabel.background?.type === "asset" ? selectedLabel.background.assetId : "none"} onChange={(event) => {
                  const value = event.currentTarget.value;
                  execute({ type: "object.update", objectId: selectedLabel.id, updates: { background: value === "none" ? null : value === "builtin:paper" ? { type: "builtin", name: "paper" } : { type: "asset", assetId: value } } });
                }}><option value="none">None</option><option value="builtin:paper">Papyrus scroll</option>{document.assets.filter((asset) => asset.labelBackgroundName).map((asset) => <option key={asset.id} value={asset.id}>{asset.labelBackgroundName}</option>)}</select></label>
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
                    <button className={selectedLabel.alignment === "left" ? "is-active" : ""} type="button" title="Left justification" aria-label="Left justification" aria-pressed={selectedLabel.alignment === "left"} onClick={() => updateLabelAlignment(selectedLabel.id, "left")}><AlignLeft size={15} /></button>
                    <button className={selectedLabel.alignment === "center" ? "is-active" : ""} type="button" title="Center justification" aria-label="Center justification" aria-pressed={selectedLabel.alignment === "center"} onClick={() => updateLabelAlignment(selectedLabel.id, "center")}><AlignCenter size={15} /></button>
                    <button className={selectedLabel.alignment === "right" ? "is-active" : ""} type="button" title="Right justification" aria-label="Right justification" aria-pressed={selectedLabel.alignment === "right"} onClick={() => updateLabelAlignment(selectedLabel.id, "right")}><AlignRight size={15} /></button>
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
          {(document.fonts?.length ?? 0) > 0 && <ul className="font-list">{document.fonts?.map((font) => <li key={font.id}>{font.name}</li>)}</ul>}
          {fontImportStatus && <span className="font-status" role="status">{fontImportStatus}</span>}
          {isProjectSettingsOpen && <section className="project-settings" id="project-settings" aria-labelledby="project-settings-heading">
            <div className="panel-heading">
              <div className="panel-title"><Settings2 size={15} /><h2 id="project-settings-heading">Project Settings</h2></div>
              <button className="small-icon-button" type="button" title="Close project settings" aria-label="Close project settings" onClick={() => setIsProjectSettingsOpen(false)}><X size={15} /></button>
            </div>
            <div className="setting-item font-setting">
              <span className="setting-name">Fonts</span>
              <label className="font-import">{isImportingFont ? "Loading font..." : "Add font"}<input type="file" accept=".woff,.woff2,.ttf,.otf" aria-label="Add project font" disabled={isImportingFont} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void importFont(file); }} /></label>
              {(document.fonts?.length ?? 0) > 0 && <ul className="font-list">{document.fonts?.map((font) => <li key={font.id}>{font.name}</li>)}</ul>}
              {fontImportStatus && <span className="font-status" role="status">{fontImportStatus}</span>}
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
          </section>}
        </aside>
      </div>
    </main>
  );
}