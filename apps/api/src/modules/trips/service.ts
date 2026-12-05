import { and, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { allocateTrip, pctOver, tripTotals, type TripInput, type TripPaymentInput } from "@pp/shared";
import { partyIn, productsIn, requireBusiness } from "../../lib/isolation";
import { db } from "../../db/client";
import { businesses, parties, partyEntries, products, tenants, stockMovements, tripCosts, tripItems, trips } from "../../db/schema";
import { invoicePdf } from "../../lib/invoice";
import { audit } from "../../lib/audit";
import { newProductCode, newTripCode } from "../../lib/codes";
import { badRequest, conflict, notFound } from "../../lib/errors";
import type { AuthContext } from "../../lib/http";
import { levels, recordMovement } from "../stock/service";

type Ctx = Pick<AuthContext, "tenantId" | "userId">;

/** GST is added on top only when the price he typed excludes it; an included GST is already inside the price. */
const withGst = (linePaise: number, gstPct?: number, included?: boolean) => (gstPct && !included ? Math.round(linePaise * (1 + gstPct / 100)) : linePaise);

/**
 * Saving a buy: creates any new products (the owner invents categories as he goes), spreads the trip costs over the
 * items, adds stock at landed cost, and sets the selling prices he decided on. All in one transaction.
 */
export async function create(c: Ctx, input: TripInput) {
  await requireBusiness(db, c.tenantId, input.businessId);
  const supplier = input.supplierId ? await partyIn(db, c.tenantId, input.businessId, input.supplierId) : null;
  if (supplier && supplier.kind !== "SUPPLIER") throw badRequest(`${supplier.name} is a customer, not a shop you buy from`);
  await productsIn(db, c.tenantId, input.businessId, input.items.flatMap((i) => (i.productId ? [i.productId] : [])));
  const id = await db.transaction(async (tx) => {
    // Resolve every line to a product, creating new ones.
    const resolved: { productId: string; qty: number; linePaise: number; unitPricePaise: number; gstPct: number | null; gstIncluded: boolean }[] = [];
    const seen = new Set<string>();
    for (const item of input.items) {
      let productId = item.productId;
      if (productId) {
        const [p] = await tx.select({ id: products.id }).from(products).where(and(eq(products.id, productId), eq(products.tenantId, c.tenantId)));
        if (!p) throw notFound("Product");
      } else {
        const np = item.newProduct!;
        const [same] = await tx.select({ id: products.id }).from(products).where(and(eq(products.tenantId, c.tenantId), eq(products.businessId, input.businessId), eq(products.name, np.name), eq(products.category, np.category)));
        productId = same?.id;
        if (!productId) {
          [{ id: productId }] = await tx
            .insert(products)
            .values({ tenantId: c.tenantId, code: await newProductCode(tx, c.tenantId), name: np.name, category: np.category, unit: np.unit, businessId: input.businessId })
            .returning({ id: products.id });
        }
      }
      if (seen.has(productId!)) throw badRequest("The same product is listed twice. Combine them into one line.");
      seen.add(productId!);
      resolved.push({ productId: productId!, qty: item.qty, linePaise: withGst(item.linePaise, item.gstPct, item.gstIncluded), unitPricePaise: item.unitPricePaise, gstPct: item.gstPct || null, gstIncluded: !!item.gstPct && item.gstIncluded });
    }

    const lines = resolved.map((r) => ({ qty: r.qty, linePaise: r.linePaise }));
    const totals = tripTotals(lines, input.costs);
    const split = allocateTrip(lines, totals.costsPaise, input.basis);

    const [trip] = await tx
      .insert(trips)
      .values({
        tenantId: c.tenantId, code: await newTripCode(tx, c.tenantId), businessId: input.businessId, date: input.date, title: input.title ?? null, place: input.place ?? supplier?.name ?? null, supplierId: supplier?.id ?? null, notes: input.notes ?? null,
        basis: input.basis, itemsPaise: totals.itemsPaise, costsPaise: totals.costsPaise, totalPaise: totals.totalPaise, createdById: c.userId,
      })
      .returning();

    for (const cost of input.costs) {
      await tx.insert(tripCosts).values({ tripId: trip.id, kind: cost.kind, label: cost.label ?? null, amountPaise: cost.amountPaise, paidBy: cost.paidBy ?? null });
    }
    for (const [i, r] of resolved.entries()) {
      const s = split[i];
      await tx.insert(tripItems).values({
        tripId: trip.id, productId: r.productId, qty: r.qty, linePaise: r.linePaise, extraPaise: s.extraPaise, landedPaise: s.landedPaise,
        unitCostPaise: s.unitCostPaise, unitPricePaise: r.unitPricePaise, gstPct: r.gstPct, gstIncluded: r.gstIncluded,
      });
      await recordMovement(tx, c, { productId: r.productId, qty: r.qty, valuePaise: s.landedPaise, type: "BUY", refType: "trip", refId: trip.id, note: `Bought${input.place ? ` at ${input.place}` : ""}` });
      if (r.unitPricePaise > 0) await tx.update(products).set({ sellingPricePaise: r.unitPricePaise }).where(eq(products.id, r.productId));
    }
    if (supplier) {
      const paid = Math.min(input.paidPaise ?? totals.itemsPaise, totals.itemsPaise);
      const entry = { tenantId: c.tenantId, partyId: supplier.id, businessId: input.businessId, date: input.date, refType: "trip", refId: trip.id, createdById: c.userId };
      await tx.insert(partyEntries).values({ ...entry, kind: "BILL", amountPaise: totals.itemsPaise, note: "Bill for this buy" });
      if (paid > 0) await tx.insert(partyEntries).values({ ...entry, kind: "PAYMENT", amountPaise: paid, note: "Paid at the shop" });
    }
    await audit(tx, c, "trip.create", "trip", trip.id, { totalPaise: totals.totalPaise, items: resolved.length });
    return trip.id;
  });
  return get(c.tenantId, id);
}

/** What the shop is owed for this buy: the bill, what was paid, any settled discount, and what is still due. */
async function dueOf(tripId: string) {
  const rows = await db.select().from(partyEntries).where(and(eq(partyEntries.refType, "trip"), eq(partyEntries.refId, tripId))).orderBy(partyEntries.date, partyEntries.createdAt);
  const sum = (k: string) => rows.filter((r) => r.kind === k).reduce((a, r) => a + r.amountPaise, 0);
  const billPaise = sum("BILL");
  const paidPaise = sum("PAYMENT");
  const discountPaise = sum("DISCOUNT");
  return { billPaise, paidPaise, discountPaise, duePaise: rows.length ? billPaise - paidPaise - discountPaise : 0, payments: rows.filter((r) => r.kind !== "BILL").map((r) => ({ id: r.id, kind: r.kind, amountPaise: r.amountPaise, date: r.date })) };
}

async function openTrip(c: Ctx, id: string) {
  const [trip] = await db.select().from(trips).where(and(eq(trips.id, id), eq(trips.tenantId, c.tenantId)));
  if (!trip?.supplierId) throw notFound("Buy with a shop");
  return trip;
}

/** A later payment to the shop for this buy. It cannot go past what is due. */
export async function addPayment(c: Ctx, id: string, i: TripPaymentInput) {
  const trip = await openTrip(c, id);
  const { duePaise } = await dueOf(id);
  if (i.amountPaise > duePaise) throw badRequest("That is more than what is due on this buy");
  await db.insert(partyEntries).values({ tenantId: c.tenantId, partyId: trip.supplierId!, businessId: trip.businessId, kind: "PAYMENT", amountPaise: i.amountPaise, date: i.date, refType: "trip", refId: id, createdById: c.userId, note: "Paid later" });
  await audit(db, c, "trip.payment", "trip", id, { amountPaise: i.amountPaise });
  return get(c.tenantId, id);
}

/** Both sides agree to close the buy: whatever is still due is written off, and it counts as profit. */
export async function settle(c: Ctx, id: string, date: string) {
  const trip = await openTrip(c, id);
  const { duePaise } = await dueOf(id);
  if (duePaise <= 0) throw badRequest("Nothing is due on this buy");
  await db.insert(partyEntries).values({ tenantId: c.tenantId, partyId: trip.supplierId!, businessId: trip.businessId, kind: "DISCOUNT", amountPaise: duePaise, date, refType: "trip", refId: id, createdById: c.userId, note: "Settled with the shop" });
  await audit(db, c, "trip.settle", "trip", id, { discountPaise: duePaise });
  return get(c.tenantId, id);
}

export async function get(tenantId: string, ref: string) {
  const [trip] = await db.select().from(trips).where(and(eq(trips.tenantId, tenantId), sql`(${trips.id} = ${ref} or ${trips.code} = ${ref})`));
  if (!trip) throw notFound("Buy");
  const [items, costs] = await Promise.all([
    db
      .select({
        id: tripItems.id, productId: products.id, name: products.name, category: products.category, unit: products.unit, code: products.code, qty: tripItems.qty,
        linePaise: tripItems.linePaise, extraPaise: tripItems.extraPaise, landedPaise: tripItems.landedPaise, unitCostPaise: tripItems.unitCostPaise, unitPricePaise: tripItems.unitPricePaise, gstPct: tripItems.gstPct, gstIncluded: tripItems.gstIncluded,
      })
      .from(tripItems)
      .innerJoin(products, eq(products.id, tripItems.productId))
      .where(eq(tripItems.tripId, trip.id)),
    db.select().from(tripCosts).where(eq(tripCosts.tripId, trip.id)),
  ]);
  const lv = await levels(db, tenantId, items.map((i) => i.productId));
  const withStock = items.map((i) => ({ ...i, pct: pctOver(i.unitCostPaise, i.unitPricePaise), onHand: lv.get(i.productId)?.qty ?? 0 }));
  const sellValue = items.reduce((s, i) => s + i.qty * i.unitPricePaise, 0);
  const money = await dueOf(trip.id);
  return {
    ...trip, items: withStock, costs, ...money,
    expectedSalesPaise: sellValue,
    expectedProfitPaise: sellValue - trip.totalPaise,
    expectedMarginPct: pctOver(trip.totalPaise, sellValue),
  };
}

export async function list(tenantId: string, q: { from?: string; to?: string; businessId: string }) {
  const where = [eq(trips.tenantId, tenantId), eq(trips.businessId, q.businessId)];
  if (q.from) where.push(gte(trips.date, q.from));
  if (q.to) where.push(lte(trips.date, q.to));
  const rows = await db.select().from(trips).where(and(...where)).orderBy(desc(trips.date), desc(trips.createdAt)).limit(300);
  const ids = rows.map((r) => r.id);
  const counts = ids.length
    ? await db.select({ tripId: tripItems.tripId, items: sql<number>`count(*)`, units: sql<number>`sum(${tripItems.qty})` }).from(tripItems).where(inArray(tripItems.tripId, ids)).groupBy(tripItems.tripId)
    : [];
  const cm = new Map(counts.map((c) => [c.tripId, c]));
  const ents = ids.length ? await db.select({ tripId: partyEntries.refId, kind: partyEntries.kind, v: sql<number>`sum(${partyEntries.amountPaise})` }).from(partyEntries).where(and(eq(partyEntries.refType, "trip"), inArray(partyEntries.refId, ids))).groupBy(partyEntries.refId, partyEntries.kind) : [];
  const dueFor = (id: string) => {
    const mine = ents.filter((e) => e.tripId === id);
    if (!mine.length) return { duePaise: 0, settled: false };
    const sum = (k: string) => Number(mine.find((e) => e.kind === k)?.v ?? 0);
    return { duePaise: sum("BILL") - sum("PAYMENT") - sum("DISCOUNT"), settled: sum("DISCOUNT") > 0 };
  };
  const items = rows.map((r) => ({ ...r, itemCount: Number(cm.get(r.id)?.items ?? 0), units: Number(cm.get(r.id)?.units ?? 0), ...dueFor(r.id) }));
  return {
    items,
    totals: {
      trips: items.length,
      itemsPaise: items.reduce((s, i) => s + i.itemsPaise, 0),
      costsPaise: items.reduce((s, i) => s + i.costsPaise, 0),
      totalPaise: items.reduce((s, i) => s + i.totalPaise, 0),
      duePaise: items.reduce((s, i) => s + i.duePaise, 0),
    },
  };
}

/** Deleting a buy takes its stock back out. Refused if that stock has already been sold or counted away. */
export async function remove(c: Ctx, id: string) {
  await db.transaction(async (tx) => {
    const [trip] = await tx.select().from(trips).where(and(eq(trips.id, id), eq(trips.tenantId, c.tenantId)));
    if (!trip) throw notFound("Buy");
    const items = await tx.select().from(tripItems).where(eq(tripItems.tripId, id));
    const lv = await levels(tx, c.tenantId, items.map((i) => i.productId));
    for (const i of items) {
      if ((lv.get(i.productId)?.qty ?? 0) < i.qty) throw conflict("Part of this buy has already been sold or counted away, so it cannot be deleted.");
    }
    await tx.delete(stockMovements).where(and(eq(stockMovements.refType, "trip"), eq(stockMovements.refId, id)));
    await tx.delete(partyEntries).where(and(eq(partyEntries.refType, "trip"), eq(partyEntries.refId, id)));
    await tx.delete(tripItems).where(eq(tripItems.tripId, id));
    await tx.delete(tripCosts).where(eq(tripCosts.tripId, id));
    await tx.delete(trips).where(eq(trips.id, id));
    await audit(tx, c, "trip.delete", "trip", id, { totalPaise: trip.totalPaise });
  });
  return { ok: true };
}

/** The bill as a PDF. Made fresh each time, so it shows every payment and settlement made so far. */
export async function invoice(tenantId: string, ref: string) {
  const t = await get(tenantId, ref);
  const [[ten], [biz], sup] = await Promise.all([
    db.select({ name: tenants.name, address: tenants.address }).from(tenants).where(eq(tenants.id, tenantId)),
    db.select({ name: businesses.name }).from(businesses).where(eq(businesses.id, t.businessId ?? "")),
    t.supplierId ? db.select({ name: parties.name }).from(parties).where(eq(parties.id, t.supplierId)) : Promise.resolve([]),
  ]);
  const pdf = await invoicePdf({
    from: ten ?? { name: "Pujo Parbon" }, title: "PURCHASE BILL", number: t.code, date: t.date,
    partyLabel: "Bought from", partyName: sup[0]?.name ?? t.place ?? "Market", place: t.place && t.place !== sup[0]?.name ? t.place : null, business: biz?.name ?? "",
    rows: t.items.map((i) => ({ name: i.name, qty: i.qty, unit: i.unit, rate: Math.round(i.linePaise / Math.max(1, i.qty)), gst: i.gstPct ? `${i.gstPct}%${i.gstIncluded ? " incl" : ""}` : "-", amount: i.linePaise })),
    totalLabel: "Bill total", totalPaise: t.billPaise || t.items.reduce((a, i) => a + i.linePaise, 0),
    payments: t.payments.map((p) => ({ date: p.date, label: p.kind === "DISCOUNT" ? "Settled (discount)" : "Payment to the shop", amountPaise: p.amountPaise })),
    duePaise: t.duePaise, note: t.notes,
  });
  return { pdf, name: `buy-${t.code}.pdf` };
}
