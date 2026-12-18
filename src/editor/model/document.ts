import { z } from "zod";

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
const labelAlignmentSchema = z.enum(["left", "center", "right"]).default("left");
const labelFontSchema = z.enum(["DM Sans", "DM Mono"]);
const styleOverridesSchema = z.record(z.string(), z.unknown());

const objectBaseSchema = z.object({
  id: z.string().min(1),
  layerId: z.string().min(1),
  position: pointSchema,
  rotation: z.number().finite(),
  zOrder: z.number().int().nonnegative(),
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
  }
});

export type ProjectDocument = z.infer<typeof projectDocumentSchema>;
export type CanvasObject = z.infer<typeof canvasObjectSchema>;
export type ImageObject = z.infer<typeof imageSchema>;
export type ProjectAsset = z.infer<typeof assetSchema>;
export type LabelAlignment = z.infer<typeof labelAlignmentSchema>;
export type LabelFont = z.infer<typeof labelFontSchema>;
export type ScaleCalibration = z.infer<typeof scaleCalibrationSchema>;
export type Layer = z.infer<typeof layerSchema>;
export type Point = z.infer<typeof pointSchema>;

export function parseProjectDocument(value: unknown): ProjectDocument {
  return projectDocumentSchema.parse(value);
}