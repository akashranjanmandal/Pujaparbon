"use client";
import { useActiveBusiness } from "@/lib/business";
import { useQuery } from "@tanstack/react-query";
import { InvoiceButton } from "@/components/InvoiceButton";
import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Plus, ShoppingBasket } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { RangePicker, rangeFor, type RangeValue } from "@/components/ui/RangePicker";
import { Badge, Button, Empty } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { compactINR, fmtDate, formatINR } from "@/lib/format";

interface Trip { id: string; code: string; date: string; title: string | null; place: string | null; itemsPaise: number; costsPaise: number; totalPaise: number; itemCount: number; units: number; duePaise: number; settled: boolean }
interface Res { items: Trip[]; totals: { trips: number; itemsPaise: number; costsPaise: number; totalPaise: number; duePaise: number } }

export default function BuyHistory() {
  const [range, setRange] = useState<RangeValue>(rangeFor("last90"));
  const biz = useActiveBusiness();
  const { data, isLoading } = useQuery({ queryKey: ["trips", range.from, range.to, biz.id ?? ""], queryFn: () => api.get<Res>(`/trips?from=${range.from}&to=${range.to}${biz.id ? `&businessId=${biz.id}` : ""}`) });
  const t = data?.totals;
  return (
    <div>
      <PageHeader title="Buy history" subtitle="Every market trip: what you paid for the items, and what the trip itself cost."
        actions={<Link href="/buy/new"><Button variant="primary" icon={<Plus className="h-4 w-4" />}>New buy</Button></Link>} />
      <RangePicker value={range} onChange={setRange} presets={["month", "lastMonth", "last90", "year"]} className="mb-6" />
      {t && (
        <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
          {[["Trips", String(t.trips), "bg-primary-soft text-primary"], ["On items", compactINR(t.itemsPaise), "bg-lav-soft text-lav"], ["Due to shops", compactINR(t.duePaise), "bg-peach-soft text-peach"], ["Total put in", compactINR(t.totalPaise), "bg-panel text-primary"]].map(([l, v, c]) => (
            <div key={l} className={`rounded-2xl p-5 ${c}`}><div className="text-[14px] font-semibold">{l}</div><div className="display mt-1 text-[32px] leading-none text-text">{v}</div></div>
          ))}
        </div>
      )}
      {data?.items.length === 0 && <Empty icon={<ShoppingBasket />} title="No buys in this period" body="Record your next market trip to see it here." />}
      <div className="space-y-3">
        {isLoading && <div className="paar-card h-28 animate-pulse" />}
        {data?.items.map((r) => (
          <div key={r.id} className="paar-card p-5 transition hover:shadow-lift">
            <Link href={`/buy/${r.id}`} className="block">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate text-[19px] font-semibold">{r.place || r.title || "Buying trip"}</div>
                <div className="text-[14.5px] text-muted">{fmtDate(r.date, { day: "numeric", month: "short", year: "numeric" })} · {r.itemCount} {r.itemCount === 1 ? "item" : "items"} · {r.units.toLocaleString("en-IN")} pcs</div>
              </div>
              {r.settled ? <Badge tone="blue">Settled</Badge> : r.duePaise > 0 ? <Badge tone="orange">{formatINR(r.duePaise, { decimals: false })} due</Badge> : <Badge tone="green">Paid in full</Badge>}
            </div>
            <div className="mt-4 flex flex-wrap items-end gap-x-8 gap-y-3">
              <div><div className="text-[13.5px] text-muted">Total put in</div><div className="display text-[28px] leading-none">{formatINR(r.totalPaise, { decimals: false })}</div></div>
              <div><div className="text-[13.5px] text-muted">On items</div><div className="text-[17px] font-semibold">{formatINR(r.itemsPaise, { decimals: false })}</div></div>
              <div><div className="text-[13.5px] text-muted">Trip costs</div><div className="text-[17px] font-semibold">{formatINR(r.costsPaise, { decimals: false })}</div></div>
            </div>
            </Link>
            <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
              <InvoiceButton path={`/trips/${r.id}/invoice`} filename={`buy-${r.code}.pdf`} label="Invoice (PDF)" />
              <Link href={`/buy/${r.id}`} className="inline-flex items-center gap-1.5 rounded-xl bg-primary px-4 py-2.5 text-[15px] font-semibold text-white">Open <ArrowRight className="h-4 w-4" /></Link>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
