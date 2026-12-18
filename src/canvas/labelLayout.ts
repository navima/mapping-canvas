import type { LabelAlignment, Point } from "../editor/model/document";

export type LabelLayoutInput = {
  text: string;
  fontSize: number;
  alignment: LabelAlignment;
  rotation: number;
  position: Point;
};

type TextWidthMeasure = (text: string, fontSize: number) => number;

let measurementContext: CanvasRenderingContext2D | null | undefined;

function measureTextWidth(text: string, fontSize: number): number {
  if (measurementContext === undefined) {
    measurementContext = globalThis.document.createElement("canvas").getContext("2d");
  }
  if (measurementContext) measurementContext.font = `${fontSize}px "DM Sans"`;
  return measurementContext?.measureText(text).width ?? text.length * fontSize * 0.7;
}

export function getLabelTextBoxWidth(text: string, fontSize: number, measure: TextWidthMeasure = measureTextWidth): number {
  return Math.max(fontSize, measure(text, fontSize)) + 20;
}

export function getLabelCollider(text: string, fontSize: number) {
  return {
    width: getLabelTextBoxWidth(text, fontSize) + 20,
    height: Math.max(fontSize * 1.5, 26) + 10,
  };
}

export function getLabelAnchorOffset(alignment: LabelAlignment, textBoxWidth: number): number {
  if (alignment === "right") return textBoxWidth;
  if (alignment === "center") return textBoxWidth / 2;
  return 0;
}

export function getPositionPreservingLabelAnchor(
  label: LabelLayoutInput,
  nextText: string,
  measure: TextWidthMeasure = measureTextWidth,
): Point {
  if (label.alignment === "left" || nextText === label.text) return label.position;

  const alignmentFactor = label.alignment === "right" ? 1 : 0.5;
  const widthDifference = getLabelTextBoxWidth(label.text, label.fontSize, measure)
    - getLabelTextBoxWidth(nextText, label.fontSize, measure);
  const localOffset = widthDifference * alignmentFactor;
  const radians = (label.rotation * Math.PI) / 180;

  return {
    x: label.position.x + localOffset * Math.cos(radians),
    y: label.position.y + localOffset * Math.sin(radians),
  };
}