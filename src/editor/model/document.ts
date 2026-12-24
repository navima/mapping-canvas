import { z } from "zod";

export const builtInLabelFonts: readonly string[] = ["DM Sans", "DM Mono", "Dancing Script", "Orbitron"];

const pointSchema = z.object({ x: z.number().finite(), y: z.number().finite() });
const labelAlignmentSchema = z.enum(["left", "center", "right"]).default("left");
const areaFillPatternSchema = z.enum(["solid", "stripes"]).default("solid");
const labelFontSchema = z.string().min(1);
const labelBackgroundSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("builtin"), name: z.literal("paper") }),
  z.object({ type: z.literal("asset"), assetId: z.string().min(1) }),
]);
const labelIconSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("builtin"), name: z.literal("poi") }),
  z.object({ type: z.literal("asset"), assetId: z.string().min(1) }),
]);
const styleOverridesSchema = z.record(z.string(), z.unknown());
const labelStyleSchema = z.object({
  fontSize: z.number().positive().finite().optional(),
  fontFamily: labelFontSchema.optional(),
  letterSpacing: z.number().finite().optional(),
  color: z.string().optional(),
  alignment: z.enum(["left", "center", "right"]).optional(),
  background: labelBackgroundSchema.nullable().optional(),
  glowEnabled: z.boolean().optional(),
  glowColor: z.string().optional(),
  glowSize: z.number().min(0).finite().optional(),
  glowStrength: z.number().min(0).max(5).finite().optional(),
  glowBlur: z.number().min(0).finite().optional(),
});
const labelArchetypeSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1),
  parentId: z.string().min(1).nullable().optional(),
  style: labelStyleSchema,
});

const objectBaseSchema = z.object({
  id: z.string().min(1),
  name: z.string().optional(),
  layerId: z.string().min(1),
  position: pointSchema,
  rotation: z.number().finite(),
  zOrder: z.number().int(),
  locked: z.boolean().optional(),
  visible: z.boolean().optional(),
  description: z.string().optional(),
  styleOverrides: styleOverridesSchema,
});

const imageSchema = objectBaseSchema.extend({
  type: z.literal("image"),
  name: z.string().optional(),
  assetId: z.string().min(1),
  maskAssetId: z.string().min(1).optional(),
  width: z.number().positive().finite(),
  height: z.number().positive().finite(),
  opacity: z.number().min(0).max(1),
});

const labelSchema = objectBaseSchema.extend({
  type: z.literal("label"),
  leaderEnd: pointSchema.nullable().optional(),
  icon: labelIconSchema.nullable().optional(),
  archetypeId: z.string().min(1).optional(),
  styleOverrides: labelStyleSchema,
  text: z.string(),
  fontSize: z.number().positive().finite(),
  cullingSize: z.number().positive().finite().optional(),
  fontFamily: labelFontSchema.optional(),
  letterSpacing: z.number().finite().optional(),
  color: z.string(),
  alignment: labelAlignmentSchema,
  background: labelBackgroundSchema.nullable().optional(),
  glowEnabled: z.boolean().optional(),
  glowColor: z.string().optional(),
  glowSize: z.number().min(0).finite().optional(),
  glowStrength: z.number().min(0).max(5).finite().optional(),
  glowBlur: z.number().min(0).finite().optional(),
});

const areaSchema = objectBaseSchema.extend({
  type: z.literal("area"),
  kind: z.enum(["region"]).optional().default("region"),
  name: z.string().optional(),
  label: z.string().optional(),
  labelArchetypeId: z.string().min(1).optional(),
  labelStyle: labelStyleSchema.optional(),
  points: z.array(pointSchema).min(3),
  smoothness: z.number().min(0).max(1).finite().default(0),
  fill: z.string(),
  fillPattern: areaFillPatternSchema,
  outline: z.string(),
  opacity: z.number().min(0).max(1).finite().default(1),
  borderOpacity: z.number().min(0).max(1).finite().default(1),
});

const pathSchema = objectBaseSchema.extend({
  type: z.literal("path"),
  kind: z.enum(["road", "river"]).optional().default("road"),
  label: z.string().optional(),
  labelArchetypeId: z.string().min(1).optional(),
  labelStyle: labelStyleSchema.optional(),
  points: z.array(pointSchema).min(2),
  smoothness: z.number().min(0).max(1).finite().default(0),
  stroke: z.string(),
  strokeWidth: z.number().positive().finite(),
  opacity: z.number().min(0).max(1).finite().default(1),
});

const emptySchema = objectBaseSchema.extend({
  type: z.literal("empty"),
});

const canvasObjectSchema = z.discriminatedUnion("type", [
  imageSchema,
  labelSchema,
  areaSchema,
  pathSchema,
  emptySchema,
]);

const layerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  visible: z.boolean(),
});

const assetSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1).optional(),
  mediaType: z.literal("image/webp"),
  width: z.number().positive().finite(),
  height: z.number().positive().finite(),
  labelBackgroundName: z.string().trim().min(1).optional(),
  labelIconName: z.string().trim().min(1).optional(),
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
  canvas: z.object({ background: z.string().regex(/^#[0-9a-f]{6}$/i).default("#e9eaec") }).default({ background: "#e9eaec" }),
  styles: z.object({
    label: z.object({ fontSize: z.number().positive(), fontFamily: labelFontSchema.optional(), letterSpacing: z.number().finite().optional(), color: z.string(), alignment: labelAlignmentSchema, background: labelBackgroundSchema.nullable().optional(), glowEnabled: z.boolean().optional(), glowColor: z.string().optional(), glowSize: z.number().min(0).finite().optional(), glowStrength: z.number().min(0).max(5).finite().optional(), glowBlur: z.number().min(0).finite().optional() }),
    area: z.object({ fill: z.string(), fillPattern: areaFillPatternSchema, outline: z.string(), opacity: z.number().min(0).max(1).finite().default(1), borderOpacity: z.number().min(0).max(1).finite().default(1) }),
    path: z.object({ stroke: z.string(), strokeWidth: z.number().positive() }),
    image: z.object({ opacity: z.number().min(0).max(1) }),
  }),
  labelArchetypes: z.array(labelArchetypeSchema).optional(),
  scale: scaleCalibrationSchema.nullable(),
}).superRefine((project, context) => {
  const layerIds = new Set(project.layers.map((layer) => layer.id));
  const assetIds = new Set(project.assets.map((asset) => asset.id));
  const objectIds = new Set<string>();
  const fontIds = new Set<string>();
  const archetypes = project.labelArchetypes ?? [];
  const archetypeIds = new Set(archetypes.map((archetype) => archetype.id));

  if (archetypeIds.size !== archetypes.length) {
    context.addIssue({ code: "custom", message: "Duplicate label archetype id", path: ["labelArchetypes"] });
  }
  for (const [index, archetype] of archetypes.entries()) {
    if (archetype.parentId && !archetypeIds.has(archetype.parentId)) {
      context.addIssue({ code: "custom", message: `Unknown label archetype: ${archetype.parentId}`, path: ["labelArchetypes", index, "parentId"] });
    }
    if (archetype.parentId === archetype.id) {
      context.addIssue({ code: "custom", message: "Label archetype cannot inherit from itself", path: ["labelArchetypes", index, "parentId"] });
    }
  }

  for (const archetype of archetypes) {
    const visited = new Set<string>([archetype.id]);
    let parentId = archetype.parentId;
    while (parentId) {
      if (visited.has(parentId)) {
        context.addIssue({ code: "custom", message: "Circular label archetype inheritance", path: ["labelArchetypes"] });
        break;
      }
      visited.add(parentId);
      parentId = archetypes.find((candidate) => candidate.id === parentId)?.parentId;
    }
  }

  if (layerIds.size !== project.layers.length) {
    context.addIssue({ code: "custom", message: "Duplicate layer id", path: ["layers"] });
  }

  for (const [index, font] of (project.fonts ?? []).entries()) {
    if (fontIds.has(font.id) || assetIds.has(font.id)) {
      context.addIssue({ code: "custom", message: `Duplicate font id: ${font.id}`, path: ["fonts", index, "id"] });
    }
    fontIds.add(font.id);
  }

  const validateLabelStyleReferences = (style: LabelStyle, path: (string | number)[]) => {
    if (style.fontFamily && !builtInLabelFonts.includes(style.fontFamily) && !fontIds.has(style.fontFamily)) {
      context.addIssue({ code: "custom", message: `Unknown font: ${style.fontFamily}`, path: [...path, "fontFamily"] });
    }
    const backgroundAssetId = style.background?.type === "asset" ? style.background.assetId : null;
    if (backgroundAssetId && !project.assets.some((asset) => asset.id === backgroundAssetId && asset.labelBackgroundName)) {
      context.addIssue({ code: "custom", message: `Unknown label background asset: ${backgroundAssetId}`, path: [...path, "background"] });
    }
  };

  validateLabelStyleReferences(project.styles.label, ["styles", "label"]);
  for (const [index, archetype] of archetypes.entries()) {
    validateLabelStyleReferences(archetype.style, ["labelArchetypes", index, "style"]);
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
    if (object.type === "image" && object.maskAssetId && !assetIds.has(object.maskAssetId)) {
      context.addIssue({ code: "custom", message: `Unknown mask asset id: ${object.maskAssetId}`, path: ["objects", index, "maskAssetId"] });
    }
    if (object.type === "label" && object.fontFamily && !builtInLabelFonts.includes(object.fontFamily) && !fontIds.has(object.fontFamily)) {
      context.addIssue({ code: "custom", message: `Unknown font: ${object.fontFamily}`, path: ["objects", index, "fontFamily"] });
    }
    if (object.type === "label" && object.archetypeId && !archetypeIds.has(object.archetypeId)) {
      context.addIssue({ code: "custom", message: `Unknown label archetype: ${object.archetypeId}`, path: ["objects", index, "archetypeId"] });
    }
    if (object.type === "label") validateLabelStyleReferences(object.styleOverrides, ["objects", index, "styleOverrides"]);
    const iconAssetId = object.type === "label" && object.icon?.type === "asset" ? object.icon.assetId : null;
    if (iconAssetId && !project.assets.some((asset) => asset.id === iconAssetId && asset.labelIconName)) {
      context.addIssue({ code: "custom", message: `Unknown label icon asset: ${iconAssetId}`, path: ["objects", index, "icon"] });
    }
    if (object.type === "area" || object.type === "path") {
      if (object.labelArchetypeId && !archetypeIds.has(object.labelArchetypeId)) {
        context.addIssue({ code: "custom", message: `Unknown label archetype: ${object.labelArchetypeId}`, path: ["objects", index, "labelArchetypeId"] });
      }
      if (object.labelStyle) validateLabelStyleReferences(object.labelStyle, ["objects", index, "labelStyle"]);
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
export type AreaObject = z.infer<typeof areaSchema>;
export type PathObject = z.infer<typeof pathSchema>;
export type EmptyObject = z.infer<typeof emptySchema>;
export type PathKind = PathObject["kind"];
export type AreaKind = AreaObject["kind"];
export type ProjectAsset = z.infer<typeof assetSchema>;
export type ProjectFont = z.infer<typeof fontSchema>;
export type LabelArchetype = z.infer<typeof labelArchetypeSchema>;
export type LabelStyle = z.infer<typeof labelStyleSchema>;
export type LabelAlignment = z.infer<typeof labelAlignmentSchema>;
export type LabelFont = z.infer<typeof labelFontSchema>;
export type LabelBackground = z.infer<typeof labelBackgroundSchema>;
export type LabelIcon = z.infer<typeof labelIconSchema>;
export type ScaleCalibration = z.infer<typeof scaleCalibrationSchema>;
export type Layer = z.infer<typeof layerSchema>;
export type Point = z.infer<typeof pointSchema>;

export function isAssetReferenced(project: ProjectDocument, assetId: string): boolean {
  const matches = (background: LabelBackground | null | undefined) => background?.type === "asset" && background.assetId === assetId;
  return matches(project.styles.label.background)
    || (project.labelArchetypes ?? []).some((archetype) => matches(archetype.style.background))
    || project.objects.some((object) => object.type === "image"
      ? object.assetId === assetId || object.maskAssetId === assetId
      : object.type === "label" ? (matches(object.background) || matches(object.styleOverrides.background) || (object.icon?.type === "asset" && object.icon.assetId === assetId))
        : (object.type === "area" || object.type === "path") && matches(object.labelStyle?.background));
}

export function isFontReferenced(project: ProjectDocument, fontId: string): boolean {
  return project.styles.label.fontFamily === fontId
    || (project.labelArchetypes ?? []).some((archetype) => archetype.style.fontFamily === fontId)
    || project.objects.some((object) => object.type === "label"
      ? object.fontFamily === fontId || object.styleOverrides.fontFamily === fontId
      : (object.type === "area" || object.type === "path") && object.labelStyle?.fontFamily === fontId);
}

export function parseProjectDocument(value: unknown): ProjectDocument {
  return projectDocumentSchema.parse(value);
}

export type ResolvedLabelStyle = { fontSize: number; fontFamily: LabelFont; letterSpacing: number; color: string; alignment: LabelAlignment; background: LabelBackground | null; glowEnabled: boolean; glowColor: string; glowSize: number; glowStrength: number; glowBlur: number };

function applyDefinedLabelStyle(target: ResolvedLabelStyle, style: LabelStyle) {
  Object.assign(target, Object.fromEntries(Object.entries(style).filter(([, value]) => value !== undefined)));
}

export function resolveLabelArchetypeStyle(project: ProjectDocument, archetypeId?: string): ResolvedLabelStyle {
  const resolved: ResolvedLabelStyle = {
    fontSize: project.styles.label.fontSize,
    fontFamily: project.styles.label.fontFamily ?? "DM Sans",
    letterSpacing: project.styles.label.letterSpacing ?? 0,
    color: project.styles.label.color,
    alignment: project.styles.label.alignment,
    background: project.styles.label.background ?? null,
    glowEnabled: project.styles.label.glowEnabled ?? false,
    glowColor: project.styles.label.glowColor ?? "#ffffff",
    glowSize: project.styles.label.glowSize ?? 2,
    glowStrength: project.styles.label.glowStrength ?? 1,
    glowBlur: project.styles.label.glowBlur ?? 8,
  };

  if (archetypeId) {
    const archetypes = project.labelArchetypes ?? [];
    const chain: z.infer<typeof labelArchetypeSchema>[] = [];
    let current = archetypes.find((archetype) => archetype.id === archetypeId);
    while (current) {
      chain.unshift(current);
      current = current.parentId ? archetypes.find((archetype) => archetype.id === current?.parentId) : undefined;
    }
    for (const archetype of chain) applyDefinedLabelStyle(resolved, archetype.style);
  }
  return resolved;
}

export function resolveLabelStyle(project: ProjectDocument, label: Extract<CanvasObject, { type: "label" }>): ResolvedLabelStyle {
  const resolved = resolveLabelArchetypeStyle(project, label.archetypeId);

  if (!label.archetypeId) {
    Object.assign(resolved, {
      fontSize: label.fontSize,
      fontFamily: label.fontFamily ?? "DM Sans",
      letterSpacing: label.letterSpacing ?? 0,
      color: label.color,
      alignment: label.alignment,
      background: label.background ?? null,
      glowEnabled: label.glowEnabled ?? false,
      glowColor: label.glowColor ?? "#ffffff",
      glowSize: label.glowSize ?? 2,
      glowStrength: label.glowStrength ?? 1,
      glowBlur: label.glowBlur ?? 8,
    });
  }

  applyDefinedLabelStyle(resolved, label.styleOverrides);
  return resolved;
}

export function resolveAreaLabelStyle(project: ProjectDocument, area: AreaObject): ResolvedLabelStyle {
  const resolved = resolveLabelArchetypeStyle(project, area.labelArchetypeId ?? "default");
  if (area.labelStyle) applyDefinedLabelStyle(resolved, area.labelStyle);
  return resolved;
}

export function resolvePathLabelStyle(project: ProjectDocument, path: PathObject): ResolvedLabelStyle {
  const resolved = resolveLabelArchetypeStyle(project, path.labelArchetypeId ?? "default");
  if (path.labelStyle) applyDefinedLabelStyle(resolved, path.labelStyle);
  return resolved;
}