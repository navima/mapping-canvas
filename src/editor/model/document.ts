import { z } from "zod";

export const builtInLabelFonts: readonly string[] = ["DM Sans", "DM Mono", "Dancing Script", "Orbitron"];

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
const labelAlignmentSchema = z.enum(["left", "center", "right"]).default("left");
const labelFontSchema = z.string().min(1);
const labelBackgroundSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("builtin"), name: z.literal("paper") }),
  z.object({ type: z.literal("asset"), assetId: z.string().min(1) }),
]);
const styleOverridesSchema = z.record(z.string(), z.unknown());

const objectBaseSchema = z.object({
  id: z.string().min(1),
  layerId: z.string().min(1),
  position: pointSchema,
  rotation: z.number().finite(),
  zOrder: z.number().int(),
  locked: z.boolean().optional(),
  styleOverrides: styleOverridesSchema,
});

const imageSchema = objectBaseSchema.extend({
  type: z.literal("image"),
  assetId: z.string().min(1),
  width: z.number().positive().finite(),
  height: z.number().positive().finite(),
  opacity: z.number().min(0).max(1),
});

const labelSchema = objectBaseSchema.extend({
  type: z.literal("label"),
  text: z.string(),
  fontSize: z.number().positive().finite(),
  fontFamily: labelFontSchema.optional(),
  color: z.string(),
  alignment: labelAlignmentSchema,
  background: labelBackgroundSchema.nullable().optional(),
});

const areaSchema = objectBaseSchema.extend({
  type: z.literal("area"),
  points: z.array(pointSchema).min(3),
  fill: z.string(),
  outline: z.string(),
});

const pathSchema = objectBaseSchema.extend({
  type: z.literal("path"),
  points: z.array(pointSchema).min(2),
  stroke: z.string(),
  strokeWidth: z.number().positive().finite(),
});

const canvasObjectSchema = z.discriminatedUnion("type", [
  imageSchema,
  labelSchema,
  areaSchema,
  pathSchema,
]);

const layerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  visible: z.boolean(),
});

const assetSchema = z.object({
  id: z.string().min(1),
  mediaType: z.literal("image/webp"),
  width: z.number().positive().finite(),
  height: z.number().positive().finite(),
  labelBackgroundName: z.string().trim().min(1).optional(),
});

const fontSchema = z.object({
  id: z.string().regex(/^project-font-[\w-]+$/),
  name: z.string().trim().min(1),
  format: z.enum(["woff", "woff2", "ttf", "otf"]),
});

const scaleCalibrationSchema = z.object({
  canvasDistance: z.number().positive().finite(),
  meters: z.number().positive().finite(),
});

const projectDocumentSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  name: z.string().min(1),
  layers: z.array(layerSchema).min(1),
  objects: z.array(canvasObjectSchema),
  assets: z.array(assetSchema),
  fonts: z.array(fontSchema).optional(),
  styles: z.object({
    label: z.object({ fontSize: z.number().positive(), color: z.string(), alignment: labelAlignmentSchema }),
    area: z.object({ fill: z.string(), outline: z.string() }),
    path: z.object({ stroke: z.string(), strokeWidth: z.number().positive() }),
    image: z.object({ opacity: z.number().min(0).max(1) }),
  }),
  scale: scaleCalibrationSchema.nullable(),
}).superRefine((project, context) => {
  const layerIds = new Set(project.layers.map((layer) => layer.id));
  const assetIds = new Set(project.assets.map((asset) => asset.id));
  const objectIds = new Set<string>();
  const fontIds = new Set<string>();

  if (layerIds.size !== project.layers.length) {
    context.addIssue({ code: "custom", message: "Duplicate layer id", path: ["layers"] });
  }

  for (const [index, font] of (project.fonts ?? []).entries()) {
    if (fontIds.has(font.id) || assetIds.has(font.id)) {
      context.addIssue({ code: "custom", message: `Duplicate font id: ${font.id}`, path: ["fonts", index, "id"] });
    }
    fontIds.add(font.id);
  }

  for (const [index, object] of project.objects.entries()) {
    if (objectIds.has(object.id)) {
      context.addIssue({ code: "custom", message: `Duplicate object id: ${object.id}`, path: ["objects", index, "id"] });
    }
    objectIds.add(object.id);

    if (!layerIds.has(object.layerId)) {
      context.addIssue({ code: "custom", message: `Unknown layer id: ${object.layerId}`, path: ["objects", index, "layerId"] });
    }
    if (object.type === "image" && !assetIds.has(object.assetId)) {
      context.addIssue({ code: "custom", message: `Unknown asset id: ${object.assetId}`, path: ["objects", index, "assetId"] });
    }
    if (object.type === "label" && object.fontFamily && !builtInLabelFonts.includes(object.fontFamily) && !fontIds.has(object.fontFamily)) {
      context.addIssue({ code: "custom", message: `Unknown font: ${object.fontFamily}`, path: ["objects", index, "fontFamily"] });
    }
    const backgroundAssetId = object.type === "label" && object.background?.type === "asset" ? object.background.assetId : null;
    if (backgroundAssetId && !project.assets.some((asset) => asset.id === backgroundAssetId && asset.labelBackgroundName)) {
      context.addIssue({ code: "custom", message: `Unknown label background asset: ${backgroundAssetId}`, path: ["objects", index, "background"] });
    }
  }
});

export type ProjectDocument = z.infer<typeof projectDocumentSchema>;
export type CanvasObject = z.infer<typeof canvasObjectSchema>;
export type ImageObject = z.infer<typeof imageSchema>;
export type ProjectAsset = z.infer<typeof assetSchema>;
export type ProjectFont = z.infer<typeof fontSchema>;
export type LabelAlignment = z.infer<typeof labelAlignmentSchema>;
export type LabelFont = z.infer<typeof labelFontSchema>;
export type LabelBackground = z.infer<typeof labelBackgroundSchema>;
export type ScaleCalibration = z.infer<typeof scaleCalibrationSchema>;
export type Layer = z.infer<typeof layerSchema>;
export type Point = z.infer<typeof pointSchema>;

export function parseProjectDocument(value: unknown): ProjectDocument {
  return projectDocumentSchema.parse(value);
}