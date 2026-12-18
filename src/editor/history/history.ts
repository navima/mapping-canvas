import { applyCommand, type EditorCommand } from "../commands/applyCommand";
import type { ProjectDocument } from "../model/document";

const historyLimit = 100;

export type EditorState = {
  document: ProjectDocument;
  past: ProjectDocument[];
  future: ProjectDocument[];
};

export type EditorAction =
  | { type: "execute"; command: EditorCommand }
  | { type: "undo" }
  | { type: "redo" }
  | { type: "reset"; document: ProjectDocument };

export function createEditorState(document: ProjectDocument): EditorState {
  return { document, past: [], future: [] };
}

export function editorReducer(state: EditorState, action: EditorAction): EditorState {
  if (action.type === "reset") return createEditorState(action.document);

  if (action.type === "undo") {
    if (state.past.length === 0) return state;
    const document = state.past[state.past.length - 1];
    return {
      document,
      past: state.past.slice(0, -1),
      future: [state.document, ...state.future],
    };
  }

  if (action.type === "redo") {
    if (state.future.length === 0) return state;
    const [document, ...future] = state.future;
    return {
      document,
      past: [...state.past, state.document].slice(-historyLimit),
      future,
    };
  }

  const document = applyCommand(state.document, action.command);
  if (document === state.document) return state;
  return {
    document,
    past: [...state.past, state.document].slice(-historyLimit),
    future: [],
  };
}