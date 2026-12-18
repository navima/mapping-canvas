import { parseProjectDocument, type CanvasObject, type ImageObject, type LabelAlignment, type LabelBackground, type LabelFont, type Point, type ProjectAsset, type ProjectDocument, type ProjectFont, type ScaleCalibration } from "../model/document";

export type CanvasObjectUpdates = {
  position?: Point;
  rotation?: number;
  zOrder?: number;
  locked?: boolean;
  text?: string;
  fontSize?: number;
  fontFamily?: LabelFont;
  color?: string;
  alignment?: LabelAlignment;
  background?: LabelBackground | null;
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
  | { type: "image.add"; object: ImageObject; asset: ProjectAsset }
  | { type: "image.replace"; objectId: string; asset: ProjectAsset }
  | { type: "label-background.add"; objectId: string; asset: ProjectAsset }
  | { type: "object.remove"; objectId: string }
  | { type: "object.update"; objectId: string; updates: CanvasObjectUpdates }
  | { type: "font.add"; font: ProjectFont }
  | { type: "scale.set"; scale: ScaleCalibration | null };

export function applyCommand(document: ProjectDocument, command: EditorCommand): ProjectDocument {
  if (command.type === "label-background.add") {
    const object = document.objects.find((item) => item.id === command.objectId);
    if (!object || object.type !== "label") throw new Error(`Unknown label: ${command.objectId}`);
    if (document.assets.some((asset) => asset.id === command.asset.id)) throw new Error(`Asset already exists: ${command.asset.id}`);
    return parseProjectDocument({
      ...document,
      assets: [...document.assets, command.asset],
      objects: document.objects.map((item) => item.id === object.id ? { ...object, background: { type: "asset", assetId: command.asset.id } } : item),
    });
  }
  if (command.type === "font.add") {
    return parseProjectDocument({ ...document, fonts: [...(document.fonts ?? []), command.font] });
  }

  if (command.type === "object.add") {
    if (document.objects.some((object) => object.id === command.object.id)) {
      throw new Error(`Object already exists: ${command.object.id}`);
    }
    return parseProjectDocument({ ...document, objects: [...document.objects, command.object] });
  }

  if (command.type === "image.add") {
    if (document.objects.some((object) => object.id === command.object.id)) {
      throw new Error(`Object already exists: ${command.object.id}`);
    }
    if (document.assets.some((asset) => asset.id === command.asset.id)) {
      throw new Error(`Asset already exists: ${command.asset.id}`);
    }
    return parseProjectDocument({
      ...document,
      assets: [...document.assets, command.asset],
      objects: [...document.objects, command.object],
    });
  }

  if (command.type === "image.replace") {
    const object = document.objects.find((item) => item.id === command.objectId);
    if (!object || object.type !== "image") throw new Error(`Unknown image: ${command.objectId}`);
    if (document.assets.some((asset) => asset.id === command.asset.id)) {
      throw new Error(`Asset already exists: ${command.asset.id}`);
    }
    return parseProjectDocument({
      ...document,
      assets: [...document.assets, command.asset],
      objects: document.objects.map((item) => item.id === object.id ? { ...object, assetId: command.asset.id } : item),
    });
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