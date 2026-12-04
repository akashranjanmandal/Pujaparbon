"use client";
import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Camera, Printer, ScanLine } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge, Button, Card, Field, Input } from "@/components/ui/primitives";
import { MaterialsUsed, type UsedMaterial } from "@/components/MaterialsUsed";
import { LabelSheet, type Label } from "@/components/Labels";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";
import { formatINR as inr } from "@/lib/format";

interface Pack { id: string; productId: string; code: string; kind: "BOX" | "ITEM" | "MATERIAL"; qty: number; status: string; productName: string; unit: string; sellingPricePaise: number; stock?: number; low?: boolean }
const lab = (p: Pack): Label => ({ code: p.code, name: p.productName, kind: p.kind, qty: p.qty, unit: p.unit });

interface Detector { detect(v: HTMLVideoElement): Promise<{ rawValue: string }[]> }
const detectorCtor = () => (globalThis as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;

/** Scan a barcode with the phone camera (or type it / use a USB scanner), then sell it or open the box. */
export default function ScanPage() {
  const { can } = useAuth();
  const [pack, setPack] = useState<Pack | null>(null);
  const [typed, setTyped] = useState("");
  const [err, setErr] = useState("");
  const [cam, setCam] = useState(false);
  const [take, setTake] = useState("");
  const [price, setPrice] = useState("");
  const sum = useQuery({ queryKey: ["packs", "summary"], queryFn: () => api.get<{ productId: string; unit: string; onHand: number; boxes: number; inBoxes: number; taggedItems: number; loose: number }[]>("/packs/summary"), refetchInterval: 15_000, enabled: !!pack });
  const [used, setUsed] = useState<UsedMaterial[]>([]);
  const [sheet, setSheet] = useState<Label[] | null>(null);
  const video = useRef<HTMLVideoElement>(null);

  const find = async (code: string) => {
    setErr(""); setPack(null);
    try { const p = await api.get<Pack>(`/packs/code/${encodeURIComponent(code.trim().toUpperCase())}`); setPack(p); setTake(""); setPrice(""); setCam(false); }
    catch (e) { setErr((e as Error).message); }
  };

  useEffect(() => {
    if (!cam) return;
    const D = detectorCtor();
    if (!D) { setErr("This phone's browser cannot scan with the camera. Type the code below, or use Chrome on Android."); setCam(false); return; }
    const det = new D({ formats: ["code_128"] });
    let stream: MediaStream | null = null; let stop = false;
    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (!video.current) return;
        video.current.srcObject = stream; await video.current.play();
        while (!stop) {
          const r = await det.detect(video.current).catch(() => []);
          if (r[0]) { void find(r[0].rawValue); return; }
          await new Promise((res) => setTimeout(res, 250));
        }
      } catch { setErr("Could not open the camera. Allow camera access, or type the code."); setCam(false); }
    })();
    return () => { stop = true; stream?.getTracks().forEach((t) => t.stop()); };
  }, [cam]);

  const sell = useAction(() => api.post<{ totalPaise: number }>(`/packs/${pack!.id}/sell`, price ? { unitPricePaise: Math.round(Number(price) * 100) } : {}), { invalidate: ["packs", "stock", "summary"], success: (r) => `Sold for ${inr(r.totalPaise)}`, onSuccess: () => setPack(null) });
  const open = useAction(() => api.post<{ items: Pack[]; resealed: Pack | null }>(`/packs/${pack!.id}/open`, { take: Number(take), materials: used }), { invalidate: ["packs", "packaging"], success: "Box opened", onSuccess: (r) => { setPack(null); setUsed([]); setSheet([...r.items, ...(r.resealed ? [r.resealed] : [])].map(lab)); } });
  const useIt = useAction(() => api.post<{ left: number }>(`/packs/code/${pack!.code}/use`, { qty: Number(take) }), { invalidate: ["packaging"], success: (r) => `Used. ${r.left} left`, onSuccess: (r) => { setPack({ ...pack!, stock: r.left, low: false }); setTake(""); } });
  const n = Number(take);
  const inStock = pack?.status === "IN_STOCK";

  return (
    <div className="mx-auto max-w-2xl space-y-6">
      <PageHeader title="Scan" subtitle="Point the camera at a barcode to sell it, or open a box." />
      <Card>
        <div className="space-y-4 p-5">
          {cam ? <video ref={video} playsInline muted className="aspect-[4/3] w-full rounded-2xl bg-black object-cover" /> : (
            <Button variant="primary" size="lg" className="w-full" icon={<Camera className="h-5 w-5" />} onClick={() => { setErr(""); setCam(true); }}>Scan with camera</Button>
          )}
          <form onSubmit={(e) => { e.preventDefault(); if (typed) { void find(typed); setTyped(""); } }} className="flex gap-2">
            <Input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Or type / scan the code" autoCapitalize="characters" aria-label="Barcode" />
            <Button type="submit" icon={<ScanLine className="h-4 w-4" />}>Find</Button>
          </form>
          {err && <p className="text-[15px] font-semibold text-sindoor">{err}</p>}
        </div>
      </Card>

      {pack && (
        <Card>
          <div className="space-y-4 p-5">
            <div className="flex items-start justify-between gap-3">
              <div><div className="display text-[26px]">{pack.productName}</div><div className="text-[15px] text-muted">{pack.kind === "BOX" ? `Sealed box of ${pack.qty} ${pack.unit}` : pack.kind === "MATERIAL" ? "Packing material" : `1 ${pack.unit}`} · <span className="font-mono">{pack.code}</span></div></div>
              <Badge tone={inStock ? "green" : "muted"}>{pack.kind === "MATERIAL" ? "Material" : pack.status === "IN_STOCK" ? "On shelf" : pack.status === "SOLD" ? "Already sold" : "Opened"}</Badge>
            </div>
            {sum.data?.find((r) => r.productId === pack.productId) && (() => { const r = sum.data!.find((x) => x.productId === pack.productId)!; return <div className="rounded-xl bg-bg px-4 py-3 text-[14.5px]"><b>{r.onHand.toLocaleString("en-IN")} {r.unit}</b> in stock now: {r.boxes} sealed boxes ({r.inBoxes.toLocaleString("en-IN")} inside), {r.taggedItems.toLocaleString("en-IN")} with own barcode, {r.loose.toLocaleString("en-IN")} loose.</div>; })()}
            {pack.kind === "MATERIAL" && (
              <div className="space-y-3">
                <div className="rounded-xl bg-bg px-4 py-3 text-[15px]"><b>{(pack.stock ?? 0).toLocaleString("en-IN")} {pack.unit}</b> in stock now{pack.low ? ", running low" : ""}. Packing material.</div>
                {can("packaging.manage") && <>
                  <Field label="How much are you using?"><Input inputMode="numeric" value={take} onChange={(e) => setTake(e.target.value)} placeholder="1" /></Field>
                  <Button variant="primary" size="lg" className="w-full" loading={useIt.isPending} disabled={!(n >= 1 && n <= (pack.stock ?? 0))} onClick={() => useIt.mutate(undefined)}>Use it</Button>
                </>}
              </div>
            )}
            {inStock && pack.kind === "ITEM" && can("sales.manage") && (
              <div className="space-y-3">
                <Field label="Selling price" hint={`Usual price ${inr(pack.sellingPricePaise)}. Leave empty to use it.`}><Input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder={String(pack.sellingPricePaise / 100)} /></Field>
                <Button variant="primary" size="lg" className="w-full" loading={sell.isPending} onClick={() => sell.mutate(undefined)}>Sell this item</Button>
              </div>
            )}
            {inStock && pack.kind === "BOX" && can("stock.count") && (
              <div className="space-y-3">
                <Field label="How many pieces are you taking out?" hint={`Take all ${pack.qty} to print every item barcode. Take fewer and the rest is sealed again under a new box barcode.`}>
                  <Input inputMode="numeric" value={take} onChange={(e) => setTake(e.target.value)} placeholder={String(pack.qty)} />
                </Field>
                <MaterialsUsed value={used} onChange={setUsed} />
                <Button variant="primary" size="lg" className="w-full" loading={open.isPending} disabled={!(n >= 1 && n <= pack.qty)} onClick={() => open.mutate(undefined)}>Open box</Button>
              </div>
            )}
            {inStock && pack.kind === "BOX" && !can("stock.count") && <p className="text-muted">Only the owner can open a box.</p>}
            <Button variant="ghost" icon={<Printer className="h-4 w-4" />} onClick={() => setSheet([lab(pack)])}>Reprint this label</Button>
          </div>
        </Card>
      )}
      {sheet && <LabelSheet labels={sheet} title="Labels to print" onClose={() => setSheet(null)} />}
    </div>
  );
}
