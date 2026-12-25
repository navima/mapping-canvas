import type { CanvasObject, ProjectDocument } from "./document";

export function getObjectGroups(document: ProjectDocument, textDraft?: { objectId: string; text: string } | null) {
  return [...document.layers].reverse().map((layer) => {
    const typeCounts: Record<CanvasObject["type"], number> = { image: 0, label: 0, area: 0, path: 0, empty: 0 };
    const objects = document.objects
      .filter((object) => object.layerId === layer.id)
      .sort((left, right) => right.zOrder - left.zOrder)
      .map((object) => {
        typeCounts[object.type] += 1;
        const typeName = object.type[0].toUpperCase() + object.type.slice(1);
        const fallbackName = `${typeName} ${typeCounts[object.type]}`;
        const labelText = textDraft?.objectId === object.id ? textDraft.text : object.type === "label" ? object.text : object.type === "area" || object.type === "path" ? object.label ?? "" : "";
        const name = (object.type === "area" || object.type === "image" || object.type === "empty" ? object.name?.trim() : undefined) || labelText.trim() || fallbackName;
        return { object, name };
      });
    return { layer, objects };
  });
}

export function normalizeObjectName(name: string) {
  return name.trim().toLocaleLowerCase();
}
