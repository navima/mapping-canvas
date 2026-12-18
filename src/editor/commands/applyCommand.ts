import { parseProjectDocument, type CanvasObject, type LabelAlignment, type Point, type ProjectDocument, type ScaleCalibration } from "../model/document";

export type CanvasObjectUpdates = {
  position?: Point;
  rotation?: number;
  zOrder?: number;
  text?: string;
  fontSize?: number;
  color?: string;
  alignment?: LabelAlignment;
  opacity?: number;
  width?: number;
  height?: number;
  points?: Point[];
  fill?: string;
  outline?: string;
  stroke?: string;
  strokeWidth?: number;
  styleOverrides?: Record<string, unknown>;
};

export type EditorCommand =
  | { type: "object.add"; object: CanvasObject }
  | { type: "object.remove"; objectId: string }
  | { type: "object.update"; objectId: string; updates: CanvasObjectUpdates }
  | { type: "scale.set"; scale: ScaleCalibration | null };

export function applyCommand(document: ProjectDocument, command: EditorCommand): ProjectDocument {
  if (command.type === "object.add") {
    if (document.objects.some((object) => object.id === command.object.id)) {
      throw new Error(`Object already exists: ${command.object.id}`);
    }
    return parseProjectDocument({ ...document, objects: [...document.objects, command.object] });
  }

  if (command.type === "object.update") {
    const objectIndex = document.objects.findIndex((object) => object.id === command.objectId);
    if (objectIndex === -1) throw new Error(`Unknown object: ${command.objectId}`);

    const objects = document.objects.map((object, index) =>
      index === objectIndex ? { ...object, ...command.updates } as CanvasObject : object,
    );
    return parseProjectDocument({ ...document, objects });
  }

  if (command.type === "scale.set") {
    return parseProjectDocument({ ...document, scale: command.scale });
  }

  if (!document.objects.some((object) => object.id === command.objectId)) {
    throw new Error(`Unknown object: ${command.objectId}`);
  }

  return parseProjectDocument({
    ...document,
    objects: document.objects.filter((object) => object.id !== command.objectId),
  });
}