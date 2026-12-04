import { Router } from "express";
import { packCreateSchema, packOpenSchema, packSellSchema } from "@pp/shared";
import { requirePermission } from "../../middleware/auth";
import { parse } from "../../middleware/validate";
import { needBusiness } from "../../lib/isolation";
import { ctx, handler, str } from "../../lib/http";
import * as svc from "./service";

export const packRoutes = Router();
packRoutes.get("/", requirePermission("stock.view"), handler((req) => svc.list(ctx(req).tenantId, { businessId: needBusiness(req.query.businessId), status: str(req.query.status), productId: str(req.query.productId) })));
packRoutes.get("/summary", requirePermission("stock.view"), handler((req) => svc.summary(ctx(req).tenantId, needBusiness(req.query.businessId))));
packRoutes.get("/code/:code", requirePermission("stock.view"), handler((req) => svc.byCode(ctx(req).tenantId, String(req.params.code))));
packRoutes.post("/", requirePermission("stock.count"), handler(async (req, res) => { res.status(201); return svc.create(ctx(req), parse(packCreateSchema, req.body)); }));
packRoutes.post("/:id/open", requirePermission("stock.count"), handler((req) => svc.open(ctx(req), String(req.params.id), parse(packOpenSchema, req.body).take)));
packRoutes.post("/:id/sell", requirePermission("sales.manage"), handler((req) => svc.sell(ctx(req), String(req.params.id), parse(packSellSchema, req.body).unitPricePaise)));
