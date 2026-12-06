"use client";
/** A painted empty state with one next step. */
import lakeIcon from "@/assets/world/icons/lake.webp";

export function EmptyState({ title, line, action }: { title: string; line: string; action: string }) {
  const ask = () => {
    (document.querySelector('button[aria-label="Close panel"]') as HTMLButtonElement | null)?.click();
    setTimeout(() => (document.querySelector("form input, form textarea") as HTMLElement | null)?.focus(), 80);
  };
  return (
    <div className="flex flex-col items-center px-2 py-6 text-center">
      <span aria-hidden className="h-20 w-24 bg-contain bg-center bg-no-repeat opacity-90" style={{ backgroundImage: `url(${lakeIcon.src})` }} />
      <p className="mt-3 font-display text-lg text-ui-ink">{title}</p>
      <p className="mt-1 max-w-[16rem] text-sm text-ui-muted">{line}</p>
      <button type="button" onClick={ask} className="paper-btn paper-btn-teal mt-4 px-4 py-1.5 text-sm">{action}</button>
    </div>
  );
}
