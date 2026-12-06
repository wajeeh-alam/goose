"use client";
import { useLayoutEffect, type RefObject } from "react";

/**
 * Grows a textarea to fit its text so nobody has to scroll inside a small box. Past `maxPx`
 * it stops growing and scrolls instead. Refits when its width changes too (window resize, or a
 * scrollbar appearing in the card around it), since narrower text wraps onto more lines.
 */
export function useAutoGrow(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxPx: number) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    let width = -1;
    const fit = () => {
      el.style.height = "auto";
      const borders = el.offsetHeight - el.clientHeight;
      const full = el.scrollHeight + borders;
      el.style.height = `${Math.min(full, maxPx)}px`;
      el.style.overflowY = full > maxPx ? "auto" : "hidden";
      width = el.clientWidth;
    };
    fit();
    const ro = new ResizeObserver(() => {
      if (el.clientWidth !== width) fit();
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, value, maxPx]);
}
