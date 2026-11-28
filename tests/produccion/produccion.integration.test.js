import assert from "node:assert/strict";
import { registrarSuiteModulo } from "../helpers/crear-suite-modulo.js";

registrarSuiteModulo({
  nombre: "Producción",
  endpoints: [
    "GET /api/produccion",
    "GET /api/produccion/:id",
    "POST /api/produccion",
    "PUT /api/produccion/:id",
    "DELETE /api/produccion/:id",
  ],
  ejecutar: async ({ t, entorno, request, prisma, assertHttp, testConDiagnostico }) => {
    const { admin } = entorno.users;
    const adminToken = entorno.tokens.admin;
    const employeeToken = entorno.tokens.employee;
    const superadminToken = entorno.tokens.superadmin;
    const empresaId = entorno.company.id;
    const fecha = new Date().toISOString().slice(0, 10);

    let productoId;
    let insumoId;
    let productoAjenoId;
    let insumoAjenoId;
    let adminTokenSecundaria;

    await testConDiagnostico(t, "Preparar recursos temporales y validar aislamiento entre empresas", async () => {
      const crearEmpresaSecundaria = await request("POST", "/api/superadmin/empresas", {
        token: superadminToken,
        body: {
          nombre: `__API_TEST_SECUNDARIA_${entorno.runId}__`,
          descripcion: "Empresa temporal secundaria de la suite Producción.",
          admin: { usuarios_id: admin.id },
        },
      });
      assertHttp(crearEmpresaSecundaria, 201, "Crear empresa secundaria");

      const empresaSecundariaId = crearEmpresaSecundaria.json?.data?.empresa?.id;
      assert.ok(empresaSecundariaId);
      entorno.extraCompanyIds.push(empresaSecundariaId);

      const jwt = await import("jsonwebtoken");
      adminTokenSecundaria = jwt.default.sign(
        { id: admin.id, empresas_id: empresaSecundariaId },
        process.env.JWT_SECRET,
        { expiresIn: "1h" },
      );

      const crearProductoAjeno = await request("POST", "/api/productos", {
        token: adminTokenSecundaria,
        body: {
          nombre: `Producto Empresa B ${entorno.runId}`,
          descripcion: "Producto ajeno para probar aislamiento.",
          precio_venta: 75,
        },
      });
      assertHttp(crearProductoAjeno, 201, "Crear producto de empresa secundaria");
      productoAjenoId = crearProductoAjeno.json?.data?.id;
      assert.ok(productoAjenoId);

      const crearInsumoAjeno = await request("POST", "/api/insumos", {
        token: adminTokenSecundaria,
        body: {
          nombre: `Insumo Empresa B ${entorno.runId}`,
          unidad_medida: "kg",
          stock_actual: 30,
          stock_minimo: 1,
          precio_unidad: 8,
        },
      });
      assertHttp(crearInsumoAjeno, 201, "Crear insumo de empresa secundaria");
      insumoAjenoId = crearInsumoAjeno.json?.data?.id;
      assert.ok(insumoAjenoId);

      const crearInsumo = await request("POST", "/api/insumos", {
        token: adminToken,
        body: {
          nombre: `Insumo Producción ${entorno.runId}`,
          unidad_medida: "kg",
          stock_actual: 10,
          stock_minimo: 1,
          precio_unidad: 10,
        },
      });
      assertHttp(crearInsumo, 201, "Crear insumo principal");
      insumoId = crearInsumo.json?.data?.id;
      assert.ok(insumoId);

      const ajuste = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
        token: adminToken,
        body: { stock_real: 9, motivo: "Ajuste controlado de suite Producción" },
      });
      assertHttp(ajuste, 200, "Ajustar stock del insumo");

      const conciliacion = await request("POST", `/api/insumos/${insumoId}/conciliacion`, {
        token: adminToken,
        body: {
          stock_real: 9,
          valor_total: 90,
          motivo: "Conciliación controlada de suite Producción",
        },
      });
      assertHttp(conciliacion, 201, "Conciliar costo del insumo");

      const crearProducto = await request("POST", "/api/productos", {
        token: adminToken,
        body: {
          nombre: `Producto Producción ${entorno.runId}`,
          descripcion: "Producto temporal para pruebas de producción.",
          precio_venta: 40,
          usa_energia: true,
        },
      });
      assertHttp(crearProducto, 201, "Crear producto principal");
      productoId = crearProducto.json?.data?.id;
      assert.ok(productoId);

      const receta = await request("PUT", `/api/productos/${productoId}/receta`, {
        token: adminToken,
        body: { insumos: [{ insumos_id: insumoId, cantidad: 0.1 }] },
      });
      assertHttp(receta, 200, "Asignar receta al producto");

      const recetaAjena = await request("PUT", `/api/productos/${productoId}/receta`, {
        token: adminToken,
        body: { insumos: [{ insumos_id: insumoAjenoId, cantidad: 0.1 }] },
      });
      assertHttp(recetaAjena, 400, "Rechazar receta con insumo de otra empresa");
    });

    await testConDiagnostico(t, "Consultar producción y rechazar lotes inválidos", async () => {
      const lista = await request("GET", "/api/produccion?page=1&limit=20", {
        routeKey: "/api/produccion",
        token: adminToken,
      });
      assertHttp(lista, 200, "GET /api/produccion");

      const lotesAntes = await prisma.lotes_produccion.count({
        where: { empresas_id: empresaId },
      });
      const stockInsumoAntes = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });
      const stockProductoAntes = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true },
      });

      const rechazarProductoAjeno = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          notas: "Producto de otra empresa",
          items: [{ productos_id: productoAjenoId, cantidad: 1 }],
        },
      });
      assertHttp(rechazarProductoAjeno, 400, "Rechazar producto ajeno");

      const rechazarPrecision = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          items: [{ productos_id: productoId, cantidad: 1 }],
          insumos_reales: [{ insumos_id: insumoId, cantidad: 0.1234 }],
        },
      });
      assertHttp(rechazarPrecision, 400, "Rechazar consumo con cuatro decimales");

      const rechazarConsumoCero = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          items: [{ productos_id: productoId, cantidad: 1 }],
          insumos_reales: [{ insumos_id: insumoId, cantidad: 0 }],
        },
      });
      assertHttp(rechazarConsumoCero, 400, "Rechazar consumos sin cantidades positivas");

      const rechazarInsumoAjeno = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          items: [{ productos_id: productoId, cantidad: 1 }],
          insumos_reales: [{ insumos_id: insumoAjenoId, cantidad: 0.1 }],
        },
      });
      assertHttp(rechazarInsumoAjeno, 400, "Rechazar insumo de otra empresa");

      const rechazarStockInsuficiente = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          items: [{ productos_id: productoId, cantidad: 1 }],
          insumos_reales: [{ insumos_id: insumoId, cantidad: 999 }],
        },
      });
      assertHttp(rechazarStockInsuficiente, 400, "Rechazar consumo con stock insuficiente");

      assert.equal(
        await prisma.lotes_produccion.count({ where: { empresas_id: empresaId } }),
        lotesAntes,
        "Los rechazos no deben crear lotes.",
      );

      const stockInsumoTrasRechazos = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });
      const stockProductoTrasRechazos = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true },
      });

      assert.equal(Number(stockInsumoTrasRechazos.stock_actual), Number(stockInsumoAntes.stock_actual));
      assert.equal(Number(stockProductoTrasRechazos.stock_actual), Number(stockProductoAntes.stock_actual));
    });

    let loteId;
    let stockProductoInicial;
    let stockInsumoInicial;

    await testConDiagnostico(t, "Crear lote, consolidar consumos y consultar detalle", async () => {
      const productoAntes = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true },
      });
      const insumoAntes = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });
      stockProductoInicial = Number(productoAntes.stock_actual);
      stockInsumoInicial = Number(insumoAntes.stock_actual);

      const crearLote = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          notas: `Lote de prueba ${entorno.runId}`,
          items: [{ productos_id: productoId, cantidad: 2 }],
          insumos_reales: [
            { insumos_id: insumoId, cantidad: 0.1 },
            { insumos_id: insumoId, cantidad: 0.15 },
            { insumos_id: insumoId, cantidad: 0 },
          ],
        },
      });
      assertHttp(crearLote, 201, "POST /api/produccion");
      loteId = crearLote.json?.data?.id;
      assert.ok(loteId);

      const detalle = await request("GET", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
      });
      assertHttp(detalle, 200, "GET /api/produccion/:id");

      const productoDespues = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true, costo_promedio: true, costo_promedio_estado: true },
      });
      const insumoDespues = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });

      assert.equal(Number(productoDespues.stock_actual), stockProductoInicial + 2);
      assert.equal(Number(insumoDespues.stock_actual), stockInsumoInicial - 0.25);
      assert.equal(Number(productoDespues.costo_promedio), 1.25);
      assert.equal(productoDespues.costo_promedio_estado, "historico_calculado");

      const movimientos = await prisma.movimientos_insumos.findMany({
        where: { insumos_id: insumoId, lotes_produccion_id: loteId },
      });
      const movimientosProduccion = movimientos.filter((movimiento) =>
        movimiento.tipo === "salida"
      );
      assert.equal(movimientosProduccion.length, 1, "Los consumos duplicados deben consolidarse en un movimiento.");
    });

    await testConDiagnostico(t, "Proteger edición y anulación según rol", async () => {
      const editarEmpleado = await request("PUT", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: employeeToken,
        body: {
          notas: "Edición no autorizada",
          items: [{ productos_id: productoId, cantidad: 3 }],
        },
      });
      assertHttp(editarEmpleado, 403, "PUT /api/produccion/:id con empleado");

      const anularEmpleado = await request("DELETE", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: employeeToken,
        body: { motivo: "Anulación no autorizada" },
      });
      assertHttp(anularEmpleado, 403, "DELETE /api/produccion/:id con empleado");

      const detalle = await request("GET", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
      });
      assertHttp(detalle, 200, "El lote debe permanecer intacto tras rechazos por rol");
    });

    await testConDiagnostico(t, "Editar lote, reemplazar consumos y conservar historial", async () => {
      const editarLote = await request("PUT", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
        body: {
          notas: `Lote editado ${entorno.runId}`,
          items: [{ productos_id: productoId, cantidad: 3 }],
        },
      });
      assertHttp(editarLote, 200, "PUT /api/produccion/:id");

      const productoDespues = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true, costo_promedio: true },
      });
      const insumoDespues = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });

      assert.equal(Number(productoDespues.stock_actual), stockProductoInicial + 3);
      assert.equal(Number(insumoDespues.stock_actual), stockInsumoInicial - 0.3);
      assert.equal(Number(productoDespues.costo_promedio), 1);

      const movimientos = await prisma.movimientos_insumos.findMany({
        where: { insumos_id: insumoId, lotes_produccion_id: loteId },
      });
      const movimientosAnulados = movimientos.filter((movimiento) => movimiento.anulado === true);
      const movimientosActivos = movimientos.filter((movimiento) => movimiento.anulado === false);
      assert.ok(movimientosAnulados.length >= 1, "La edición debe anular el consumo anterior.");
      assert.ok(movimientosActivos.length >= 1, "La edición debe registrar el consumo nuevo.");

      const ediciones = await prisma.lotes_produccion_ediciones.findMany({
        where: { lote_id: loteId },
        orderBy: { numero_edicion: "asc" },
      });
      assert.equal(ediciones.length, 2);
      assert.equal(ediciones[0].estado, "reemplazada");
      assert.equal(ediciones[1].estado, "vigente");

      const stockAntesEdicionInvalida = Number(insumoDespues.stock_actual);
      const rechazoEdicion = await request("PUT", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
        body: {
          notas: "Edición que debe fallar",
          items: [{ productos_id: productoId, cantidad: 3 }],
          insumos_reales: [{ insumos_id: insumoId, cantidad: 999 }],
        },
      });
      assertHttp(rechazoEdicion, 400, "Rechazar edición por stock insuficiente");

      const insumoTrasRollback = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });
      assert.equal(Number(insumoTrasRollback.stock_actual), stockAntesEdicionInvalida);
    });

    await testConDiagnostico(t, "Anular lote y restaurar inventario", async () => {
      const anularLote = await request("DELETE", `/api/produccion/${loteId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
        body: { motivo: "Anulación controlada de la suite Producción" },
      });
      assertHttp(anularLote, 200, "DELETE /api/produccion/:id");

      const productoFinal = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { stock_actual: true, costo_promedio: true, costo_promedio_estado: true },
      });
      const insumoFinal = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });

      assert.equal(Number(productoFinal.stock_actual), stockProductoInicial);
      assert.equal(Number(insumoFinal.stock_actual), stockInsumoInicial);
      assert.equal(productoFinal.costo_promedio, null);
      assert.equal(productoFinal.costo_promedio_estado, "sin_costo_verificable");

      const lote = await prisma.lotes_produccion.findUnique({
        where: { id: loteId },
        select: { anulado: true },
      });
      assert.equal(lote.anulado, true);

      const movimientos = await prisma.movimientos_insumos.findMany({
        where: { insumos_id: insumoId, lotes_produccion_id: loteId },
      });
      const movimientosProduccion = movimientos.filter((movimiento) =>
        movimiento.tipo === "salida"
      );
      assert.ok(movimientosProduccion.length >= 1);
      assert.ok(movimientosProduccion.every((movimiento) => movimiento.anulado === true));

      const ediciones = await prisma.lotes_produccion_ediciones.findMany({
        where: { lote_id: loteId },
        orderBy: { numero_edicion: "asc" },
      });
      assert.equal(ediciones.length, 2);
      assert.equal(ediciones[0].estado, "reemplazada");
      assert.equal(ediciones[1].estado, "anulada");
    });

    await testConDiagnostico(t, "Producción con costo manual para producto sin receta", async () => {
      const crearProductoManual = await request("POST", "/api/productos", {
        token: adminToken,
        body: {
          nombre: `Producto Manual Producción ${entorno.runId}`,
          descripcion: "Producto temporal sin receta.",
          precio_venta: 50,
        },
      });
      assertHttp(crearProductoManual, 201, "Crear producto sin receta");
      const productoManualId = crearProductoManual.json?.data?.id;
      assert.ok(productoManualId);

      const stockInsumoAntes = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });
      const stockProductoAntes = await prisma.productos.findUnique({
        where: { id: productoManualId },
        select: { stock_actual: true },
      });

      const costoNegativo = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          items: [{ productos_id: productoManualId, cantidad: 2, costo_total: -1 }],
        },
      });
      assertHttp(costoNegativo, 400, "Rechazar costo manual negativo");

      const crearLoteManual = await request("POST", "/api/produccion", {
        routeKey: "/api/produccion",
        token: adminToken,
        body: {
          fecha,
          notas: "Producción con costo manual",
          items: [{ productos_id: productoManualId, cantidad: 2, costo_total: 30 }],
          insumos_reales: [{ insumos_id: insumoId, cantidad: 0.5 }],
        },
      });
      assertHttp(crearLoteManual, 201, "Crear lote con costo manual");
      const loteManualId = crearLoteManual.json?.data?.id;
      assert.ok(loteManualId);

      const productoManualDespues = await prisma.productos.findUnique({
        where: { id: productoManualId },
        select: { stock_actual: true, costo_promedio: true },
      });
      const insumoDespues = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true },
      });

      assert.equal(Number(productoManualDespues.stock_actual), Number(stockProductoAntes.stock_actual) + 2);
      assert.equal(Number(productoManualDespues.costo_promedio), 15);
      assert.equal(Number(insumoDespues.stock_actual), Number(stockInsumoAntes.stock_actual));

      const eliminarLoteManual = await request("DELETE", `/api/produccion/${loteManualId}`, {
        routeKey: "/api/produccion/:id",
        token: adminToken,
        body: { motivo: "Restaurar lote manual de prueba" },
      });
      assertHttp(eliminarLoteManual, 200, "Anular lote manual");

      const productoManualFinal = await prisma.productos.findUnique({
        where: { id: productoManualId },
        select: { stock_actual: true },
      });
      assert.equal(Number(productoManualFinal.stock_actual), Number(stockProductoAntes.stock_actual));
    });
  },
});



