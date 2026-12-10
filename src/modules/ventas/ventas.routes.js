import { Router } from "express";
import { leerPaginacion } from "../../utils/paginacion.js";
import { authenticate, requireEmpresa } from "../../middlewares/auth.middleware.js";
import { ok, created, notFound, badRequest, paginate } from "../../utils/response.js";
import * as svc from "./ventas.service.js";
import { requireRol } from "../../middlewares/auth.middleware.js";

const router = Router();
router.use(authenticate, requireEmpresa);

// GET /ventas?periodo=dia|semana|mes|total&desde=YYYY-MM-DD&hasta=YYYY-MM-DD&page=1&limit=10&q=texto
router.get("/", async (req, res, next) => {
  try {
    const { periodo, desde, hasta, q } = req.query;
    const { page, limit } = leerPaginacion(req.query);
    const { rows, count } = await svc.listar(req.empresas_id, { periodo, desde, hasta, page, limit, q });
    return paginate(res, rows, count, page || 1, limit || 10);
  } catch (err) {
    next(err);
  }
});

router.get("/:id", async (req, res, next) => {
  try {
    const v = await svc.obtener(Number(req.params.id), req.empresas_id);
    if (!v) return notFound(res);
    return ok(res, v);
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req, res, next) => {
  try {
    const {
      fecha,
      canal,
      valor_domicilio,
      notas,
      clientes_id,
      items,
      credito,
      abono_inicial,
      saldo_usado,
      monto_recibido,
      guardar_excedente,
    } = req.body;
    if (!fecha || !Array.isArray(items) || !items.length) return badRequest(res, "fecha e items son requeridos.");
    if (credito && !clientes_id) return badRequest(res, "Para ventas a crédito debes asignar un cliente.");

    const venta = await svc.crear(req.empresas_id, req.usuario.id, {
      fecha,
      canal,
      valor_domicilio,
      notas,
      clientes_id,
      items,
      credito,
      abono_inicial,
      saldo_usado,
      monto_recibido,
      guardar_excedente,
    });
    return created(res, venta);
  } catch (err) {
    next(err);
  }
});

router.post("/:id/recalcular-costo-historico", requireRol("admin"), async (req, res, next) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return badRequest(res, "ID de venta inválido.");
    }

    const venta = await svc.recalcularCostoHistoricoVenta(id, req.empresas_id);

    return ok(res, venta, "Costo histórico recalculado.");
  } catch (err) {
    next(err);
  }
});

router.put("/:id", requireRol("admin"), async (req, res, next) => {
  try {
    const { canal, valor_domicilio, notas, items } = req.body;
    if (!Array.isArray(items) || !items.length) return badRequest(res, "items es requerido.");
    const v = await svc.actualizar(Number(req.params.id), req.empresas_id, req.usuario.id, { canal, valor_domicilio, notas, items });
    return ok(res, v);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", requireRol("admin"), async (req, res, next) => {
  try {
    const { motivo } = req.body;
    if (!motivo?.trim()) return badRequest(res, "El motivo de anulación es requerido.");
    await svc.anular(Number(req.params.id), req.empresas_id, req.usuario.id, motivo);
    return ok(res, null, "Venta anulada.");
  } catch (err) {
    next(err);
  }
});

export default router;
