"use client";
import { createContext, ReactNode, useCallback, useContext, useRef, useState } from "react";

interface Notice { text: string; href?: string; action?: string }
const Ctx = createContext<(n: Notice) => void>(() => {});
export const useToast = () => useContext(Ctx);

/** One notice at a time, bottom centre, gone after 8 s. A transaction notice links to the explorer. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [n, setN] = useState<Notice | null>(null); const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const show = useCallback((x: Notice) => { setN(x); clearTimeout(timer.current); timer.current = setTimeout(() => setN(null), 8000); }, []);
  return (
    <Ctx.Provider value={show}>{children}
      {n && <div className="fixed bottom-6 inset-x-0 z-50 flex justify-center pointer-events-none px-4">
        <div role="status" className="enter pointer-events-auto bg-ink text-on rounded-xl px-5 py-3 text-sm font-semibold flex gap-4 items-center shadow-2xl max-w-full">
          <span>{n.text}</span>{n.href && <a href={n.href} target="_blank" rel="noreferrer" className="underline">{n.action ?? "View"}</a>}
        </div></div>}
    </Ctx.Provider>
  );
}
