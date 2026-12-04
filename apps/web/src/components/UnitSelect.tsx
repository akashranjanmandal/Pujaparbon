"use client";
import { useState } from "react";
import { UNITS } from "@pp/shared";
import { Input, Select } from "@/components/ui/primitives";

/** A unit dropdown (kg, litre, pcs…) with an "Other" choice that lets him type his own. */
export function UnitSelect({ value, onChange }: { value: string; onChange: (u: string) => void }) {
  const known = (UNITS as readonly string[]).includes(value);
  const [custom, setCustom] = useState(!known);
  return (
    <div className="flex gap-2">
      <Select value={custom ? "__other" : value} onChange={(e) => { if (e.target.value === "__other") { setCustom(true); onChange(""); } else { setCustom(false); onChange(e.target.value); } }} aria-label="Unit">
        {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
        <option value="__other">Other…</option>
      </Select>
      {custom && <Input value={value} onChange={(e) => onChange(e.target.value.slice(0, 20))} placeholder="Type a unit" aria-label="Your own unit" />}
    </div>
  );
}
