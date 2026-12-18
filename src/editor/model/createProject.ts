import type { ProjectDocument } from "./document";

export function createProject(name = "Untitled map"): ProjectDocument {
  return {
    schemaVersion: 1,
    id: crypto.randomUUID(),
    name,
    layers: [
      { id: crypto.randomUUID(), name: "Images", visible: true },
      { id: crypto.randomUUID(), name: "Labels", visible: true },
    ],
    objects: [],
    assets: [],
    styles: {
      label: { fontSize: 18, color: "#26332d", alignment: "left" },
      area: { fill: "#a9c7aa", outline: "#47624d" },
      path: { stroke: "#ba6e3d", strokeWidth: 3 },
      image: { opacity: 1 },
    },
    scale: null,
  };
}