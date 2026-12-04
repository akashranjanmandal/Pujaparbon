"use client";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/primitives";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";

export interface UsedMaterial { id: string; qty: number }
interface Mat { id: string; name: string; unit: string; qty: number; low: boolean }

/** Every packing material with its live stock; type how much was used and it comes off stock when he saves. */
export function MaterialsUsed({ value, onChange }: { value: UsedMaterial[]; onChange: (v: UsedMaterial[]) => void }) {
  const { can } = useAuth();
  const { data } = useQuery({ queryKey: ["packaging"], queryFn: () => api.get<{ materials: Mat[] }>("/packaging"), enabled: can("packaging.view"), refetchInterval: 15_000 });
  if (!data) return null;
  const set = (id: string, raw: string) => { const qty = Math.max(0, Math.floor(Number(raw) || 0)); onChange([...value.filter((u) => u.id !== id), ...(qty ? [{ id, qty }] : [])]); };
  return (
    <div className="rounded-2xl bg-bg p-4">
      <div className="text-[15px] font-semibold">Packing materials used</div>
      <p className="text-[13.5px] text-muted">Type how much you used. It is taken off the stock below.</p>
      {data.materials.length === 0 ? <p className="mt-2 text-[14px] text-muted">No packing materials added yet.</p> : (
        <div className="mt-2 divide-y divide-line/10">
          {data.materials.map((m) => {
            const used = value.find((u) => u.id === m.id)?.qty ?? 0;
            return (
              <div key={m.id} className="flex items-center gap-3 py-2">
                <div className="min-w-0 flex-1"><div className="text-[15.5px] font-semibold">{m.name}</div><div className={used > m.qty ? "text-[13.5px] font-semibold text-sindoor" : m.low ? "text-[13.5px] font-semibold text-peach" : "text-[13.5px] text-muted"}>{used > m.qty ? "Not enough in stock" : `${m.qty.toLocaleString("en-IN")} ${m.unit} in stock${used ? ` · ${(m.qty - used).toLocaleString("en-IN")} left after` : ""}`}</div></div>
                <Input inputMode="numeric" value={used || ""} onChange={(e) => set(m.id, e.target.value)} placeholder="0" className="w-24" aria-label={`${m.name} used`} />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
