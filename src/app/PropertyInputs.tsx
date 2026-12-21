import { createContext, useContext, useLayoutEffect, useRef, useState, type ComponentProps, type CSSProperties, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { RotateCcw } from "lucide-react";

type ResetAction = { label: string; title?: string; disabled?: boolean; onReset: () => void };
type FieldProps = { label: ReactNode; className?: string; reset?: ResetAction };

function ResetButton({ reset }: { reset: ResetAction }) {
  return <button className="style-reset" type="button" title={reset.title ?? reset.label} aria-label={reset.label} disabled={reset.disabled} onClick={reset.onReset}><RotateCcw size={13} /></button>;
}

function Field({ label, className, reset, inline, children }: FieldProps & { inline?: boolean; children: ReactNode }) {
  if (inline) return <label className={className}>{children}<span>{label}</span>{reset && <ResetButton reset={reset} />}</label>;
  return <label className={["property-field", className].filter(Boolean).join(" ")}><span>{label}</span>{reset ? <div className="property-control">{children}<ResetButton reset={reset} /></div> : children}</label>;
}

type InputProps = FieldProps & Omit<ComponentProps<"input">, "type">;

type NumericDragActions = { preview: (update: () => void) => void; clear: () => void };
const NumericDragContext = createContext<NumericDragActions | null>(null);

export function NumericDragProvider({ value, children }: { value: NumericDragActions; children: ReactNode }) {
  return <NumericDragContext.Provider value={value}>{children}</NumericDragContext.Provider>;
}

export function TextInput({ label, className, reset, ...props }: InputProps) {
  return <Field label={label} className={className} reset={reset}><input type="text" {...props} /></Field>;
}

export function NumericInput({ label, className, reset, inline, onDragPreview, onPointerDown, onPointerMove, onPointerUp, onPointerCancel, onLostPointerCapture, onBlur, ...props }: InputProps & { inline?: boolean; onDragPreview?: (value: string) => void }) {
  const drag = useRef<{ pointerId: number; startX: number; startValue: number; originalValue: string; moved: boolean } | null>(null);
  const dragContext = useContext(NumericDragContext);
  const [dragValue, setDragValue] = useState<string | null>(null);
  const setNativeValue = (input: HTMLInputElement, value: string) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  };

  return <Field label={label} className={className} reset={reset} inline={inline}><input type="number" {...props} value={props.value === undefined ? undefined : dragValue ?? props.value} onBlur={onBlur} onPointerDown={(event) => {
    onPointerDown?.(event);
    if (event.defaultPrevented || event.button !== 0 || !event.isPrimary || event.currentTarget.disabled || event.currentTarget.readOnly) return;
    const input = event.currentTarget;
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startValue: Number.isFinite(input.valueAsNumber) ? input.valueAsNumber : 0, originalValue: input.value, moved: false };
    input.setPointerCapture(event.pointerId);
  }} onPointerMove={(event) => {
    onPointerMove?.(event);
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const steps = Math.trunc((event.clientX - current.startX) / 4);
    if (!current.moved && steps === 0) return;
    current.moved = true;
    event.preventDefault();
    const input = event.currentTarget;
    const step = Number(input.step);
    const minimum = input.min === "" ? -Infinity : Number(input.min);
    const maximum = input.max === "" ? Infinity : Number(input.max);
    const next = Math.min(maximum, Math.max(minimum, current.startValue + steps * (Number.isFinite(step) && step > 0 ? step : 1)));
    if (Number.isFinite(next)) {
      const value = String(Number(next.toPrecision(15)));
      if (value === input.value) return;
      setNativeValue(input, value);
      if (dragContext) dragContext.preview(() => {
        flushSync(() => {
          if (props.value !== undefined) setDragValue(value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          onDragPreview?.(value);
        });
      });
    }
  }} onPointerUp={(event) => {
    onPointerUp?.(event);
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    const input = event.currentTarget;
    if (input.hasPointerCapture(event.pointerId)) input.releasePointerCapture(event.pointerId);
    dragContext?.clear();
    if (current.moved && input.value !== current.originalValue) {
      const value = input.value;
      input.value = current.originalValue;
      setNativeValue(input, value);
      setDragValue(null);
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (onBlur) input.blur();
    } else setDragValue(null);
  }} onPointerCancel={(event) => {
    onPointerCancel?.(event);
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    dragContext?.clear();
    setDragValue(null);
    setNativeValue(event.currentTarget, current.originalValue);
  }} onLostPointerCapture={(event) => {
    onLostPointerCapture?.(event);
    const current = drag.current;
    if (!current || current.pointerId !== event.pointerId) return;
    drag.current = null;
    dragContext?.clear();
    setDragValue(null);
    setNativeValue(event.currentTarget, current.originalValue);
  }} /></Field>;
}

export function SliderInput({ label, className, reset, displayScale = 1, ...props }: InputProps & { displayScale?: number }) {
  const rangeRef = useRef<HTMLInputElement>(null);
  const onBlurRef = useRef(props.onBlur);
  const [uncontrolledValue, setUncontrolledValue] = useState(props.defaultValue ?? 50);
  const [draft, setDraft] = useState<string | null>(null);
  const value = Number(props.value ?? uncontrolledValue);
  const minimum = Number(props.min ?? 0);
  const maximum = Number(props.max ?? 100);
  const fill = maximum > minimum ? Math.min(100, Math.max(0, (value - minimum) / (maximum - minimum) * 100)) : 0;
  const inputLabel = typeof props["aria-label"] === "string" ? props["aria-label"] : typeof label === "string" ? label : "Slider";
  const scaled = (amount: string | number | undefined) => amount === undefined ? undefined : Number(amount) * displayScale;
  useLayoutEffect(() => { onBlurRef.current = props.onBlur; }, [props.onBlur]);

  return <Field label={label} className={className} reset={reset}><div className="slider-control"><input type="range" {...props} ref={rangeRef} style={{ ...props.style, "--slider-fill": `${fill}%` } as CSSProperties} onChange={(event) => {
    setUncontrolledValue(event.currentTarget.value);
    props.onChange?.(event);
  }} /><input type="number" aria-label={`${inputLabel} value`} min={scaled(props.min)} max={scaled(props.max)} step={props.step === "any" ? "any" : scaled(props.step)} disabled={props.disabled} readOnly={props.readOnly} value={draft ?? String(Number((value * displayScale).toPrecision(15)))} onChange={(event) => setDraft(event.currentTarget.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} onBlur={(event) => {
    const range = rangeRef.current;
    const next = event.currentTarget.valueAsNumber;
    if (range && Number.isFinite(next)) {
      const previous = range.value;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(range, String(next / displayScale));
      if (range.value !== previous) flushSync(() => range.dispatchEvent(new Event("input", { bubbles: true })));
    }
    setDraft(null);
    onBlurRef.current?.(event);
  }} /></div></Field>;
}

export function ColorInput({ label, className, reset, ...props }: InputProps) {
  return <Field label={label} className={className} reset={reset}><input type="color" {...props} /></Field>;
}

export function MultilineInput({ label, className, reset, ...props }: FieldProps & ComponentProps<"textarea">) {
  return <Field label={label} className={className} reset={reset}><textarea {...props} /></Field>;
}

export function DropdownInput({ label, className, reset, children, ...props }: FieldProps & ComponentProps<"select">) {
  return <Field label={label} className={className} reset={reset}><select {...props}>{children}</select></Field>;
}

export function CheckboxInput({ label, reset, ...props }: FieldProps & Omit<ComponentProps<"input">, "type">) {
  return <label className="lock-property"><input type="checkbox" {...props} /><span>{label}</span>{reset && <ResetButton reset={reset} />}</label>;
}

export function ChooserInput<Value extends string>({ label, reset, value, options, onChange, ...props }: FieldProps & Omit<ComponentProps<"div">, "onChange"> & {
  value: Value;
  options: { value: Value; label: string; icon: ReactNode }[];
  onChange: (value: Value) => void;
}) {
  return <div className="property-field"><span>{label}</span><div {...props}>{options.map((option) => <button key={option.value} className={value === option.value ? "is-active" : ""} type="button" title={option.label} aria-label={option.label} aria-pressed={value === option.value} onClick={() => onChange(option.value)}>{option.icon}</button>)}{reset && <ResetButton reset={reset} />}</div></div>;
}