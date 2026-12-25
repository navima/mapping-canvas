import { isAssetReferenced, isFontReferenced, parseProjectDocument, resolveLabelArchetypeStyle, type CanvasObject, type ImageObject, type LabelAlignment, type LabelArchetype, type LabelBackground, type LabelFont, type LabelIcon, type LabelStyle, type Layer, type Point, type ProjectAsset, type ProjectDocument, type ProjectFont, type ScaleCalibration } from "../model/document";
import { renameObjectLinks } from "../model/objectLinks";
import { getObjectGroups, normalizeObjectName } from "../model/objectNames";

export type CanvasObjectUpdates = {
  name?: string;
  layerId?: string;
  position?: Point;
  rotation?: number;
  zOrder?: number;
  locked?: boolean;
  visible?: boolean;
  description?: string;
  leaderEnd?: Point | null;
  icon?: LabelIcon | null;
  archetypeId?: string;
  text?: string;
  label?: string;
  labelArchetypeId?: string;
  labelStyle?: LabelStyle;
  fontSize?: number;
  cullingSize?: number;
  fontFamily?: LabelFont;
  letterSpacing?: number;
  color?: string;
  alignment?: LabelAlignment;
  background?: LabelBackground | null;
  opacity?: number;
  borderOpacity?: number;
  width?: number;
  height?: number;
  points?: Point[];
  smoothness?: number;
  kind?: "road" | "river" | "region";
  fill?: string;
  fillPattern?: "solid" | "stripes";
  outline?: string;
  stroke?: string;
  strokeWidth?: number;
  styleOverrides?: Record<string, unknown>;
};

export type EditorCommand =
  | { type: "batch"; commands: EditorCommand[] }
  | { type: "project.rename"; name: string }
  | { type: "layer.add"; layer: Layer }
  | { type: "layer.update"; layerId: string; updates: Partial<Pick<Layer, "name" | "visible">> }
  | { type: "layer.move"; layerId: string; direction: "up" | "down" }
  | { type: "object.add"; object: CanvasObject }
  | { type: "object.convert"; objectId: string; targetType: CanvasObject["type"] }
  | { type: "image.add"; object: ImageObject; asset: ProjectAsset }
  | { type: "image.replace"; objectId: string; asset: ProjectAsset }
  | { type: "image.mask"; objectId: string; asset: ProjectAsset | null }
  | { type: "asset.remove"; assetId: string }
  | { type: "asset.add"; asset: ProjectAsset }
  | { type: "label-background.add"; objectId: string; asset: ProjectAsset }
  | { type: "object.remove"; objectId: string }
  | { type: "object.update"; objectId: string; updates: CanvasObjectUpdates }
  | { type: "object.reorder"; objectId: string; targetId: string; position: "before" | "after" }
  | { type: "font.add"; font: ProjectFont }
  | { type: "font.remove"; fontId: string }
  | { type: "label-default.update"; updates: LabelStyle }
  | { type: "label-archetype.add"; archetype: LabelArchetype }
  | { type: "label-archetype.update"; archetypeId: string; updates: Partial<Pick<LabelArchetype, "name" | "parentId">> & { style?: LabelStyle } }
  | { type: "label-archetype.remove"; archetypeId: string }
  | { type: "label-archetype.style-reset"; archetypeId: string; property: keyof LabelStyle }
  | { type: "canvas.update"; background: string }
  | { type: "scale.set"; scale: ScaleCalibration | null };

export function applyCommand(document: ProjectDocument, command: EditorCommand): ProjectDocument {
  if (command.type === "batch") return command.commands.reduce(applyCommand, document);

  if (command.type === "font.remove") {
    if (!(document.fonts ?? []).some((font) => font.id === command.fontId)) throw new Error(`Unknown font: ${command.fontId}`);
    if (isFontReferenced(document, command.fontId)) throw new Error(`Font is referenced: ${command.fontId}`);
    return parseProjectDocument({ ...document, fonts: (document.fonts ?? []).filter((font) => font.id !== command.fontId) });
  }

  if (command.type === "asset.remove") {
    if (!document.assets.some((asset) => asset.id === command.assetId)) throw new Error(`Unknown asset: ${command.assetId}`);
    if (isAssetReferenced(document, command.assetId)) throw new Error(`Asset is referenced: ${command.assetId}`);
    return parseProjectDocument({ ...document, assets: document.assets.filter((asset) => asset.id !== command.assetId) });
  }
  if (command.type === "asset.add") {
    if (document.assets.some((asset) => asset.id === command.asset.id)) throw new Error(`Asset already exists: ${command.asset.id}`);
    return parseProjectDocument({ ...document, assets: [...document.assets, command.asset] });
  }

  if (command.type === "project.rename") {
    const name = command.name.trim();
    if (!name || name === document.name) return document;
    return parseProjectDocument({ ...document, name });
  }

  if (command.type === "layer.add") {
    if (document.layers.some((layer) => layer.id === command.layer.id)) throw new Error(`Layer already exists: ${command.layer.id}`);
    return parseProjectDocument({ ...document, layers: [...document.layers, command.layer] });
  }

  if (command.type === "layer.update" || command.type === "layer.move") {
    const index = document.layers.findIndex((layer) => layer.id === command.layerId);
    if (index === -1) throw new Error(`Unknown layer: ${command.layerId}`);
    const layers = [...document.layers];
    if (command.type === "layer.update") {
      layers[index] = { ...layers[index], ...command.updates };
    } else {
      const target = index + (command.direction === "up" ? 1 : -1);
      if (target < 0 || target >= layers.length) return document;
      [layers[index], layers[target]] = [layers[target], layers[index]];
    }
    return parseProjectDocument({ ...document, layers });
  }

  if (command.type === "label-background.add") {
    const object = document.objects.find((item) => item.id === command.objectId);
    if (!object || (object.type !== "label" && object.type !== "area" && object.type !== "path")) throw new Error(`Unknown label: ${command.objectId}`);
    if (document.assets.some((asset) => asset.id === command.asset.id)) throw new Error(`Asset already exists: ${command.asset.id}`);
    return parseProjectDocument({
      ...document,
      assets: [...document.assets, command.asset],
      objects: document.objects.map((item) => item.id === object.id ? object.type === "area" || object.type === "path" ? {
        ...object,
        labelStyle: { ...object.labelStyle, background: { type: "asset", assetId: command.asset.id } },
      } : {
        ...object,
        background: { type: "asset", assetId: command.asset.id },
        styleOverrides: object.archetypeId
          ? { ...object.styleOverrides, background: { type: "asset", assetId: command.asset.id } }
          : object.styleOverrides,
      } : item),
    });
  }
  if (command.type === "font.add") {
    return parseProjectDocument({ ...document, fonts: [...(document.fonts ?? []), command.font] });
  }

  if (command.type === "label-default.update") {
    return parseProjectDocument({ ...document, styles: { ...document.styles, label: { ...document.styles.label, ...command.updates } } });
  }

  if (command.type === "label-archetype.add") {
    if ((document.labelArchetypes ?? []).some((archetype) => archetype.id === command.archetype.id)) {
      throw new Error(`Label archetype already exists: ${command.archetype.id}`);
    }
    return parseProjectDocument({ ...document, labelArchetypes: [...(document.labelArchetypes ?? []), command.archetype] });
  }

  if (command.type === "label-archetype.update") {
    const archetypes = document.labelArchetypes ?? [];
    const index = archetypes.findIndex((archetype) => archetype.id === command.archetypeId);
    if (index === -1) throw new Error(`Unknown label archetype: ${command.archetypeId}`);
    const updated = [...archetypes];
    const archetype = archetypes[index];
    updated[index] = {
      ...archetype,
      ...command.updates,
      style: command.updates.style ? { ...archetype.style, ...command.updates.style } : archetype.style,
    };
    return parseProjectDocument({ ...document, labelArchetypes: updated });
  }

  if (command.type === "label-archetype.remove") {
    const archetypes = document.labelArchetypes ?? [];
    const archetype = archetypes.find((item) => item.id === command.archetypeId);
    if (!archetype) throw new Error(`Unknown label archetype: ${command.archetypeId}`);
    if (archetype.id === "default") throw new Error("Cannot remove the default label archetype");
    const labelFallback = archetype.parentId ?? archetypes.find((item) => item.id === "default")?.id;
    return parseProjectDocument({
      ...document,
      labelArchetypes: archetypes.filter((item) => item.id !== archetype.id).map((item) =>
        item.parentId === archetype.id ? { ...item, parentId: archetype.parentId ?? null } : item),
      objects: document.objects.map((object) =>
        object.type === "label" && object.archetypeId === archetype.id ? { ...object, archetypeId: labelFallback }
          : (object.type === "area" || object.type === "path") && object.labelArchetypeId === archetype.id ? { ...object, labelArchetypeId: labelFallback } : object),
    });
  }

  if (command.type === "label-archetype.style-reset") {
    const archetypes = document.labelArchetypes ?? [];
    const index = archetypes.findIndex((archetype) => archetype.id === command.archetypeId);
    if (index === -1) throw new Error(`Unknown label archetype: ${command.archetypeId}`);
    const updated = [...archetypes];
    const style = { ...updated[index].style };
    delete style[command.property];
    updated[index] = { ...updated[index], style };
    return parseProjectDocument({ ...document, labelArchetypes: updated });
  }

  if (command.type === "object.add") {
    if (document.objects.some((object) => object.id === command.object.id)) {
      throw new Error(`Object already exists: ${command.object.id}`);
    }
    return parseProjectDocument({ ...document, objects: [...document.objects, command.object] });
  }

  if (command.type === "object.convert") {
    const object = document.objects.find((item) => item.id === command.objectId);
    if (!object) throw new Error(`Unknown object: ${command.objectId}`);
    if (object.type === command.targetType) return document;

    const base = {
      id: object.id,
      name: object.name,
      layerId: object.layerId,
      position: object.position,
      rotation: object.rotation,
      zOrder: object.zOrder,
      locked: object.locked,
      visible: object.visible,
      description: object.description,
      styleOverrides: {},
    };
    const text = object.type === "label" ? object.text
      : object.type === "path" || object.type === "area" ? object.label
        : object.type === "image" || object.type === "empty" ? object.name : undefined;
    const points = object.type === "path" || object.type === "area" ? object.points : undefined;
    const smoothness = object.type === "path" || object.type === "area" ? object.smoothness : 0;
    const pathPoints = points && points.length >= 2 ? points : [{ x: 0, y: 0 }, { x: 80, y: 0 }];
    const areaPoints = points && points.length >= 3 ? points : points?.length === 2
      ? [...points, { x: (points[0].x + points[1].x) / 2, y: (points[0].y + points[1].y) / 2 + 40 }]
      : [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 40, y: 60 }];
    let converted: CanvasObject;

    if (command.targetType === "image") {
      const asset = document.assets[0];
      if (!asset) throw new Error("Cannot convert to image without an image asset");
      converted = { ...base, type: "image", name: text || asset.name, assetId: asset.id, width: asset.width, height: asset.height, opacity: document.styles.image.opacity };
    } else if (command.targetType === "label") {
      const archetypeId = document.labelArchetypes?.some((archetype) => archetype.id === "default") ? "default" : undefined;
      const style = resolveLabelArchetypeStyle(document, archetypeId);
      const fontSize = style.fontSize;
      converted = {
        ...base,
        type: "label",
        archetypeId,
        styleOverrides: {},
        text: text || "New label",
        fontSize,
        cullingSize: fontSize,
        fontFamily: style.fontFamily,
        letterSpacing: style.letterSpacing,
        color: style.color,
        alignment: style.alignment,
        background: style.background,
        glowEnabled: style.glowEnabled,
        glowColor: style.glowColor,
        glowSize: style.glowSize,
        glowStrength: style.glowStrength,
        glowBlur: style.glowBlur,
      };
    } else if (command.targetType === "path") {
      converted = {
        ...base,
        type: "path",
        kind: "road",
        label: text,
        points: pathPoints,
        smoothness,
        stroke: document.styles.path.stroke,
        strokeWidth: document.styles.path.strokeWidth,
        opacity: 1,
      };
    } else if (command.targetType === "area") {
      converted = {
        ...base,
        type: "area",
        kind: "region",
        label: text,
        points: areaPoints,
        smoothness,
        ...document.styles.area,
      };
    } else {
      converted = { ...base, type: "empty" };
    }

    const objects = document.objects.map((item) => item.id === object.id ? converted : item);
    const next = { ...document, objects };
    const assets = object.type === "image" && object.maskAssetId
      ? next.assets.filter((asset) => asset.id !== object.maskAssetId || isAssetReferenced(next, asset.id))
      : next.assets;
    return parseProjectDocument({ ...next, assets });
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

  if (command.type === "image.mask") {
    const object = document.objects.find((item) => item.id === command.objectId);
    if (!object || object.type !== "image") throw new Error(`Unknown image: ${command.objectId}`);
    if (command.asset && document.assets.some((asset) => asset.id === command.asset!.id)) throw new Error(`Asset already exists: ${command.asset.id}`);
    const next = {
      ...document,
      assets: command.asset ? [...document.assets, command.asset] : document.assets,
      objects: document.objects.map((item) => item.id === object.id ? { ...object, maskAssetId: command.asset?.id } : item),
    };
    return parseProjectDocument({ ...next, assets: next.assets.filter((asset) => asset.id !== object.maskAssetId || isAssetReferenced(next, asset.id)) });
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

  if (command.type === "object.reorder") {
    const object = document.objects.find((item) => item.id === command.objectId);
    const target = document.objects.find((item) => item.id === command.targetId);
    if (!object || !target) throw new Error("Unknown object in reorder");
    if (object.layerId !== target.layerId || object.id === target.id) return document;
    const ordered = document.objects.filter((item) => item.layerId === object.layerId).sort((left, right) => right.zOrder - left.zOrder);
    const originalIds = ordered.map((item) => item.id);
    const originalZOrders = ordered.map((item) => item.zOrder);
    ordered.splice(ordered.findIndex((item) => item.id === object.id), 1);
    const targetIndex = ordered.findIndex((item) => item.id === target.id);
    ordered.splice(targetIndex + (command.position === "after" ? 1 : 0), 0, object);
    if (ordered.every((item, index) => item.id === originalIds[index])) return document;
    const hasUniqueZOrders = new Set(originalZOrders).size === originalZOrders.length;
    const zOrders = new Map(ordered.map((item, index) => [item.id, hasUniqueZOrders ? originalZOrders[index] : ordered.length - index - 1]));
    return parseProjectDocument({ ...document, objects: document.objects.map((item) => zOrders.has(item.id) ? { ...item, zOrder: zOrders.get(item.id)! } : item) });
  }

  if (command.type === "object.update") {
    const objectIndex = document.objects.findIndex((object) => object.id === command.objectId);
    if (objectIndex === -1) throw new Error(`Unknown object: ${command.objectId}`);

    let objects = document.objects.map((object, index) =>
      index === objectIndex ? { ...object, ...command.updates } as CanvasObject : object,
    );
    if ("name" in command.updates || "text" in command.updates || "label" in command.updates) {
      const previousNames = getObjectGroups(document).flatMap((group) => group.objects);
      const previous = previousNames.find(({ object }) => object.id === command.objectId)!;
      const next = getObjectGroups({ ...document, objects }).flatMap((group) => group.objects).find(({ object }) => object.id === command.objectId)!;
      const firstMatch = previousNames.find(({ name }) => normalizeObjectName(name) === normalizeObjectName(previous.name));
      if (previous.name !== next.name && firstMatch?.object.id === command.objectId) {
        objects = objects.map((object) => object.description === undefined ? object : {
          ...object,
          description: renameObjectLinks(object.description, previous.name, next.name),
        });
      }
    }
    return parseProjectDocument({ ...document, objects });
  }

  if (command.type === "canvas.update") {
    return parseProjectDocument({ ...document, canvas: { ...document.canvas, background: command.background } });
  }

  if (command.type === "scale.set") {
    return parseProjectDocument({ ...document, scale: command.scale });
  }

  if (!document.objects.some((object) => object.id === command.objectId)) {
    throw new Error(`Unknown object: ${command.objectId}`);
  }

  const removed = document.objects.find((object) => object.id === command.objectId);
  const next = {
    ...document,
    objects: document.objects.filter((object) => object.id !== command.objectId),
  };
  return parseProjectDocument({ ...next, assets: removed?.type === "image" && removed.maskAssetId ? next.assets.filter((asset) => asset.id !== removed.maskAssetId || isAssetReferenced(next, asset.id)) : next.assets });
}