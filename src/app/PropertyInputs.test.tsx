import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CheckboxInput, ChooserInput, ColorInput, DropdownInput, MultilineInput, NumericInput, SliderInput, TextInput } from "./PropertyInputs";

afterEach(cleanup);

describe("property inputs", () => {
  it("forwards text, numeric, color, and dropdown changes", () => {
    const changed = vi.fn();
    render(<>
      <TextInput label="Name" defaultValue="Old" onChange={(event) => changed("name", event.currentTarget.value)} />
      <MultilineInput label="Text" defaultValue="Old" onChange={(event) => changed("text", event.currentTarget.value)} />
      <NumericInput label="Size" defaultValue={2} onChange={(event) => changed("size", event.currentTarget.value)} />
      <ColorInput label="Color" defaultValue="#000000" onChange={(event) => changed("color", event.currentTarget.value)} />
      <DropdownInput label="Font" defaultValue="one" onChange={(event) => changed("font", event.currentTarget.value)}><option value="one">One</option><option value="two">Two</option></DropdownInput>
    </>);
    fireEvent.change(screen.getByLabelText("Name"), { target: { value: "New" } });
    fireEvent.change(screen.getByLabelText("Text"), { target: { value: "New text" } });
    fireEvent.change(screen.getByLabelText("Size"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Color"), { target: { value: "#ffffff" } });
    fireEvent.change(screen.getByLabelText("Font"), { target: { value: "two" } });
    expect(changed.mock.calls).toEqual([["name", "New"], ["text", "New text"], ["size", "5"], ["color", "#ffffff"], ["font", "two"]]);
  });

  it("forwards slider commit and checkbox events and supports optional resets", () => {
    const changed = vi.fn();
    const committed = vi.fn();
    const reset = vi.fn();
    render(<>
      <SliderInput label="Rotation" defaultValue={0} onChange={(event) => changed(event.currentTarget.value)} onPointerUp={committed} reset={{ label: "Reset rotation", onReset: reset }} />
      <CheckboxInput label="Glow" onChange={(event) => changed(event.currentTarget.checked)} reset={{ label: "Reset glow", disabled: true, onReset: reset }} />
    </>);
    fireEvent.change(screen.getByLabelText("Rotation"), { target: { value: "30" } });
    fireEvent.pointerUp(screen.getByLabelText("Rotation"));
    fireEvent.click(screen.getByLabelText("Glow"));
    fireEvent.click(screen.getByRole("button", { name: "Reset rotation" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset glow" }));
    expect(changed.mock.calls).toEqual([["30"], [true]]);
    expect(committed).toHaveBeenCalledOnce();
    expect(reset).toHaveBeenCalledOnce();
  });

  it("reports choices and exposes their selected state", () => {
    const changed = vi.fn();
    const reset = vi.fn();
    render(<ChooserInput label="Alignment" role="group" aria-label="Alignment" value="left" options={[{ value: "left", label: "Left", icon: "L" }, { value: "right", label: "Right", icon: "R" }]} onChange={changed} reset={{ label: "Reset alignment", onReset: reset }} />);
    expect(screen.getByRole("button", { name: "Left" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Right" }));
    fireEvent.click(screen.getByRole("button", { name: "Reset alignment" }));
    expect(changed).toHaveBeenCalledWith("right");
    expect(reset).toHaveBeenCalledOnce();
  });
});