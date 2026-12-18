import { describe, expect, it } from "vitest";
import { getLabelAnchorOffset, getPositionPreservingLabelAnchor, getLabelTextBoxWidth } from "./labelLayout";

const measureByCharacter = (text: string) => text.length * 10;

describe("label text anchoring", () => {
  it("uses the alignment edge or center as the rotation anchor", () => {
    expect(getLabelAnchorOffset("left", 120)).toBe(0);
    expect(getLabelAnchorOffset("center", 120)).toBe(60);
    expect(getLabelAnchorOffset("right", 120)).toBe(120);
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

    expect(nextPosition.x + newWidth / 2 * Math.cos(Math.PI / 2)).toBeCloseTo(label.position.x + oldWidth / 2 * Math.cos(Math.PI / 2));
    expect(nextPosition.y + newWidth / 2 * Math.sin(Math.PI / 2)).toBeCloseTo(label.position.y + oldWidth / 2 * Math.sin(Math.PI / 2));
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
});