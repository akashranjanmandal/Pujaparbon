import { and, desc, eq, sql } from "drizzle-orm";
import type { z } from "zod";
import type { packCreateSchema } from "@pp/shared";
import { db, type Executor } from "../../db/client";
import { materialTags, packagingMaterials, packs, products } from "../../db/schema";
import { audit } from "../../lib/audit";
import { newMaterialCode, newPackCode } from "../../lib/codes";
import { badRequest, conflict, notFound } from "../../lib/errors";
import type { AuthContext } from "../../lib/http";
import { productsIn, requireBusiness } from "../../lib/isolation";
import { levels } from "../stock/service";
import { createSale } from "../trade/service";

type Ctx = AuthContext;

/** Pieces of a product that already carry a barcode (sealed boxes plus single items on the shelf). */
async function coded(ex: Executor, tenantId: string, productId: string) {
  const [r] = await ex.select({ n: sql<number>`coalesce(sum(${packs.qty}), 0)` }).from(packs).where(and(eq(packs.tenantId, tenantId), eq(packs.productId, productId), eq(packs.status, "IN_STOCK")));
  return Number(r.n);
}

async function make(ex: Executor, c: Ctx, o: { businessId: string; productId: string; kind: "BOX" | "ITEM"; qty: number; count: number; parentId?: string }) {
  const out: (typeof packs.$inferSelect)[] = [];
  for (let i = 0; i < o.count; i++) {
    const [p] = await ex.insert(packs).values({ tenantId: c.tenantId, businessId: o.businessId, code: await newPackCode(ex, c.tenantId, o.kind), kind: o.kind, productId: o.productId, qty: o.qty, parentId: o.parentId ?? null }).returning();
    out.push(p);
  }
  return out;
}

/** Take packing materials (tape, wrap, covers...) out of stock for this job. Never goes below zero. */
async function useMaterials(ex: Executor, tenantId: string, businessId: string, used: { id: string; qty: number }[]) {
  for (const u of used) {
    const [m] = await ex.select().from(packagingMaterials).where(and(eq(packagingMaterials.id, u.id), eq(packagingMaterials.tenantId, tenantId), eq(packagingMaterials.businessId, businessId)));
    if (!m) throw notFound("Packing material");
    if (u.qty > m.qty) throw badRequest(`Only ${m.qty} ${m.unit} of ${m.name} left. You used ${u.qty}.`);
    await ex.update(packagingMaterials).set({ qty: m.qty - u.qty, updatedAt: new Date() }).where(eq(packagingMaterials.id, m.id));
  }
}

/** Make boxes or single-item barcodes. The pieces must really be in stock and not already coded. */
export async function create(c: Ctx, i: z.infer<typeof packCreateSchema>) {
  await requireBusiness(db, c.tenantId, i.businessId);
  await productsIn(db, c.tenantId, i.businessId, [i.productId]);
  const each = i.kind === "ITEM" ? 1 : i.pieces;
  return db.transaction(async (tx) => {
    const onHand = (await levels(tx, c.tenantId, [i.productId])).get(i.productId)?.qty ?? 0;
    const free = onHand - (await coded(tx, c.tenantId, i.productId));
    if (each * i.count > free) throw badRequest(`Only ${Math.max(0, free)} pieces are not yet in a box or tagged. You asked for ${each * i.count}.`);
    await useMaterials(tx, c.tenantId, i.businessId, i.materials);
    const made = await make(tx, c, { businessId: i.businessId, productId: i.productId, kind: i.kind, qty: each, count: i.count });
    await audit(tx, c, "pack.create", "product", i.productId, { kind: i.kind, count: i.count, each });
    return made;
  });
}

const view = (p: typeof packs.$inferSelect, name: string, unit: string, sellingPricePaise: number) => ({ ...p, productName: name, unit, sellingPricePaise });

export async function byCode(tenantId: string, code: string) {
  const [tag] = await db.select({ t: materialTags, m: packagingMaterials }).from(materialTags).innerJoin(packagingMaterials, eq(packagingMaterials.id, materialTags.materialId)).where(and(eq(materialTags.tenantId, tenantId), eq(materialTags.code, code.trim().toUpperCase())));
  if (tag) return { kind: "MATERIAL" as const, id: tag.t.id, code: tag.t.code, materialId: tag.m.id, productName: tag.m.name, unit: tag.m.unit, stock: tag.m.qty, low: tag.m.qty <= tag.m.minQty, status: "IN_STOCK", qty: 1, sellingPricePaise: 0, productId: "" };
  const [r] = await db.select({ p: packs, name: products.name, unit: products.unit, price: products.sellingPricePaise }).from(packs).innerJoin(products, eq(products.id, packs.productId)).where(and(eq(packs.tenantId, tenantId), eq(packs.code, code.trim().toUpperCase())));
  if (!r) throw notFound("Barcode");
  return view(r.p, r.name, r.unit, r.price);
}

export async function list(tenantId: string, q: { businessId: string; status?: string; productId?: string }) {
  const where = [eq(packs.tenantId, tenantId), eq(packs.businessId, q.businessId)];
  if (q.productId) where.push(eq(packs.productId, q.productId));
  where.push(q.status === "ALL" ? sql`1 = 1` : eq(packs.status, (q.status as "IN_STOCK" | "OPENED" | "SOLD") || "IN_STOCK"));
  const rows = await db.select({ p: packs, name: products.name, unit: products.unit, price: products.sellingPricePaise }).from(packs).innerJoin(products, eq(products.id, packs.productId)).where(and(...where)).orderBy(desc(packs.createdAt)).limit(500);
  return rows.map((r) => view(r.p, r.name, r.unit, r.price));
}

/** Per product: pieces on hand, in sealed boxes, tagged as single items, and loose (no barcode yet). */
export async function summary(tenantId: string, businessId: string) {
  const prods = await db.select({ id: products.id, name: products.name, unit: products.unit }).from(products).where(and(eq(products.tenantId, tenantId), eq(products.businessId, businessId)));
  const lv = await levels(db, tenantId, prods.map((p) => p.id));
  const rows = await db.select({ productId: packs.productId, kind: packs.kind, boxes: sql<number>`count(*)`, pieces: sql<number>`sum(${packs.qty})` }).from(packs).where(and(eq(packs.tenantId, tenantId), eq(packs.businessId, businessId), eq(packs.status, "IN_STOCK"))).groupBy(packs.productId, packs.kind);
  return prods
    .map((p) => {
      const onHand = lv.get(p.id)?.qty ?? 0;
      const get = (k: string) => rows.find((r) => r.productId === p.id && r.kind === k);
      const inBoxes = Number(get("BOX")?.pieces ?? 0), items = Number(get("ITEM")?.pieces ?? 0);
      return { productId: p.id, name: p.name, unit: p.unit, onHand, boxes: Number(get("BOX")?.boxes ?? 0), inBoxes, taggedItems: items, loose: onHand - inBoxes - items };
    })
    .filter((r) => r.onHand > 0 || r.boxes || r.taggedItems);
}

/**
 * Open a sealed box and take `take` pieces out. Each piece gets its own barcode. If pieces are left, the box is sealed
 * again under a NEW barcode; if the box is empty it is simply retired.
 */
export async function open(c: Ctx, id: string, take: number, materials: { id: string; qty: number }[] = []) {
  return db.transaction(async (tx) => {
    const [box] = await tx.select().from(packs).where(and(eq(packs.id, id), eq(packs.tenantId, c.tenantId)));
    if (!box) throw notFound("Box");
    if (box.kind !== "BOX") throw badRequest("Only a sealed box can be opened");
    if (box.status !== "IN_STOCK") throw conflict("This box was already opened or sold");
    if (take > box.qty) throw badRequest(`This box only holds ${box.qty}`);
    await useMaterials(tx, c.tenantId, box.businessId, materials);
    await tx.update(packs).set({ status: "OPENED", closedAt: new Date() }).where(eq(packs.id, id));
    const items = await make(tx, c, { businessId: box.businessId, productId: box.productId, kind: "ITEM", qty: 1, count: take, parentId: box.id });
    const resealed = take < box.qty ? (await make(tx, c, { businessId: box.businessId, productId: box.productId, kind: "BOX", qty: box.qty - take, count: 1, parentId: box.id }))[0] : null;
    await audit(tx, c, "pack.open", "pack", id, { took: take, left: box.qty - take });
    return { items, resealed };
  });
}

/** Sell a scanned box or item at the item's selling price (or a price given now). */
export async function sell(c: Ctx, id: string, unitPricePaise?: number) {
  const [pack] = await db.select().from(packs).where(and(eq(packs.id, id), eq(packs.tenantId, c.tenantId)));
  if (!pack) throw notFound("Barcode");
  if (pack.status !== "IN_STOCK") throw conflict(pack.status === "SOLD" ? "This has already been sold" : "This box was opened. Scan one of its items or the new box.");
  const [pr] = await db.select({ price: products.sellingPricePaise }).from(products).where(eq(products.id, pack.productId));
  const price = unitPricePaise ?? pr?.price ?? 0;
  if (price <= 0) throw badRequest("Set a selling price for this item first");
  // Claim the pack first so a double scan cannot sell it twice.
  const claim = await db.update(packs).set({ status: "SOLD", closedAt: new Date() }).where(and(eq(packs.id, id), eq(packs.status, "IN_STOCK")));
  if (claim.rowsAffected !== 1) throw conflict("This has already been sold");
  try {
    const sale = await createSale(c, { businessId: pack.businessId, channel: "SHOP", date: new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10), items: [{ productId: pack.productId, qty: pack.qty, unitPricePaise: price }], note: `Sold by scanning ${pack.code}` });
    await db.update(packs).set({ saleId: sale.id }).where(eq(packs.id, id));
    return { ok: true, saleId: sale.id, totalPaise: sale.totalPaise };
  } catch (e) {
    await db.update(packs).set({ status: "IN_STOCK", closedAt: null }).where(eq(packs.id, id));
    throw e;
  }
}

/** Make barcodes for a packing material. They are labels only; the stock count lives on the material. */
export async function tagMaterial(c: Ctx, i: { businessId: string; materialId: string; count: number }) {
  await requireBusiness(db, c.tenantId, i.businessId);
  const [m] = await db.select().from(packagingMaterials).where(and(eq(packagingMaterials.id, i.materialId), eq(packagingMaterials.tenantId, c.tenantId), eq(packagingMaterials.businessId, i.businessId)));
  if (!m) throw notFound("Packing material");
  return db.transaction(async (tx) => {
    const out = [];
    for (let n = 0; n < i.count; n++) {
      const [t] = await tx.insert(materialTags).values({ tenantId: c.tenantId, businessId: i.businessId, materialId: m.id, code: await newMaterialCode(tx, c.tenantId) }).returning();
      out.push({ kind: "MATERIAL" as const, id: t.id, code: t.code, materialId: m.id, productName: m.name, unit: m.unit, stock: m.qty });
    }
    await audit(tx, c, "pack.tag-material", "packaging", m.id, { count: i.count });
    return out;
  });
}

/** Scan a material's barcode and use some of it: the stock goes down, never below zero. */
export async function useByCode(c: Ctx, code: string, qty: number) {
  const hit = await byCode(c.tenantId, code);
  if (hit.kind !== "MATERIAL") throw badRequest("This is not a packing material barcode");
  return db.transaction(async (tx) => {
    const [bid] = await tx.select({ b: materialTags.businessId }).from(materialTags).where(eq(materialTags.id, hit.id));
    await useMaterials(tx, c.tenantId, bid.b, [{ id: hit.materialId, qty }]);
    await audit(tx, c, "pack.use-material", "packaging", hit.materialId, { qty });
    return { ok: true, left: hit.stock - qty };
  });
}
