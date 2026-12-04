import { sql } from "drizzle-orm";
import { ATTENDANCE_STATUSES } from "@pp/shared";
import { blob, index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Seller OS schema (libSQL / Turso).
 * Rules: every business row carries tenantId; money is integer paise; dates are IST "YYYY-MM-DD" text;
 * stock is a ledger (stock_movements) with a paise value on every row, so stock value is always SUM(value).
 */

const pk = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const tenant = () => text("tenant_id").notNull().references(() => tenants.id);
const createdAt = () => integer("created_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date());

export const tenants = sqliteTable("tenants", {
  id: pk(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  address: text("address"),
  geofenceLat: real("geofence_lat").notNull(),
  geofenceLng: real("geofence_lng").notNull(),
  geofenceRadiusM: integer("geofence_radius_m").notNull().default(100),
  shiftStart: text("shift_start").notNull().default("10:00"),
  shiftEnd: text("shift_end").notNull().default("19:00"),
  lateGraceMin: integer("late_grace_min").notNull().default(10),
  selfieRetentionDays: integer("selfie_retention_days").notNull().default(90),
  leaveCl: integer("leave_cl").notNull().default(6),
  leaveSick: integer("leave_sick").notNull().default(6),
  leaveEarned: integer("leave_earned").notNull().default(6),
  createdAt: createdAt(),
});

export const users = sqliteTable(
  "users",
  {
    id: pk(),
    tenantId: tenant(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    passwordHash: text("password_hash").notNull(),
    role: text("role", { enum: ["OWNER", "STAFF"] }).notNull(),
    employeeId: text("employee_id"),
    roleId: text("role_id"),
    deviceId: text("device_id"),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    failedLogins: integer("failed_logins").notNull().default(0),
    lockedUntil: integer("locked_until", { mode: "timestamp_ms" }),
    lastLoginAt: integer("last_login_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("users_email_uq").on(t.email)],
);

export const refreshTokens = sqliteTable("refresh_tokens", {
  id: pk(),
  userId: text("user_id").notNull().references(() => users.id),
  tokenHash: text("token_hash").notNull().unique(),
  expiresAt: integer("expires_at", { mode: "timestamp_ms" }).notNull(),
  revokedAt: integer("revoked_at", { mode: "timestamp_ms" }),
  createdAt: createdAt(),
});

/** One of the family's businesses. Each has its own books; products and stock can belong to one or be shared. */
export const businesses = sqliteTable(
  "businesses",
  {
    id: pk(),
    tenantId: tenant(),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["CLAY", "FISH", "MELA", "PAINT", "ONLINE"] }).notNull(),
    color: text("color").notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("businesses_name_uq").on(t.tenantId, t.name)],
);

/** A shop, haat, mela, warehouse or the online channel. */
export const locations = sqliteTable(
  "locations",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id").references(() => businesses.id),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["SHOP", "HAAT", "MELA", "WAREHOUSE", "ONLINE"] }).notNull(),
    days: text("days", { mode: "json" }).$type<string[]>().notNull().$defaultFn(() => []),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("locations_name_uq").on(t.tenantId, t.businessId, t.name)],
);

/** A thing he sells. Category is free text: he creates categories simply by typing them. */
export const products = sqliteTable(
  "products",
  {
    id: pk(),
    tenantId: tenant(),
    /** Short code printed in the QR, e.g. P7K2MX. */
    code: text("code").notNull(),
    name: text("name").notNull(),
    category: text("category").notNull(),
    unit: text("unit").notNull().default("pcs"),
    sellingPricePaise: integer("selling_price_paise").notNull().default(0),
    wholesalePricePaise: integer("wholesale_price_paise").notNull().default(0),
    gstPct: real("gst_pct").notNull().default(0),
    businessId: text("business_id"),
    notes: text("notes"),
    archivedAt: integer("archived_at", { mode: "timestamp_ms" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("products_code_uq").on(t.tenantId, t.code), index("products_tenant_idx").on(t.tenantId, t.category)],
);

/** Every unit in and out. valuePaise is signed like qty, so SUM(valuePaise) is the stock value at cost. */
export const stockMovements = sqliteTable(
  "stock_movements",
  {
    id: pk(),
    tenantId: tenant(),
    productId: text("product_id").notNull().references(() => products.id),
    /** May be fractional (kg of fish); SQLite keeps the decimals even though the column is declared integer. */
    qty: integer("qty").notNull(),
    valuePaise: integer("value_paise").notNull(),
    type: text("type", { enum: ["OPENING", "BUY", "COUNT", "SALE", "RETURN", "LOSS", "TRANSFER", "PROCESS"] }).notNull(),
    /** Where the goods are. Empty = the main stock, not placed anywhere yet. */
    locationId: text("location_id"),
    refType: text("ref_type"),
    refId: text("ref_id"),
    note: text("note"),
    userId: text("user_id"),
    createdAt: createdAt(),
  },
  (t) => [index("moves_product_idx").on(t.tenantId, t.productId), index("moves_ref_idx").on(t.refType, t.refId)],
);

/** One trip to the market: items bought plus everything it cost to bring them home. */
export const trips = sqliteTable(
  "trips",
  {
    id: pk(),
    tenantId: tenant(),
    /** QR code for the whole lot, e.g. L9QX3T. */
    code: text("code").notNull(),
    date: text("date").notNull(),
    title: text("title"),
    place: text("place"),
    notes: text("notes"),
    basis: text("basis", { enum: ["VALUE", "QTY"] }).notNull().default("VALUE"),
    businessId: text("business_id"),
    supplierId: text("supplier_id"),
    itemsPaise: integer("items_paise").notNull(),
    costsPaise: integer("costs_paise").notNull(),
    totalPaise: integer("total_paise").notNull(),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("trips_code_uq").on(t.tenantId, t.code), index("trips_date_idx").on(t.tenantId, t.date)],
);

export const tripItems = sqliteTable("trip_items", {
  id: pk(),
  tripId: text("trip_id").notNull().references(() => trips.id),
  productId: text("product_id").notNull().references(() => products.id),
  qty: integer("qty").notNull(),
  /** What he paid at the market for this line. */
  linePaise: integer("line_paise").notNull(),
  /** Share of the trip costs given to this line. */
  extraPaise: integer("extra_paise").notNull(),
  landedPaise: integer("landed_paise").notNull(),
  unitCostPaise: integer("unit_cost_paise").notNull(),
  unitPricePaise: integer("unit_price_paise").notNull(),
  /** Set only when GST was added on top of the market price. */
  gstPct: real("gst_pct"),
  gstIncluded: integer("gst_included", { mode: "boolean" }).notNull().default(false),
});

export const tripCosts = sqliteTable("trip_costs", {
  id: pk(),
  tripId: text("trip_id").notNull().references(() => trips.id),
  kind: text("kind").notNull(),
  label: text("label"),
  amountPaise: integer("amount_paise").notNull(),
  paidBy: text("paid_by"),
});

/** Money put in outside a buying trip: a weighing scale, packing material, rent... */
export const investments = sqliteTable(
  "investments",
  {
    id: pk(),
    tenantId: tenant(),
    date: text("date").notNull(),
    label: text("label").notNull(),
    category: text("category").notNull(),
    businessId: text("business_id"),
    locationId: text("location_id"),
    amountPaise: integer("amount_paise").notNull(),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("investments_date_idx").on(t.tenantId, t.date)],
);

/** A marketplace he sells on. columnMap remembers how its report columns match our fields. */
export const platforms = sqliteTable(
  "platforms",
  {
    id: pk(),
    tenantId: tenant(),
    name: text("name").notNull(),
    color: text("color").notNull(),
    /** The business this marketplace account belongs to. */
    businessId: text("business_id"),
    columnMap: text("column_map", { mode: "json" }).$type<Record<string, string>>(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("platforms_name_uq").on(t.tenantId, t.businessId, t.name)],
);

/** An uploaded monthly sales report or invoice. The original file is kept so it can be downloaded again. */
export const platformReports = sqliteTable(
  "platform_reports",
  {
    id: pk(),
    tenantId: tenant(),
    platformId: text("platform_id").notNull().references(() => platforms.id),
    kind: text("kind", { enum: ["SALES", "INVOICE"] }).notNull(),
    month: text("month").notNull(),
    fileName: text("file_name").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    data: blob("data", { mode: "buffer" }),
    rowsTotal: integer("rows_total").notNull().default(0),
    rowsImported: integer("rows_imported").notNull().default(0),
    rowsSkipped: integer("rows_skipped").notNull().default(0),
    amountPaise: integer("amount_paise"),
    note: text("note"),
    errors: text("errors", { mode: "json" }).$type<{ row: number; message: string }[]>(),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("reports_platform_idx").on(t.platformId, t.month)],
);

export const platformSales = sqliteTable(
  "platform_sales",
  {
    id: pk(),
    tenantId: tenant(),
    platformId: text("platform_id").notNull().references(() => platforms.id),
    reportId: text("report_id").notNull().references(() => platformReports.id),
    /** Order id (+ line number) so re-uploading the same report never counts a sale twice. */
    lineKey: text("line_key").notNull(),
    orderId: text("order_id"),
    orderDate: text("order_date").notNull(),
    productName: text("product_name").notNull(),
    sku: text("sku"),
    productId: text("product_id").references(() => products.id),
    qty: integer("qty").notNull(),
    grossPaise: integer("gross_paise").notNull(),
    feesPaise: integer("fees_paise").notNull().default(0),
    /** What the platform actually paid out for this line. */
    netPaise: integer("net_paise").notNull(),
    state: text("state"),
    status: text("status", { enum: ["DELIVERED", "RETURNED", "RTO", "IN_TRANSIT", "CANCELLED"] }).notNull(),
    /** Estimated cost of the goods sold (average landed cost at import time). */
    costPaise: integer("cost_paise").notNull().default(0),
  },
  (t) => [
    uniqueIndex("sales_line_uq").on(t.platformId, t.lineKey),
    index("sales_date_idx").on(t.tenantId, t.orderDate),
    index("sales_report_idx").on(t.reportId),
  ],
);

/** "This name on Flipkart is that product of mine" — remembered so later reports match by themselves. */
export const productAliases = sqliteTable(
  "product_aliases",
  {
    id: pk(),
    tenantId: tenant(),
    platformId: text("platform_id").notNull().references(() => platforms.id),
    alias: text("alias").notNull(),
    productId: text("product_id").notNull().references(() => products.id),
  },
  (t) => [uniqueIndex("alias_uq").on(t.platformId, t.alias)],
);

export const employees = sqliteTable(
  "employees",
  {
    id: pk(),
    tenantId: tenant(),
    code: text("code").notNull(),
    name: text("name").notNull(),
    phone: text("phone").notNull(),
    designation: text("designation").notNull(),
    joinDate: text("join_date").notNull(),
    shiftStart: text("shift_start").notNull().default("10:00"),
    salaryPaise: integer("salary_paise").notNull().default(0),
    /** The business whose books carry this person's salary. Empty = not assigned. */
    businessId: text("business_id"),
    avatarHue: integer("avatar_hue").notNull().default(20),
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("employees_code_uq").on(t.tenantId, t.code)],
);

export const attendance = sqliteTable(
  "attendance",
  {
    id: pk(),
    tenantId: tenant(),
    employeeId: text("employee_id").notNull().references(() => employees.id),
    date: text("date").notNull(),
    status: text("status", { enum: ATTENDANCE_STATUSES }).notNull(),
    checkInAt: integer("check_in_at", { mode: "timestamp_ms" }),
    checkOutAt: integer("check_out_at", { mode: "timestamp_ms" }),
    checkInDistanceM: integer("check_in_distance_m"),
    checkOutDistanceM: integer("check_out_distance_m"),
    /** Selfies live in the database so they survive restarts on free hosting. */
    checkInPhoto: blob("check_in_photo", { mode: "buffer" }),
    checkOutPhoto: blob("check_out_photo", { mode: "buffer" }),
    deviceId: text("device_id"),
    source: text("source", { enum: ["GEOFENCE", "MANUAL"] }).notNull().default("GEOFENCE"),
  },
  (t) => [uniqueIndex("attendance_day_uq").on(t.employeeId, t.date), index("attendance_date_idx").on(t.tenantId, t.date)],
);

export const auditLogs = sqliteTable(
  "audit_logs",
  {
    id: pk(),
    tenantId: tenant(),
    userId: text("user_id"),
    action: text("action").notNull(),
    entity: text("entity").notNull(),
    entityId: text("entity_id"),
    meta: text("meta", { mode: "json" }).$type<Record<string, unknown>>(),
    createdAt: integer("created_at", { mode: "timestamp_ms" }).notNull().default(sql`(unixepoch() * 1000)`),
  },
  (t) => [index("audit_created_idx").on(t.tenantId, t.createdAt)],
);

/** An employee role the owner makes up (e.g. "Packing team"). Permissions are a JSON list from ASSIGNABLE_PERMISSIONS. */
export const roles = sqliteTable("roles", {
  id: pk(),
  tenantId: tenant(),
  name: text("name").notNull(),
  permissions: text("permissions").notNull().default("[]"),
  createdAt: createdAt(),
});

/** Boxes, tape, bubble wrap... the things the packing team needs in stock. */
export const packagingMaterials = sqliteTable("packaging_materials", {
  id: pk(),
  tenantId: tenant(),
  businessId: text("business_id"),
  name: text("name").notNull(),
  unit: text("unit").notNull().default("pcs"),
  qty: integer("qty").notNull().default(0),
  minQty: integer("min_qty").notNull().default(0),
  /** Extra fields the owner made up, such as Size or Supplier: a title and its value. */
  extra: text("extra", { mode: "json" }).$type<{ title: string; value: string }[]>().notNull().default(sql`'[]'`),
  updatedAt: integer("updated_at", { mode: "timestamp_ms" }).notNull().$defaultFn(() => new Date()),
});

/** A barcode stuck on a packing material (a tape roll, a wrap roll, a carton...). Scanning it shows the material and its live stock. */
export const materialTags = sqliteTable("material_tags", {
  id: pk(),
  tenantId: tenant(),
  businessId: text("business_id").notNull().references(() => businesses.id),
  materialId: text("material_id").notNull().references(() => packagingMaterials.id, { onDelete: "cascade" }),
  code: text("code").notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("material_tags_code_uq").on(t.tenantId, t.code)]);

const qtyCol = (name: string) => real(name).notNull();

/** A bill at the shop, a haat, a mela stall or to a wholesale customer. */
export const sales = sqliteTable(
  "sales",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id").notNull().references(() => businesses.id),
    locationId: text("location_id"),
    channel: text("channel", { enum: ["SHOP", "HAAT", "MELA", "WHOLESALE"] }).notNull(),
    date: text("date").notNull(),
    customerId: text("customer_id"),
    totalPaise: integer("total_paise").notNull(),
    paidPaise: integer("paid_paise").notNull(),
    /** Cost of the items sold; 0 for a daily total that lists no items. */
    costPaise: integer("cost_paise").notNull().default(0),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("bill_sales_date_idx").on(t.tenantId, t.date), index("bill_sales_biz_idx").on(t.businessId, t.date)],
);

export const saleItems = sqliteTable("sale_items", {
  id: pk(),
  saleId: text("sale_id").notNull().references(() => sales.id),
  productId: text("product_id").notNull().references(() => products.id),
  qty: qtyCol("qty"),
  gstPct: real("gst_pct").notNull().default(0),
  unitPricePaise: integer("unit_price_paise").notNull(),
  linePaise: integer("line_paise").notNull(),
  costPaise: integer("cost_paise").notNull(),
});

/** Goods that came back from a customer: good ones return to stock, damaged ones become a loss. */
export const saleReturns = sqliteTable(
  "sale_returns",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id").notNull().references(() => businesses.id),
    locationId: text("location_id"),
    productId: text("product_id").notNull().references(() => products.id),
    qty: qtyCol("qty"),
    date: text("date").notNull(),
    condition: text("condition", { enum: ["GOOD", "DAMAGED"] }).notNull(),
    refundPaise: integer("refund_paise").notNull().default(0),
    costPaise: integer("cost_paise").notNull().default(0),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("returns_date_idx").on(t.tenantId, t.date)],
);

/** The loss account: damaged returns and wasted or spoiled stock, valued at cost. */
export const losses = sqliteTable(
  "losses",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id"),
    locationId: text("location_id"),
    productId: text("product_id").references(() => products.id),
    qty: qtyCol("qty"),
    valuePaise: integer("value_paise").notNull(),
    date: text("date").notNull(),
    reason: text("reason", { enum: ["DAMAGED_RETURN", "WASTE", "SPOILAGE", "OTHER"] }).notNull(),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("losses_date_idx").on(t.tenantId, t.date)],
);

/** A customer or supplier whose dues he tracks. */
export const parties = sqliteTable(
  "parties",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id"),
    name: text("name").notNull(),
    kind: text("kind", { enum: ["CUSTOMER", "SUPPLIER"] }).notNull(),
    phone: text("phone"),
    note: text("note"),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("parties_name_uq").on(t.tenantId, t.businessId, t.kind, t.name)],
);

/** bill − payments − advances = what is still due (customer owes us / we owe the supplier). */
export const partyEntries = sqliteTable(
  "party_entries",
  {
    id: pk(),
    tenantId: tenant(),
    partyId: text("party_id").notNull().references(() => parties.id),
    kind: text("kind", { enum: ["BILL", "PAYMENT", "ADVANCE", "DISCOUNT"] }).notNull(),
    amountPaise: integer("amount_paise").notNull(),
    date: text("date").notNull(),
    businessId: text("business_id"),
    refType: text("ref_type"),
    refId: text("ref_id"),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("entries_party_idx").on(t.partyId, t.date)],
);

/** A claim raised with a marketplace for a damaged, wrong or missing return, and how it ended. */
export const claims = sqliteTable(
  "claims",
  {
    id: pk(),
    tenantId: tenant(),
    platformId: text("platform_id").notNull().references(() => platforms.id),
    orderId: text("order_id").notNull(),
    productId: text("product_id"),
    date: text("date").notNull(),
    kind: text("kind", { enum: ["DAMAGED", "WRONG_ITEM", "MISSING", "OTHER"] }).notNull(),
    status: text("status", { enum: ["RAISED", "APPROVED", "REJECTED"] }).notNull().default("RAISED"),
    reason: text("reason"),
    expectedPaise: integer("expected_paise").notNull().default(0),
    receivedPaise: integer("received_paise").notNull().default(0),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("claims_platform_idx").on(t.tenantId, t.platformId, t.date)],
);

/** Raw goods in, colour and labour, finished goods out. The whole cost moves into the finished goods' stock value. */
export const batches = sqliteTable(
  "batches",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id").notNull().references(() => businesses.id),
    name: text("name").notNull(),
    date: text("date").notNull(),
    inputsPaise: integer("inputs_paise").notNull(),
    costsPaise: integer("costs_paise").notNull(),
    totalPaise: integer("total_paise").notNull(),
    costs: text("costs", { mode: "json" }).$type<{ kind: string; label?: string; amountPaise: number }[]>().notNull(),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("batches_date_idx").on(t.tenantId, t.date)],
);
export const batchLines = sqliteTable("batch_lines", {
  id: pk(),
  batchId: text("batch_id").notNull().references(() => batches.id),
  productId: text("product_id").notNull().references(() => products.id),
  side: text("side", { enum: ["IN", "OUT"] }).notNull(),
  qty: qtyCol("qty"),
  valuePaise: integer("value_paise").notNull(),
});

/** How many parcels left with each courier, and how many came back (customer return or RTO). */
export const courierMoves = sqliteTable(
  "courier_moves",
  {
    id: pk(),
    tenantId: tenant(),
    date: text("date").notNull(),
    businessId: text("business_id"),
    platformId: text("platform_id"),
    courier: text("courier").notNull(),
    outgoing: integer("outgoing").notNull().default(0),
    customerReturn: integer("customer_return").notNull().default(0),
    rto: integer("rto").notNull().default(0),
    time: text("time"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("courier_date_idx").on(t.tenantId, t.date)],
);

/** Money moved from one business's books to another's. */
export const fundTransfers = sqliteTable(
  "fund_transfers",
  {
    id: pk(),
    tenantId: tenant(),
    date: text("date").notNull(),
    fromBusinessId: text("from_business_id").notNull().references(() => businesses.id),
    toBusinessId: text("to_business_id").notNull().references(() => businesses.id),
    amountPaise: integer("amount_paise").notNull(),
    note: text("note"),
    createdById: text("created_by_id"),
    createdAt: createdAt(),
  },
  (t) => [index("funds_date_idx").on(t.tenantId, t.date)],
);

/**
 * A barcoded sealed box (BOX, holds `qty` pieces) or a single barcoded piece (ITEM, qty 1). Stock totals still live in
 * stock_movements; packs only record how some of that stock is packaged and tracked.
 */
export const packs = sqliteTable(
  "packs",
  {
    id: pk(),
    tenantId: tenant(),
    businessId: text("business_id").notNull().references(() => businesses.id),
    code: text("code").notNull(),
    kind: text("kind", { enum: ["BOX", "ITEM"] }).notNull(),
    productId: text("product_id").notNull().references(() => products.id),
    qty: integer("qty").notNull(),
    /** IN_STOCK: sealed and on the shelf. OPENED: a box that was opened (its pieces moved on). SOLD: sold by scan. */
    status: text("status", { enum: ["IN_STOCK", "OPENED", "SOLD"] }).notNull().default("IN_STOCK"),
    /** The box this one came from when a box was opened and resealed, or the box an item was taken out of. */
    parentId: text("parent_id"),
    saleId: text("sale_id"),
    createdAt: createdAt(),
    closedAt: integer("closed_at", { mode: "timestamp_ms" }),
  },
  (t) => [uniqueIndex("packs_code_uq").on(t.tenantId, t.code), index("packs_product_idx").on(t.tenantId, t.productId, t.status)],
);
