import { describe, expect, it } from "vitest";
import { getLabelAnchorOffset, getLabelBackgroundHeight, getLabelCenterPosition, getLabelTextCenterOffset, getLabelVisualPosition, getPositionPreservingLabelAnchor, getLabelTextBoxWidth } from "./labelLayout";

const measureByCharacter = (text: string) => text.length * 10;

describe("label text anchoring", () => {
  it("offsets icon labels in screen space while preserving leader and rotated anchors", () => {
    const position = { x: 100, y: 50 };
    expect(getLabelVisualPosition(position, false, false, 2, 0, 0, -10)).toEqual(position);
    expect(getLabelVisualPosition(position, true, true, 2, 0, 0, -10)).toEqual(position);
    expect(getLabelVisualPosition(position, true, false, 2, 0, 50, -10)).toEqual({ x: 114, y: 50 });
    const rotated = getLabelVisualPosition(position, true, false, 2, 90, 50, -10);
    expect(rotated.x).toBeCloseTo(75);
    expect(rotated.y).toBeCloseTo(89);
  });
  it("sizes the background to each text line with padding", () => {
    expect(getLabelBackgroundHeight("Town", 18)).toBe(28);
    expect(getLabelBackgroundHeight("Town\nHarbor", 18)).toBe(46);
    expect(getLabelBackgroundHeight("Town\n", 18)).toBe(46);
    expect(getLabelBackgroundHeight("Town", 8)).toBeCloseTo(8 + 80 / 18);
  });
  it("measures the widest line instead of combining lines", () => {
    expect(getLabelTextBoxWidth("short\nlongest line\n", 12, measureByCharacter)).toBeCloseTo(120 + 40 / 3);
    expect(getLabelTextBoxWidth("\n", 12, measureByCharacter)).toBeCloseTo(12 + 40 / 3);
  });

  it("includes letter spacing in text width", () => {
    const measure = (text: string, _fontSize: number, _fontFamily: string, letterSpacing = 0) => text.length * 10 + Math.max(0, text.length - 1) * letterSpacing;
    expect(getLabelTextBoxWidth("AB", 12, measure, "DM Sans", 2)).toBeCloseTo(20 + 4 / 3 + 40 / 3);
  });

  it("scales letter spacing with font size in text layout", () => {
    const measure = (text: string, fontSize: number, _fontFamily: string, letterSpacing = 0) => text.length * fontSize + Math.max(0, text.length - 1) * letterSpacing;
    const width = (fontSize: number, spacing: number) => getLabelTextBoxWidth("ABC", fontSize, measure, "DM Sans", spacing) - getLabelTextBoxWidth("ABC", fontSize, measure, "DM Sans", 0);
    expect(width(18, 3)).toBeCloseTo(6);
    expect(width(36, 3)).toBeCloseTo(12);
    expect(width(0.001, 3)).toBeCloseTo(0.001 / 3);
    expect(width(18, -3)).toBeCloseTo(-6);
  });

  it("preserves the right edge when the longest line changes", () => {
    const label = { text: "Hi\nTown", fontSize: 12, alignment: "right" as const, rotation: 0, position: { x: 100, y: 40 } };
    const nextText = "Hi\nA longer town";
    const position = getPositionPreservingLabelAnchor(label, nextText, measureByCharacter);
    expect(position.x + getLabelTextBoxWidth(nextText, label.fontSize, measureByCharacter))
      .toBeCloseTo(label.position.x + getLabelTextBoxWidth(label.text, label.fontSize, measureByCharacter));
  });

  it("uses the alignment edge or center as the rotation anchor", () => {
    expect(getLabelAnchorOffset("left", 120)).toBe(0);
    expect(getLabelAnchorOffset("center", 120)).toBe(60);
    expect(getLabelAnchorOffset("right", 120)).toBe(120);
  });

  it("starts leader lines at the center of the rotated label box", () => {
    expect(getLabelCenterPosition({ x: 100, y: 40 }, 0, 60, 20, 0)).toEqual({ x: 160, y: 50 });
    const center = getLabelCenterPosition({ x: 100, y: 40 }, 90, 50, 20, 100);
    expect(center.x).toBeCloseTo(190);
    expect(center.y).toBeCloseTo(-10);
  });

  it.each([["left", 15], ["center", 15], ["right", 15]] as const)("centers on visible text for %s justification", (alignment, expected) => {
    expect(getLabelTextCenterOffset("abc", 12, alignment, "DM Sans", measureByCharacter)).toBeCloseTo(expected);
  });

  it("keeps the right edge fixed when right-justified text changes", () => {
    const label = {
      text: "Hi",
      fontSize: 12,
      alignment: "right" as const,
      rotation: 0,
      position: { x: 100, y: 40 },
    };
    const nextText = "Longer label";
    const nextPosition = getPositionPreservingLabelAnchor(label, nextText, measureByCharacter);

    expect(nextPosition.x + getLabelTextBoxWidth(nextText, label.fontSize, measureByCharacter))
      .toBeCloseTo(label.position.x + getLabelTextBoxWidth(label.text, label.fontSize, measureByCharacter));
    expect(nextPosition.y).toBe(label.position.y);
  });

  it("keeps the center fixed for center-justified text at any rotation", () => {
    const label = {
      text: "Hi",
      fontSize: 12,
      alignment: "center" as const,
      rotation: 90,
      position: { x: 100, y: 40 },
    };
    const nextText = "Longer label";
    const oldWidth = getLabelTextBoxWidth(label.text, label.fontSize, measureByCharacter);
    const newWidth = getLabelTextBoxWidth(nextText, label.fontSize, measureByCharacter);
    const nextPosition = getPositionPreservingLabelAnchor(label, nextText, measureByCharacter);

    expect(nextPosition.x + newWidth / 2).toBeCloseTo(label.position.x + oldWidth / 2);
    expect(nextPosition.y).toBeCloseTo(label.position.y);
  });

  it("does not shift left-justified text", () => {
    const position = { x: 100, y: 40 };
    const nextPosition = getPositionPreservingLabelAnchor({
      text: "Hi",
      fontSize: 12,
      alignment: "left",
      rotation: 0,
      position,
    }, "Longer label", measureByCharacter);

    expect(nextPosition).toBe(position);
  });

  it("measures text changes using the label's selected font", () => {
    const measuredFonts: string[] = [];
    const measure = (text: string, _fontSize: number, fontFamily: string) => {
      measuredFonts.push(fontFamily);
      return text.length * 10;
    };
    getPositionPreservingLabelAnchor({
      text: "Hi",
      fontSize: 12,
      fontFamily: "DM Mono",
      alignment: "right",
      rotation: 0,
      position: { x: 100, y: 40 },
    }, "Longer label", measure);

    expect(measuredFonts).toEqual(["DM Mono", "DM Mono"]);
  });

  it.each([ ["center", 0.5], ["right", 1] ] as const)("keeps the %s anchor fixed when resizing rotated text", (alignment, factor) => {
    const label = {
      text: "Town", fontSize: 12, fontFamily: "DM Mono", alignment,
      rotation: 90, position: { x: 100, y: 40 },
    };
    const measure = (text: string, size: number) => text.length * size;
    const nextPosition = getPositionPreservingLabelAnchor(label, label.text, measure, 24);
    const oldWidth = getLabelTextBoxWidth(label.text, label.fontSize, measure, label.fontFamily);
    const newWidth = getLabelTextBoxWidth(label.text, 24, measure, label.fontFamily);

    expect(nextPosition.x + newWidth * factor).toBeCloseTo(label.position.x + oldWidth * factor);
    expect(nextPosition.y).toBeCloseTo(label.position.y);
  });

  it("converts anchor adjustments from screen to project coordinates", () => {
    const label = { text: "Town", fontSize: 18, alignment: "right" as const, rotation: 0, position: { x: 100, y: 40 } };
    const measure = (text: string, size: number) => text.length * size;
    const position = getPositionPreservingLabelAnchor(label, "Township", measure, 18, 0, 4);
    const oldWidth = getLabelTextBoxWidth(label.text, 18, measure);
    const newWidth = getLabelTextBoxWidth("Township", 18, measure);
    expect(position.x + newWidth / 4).toBeCloseTo(label.position.x + oldWidth / 4);
  });
});