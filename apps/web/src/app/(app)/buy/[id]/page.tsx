"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, Trash2 } from "lucide-react";
import { formatINR } from "@pp/shared";
import { Loader } from "@/components/ui/Loader";
import { Table } from "@/components/ui/Table";
import { InvoiceButton } from "@/components/InvoiceButton";
import { Badge, Button, Card, Field, Input, ProductGlyphRow } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { cn } from "@/lib/cn";
import { fmtDate, todayKey } from "@/lib/format";
import { paise } from "@/lib/money";
import { useAction } from "@/lib/hooks";

interface Trip {
  id: string; code: string; date: string; title: string | null; place: string | null; notes: string | null; basis: "VALUE" | "QTY"; itemsPaise: number; costsPaise: number; totalPaise: number;
  expectedSalesPaise: number; expectedProfitPaise: number; expectedMarginPct: number;
  supplierId: string | null; billPaise: number; paidPaise: number; discountPaise: number; duePaise: number; payments: { id: string; kind: string; amountPaise: number; date: string }[];
  items: { id: string; productId: string; name: string; category: string; qty: number; linePaise: number; extraPaise: number; landedPaise: number; unitCostPaise: number; unitPricePaise: number; pct: number; onHand: number; gstPct: number | null; gstIncluded: boolean }[];
  costs: { id: string; kind: string; label: string | null; amountPaise: number; paidBy: string | null }[];
}

export default function BuyDetail() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { data: t } = useQuery({ queryKey: ["trip", id], queryFn: () => api.get<Trip>(`/trips/${id}`) });
  const [amt, setAmt] = useState("");
  const [payDate, setPayDate] = useState(todayKey());
  const pay = useAction(() => api.post(`/trips/${id}/payments`, { amountPaise: paise(amt), date: payDate }), { success: "Payment saved", invalidate: ["trip", "dues", "trips"], onSuccess: () => setAmt("") });
  const settle = useAction(() => api.post(`/trips/${id}/settle`, {}), { success: "Settled. The leftover is now part of your profit.", invalidate: ["trip", "dues", "trips", "accounts"] });
  const remove = useAction(() => api.del(`/trips/${t!.id}`), { success: "Buy deleted and its stock taken back out", invalidate: ["trips", "products"], onSuccess: () => router.push("/buy") });
  if (!t) return <Loader />;
  return (
    <div className="space-y-6">
      <button onClick={() => router.push("/buy")} className="flex items-center gap-2 text-[15px] text-muted hover:text-text"><ArrowLeft className="h-4 w-4" /> Buy history</button>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <div className="eyebrow">{fmtDate(t.date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</div>
          <h1 className="display mt-1 text-[36px] leading-tight">{t.place || t.title || "Buying trip"}</h1>
          {t.supplierId && <div className="mt-2">{t.duePaise > 0 ? <Badge tone="orange">{formatINR(t.duePaise, { decimals: false })} still due</Badge> : t.discountPaise > 0 ? <Badge tone="blue">Settled</Badge> : <Badge tone="green">Paid in full</Badge>}</div>}
          {t.notes && <p className="mt-2 max-w-xl text-[16px] text-muted">{t.notes}</p>}
          <div className="mt-4 flex flex-wrap gap-2">
            <InvoiceButton path={`/trips/${t.id}/invoice`} filename={`buy-${t.code}.pdf`} />
            <Button variant="danger" icon={<Trash2 className="h-4 w-4" />} onClick={() => confirm("Delete this buy? Its stock will be taken back out.") && remove.mutate(undefined)}>Delete</Button>
          </div>
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Tile label="Paid for the items" value={formatINR(t.itemsPaise, { decimals: false })} tone="bg-lav-soft text-lav" />
        <Tile label="Trip costs" value={formatINR(t.costsPaise, { decimals: false })} tone="bg-peach-soft text-peach" />
        <Tile label="Total put in" value={formatINR(t.totalPaise, { decimals: false })} tone="bg-primary-soft text-primary" />
        <Tile label="Expected profit" value={formatINR(t.expectedProfitPaise, { decimals: false })} sub={t.expectedSalesPaise ? `${t.expectedMarginPct}% on ${formatINR(t.expectedSalesPaise, { decimals: false })}, before fees` : "Set prices to see this"} tone="bg-panel text-leaf" />
      </div>

      {t.supplierId && (
        <Card title={`Payment to ${t.place ?? "the shop"}`} subtitle="Pay in parts. If you and the shop agree to settle, the leftover is written off and counts as profit.">
          <div className="space-y-5 p-5 sm:p-6">
            <div className="grid gap-3 sm:grid-cols-4">
              {([["Bill", t.billPaise, ""], ["Paid", t.paidPaise, "text-leaf"], ["Settled off", t.discountPaise, "text-primary"], ["Still due", t.duePaise, t.duePaise > 0 ? "text-peach" : "text-leaf"]] as const).map(([k, v, c]) => (
                <div key={k} className="rounded-2xl bg-bg2 p-4"><div className="text-[14px] text-muted">{k}</div><div className={cn("display mt-1 text-[26px] leading-none", c)}>{formatINR(v, { decimals: false })}</div></div>
              ))}
            </div>
            {t.payments.length > 0 && <ul className="divide-y divide-line/10 text-[15px]">{t.payments.map((p) => <li key={p.id} className="flex justify-between py-2"><span>{fmtDate(p.date, { day: "numeric", month: "short", year: "numeric" })} · {p.kind === "DISCOUNT" ? "Settled off" : "Paid"}</span><b>{formatINR(p.amountPaise, { decimals: false })}</b></li>)}</ul>}
            {t.duePaise > 0 && (
              <div className="flex flex-wrap items-end gap-3">
                <Field label="Pay now (₹)"><Input inputMode="decimal" value={amt} onChange={(e) => setAmt(e.target.value)} placeholder={String(t.duePaise / 100)} className="w-36" /></Field>
                <Field label="Date"><Input type="date" value={payDate} max={todayKey()} onChange={(e) => setPayDate(e.target.value)} /></Field>
                <Button variant="primary" loading={pay.isPending} disabled={paise(amt) <= 0 || paise(amt) > t.duePaise} onClick={() => pay.mutate(undefined)}>Save payment</Button>
                <Button className="ml-auto" onClick={() => confirm(`Settle with the shop? The ${formatINR(t.duePaise, { decimals: false })} still due will be written off and added to your profit.`) && settle.mutate(undefined)}>Settle the rest ({formatINR(t.duePaise, { decimals: false })})</Button>
              </div>
            )}
          </div>
        </Card>
      )}

      <Card title="What you bought" subtitle={`Trip costs were shared ${t.basis === "VALUE" ? "by money paid" : "by pieces"}.`} plain className="overflow-hidden">
        <Table rows={t.items} columns={[
          { key: "name", header: "Item", cell: (i) => <Link href={`/products/${i.productId}`}><ProductGlyphRow name={i.name} sub={i.category} /></Link> },
          { key: "qty", header: "Pieces", align: "right", cell: (i) => i.qty.toLocaleString("en-IN") },
          { key: "paid", header: "Paid", align: "right", cell: (i) => <span>{formatINR(i.linePaise, { decimals: false })}{i.gstPct ? <span className="block text-[12.5px] text-muted">{i.gstIncluded ? "incl." : "+"} {Math.round(i.gstPct * 100) / 100}% GST</span> : null}</span> },
          { key: "extra", header: "Trip share", align: "right", cell: (i) => `+ ${formatINR(i.extraPaise, { decimals: false })}` },
          { key: "unit", header: "Real cost each", align: "right", cell: (i) => <b>{formatINR(i.unitCostPaise)}</b> },
          { key: "price", header: "Your price", align: "right", cell: (i) => (i.unitPricePaise ? <span><b>{formatINR(i.unitPricePaise)}</b> <Badge tone={i.pct >= 0 ? "green" : "orange"}>{i.pct >= 0 ? "+" : ""}{i.pct}%</Badge></span> : <span className="text-muted">Not set</span>) },
          { key: "stock", header: "In stock now", align: "right", cell: (i) => <span className={cn(i.onHand === 0 && "text-sindoor")}>{i.onHand.toLocaleString("en-IN")}</span> },
        ]} />
      </Card>

      <Card title="What the trip cost" plain className="overflow-hidden">
        <Table rows={t.costs} empty={<div className="px-6 py-8 text-center text-[15px] text-muted">No trip costs were recorded.</div>} columns={[
          { key: "kind", header: "Type", cell: (c) => <b>{c.kind}</b> },
          { key: "label", header: "Note", cell: (c) => <span className="text-muted">{c.label ?? "—"}</span> },
          { key: "by", header: "Paid by", cell: (c) => <span className="text-muted">{c.paidBy ?? "—"}</span> },
          { key: "amt", header: "Amount", align: "right", cell: (c) => formatINR(c.amountPaise, { decimals: false }) },
        ]} />
      </Card>
    </div>
  );
}

const Tile = ({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone: string }) => (
  <div className={`rounded-2xl p-5 ${tone}`}><div className="text-[14px] font-semibold">{label}</div><div className="display mt-1 text-[30px] leading-none text-text">{value}</div>{sub && <div className="mt-2 text-[13.5px] text-text/60">{sub}</div>}</div>
);
