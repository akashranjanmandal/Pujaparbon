"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import Link from "next/link";
import { Plus, Printer, ScanLine } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Badge, Button, Card, Field, Input, Segmented, Select } from "@/components/ui/primitives";
import { Drawer } from "@/components/ui/Drawer";
import { MaterialsUsed, type UsedMaterial } from "@/components/MaterialsUsed";
import { LabelSheet, type Label } from "@/components/Labels";
import { api } from "@/lib/api";
import { useAction } from "@/lib/hooks";
import { useAuth } from "@/lib/auth";

interface Pack { id: string; code: string; kind: "BOX" | "ITEM"; qty: number; status: string; productName: string; unit: string }
interface Mat { id: string; name: string; unit: string; qty: number; low: boolean }
interface Row { productId: string; name: string; unit: string; onHand: number; boxes: number; inBoxes: number; taggedItems: number; loose: number }
const toLabel = (p: Pack): Label => ({ code: p.code, name: p.productName, kind: p.kind, qty: p.qty, unit: p.unit });

/** Boxes and item barcodes: make them, see what is sealed, print the labels. */
export default function PacksPage() {
  const { can } = useAuth();
  const [status, setStatus] = useState<"IN_STOCK" | "OPENED" | "SOLD">("IN_STOCK");
  const [adding, setAdding] = useState(false);
  const [sheet, setSheet] = useState<Label[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const flip = (id: string) => setPicked((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const sum = useQuery({ queryKey: ["packs", "summary"], queryFn: () => api.get<Row[]>("/packs/summary"), refetchInterval: 15_000 });
  const mats = useQuery({ queryKey: ["packaging"], queryFn: () => api.get<{ materials: Mat[] }>("/packaging"), enabled: can("packaging.view"), refetchInterval: 15_000 });
  const list = useQuery({ queryKey: ["packs", "list", status], queryFn: () => api.get<Pack[]>(`/packs?status=${status}`), refetchInterval: 15_000 });
  return (
    <div className="space-y-6">
      <PageHeader title="Boxes & barcodes" subtitle="Give sealed boxes and single items a barcode, then sell or open them by scanning."
        actions={<><Link href="/scan"><Button icon={<ScanLine className="h-4 w-4" />}>Scan</Button></Link>{can("stock.count") && <Button variant="primary" icon={<Plus className="h-4 w-4" />} onClick={() => setAdding(true)}>Make barcodes</Button>}</>} />

      <Card title="By item" subtitle="Live stock, split into sealed boxes, single barcodes and loose pieces. Updates by itself.">
        <div className="divide-y divide-line/10">
          {sum.data?.length === 0 && <p className="p-6 text-muted">No items yet.</p>}
          {sum.data?.map((r) => (
            <div key={r.productId} className="space-y-3 p-4 sm:px-6">
              <div className="flex flex-wrap items-baseline justify-between gap-2"><div className="text-[17px] font-semibold">{r.name}</div><div className="text-[22px] font-semibold">{r.onHand.toLocaleString("en-IN")} <span className="text-[14px] font-normal text-muted">{r.unit} in stock</span></div></div>
              <div className="flex h-2.5 overflow-hidden rounded-full bg-line/10" aria-hidden>
                {[[r.inBoxes, "bg-primary"], [r.taggedItems, "bg-lav"], [r.loose, "bg-peach"]].map(([n, c], i) => r.onHand > 0 && <div key={i} className={String(c)} style={{ width: `${(Number(n) / r.onHand) * 100}%` }} />)}
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <Cell label="Sealed boxes" v={r.boxes} /><Cell label="Pieces inside boxes" v={r.inBoxes} /><Cell label="Pieces with own barcode" v={r.taggedItems} /><Cell label="Loose, no barcode" v={r.loose} />
              </div>
            </div>
          ))}
        </div>
      </Card>

      {mats.data && (
        <Card title="Packing materials" subtitle="Boxes, tape and other packing things in stock right now.">
          <div className="divide-y divide-line/10">
            {mats.data.materials.length === 0 && <p className="p-6 text-muted">No packing materials added yet.</p>}
            {mats.data.materials.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 p-4 sm:px-6">
                <div className="text-[17px] font-semibold">{m.name}</div>
                <div className="flex items-center gap-3">{m.low && <Badge tone="orange">Running low</Badge>}<span className="text-[20px] font-semibold">{m.qty.toLocaleString("en-IN")} <span className="text-[14px] font-normal text-muted">{m.unit}</span></span></div>
              </div>
            ))}
          </div>
          <div className="px-4 pb-4 sm:px-6"><Link href="/packaging" className="text-[14.5px] font-semibold text-primary hover:underline">Update packing materials</Link></div>
        </Card>
      )}

      <Card title="Barcodes" action={<Segmented value={status} onChange={setStatus} options={[{ value: "IN_STOCK", label: "On shelf" }, { value: "OPENED", label: "Opened" }, { value: "SOLD", label: "Sold" }]} />}>
        {status === "IN_STOCK" && !!list.data?.length && (
          <div className="flex flex-wrap items-center justify-end gap-2 px-4 pt-2 sm:px-6">
            <Button size="sm" variant="ghost" onClick={() => setPicked(picked.size === list.data!.length ? new Set() : new Set(list.data!.map((p) => p.id)))}>{picked.size === list.data.length ? "Clear all" : "Select all"}</Button>
            <Button size="sm" variant="primary" disabled={picked.size === 0} icon={<Printer className="h-4 w-4" />} onClick={() => setSheet(list.data!.filter((p) => picked.has(p.id)).map(toLabel))}>Print selected ({picked.size})</Button>
          </div>
        )}
        <div className="divide-y divide-line/10">
          {list.data?.length === 0 && <p className="p-6 text-muted">Nothing here.</p>}
          {list.data?.map((p) => (
            <div key={p.id} className="flex items-center gap-3 p-4 sm:px-6">
              {status === "IN_STOCK" && <input type="checkbox" checked={picked.has(p.id)} onChange={() => flip(p.id)} className="h-5 w-5 shrink-0 accent-[var(--primary,#3b6a8f)]" aria-label={`Select ${p.code}`} />}
              <div className="min-w-0 flex-1"><div className="text-[16px] font-semibold">{p.productName}</div><div className="text-[14px] text-muted">{p.kind === "BOX" ? `Box of ${p.qty} ${p.unit}` : `1 ${p.unit}`}</div></div>
              <span className="font-mono text-[15px] tracking-wider">{p.code}</span>
              <Badge tone={p.status === "IN_STOCK" ? "green" : "muted"}>{p.kind === "BOX" ? "Box" : "Item"}</Badge>
              <button onClick={() => setSheet([toLabel(p)])} className="grid h-10 w-10 place-items-center rounded-xl border border-line/15 bg-panel" aria-label="Print label"><Printer className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
      </Card>
      {adding && <Make rows={sum.data ?? []} onClose={() => setAdding(false)} onMade={(l) => { setAdding(false); setSheet(l); }} />}
      {sheet && <LabelSheet labels={sheet} title="Barcode labels" onClose={() => setSheet(null)} />}
    </div>
  );
}

const Cell = ({ label, v }: { label: string; v: number }) => <div><div className="text-[13px] text-muted">{label}</div><div className="text-[20px] font-semibold">{v.toLocaleString("en-IN")}</div></div>;

type Kind = "BOX" | "ITEM" | "MATERIAL";
interface Tag { code: string; productName: string; unit: string }

function Make({ rows, onClose, onMade }: { rows: Row[]; onClose: () => void; onMade: (l: Label[]) => void }) {
  const { can } = useAuth();
  const mats = useQuery({ queryKey: ["packaging"], queryFn: () => api.get<{ materials: Mat[] }>("/packaging"), enabled: can("packaging.view"), refetchInterval: 15_000 });
  const [used, setUsed] = useState<UsedMaterial[]>([]);
  const [f, setF] = useState({ productId: "", materialId: "", kind: "BOX" as Kind, pieces: "100", count: "1" });
  const isMat = f.kind === "MATERIAL";
  const save = useAction(async () => {
    if (isMat) return (await api.post<Tag[]>("/packs/materials", { materialId: f.materialId, count: Number(f.count) || 1 })).map((t): Label => ({ code: t.code, name: t.productName, kind: "MATERIAL", qty: 1, unit: t.unit }));
    return (await api.post<Pack[]>("/packs", { productId: f.productId, kind: f.kind, pieces: f.kind === "BOX" ? Number(f.pieces) || 1 : 1, count: Number(f.count) || 1, materials: used })).map(toLabel);
  }, { invalidate: ["packs", "packaging"], success: "Barcodes made", onSuccess: onMade });
  const row = rows.find((r) => r.productId === f.productId);
  const mat = mats.data?.materials.find((m) => m.id === f.materialId);
  const need = (f.kind === "BOX" ? Number(f.pieces) || 1 : 1) * (Number(f.count) || 1);
  return (
    <Drawer open onClose={onClose} title="Make barcodes" subtitle={isMat ? "A barcode for a packing material. Scan it later to see the stock or use some." : "Pieces you give a barcode must be in stock and not already coded."}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button variant="primary" loading={save.isPending} disabled={isMat ? !f.materialId : !f.productId} onClick={() => save.mutate(undefined)}>Make and show labels</Button></>}>
      <div className="grid gap-4">
        <Field label="What is the barcode for"><Segmented value={f.kind} onChange={(kind) => setF({ ...f, kind })} options={[{ value: "BOX", label: "Sealed box" }, { value: "ITEM", label: "Single item" }, { value: "MATERIAL", label: "Packing material" }]} /></Field>
        {isMat ? (
          <Field label="Packing material" hint={mats.data?.materials.length === 0 ? "Add packing materials on the Packing page first." : undefined}>
            <Select value={f.materialId} onChange={(e) => setF({ ...f, materialId: e.target.value })}><option value="">Choose a packing material</option>{mats.data?.materials.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.qty.toLocaleString("en-IN")} {m.unit} in stock</option>)}</Select>
          </Field>
        ) : (
          <Field label="Item"><Select value={f.productId} onChange={(e) => setF({ ...f, productId: e.target.value })}><option value="">Choose an item</option>{rows.map((r) => <option key={r.productId} value={r.productId}>{r.name} · {r.loose.toLocaleString("en-IN")} {r.unit} free</option>)}</Select></Field>
        )}
        {f.kind === "BOX" && <Field label="Pieces in each box"><Input inputMode="numeric" value={f.pieces} onChange={(e) => setF({ ...f, pieces: e.target.value })} /></Field>}
        <Field label={f.kind === "BOX" ? "How many boxes" : "How many barcodes"}><Input inputMode="numeric" value={f.count} onChange={(e) => setF({ ...f, count: e.target.value })} /></Field>
        {isMat && mat && <div className="rounded-2xl bg-bg p-4 text-[15px]"><b>{mat.name}</b>: {mat.qty.toLocaleString("en-IN")} {mat.unit} in stock now{mat.low ? ", running low" : ""}. Stock is counted on the Packing page; the barcode only identifies it.</div>}
        {!isMat && row && (
          <div className={`rounded-2xl p-4 ${need > row.loose ? "bg-peach-soft" : "bg-bg"}`}>
            <div className="text-[15px] font-semibold">{row.name} stock now</div>
            <div className="mt-2 grid grid-cols-3 gap-2 text-center">
              <Cell label="In stock" v={row.onHand} /><Cell label="Already coded" v={row.inBoxes + row.taggedItems} /><Cell label="Free to code" v={row.loose} />
            </div>
            <div className={`mt-2 text-[14px] ${need > row.loose ? "font-semibold text-peach" : "text-muted"}`}>{need > row.loose ? `This needs ${need.toLocaleString("en-IN")} ${row.unit} but only ${row.loose.toLocaleString("en-IN")} are free.` : `This uses ${need.toLocaleString("en-IN")} ${row.unit}, leaving ${(row.loose - need).toLocaleString("en-IN")} free.`}</div>
          </div>
        )}
        {!isMat && f.kind === "BOX" && <MaterialsUsed value={used} onChange={setUsed} />}
      </div>
    </Drawer>
  );
}
