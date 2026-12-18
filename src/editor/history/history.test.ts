import { describe, expect, it } from "vitest";
import { createProject } from "../model/createProject";
import { createEditorState, editorReducer } from "./history";

describe("editor history", () => {
  it("undoes and redoes scale calibration", () => {
    const initial = createEditorState(createProject());
    const calibrated = editorReducer(initial, {
      type: "execute",
      command: { type: "scale.set", scale: { canvasDistance: 200, meters: 500 } },
    });

    expect(calibrated.document.scale).toEqual({ canvasDistance: 200, meters: 500 });
    const undone = editorReducer(calibrated, { type: "undo" });
    expect(undone.document.scale).toBeNull();
    expect(editorReducer(undone, { type: "redo" }).document.scale).toEqual({ canvasDistance: 200, meters: 500 });
  });

  it("undoes and redoes a completed object update", () => {
    const initial = createProject();
    const label = {
      id: "label-1",
      type: "label" as const,
      layerId: initial.layers[0].id,
      position: { x: 12, y: 24 },
      rotation: 0,
      zOrder: 0,
      styleOverrides: {},
      text: "Town",
      fontSize: initial.styles.label.fontSize,
      color: initial.styles.label.color,
      alignment: initial.styles.label.alignment,
    };
    const withLabel = editorReducer(createEditorState(initial), { type: "execute", command: { type: "object.add", object: label } });
    const moved = editorReducer(withLabel, {
      type: "execute",
      command: { type: "object.update", objectId: label.id, updates: { position: { x: 40, y: 50 } } },
    });

    const undone = editorReducer(moved, { type: "undo" });
    expect(undone.document.objects[0].position).toEqual({ x: 12, y: 24 });
    expect(editorReducer(undone, { type: "redo" }).document.objects[0].position).toEqual({ x: 40, y: 50 });
  });

  it("clears redo history after a new command", () => {
    const initial = createProject();
    const state = createEditorState(initial);
    const undone = editorReducer(state, { type: "undo" });

    expect(editorReducer(undone, { type: "redo" })).toBe(undone);
  });
});