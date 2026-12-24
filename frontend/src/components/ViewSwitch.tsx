import { useId } from "react";
import { webglAvailable } from "../three/model";

let canDraw3d: boolean | null = null;

/** Whether this browser can draw the 3D views; checked once. */
export function has3d(): boolean {
  if (canDraw3d === null) canDraw3d = typeof document !== "undefined" && webglAvailable();
  return canDraw3d;
}

interface Props<T extends string> {
  value: T;
  options: [T, string][];
  onChange: (value: T) => void;
  legend?: string;
}

/** 2D or 3D, as a small segmented control; hidden where the browser has no WebGL. */
export function ViewSwitch<T extends string>({ value, options, onChange, legend = "View" }: Props<T>) {
  const name = useId();
  if (!has3d()) return null;
  return (
    <fieldset className="segmented view-switch">
      <legend className="sr-only">{legend}</legend>
      {options.map(([key, text]) => (
        <label key={key} className={value === key ? "is-on" : ""}>
          <input type="radio" name={name} checked={value === key} onChange={() => onChange(key)} />
          {text}
        </label>
      ))}
    </fieldset>
  );
}
