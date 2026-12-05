import { Router } from "express";
import { istDateKey, tripPaymentSchema, tripSchema } from "@pp/shared";
import { requirePermission } from "../../middleware/auth";
import { parse } from "../../middleware/validate";
import { needBusiness } from "../../lib/isolation";
import { ctx, handler, str } from "../../lib/http";
import * as trips from "./service";

export const tripRoutes = Router();
tripRoutes.use(requirePermission("buy.manage"));
tripRoutes.get("/", handler((req) => trips.list(ctx(req).tenantId, { from: str(req.query.from), to: str(req.query.to), businessId: needBusiness(req.query.businessId) })));
tripRoutes.post("/", handler(async (req, res) => {
  res.status(201);
  return trips.create(ctx(req), parse(tripSchema, req.body));
}));
tripRoutes.get("/:id/invoice", handler(async (req, res) => { const r = await trips.invoice(ctx(req).tenantId, String(req.params.id)); res.type("application/pdf").setHeader("Content-Disposition", `attachment; filename="${r.name}"`); res.send(r.pdf); }));
tripRoutes.get("/:id", handler((req) => trips.get(ctx(req).tenantId, String(req.params.id))));
tripRoutes.post("/:id/payments", handler((req) => trips.addPayment(ctx(req), String(req.params.id), parse(tripPaymentSchema, req.body))));
tripRoutes.post("/:id/settle", handler((req) => trips.settle(ctx(req), String(req.params.id), istDateKey())));
tripRoutes.delete("/:id", handler((req) => trips.remove(ctx(req), String(req.params.id))));
