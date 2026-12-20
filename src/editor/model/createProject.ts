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
    canvas: { background: "#252525" },
    labelArchetypes: [{ id: "default", name: "Default", parentId: null, style: {} }],
    styles: {
      label: { fontSize: 18, fontFamily: "DM Sans", letterSpacing: 0, color: "#e8eee8", alignment: "left", background: null, glowEnabled: false, glowColor: "#ffffff", glowSize: 2, glowStrength: 1, glowBlur: 8 },
      area: { fill: "#a9c7aa", fillPattern: "solid", outline: "#47624d", opacity: 1, borderOpacity: 1 },
      path: { stroke: "#ba6e3d", strokeWidth: 3 },
      image: { opacity: 1 },
    },
    scale: null,
  };
}