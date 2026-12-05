import { footer, letterhead, newDoc, PDF, table } from "./pdf";

/** Helvetica has no rupee sign, so amounts print as "Rs. 1,25,000.00". */
export const rs = (paise: number) => `Rs. ${(paise / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export interface InvoiceData {
  from: { name: string; address?: string | null };
  title: string;
  number: string;
  date: string;
  partyLabel: string;
  partyName: string;
  place?: string | null;
  business: string;
  rows: { name: string; qty: number; unit: string; rate: number; gst: string; amount: number }[];
  totalLabel: string;
  totalPaise: number;
  /** Money movements shown under the items, oldest first. */
  payments: { date: string; label: string; amountPaise: number }[];
  duePaise: number;
  note?: string | null;
}

/** A tidy one-or-two page invoice: header, items table, totals, payment history, status. Built fresh each time, so it always shows today's payments. */
export async function invoicePdf(d: InvoiceData) {
  const { doc, done } = newDoc();
  const w = doc.page.width;
  letterhead(doc, d.from, d.title, `No. ${d.number}`);

  const meta: [string, string][] = [["Date", d.date], [d.partyLabel, d.partyName], ["Business", d.business], ...(d.place ? [["Place", d.place] as [string, string]] : [])];
  let y = doc.y;
  for (const [k, v] of meta) {
    doc.fillColor(PDF.muted).font("Helvetica").fontSize(9).text(k.toUpperCase(), 40, y, { width: 90 });
    doc.fillColor(PDF.ink).font("Helvetica-Bold").fontSize(11).text(v, 130, y - 1, { width: 280 });
    y += 18;
  }
  const settled = d.duePaise === 0;
  const stamp = settled ? "PAID" : d.payments.length ? "PART PAID" : "DUE";
  doc.roundedRect(w - 170, doc.y - meta.length * 18, 130, 34, 6).lineWidth(1.5).strokeColor(settled ? "#2F7D5B" : PDF.gold).stroke();
  doc.fillColor(settled ? "#2F7D5B" : PDF.gold).font("Helvetica-Bold").fontSize(15).text(stamp, w - 170, doc.y - meta.length * 18 + 10, { width: 130, align: "center" });
  doc.y = y + 10;

  table(doc, [
    { key: "n", label: "#", width: 26, align: "center" },
    { key: "name", label: "ITEM", width: 195 },
    { key: "qty", label: "QTY", width: 70, align: "right" },
    { key: "rate", label: "RATE", width: 80, align: "right" },
    { key: "gst", label: "GST", width: 52, align: "center" },
    { key: "amount", label: "AMOUNT", width: 92, align: "right" },
  ], d.rows.map((r, i) => ({ n: i + 1, name: r.name, qty: `${r.qty.toLocaleString("en-IN")} ${r.unit}`, rate: rs(r.rate), gst: r.gst, amount: rs(r.amount) })), doc.y);

  const line = (label: string, value: string, bold = false, color: string = PDF.ink) => {
    if (doc.y > doc.page.height - 90) doc.addPage();
    const yy = doc.y;
    doc.fillColor(PDF.muted).font("Helvetica").fontSize(10).text(label, w - 300, yy, { width: 130 });
    doc.fillColor(color).font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(bold ? 12 : 10.5).text(value, w - 170, yy, { width: 130, align: "right" });
    doc.y = yy + (bold ? 20 : 16);
  };
  doc.moveDown(0.3);
  line(d.totalLabel, rs(d.totalPaise), true);
  const paid = d.payments.filter((p) => p.label !== "Settled (discount)").reduce((s, p) => s + p.amountPaise, 0);
  const disc = d.payments.filter((p) => p.label === "Settled (discount)").reduce((s, p) => s + p.amountPaise, 0);
  line("Paid so far", rs(paid));
  if (disc) line("Settled (discount)", rs(disc));
  line("Balance due", rs(d.duePaise), true, d.duePaise ? PDF.gold : "#2F7D5B");

  if (d.payments.length) {
    doc.moveDown(1);
    doc.fillColor(PDF.red).font("Helvetica-Bold").fontSize(10).text("PAYMENTS", 40, doc.y);
    doc.moveDown(0.4);
    table(doc, [
      { key: "date", label: "DATE", width: 110 },
      { key: "label", label: "DETAILS", width: 260 },
      { key: "amount", label: "AMOUNT", width: 145, align: "right" },
    ], d.payments.map((p) => ({ date: p.date, label: p.label, amount: rs(p.amountPaise) })), doc.y);
  }
  if (d.note) { doc.moveDown(0.5); doc.fillColor(PDF.muted).font("Helvetica").fontSize(9).text(`Note: ${d.note}`, 40, doc.y, { width: w - 80 }); }
  doc.fillColor(PDF.muted).font("Helvetica").fontSize(8.5).text(`Printed on ${new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric" })}. Figures are as of today.`, 40, doc.y + 12);
  footer(doc, "Pujo Parbon");
  doc.end();
  return done;
}
