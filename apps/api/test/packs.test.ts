import { describe, expect, it } from "vitest";
import { makeTenant } from "./kit";

async function stocked() {
  const t = await makeTenant();
  const [biz] = (await t.asOwner.get("/api/v1/businesses")).body;
  const buy = await t.asOwner.post("/api/v1/trips").send({ businessId: biz.id, date: "2026-11-10", items: [{ newProduct: { name: "Bottle", category: "A" }, qty: 1000, linePaise: 1000000, unitPricePaise: 2000 }] });
  const productId = buy.body.items[0].productId;
  const make = (kind: string, pieces: number, count: number) => t.asOwner.post("/api/v1/packs").send({ businessId: biz.id, productId, kind, pieces, count });
  const sum = async () => (await t.asOwner.get(`/api/v1/packs/summary?businessId=${biz.id}`)).body[0];
  return { t, biz, productId, make, sum };
}

describe("boxes and barcodes", () => {
  it("makes sealed boxes and single-item barcodes without coding more than is in stock", async () => {
    const { make, sum } = await stocked();
    const boxes = await make("BOX", 100, 5);
    expect(boxes.status).toBe(201);
    expect(boxes.body).toHaveLength(5);
    expect(boxes.body[0].code).toMatch(/^B[A-Z0-9]{6}$/);
    expect((await make("ITEM", 1, 100)).body[0].code).toMatch(/^I[A-Z0-9]{6}$/);
    expect(await sum()).toMatchObject({ onHand: 1000, boxes: 5, inBoxes: 500, taggedItems: 100, loose: 400 });
    expect((await make("BOX", 100, 5)).status).toBe(400); // only 400 left to code
  });

  it("opens a box fully: the box is retired and every piece gets its own barcode", async () => {
    const { t, make, sum } = await stocked();
    const [box] = (await make("BOX", 100, 1)).body;
    const r = await t.asOwner.post(`/api/v1/packs/${box.id}/open`).send({ take: 100 });
    expect(r.body.items).toHaveLength(100);
    expect(r.body.resealed).toBeNull();
    expect((await t.asOwner.get(`/api/v1/packs/code/${box.code}`)).body.status).toBe("OPENED");
    expect(await sum()).toMatchObject({ boxes: 0, taggedItems: 100 });
    expect((await t.asOwner.post(`/api/v1/packs/${box.id}/open`).send({ take: 1 })).status).toBe(409);
  });

  it("opens a box partly: only that many barcodes, and the rest is sealed under a new box barcode", async () => {
    const { t, make, sum } = await stocked();
    const [box] = (await make("BOX", 100, 1)).body;
    const r = await t.asOwner.post(`/api/v1/packs/${box.id}/open`).send({ take: 30 });
    expect(r.body.items).toHaveLength(30);
    expect(r.body.resealed).toMatchObject({ kind: "BOX", qty: 70, status: "IN_STOCK" });
    expect(r.body.resealed.code).not.toBe(box.code);
    expect(await sum()).toMatchObject({ boxes: 1, inBoxes: 70, taggedItems: 30 });
    expect((await t.asOwner.post(`/api/v1/packs/${r.body.resealed.id}/open`).send({ take: 71 })).status).toBe(400);
  });

  it("sells by scanning: a box takes all its pieces out of stock, and it cannot be sold twice", async () => {
    const { t, biz, make, sum } = await stocked();
    const [box] = (await make("BOX", 100, 1)).body;
    const [item] = (await make("ITEM", 1, 1)).body;
    const sold = await t.asOwner.post(`/api/v1/packs/${box.id}/sell`).send({});
    expect(sold.body.totalPaise).toBe(100 * 2000);
    expect((await t.asOwner.post(`/api/v1/packs/${box.id}/sell`).send({})).status).toBe(409);
    await t.asOwner.post(`/api/v1/packs/${item.id}/sell`).send({});
    expect(await sum()).toMatchObject({ onHand: 899, boxes: 0, taggedItems: 0 });
    expect((await t.asOwner.get(`/api/v1/packs?businessId=${biz.id}&status=SOLD`)).body).toHaveLength(2);
  });

  it("keeps employees out", async () => {
    const { t } = await stocked();
    expect((await t.asStaff.get("/api/v1/packs/code/BXXXXXX")).status).toBe(403);
  });

  it("takes packing materials out of stock when boxes are made or opened, never below zero", async () => {
    const { t, biz, productId, make } = await stocked();
    const tape = (await t.asOwner.post("/api/v1/packaging/materials").send({ businessId: biz.id, name: "Tape", qty: 10, unit: "roll" })).body;
    const left = async () => (await t.asOwner.get(`/api/v1/packaging?businessId=${biz.id}`)).body.materials.find((m: { name: string }) => m.name === "Tape").qty;
    const made = await t.asOwner.post("/api/v1/packs").send({ businessId: biz.id, productId, kind: "BOX", pieces: 10, count: 2, materials: [{ id: tape.id, qty: 4 }] });
    expect(made.status).toBe(201);
    expect(await left()).toBe(6);
    const over = await t.asOwner.post("/api/v1/packs").send({ businessId: biz.id, productId, kind: "BOX", pieces: 10, count: 1, materials: [{ id: tape.id, qty: 7 }] });
    expect(over.status).toBe(400);
    expect(await left()).toBe(6);
    await t.asOwner.post(`/api/v1/packs/${made.body[0].id}/open`).send({ take: 4, materials: [{ id: tape.id, qty: 1 }] });
    expect(await left()).toBe(5);
    void make;
  });

  it("gives packing materials their own barcodes; scanning shows live stock and using some takes it off", async () => {
    const { t, biz } = await stocked();
    const wrap = (await t.asOwner.post("/api/v1/packaging/materials").send({ businessId: biz.id, name: "Bubble wrap", qty: 8, unit: "roll" })).body;
    const tags = await t.asOwner.post("/api/v1/packs/materials").send({ businessId: biz.id, materialId: wrap.id, count: 2 });
    expect(tags.status).toBe(201);
    expect(tags.body[0].code).toMatch(/^M[A-Z0-9]{6}$/);
    const hit = (await t.asOwner.get(`/api/v1/packs/code/${tags.body[0].code}`)).body;
    expect(hit).toMatchObject({ kind: "MATERIAL", productName: "Bubble wrap", stock: 8, unit: "roll" });
    expect((await t.asOwner.post(`/api/v1/packs/code/${tags.body[0].code}/use`).send({ qty: 3 })).body.left).toBe(5);
    expect((await t.asOwner.post(`/api/v1/packs/code/${tags.body[1].code}/use`).send({ qty: 9 })).status).toBe(400);
  });
});
