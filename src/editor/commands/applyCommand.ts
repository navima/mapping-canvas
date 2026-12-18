import { parseProjectDocument, type CanvasObject, type ProjectDocument } from "../model/document";

export type EditorCommand =
  | { type: "object.add"; object: CanvasObject }
  | { type: "object.remove"; objectId: string };

export function applyCommand(document: ProjectDocument, command: EditorCommand): ProjectDocument {
  if (command.type === "object.add") {
    if (document.objects.some((object) => object.id === command.object.id)) {
      throw new Error(`Object already exists: ${command.object.id}`);
    }
    return parseProjectDocument({ ...document, objects: [...document.objects, command.object] });
  }

  return parseProjectDocument({
    ...document,
    objects: document.objects.filter((object) => object.id !== command.objectId),
  });
}