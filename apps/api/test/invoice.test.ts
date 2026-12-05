import { describe, expect, it } from "vitest";
import { makeTenant } from "./kit";

const pdf = (r: { body: Buffer; headers: Record<string, string> }) => ({ ok: r.body.subarray(0, 5).toString() === "%PDF-", type: r.headers["content-type"] });
const binary = (req: import("supertest").Test) => req.buffer(true).parse((res, cb) => { const c: Buffer[] = []; res.on("data", (d: Buffer) => c.push(d)); res.on("end", () => cb(null, Buffer.concat(c))); });

describe("invoices as PDF", () => {
  it("makes a buy invoice any time, with the place, and keeps working after payments and a settlement", async () => {
    const t = await makeTenant();
    const [biz] = (await t.asOwner.get("/api/v1/businesses")).body;
    const shop = await t.asOwner.post("/api/v1/dues").send({ businessId: biz.id, name: "Kumar Traders", kind: "SUPPLIER" });
    const buy = await t.asOwner.post("/api/v1/trips").send({ businessId: biz.id, date: "2026-11-10", place: "Barabazar", supplierId: shop.body.id, paidPaise: 300000, items: [{ newProduct: { name: "Cloth", category: "A", unit: "metre" }, qty: 100, linePaise: 1000000, gstPct: 5 }] });
    expect(buy.body.place).toBe("Barabazar");
    const get = () => binary(t.asOwner.get(`/api/v1/trips/${buy.body.id}/invoice`));
    expect(pdf(await get())).toMatchObject({ ok: true, type: "application/pdf" });
    await t.asOwner.post(`/api/v1/trips/${buy.body.id}/payments`).send({ amountPaise: 200000, date: "2026-11-12" });
    expect(pdf(await get()).ok).toBe(true);
    await t.asOwner.post(`/api/v1/trips/${buy.body.id}/settle`);
    expect(pdf(await get()).ok).toBe(true);
  });

  it("makes a sale invoice, and keeps other people's sales out of reach", async () => {
    const t = await makeTenant();
    const [biz] = (await t.asOwner.get("/api/v1/businesses")).body;
    const buy = await t.asOwner.post("/api/v1/trips").send({ businessId: biz.id, date: "2026-11-10", items: [{ newProduct: { name: "Bottle", category: "A" }, qty: 50, linePaise: 50000, unitPricePaise: 2000 }] });
    const sale = await t.asOwner.post("/api/v1/sales").send({ businessId: biz.id, channel: "SHOP", date: "2026-11-11", items: [{ productId: buy.body.items[0].productId, qty: 2, unitPricePaise: 2000 }] });
    expect(pdf(await binary(t.asOwner.get(`/api/v1/sales/${sale.body.id}/invoice`))).ok).toBe(true);
    const other = await makeTenant();
    expect((await other.asOwner.get(`/api/v1/sales/${sale.body.id}/invoice`)).status).toBe(404);
    expect((await other.asOwner.get(`/api/v1/trips/${buy.body.id}/invoice`)).status).toBe(404);
  });
});
