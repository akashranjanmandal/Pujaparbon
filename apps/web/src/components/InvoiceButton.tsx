"use client";
import { useState } from "react";
import { FileDown } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/primitives";
import { download } from "@/lib/api";

/** Downloads the invoice PDF. It is made fresh each time, so it always shows the payments made so far. */
export function InvoiceButton({ path, filename, label = "Download invoice (PDF)", icon = true, variant = "outline" }: { path: string; filename: string; label?: string; icon?: boolean; variant?: "outline" | "primary" | "ghost" }) {
  const [busy, setBusy] = useState(false);
  return (
    <Button variant={variant} loading={busy} icon={icon ? <FileDown className="h-4 w-4" /> : undefined} onClick={async () => { setBusy(true); try { await download(path, filename); } catch (e) { toast.error((e as Error).message || "Could not make the invoice"); } finally { setBusy(false); } }}>{label}</Button>
  );
}
