import type { LabelAlignment, LabelFont, Point } from "../editor/model/document";

export type LabelLayoutInput = {
  text: string;
  fontSize: number;
  fontFamily?: LabelFont;
  letterSpacing?: number;
  alignment: LabelAlignment;
  rotation: number;
  position: Point;
};

type TextWidthMeasure = (text: string, fontSize: number, fontFamily: LabelFont, letterSpacing?: number) => number;

let measurementContext: CanvasRenderingContext2D | null | undefined;

export const labelIconSize = 20;

export function getLabelVisualPosition(position: Point, hasIcon: boolean, hasLeader: boolean, cameraScale: number, rotation: number, anchorOffset: number, hitX: number): Point {
  if (!hasIcon || hasLeader) return position;
  const radians = rotation * Math.PI / 180;
  const distance = labelIconSize / 2 + 8 - hitX + anchorOffset;
  return {
    x: position.x + (distance * Math.cos(radians) - anchorOffset) / cameraScale,
    y: position.y + distance * Math.sin(radians) / cameraScale,
  };
}

export function getLabelTextScale(fontSize: number): number {
  return Math.min(1, fontSize / 18);
}

export function getLabelPadding(fontSize: number): number {
  return 10 * getLabelTextScale(fontSize);
}

export function getLabelLetterSpacing(fontSize: number, letterSpacing: number): number {
  return letterSpacing * fontSize / 18;
}

function measureTextWidth(text: string, fontSize: number, fontFamily: LabelFont, letterSpacing = 0): number {
  if (measurementContext === undefined) {
    measurementContext = globalThis.document.createElement("canvas").getContext("2d");
  }
  const textScale = getLabelTextScale(fontSize);
  if (measurementContext) measurementContext.font = `${fontSize / textScale}px "${fontFamily}"`;
  const baseWidth = measurementContext ? measurementContext.measureText(text).width * textScale : text.length * fontSize * 0.7;
  return baseWidth + Math.max(0, text.length - 1) * letterSpacing;
}

export function getLabelTextBoxWidth(text: string, fontSize: number, measure: TextWidthMeasure = measureTextWidth, fontFamily: LabelFont = "DM Sans", letterSpacing = 0): number {
  const scaledLetterSpacing = getLabelLetterSpacing(fontSize, letterSpacing);
  return text.split("\n").reduce((width, line) => Math.max(width, measure(line, fontSize, fontFamily, scaledLetterSpacing)), fontSize) + 2 * getLabelPadding(fontSize);
}

export function getLabelCollider(text: string, fontSize: number, fontFamily?: LabelFont, letterSpacing = 0) {
  return {
    width: getLabelTextBoxWidth(text, fontSize, undefined, fontFamily, letterSpacing) + 2 * getLabelPadding(fontSize),
    height: Math.max(fontSize * 1.5, 26 * getLabelTextScale(fontSize), text.split("\n").length * fontSize) + getLabelPadding(fontSize),
  };
}

export function getLabelBackgroundHeight(text: string, fontSize: number): number {
  return text.split("\n").length * fontSize + getLabelPadding(fontSize);
}

export function getLabelAnchorOffset(alignment: LabelAlignment, textBoxWidth: number): number {
  if (alignment === "right") return textBoxWidth;
  if (alignment === "center") return textBoxWidth / 2;
  return 0;
}

export function getLabelTextCenterOffset(
  text: string,
  fontSize: number,
  _alignment: LabelAlignment,
  fontFamily: LabelFont = "DM Sans",
  measure: TextWidthMeasure = measureTextWidth,
  letterSpacing = 0,
): number {
  const scaledLetterSpacing = getLabelLetterSpacing(fontSize, letterSpacing);
  const lineWidths = text.split("\n").map((line) => measure(line, fontSize, fontFamily, scaledLetterSpacing));
  const widestLine = Math.max(0, ...lineWidths);
  return widestLine / 2;
}

export function getLabelCenterPosition(position: Point, rotation: number, centerX: number, height: number, anchorOffset: number): Point {
  const radians = (rotation * Math.PI) / 180;
  const localX = centerX - anchorOffset;
  const localY = height / 2;
  return {
    x: position.x + anchorOffset + localX * Math.cos(radians) - localY * Math.sin(radians),
    y: position.y + localX * Math.sin(radians) + localY * Math.cos(radians),
  };
}

export function getPositionPreservingLabelAnchor(
  label: LabelLayoutInput,
  nextText: string,
  measure: TextWidthMeasure = measureTextWidth,
  nextFontSize: number = label.fontSize,
  nextLetterSpacing: number = label.letterSpacing ?? 0,
  cameraScale = 1,
): Point {
  if (label.alignment === "left" || (nextText === label.text && nextFontSize === label.fontSize && nextLetterSpacing === (label.letterSpacing ?? 0))) return label.position;

  const alignmentFactor = label.alignment === "right" ? 1 : 0.5;
  const letterSpacing = label.letterSpacing ?? 0;
  const widthDifference = getLabelTextBoxWidth(label.text, label.fontSize, measure, label.fontFamily, letterSpacing)
    - getLabelTextBoxWidth(nextText, nextFontSize, measure, label.fontFamily, nextLetterSpacing);
  const localOffset = widthDifference * alignmentFactor / cameraScale;

  return {
    x: label.position.x + localOffset,
    y: label.position.y,
  };
}