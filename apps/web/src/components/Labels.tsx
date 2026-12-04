"use client";
import { code128Widths } from "@pp/shared";
import { Printer, X } from "lucide-react";
import { Button } from "@/components/ui/primitives";

export interface Label { code: string; name: string; kind: "BOX" | "ITEM" | "MATERIAL"; qty: number; unit: string }

/** A Code 128 barcode drawn as plain SVG bars. No library, no network. */
export function Barcode({ text }: { text: string }) {
  const w = code128Widths(text);
  const quiet = 10;
  let x = quiet;
  const bars: React.ReactNode[] = [];
  w.forEach((n, i) => { if (i % 2 === 0) bars.push(<rect key={i} x={x} y={0} width={n} height={50} fill="#000" />); x += n; });
  return <svg viewBox={`0 0 ${x + quiet} 50`} className="h-14 w-full" preserveAspectRatio="none" role="img" aria-label={text}>{bars}</svg>;
}

/** Labels ready to print. Only this area is printed (see .print-area in globals.css). */
export function LabelSheet({ labels, title, onClose }: { labels: Label[]; title: string; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-[60] overflow-auto bg-bg/95 p-4 sm:p-8 print:static print:bg-white print:p-0">
      <div className="mx-auto max-w-4xl">
        <div className="mb-5 flex items-center justify-between gap-3 print:hidden">
          <div><div className="display text-[26px]">{title}</div><div className="text-[15px] text-muted">{labels.length} label{labels.length === 1 ? "" : "s"} ready to print</div></div>
          <div className="flex gap-2">
            <Button variant="primary" icon={<Printer className="h-4 w-4" />} onClick={() => window.print()}>Print</Button>
            <Button variant="ghost" icon={<X className="h-4 w-4" />} onClick={onClose}>Close</Button>
          </div>
        </div>
        <div className="print-area grid grid-cols-2 gap-2 sm:grid-cols-3 print:grid-cols-4">
          {labels.map((l) => (
            <div key={l.code} className="label break-inside-avoid rounded-lg border border-black/30 bg-white p-3 text-black">
              <div className="truncate text-[13px] font-semibold">{l.name}</div>
              <div className="text-[11px]">{l.kind === "BOX" ? `Box of ${l.qty} ${l.unit}` : l.kind === "MATERIAL" ? `Packing material · ${l.unit}` : `1 ${l.unit}`}</div>
              <Barcode text={l.code} />
              <div className="text-center font-mono text-[13px] tracking-widest">{l.code}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
