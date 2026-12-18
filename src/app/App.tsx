import { useState } from "react";
import { Compass, GripVertical, Hand, Layers3, MousePointer2, Plus, Ruler, Settings2 } from "lucide-react";
import CanvasViewport from "../canvas/CanvasViewport";
import { createProject } from "../editor/model/createProject";

type Tool = "select" | "pan" | "measure";

export default function App() {
  const [project] = useState(() => createProject());
  const [activeTool, setActiveTool] = useState<Tool>("select");

  return (
    <main className="workspace">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Mapping Canvas home">
          <span className="brand-icon"><Compass size={18} strokeWidth={1.8} /></span>
          <span>Mapping <strong>Canvas</strong></span>
        </a>
        <div className="project-title">
          <span className="project-dot" />
          <span>{project.name}</span>
          <span className="save-state">Saved locally</span>
        </div>
        <button className="top-action" type="button" title="Project settings" aria-label="Project settings">
          <Settings2 size={17} />
        </button>
      </header>

      <div className="work-area" id="workspace">
        <aside className="tool-rail" aria-label="Canvas tools">
          <div className="tool-group">
            <button className={`tool-button ${activeTool === "select" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("select")} title="Select" aria-label="Select" aria-pressed={activeTool === "select"}>
              <MousePointer2 size={18} />
            </button>
            <button className={`tool-button ${activeTool === "pan" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("pan")} title="Pan" aria-label="Pan" aria-pressed={activeTool === "pan"}>
              <Hand size={18} />
            </button>
            <button className={`tool-button ${activeTool === "measure" ? "is-active" : ""}`} type="button" onClick={() => setActiveTool("measure")} title="Measure" aria-label="Measure" aria-pressed={activeTool === "measure"}>
              <Ruler size={18} />
            </button>
          </div>
          <span className="rail-rule" />
          <button className="tool-button add-tool" type="button" title="Add object" aria-label="Add object">
            <Plus size={19} />
          </button>
          <div className="rail-bottom"><span className="keyboard-hint">M</span></div>
        </aside>

        <section className="canvas-column" aria-label="Editor">
          <div className="canvas-toolbar">
            <div className="tool-label"><span className="tool-indicator" />{activeTool === "select" ? "Select" : activeTool === "pan" ? "Pan" : "Measure"}</div>
            <div className="canvas-meta"><span>100%</span><span className="meta-divider" /><span>Untitled map</span></div>
          </div>
          <CanvasViewport />
          <footer className="statusbar">
            <span><span className="status-led" />Ready</span>
            <span>0 objects <span className="status-separator">|</span> 1 layer</span>
            <span className="coordinates">X 0 <span className="status-separator">|</span> Y 0</span>
          </footer>
        </section>

        <aside className="inspector" aria-label="Project panels">
          <section className="panel-section layers-section">
            <div className="panel-heading">
              <div className="panel-title"><Layers3 size={15} /><h2>Layers</h2><span className="count-badge">1</span></div>
              <button className="small-icon-button" type="button" title="Add layer" aria-label="Add layer"><Plus size={16} /></button>
            </div>
            <button className="layer-row" type="button" aria-pressed="true">
              <span className="layer-grip" aria-hidden="true"><GripVertical size={13} /></span><span className="layer-swatch" /><span className="layer-name">Layer 1</span><span className="layer-visible" />
            </button>
          </section>
          <section className="panel-section properties-section">
            <div className="panel-heading"><div className="panel-title"><Settings2 size={15} /><h2>Properties</h2></div></div>
            <div className="empty-properties">
              <span className="empty-ring"><MousePointer2 size={16} /></span>
              <strong>Nothing selected</strong>
              <span>Select an object to inspect its properties.</span>
            </div>
          </section>
          <div className="inspector-footer"><span className="scale-label">PROJECT SCALE</span><span className="scale-value">Not calibrated</span><button type="button" className="calibrate-button">Calibrate</button></div>
        </aside>
      </div>
    </main>
  );
}