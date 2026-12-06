"use client";
import { useLayoutEffect, useRef, useState } from "react";

export interface SegOption<T extends string> { key: T; label: string; /** a count shown beside the label */ badge?: number }
/** The switch used everywhere (view, direction, range, Open/Settled): one dark pill that slides to the chosen option instead of the fill jumping between buttons. */
export default function Segmented<T extends string>({ value, options, onChange, label, fill = false, large = false }: { value: T; options: SegOption<T>[]; onChange: (k: T) => void; label: string; fill?: boolean; large?: boolean }) {
  const root = useRef<HTMLDivElement>(null); const refs = useRef<Record<string, HTMLButtonElement | null>>({}); const [box, setBox] = useState<{ x: number; w: number } | null>(null);
  useLayoutEffect(() => {
    const measure = () => { const el = refs.current[value]; if (el) setBox((b) => (b && b.x === el.offsetLeft && b.w === el.offsetWidth ? b : { x: el.offsetLeft, w: el.offsetWidth })); };
    measure(); const ro = new ResizeObserver(measure); if (root.current) ro.observe(root.current); return () => ro.disconnect();
  }, [value, options.map((o) => o.label + (o.badge ?? "")).join("|")]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div ref={root} role="group" aria-label={label} className={`segx ${large ? "segx-lg" : ""} ${fill ? "flex w-full" : "inline-flex"}`}>
      {box && <span className="segx-ind" aria-hidden style={{ transform: `translateX(${box.x}px)`, width: box.w }} />}
      {options.map((o) => (
        <button key={o.key} ref={(el) => { refs.current[o.key] = el; }} aria-pressed={value === o.key} onClick={() => onChange(o.key)} className={fill ? "flex-1" : ""}>
          {o.label}{o.badge !== undefined && o.badge > 0 && <span className="segx-badge">{o.badge}</span>}
        </button>
      ))}
    </div>
  );
}
