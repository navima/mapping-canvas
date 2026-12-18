import { useEffect, useReducer, useRef, useState } from "react";
import { AlignCenter, AlignLeft, AlignRight, Compass, GripVertical, Hand, Image as ImageIcon, Layers3, MousePointer2, Plus, Redo2, Route, Ruler, Settings2, Shapes, Trash2, Type, Undo2 } from "lucide-react";
import CanvasViewport from "../canvas/CanvasViewport";
import type { CameraTransform } from "../canvas/camera";
import { getPositionPreservingLabelAnchor } from "../canvas/labelLayout";
import type { EditorCommand } from "../editor/commands/applyCommand";
import type { CanvasObject, LabelAlignment, Point } from "../editor/model/document";
import { createProject } from "../editor/model/createProject";
import { createEditorState, editorReducer } from "../editor/history/history";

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
  const [selectedObjectId, setSelectedObjectId] = useState<string | null>(null);
  const [activeTool, setActiveTool] = useState<Tool>("select");
  const [camera, setCamera] = useState<CameraTransform>({ x: 0, y: 0, scale: 1 });
  const [textDraft, setTextDraft] = useState<{ objectId: string; text: string } | null>(null);
  const [rotationDraft, setRotationDraft] = useState<{ objectId: string; rotation: number } | null>(null);
  const [pendingTextFocusId, setPendingTextFocusId] = useState<string | null>(null);
  const labelTextInputRef = useRef<HTMLInputElement>(null);
  const selectedObject = document.objects.find((object) => object.id === selectedObjectId);
  const selectedLabel = selectedObject?.type === "label" ? selectedObject : null;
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
    if (!pendingTextFocusId || selectedLabel?.id !== pendingTextFocusId) return;
    labelTextInputRef.current?.focus();
    labelTextInputRef.current?.select();
    setPendingTextFocusId(null);
  }, [pendingTextFocusId, selectedLabel?.id]);

  function execute(command: EditorCommand) {
    dispatch({ type: "execute", command });
  }

  function createLabel(position: Point) {
    const layer = document.layers[document.layers.length - 1];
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
          <span className="save-state">Saved locally</span>
        </div>
        <button className="top-action" type="button" title="Project settings" aria-label="Project settings" disabled>
          <Settings2 size={17} />
        </button>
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
            activeTool={activeTool}
            selectedObjectId={selectedObjectId}
            draftText={textDraft}
            draftRotation={rotationDraft}
            onSelect={setSelectedObjectId}
            onFocusLabel={setPendingTextFocusId}
            onCreateLabel={createLabel}
            onMoveObject={(objectId, position) => execute({ type: "object.update", objectId, updates: { position } })}
            onCameraChange={setCamera}
          />
          <footer className="statusbar">
            <span><span className="status-led" />Ready</span>
            <span>{document.objects.length} {document.objects.length === 1 ? "object" : "objects"} <span className="status-separator">|</span> {document.layers.length} {document.layers.length === 1 ? "layer" : "layers"}</span>
            <span className="coordinates">X 0 <span className="status-separator">|</span> Y 0</span>
          </footer>
        </section>

        <aside className="inspector" aria-label="Project panels">
          <section className="panel-section layers-section">
            <div className="panel-heading">
              <div className="panel-title"><Layers3 size={15} /><h2>Layers</h2><span className="count-badge">{document.layers.length}</span></div>
              <button className="small-icon-button" type="button" title="Add layer" aria-label="Add layer" disabled><Plus size={16} /></button>
            </div>
            {document.layers.map((layer) => (
              <button className="layer-row" type="button" aria-pressed="true" key={layer.id}>
                <span className="layer-grip" aria-hidden="true"><GripVertical size={13} /></span><span className="layer-swatch" /><span className="layer-name">{layer.name}</span><span className={`layer-visible ${layer.visible ? "" : "is-hidden"}`} />
              </button>
            ))}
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
            {selectedLabel ? (
              <div className="properties-form">
                <label className="property-field"><span>Text</span><input ref={labelTextInputRef} aria-label="Label text" type="text" value={textDraft?.objectId === selectedLabel.id ? textDraft.text : selectedLabel.text} onChange={(event) => setTextDraft({ objectId: selectedLabel.id, text: event.currentTarget.value })} onBlur={commitTextDraft} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                <div className="property-field">
                  <span>Justification</span>
                  <div className="justification-control" role="group" aria-label="Text justification">
                    <button className={selectedLabel.alignment === "left" ? "is-active" : ""} type="button" title="Left justification" aria-label="Left justification" aria-pressed={selectedLabel.alignment === "left"} onClick={() => updateLabelAlignment(selectedLabel.id, "left")}><AlignLeft size={15} /></button>
                    <button className={selectedLabel.alignment === "center" ? "is-active" : ""} type="button" title="Center justification" aria-label="Center justification" aria-pressed={selectedLabel.alignment === "center"} onClick={() => updateLabelAlignment(selectedLabel.id, "center")}><AlignCenter size={15} /></button>
                    <button className={selectedLabel.alignment === "right" ? "is-active" : ""} type="button" title="Right justification" aria-label="Right justification" aria-pressed={selectedLabel.alignment === "right"} onClick={() => updateLabelAlignment(selectedLabel.id, "right")}><AlignRight size={15} /></button>
                  </div>
                </div>
                <div className="property-row">
                  <label className="property-field"><span>X</span><input key={`${selectedLabel.id}-x-${selectedLabel.position.x}`} aria-label="Position X" type="number" step="1" defaultValue={selectedLabel.position.x} onBlur={(event) => updateLabelPosition(selectedLabel.id, "x", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                  <label className="property-field"><span>Y</span><input key={`${selectedLabel.id}-y-${selectedLabel.position.y}`} aria-label="Position Y" type="number" step="1" defaultValue={selectedLabel.position.y} onBlur={(event) => updateLabelPosition(selectedLabel.id, "y", event.currentTarget.value)} onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()} /></label>
                </div>
                <label className="property-field rotation-property"><span>Rotation <output>{rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation}°</output></span><input aria-label="Rotation" type="range" min="-180" max="180" step="1" value={rotationDraft?.objectId === selectedLabel.id ? rotationDraft.rotation : selectedLabel.rotation} onChange={(event) => setRotationDraft({ objectId: selectedLabel.id, rotation: Number(event.currentTarget.value) })} onPointerUp={commitRotationDraft} onKeyUp={commitRotationDraft} onBlur={commitRotationDraft} /></label>
                <button className="delete-object" type="button" aria-label="Delete selected object" onClick={() => { execute({ type: "object.remove", objectId: selectedLabel.id }); setSelectedObjectId(null); }}><Trash2 size={14} />Delete label</button>
              </div>
            ) : (
              <div className="empty-properties">
                <span className="empty-ring"><MousePointer2 size={16} /></span>
                <strong>Nothing selected</strong>
                <span>Select an object to inspect its properties.</span>
              </div>
            )}
          </section>
          <section className="project-settings" aria-labelledby="project-settings-heading">
            <div className="panel-heading">
              <div className="panel-title"><Settings2 size={15} /><h2 id="project-settings-heading">Project Settings</h2></div>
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
        </aside>
      </div>
    </main>
  );
}