import assert from "node:assert/strict";
import jwt from "jsonwebtoken";
import { registrarSuiteModulo } from "../helpers/crear-suite-modulo.js";

const PNG_1X1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/p5sAAAAASUVORK5CYII=";

registrarSuiteModulo({
  nombre: "Inventario: productos, insumos y aislamiento entre empresas",
  endpoints: [
    "GET /api/productos",
    "GET /api/productos/:id",
    "GET /api/productos/:id/historial",
    "POST /api/productos",
    "PUT /api/productos/:id",
    "DELETE /api/productos/:id",
    "PUT /api/productos/:id/receta",
    "POST /api/productos/:id/imagen",
    "GET /api/insumos",
    "POST /api/insumos/:id/ajuste",
    "POST /api/insumos/:id/conciliacion",
    "GET /api/insumos/:id/conciliaciones",
    "GET /api/insumos/:id",
    "POST /api/insumos",
    "PUT /api/insumos/:id",
    "DELETE /api/insumos/:id",
    "POST /api/insumos/:id/recuperacion-historica",
  ],
  ejecutar: async ({ t, entorno, request, prisma, assertHttp, testConDiagnostico }) => {
    const { admin, employee } = entorno.users;
    const adminToken = entorno.tokens.admin;
    const employeeToken = entorno.tokens.employee;
    const empresaId = entorno.company.id;

    let productoId;
    let insumoId;
    let productoAjenoId;
    let insumoAjenoId;
    let insumoRecuperacionId;
    let insumoCeroId;

    await testConDiagnostico(t, "Preparar empresa secundaria y comprobar aislamiento de inventario", async () => {
      const crearEmpresa = await request("POST", "/api/superadmin/empresas", {
        token: entorno.tokens.superadmin,
        body: {
          nombre: `__API_TEST_SECUNDARIA_${entorno.runId}__`,
          descripcion: "Empresa temporal secundaria de la suite de inventario.",
          admin: { usuarios_id: admin.id },
        },
      });
      assertHttp(crearEmpresa, 201, "Crear empresa secundaria");
      const empresaSecundariaId = crearEmpresa.json?.data?.empresa?.id;
      assert.ok(empresaSecundariaId);
      entorno.extraCompanyIds.push(empresaSecundariaId);

      const adminTokenSecundaria = jwt.sign({ id: admin.id, empresas_id: empresaSecundariaId }, process.env.JWT_SECRET, {
        expiresIn: "1h",
      });

      const productoAjeno = await request("POST", "/api/productos", {
        routeKey: "/api/productos",
        token: adminTokenSecundaria,
        body: {
          nombre: `Producto Empresa B ${entorno.runId}`,
          descripcion: "Producto de la empresa secundaria.",
          precio_venta: 75,
        },
      });
      assertHttp(productoAjeno, 201, "Crear producto de empresa secundaria");
      productoAjenoId = productoAjeno.json?.data?.id;
      assert.ok(productoAjenoId);

      const insumoAjeno = await request("POST", "/api/insumos", {
        routeKey: "/api/insumos",
        token: adminTokenSecundaria,
        body: {
          nombre: `Insumo Empresa B ${entorno.runId}`,
          unidad_medida: "kg",
          stock_actual: 30,
          stock_minimo: 1,
          precio_unidad: 8,
        },
      });
      assertHttp(insumoAjeno, 201, "Crear insumo de empresa secundaria");
      insumoAjenoId = insumoAjeno.json?.data?.id;
      assert.ok(insumoAjenoId);

      const productoAjenoAntes = await prisma.productos.findUnique({
        where: { id: productoAjenoId },
        select: { nombre: true, precio_venta: true, empresas_id: true },
      });

      const productoNoVisible = await request("GET", `/api/productos/${productoAjenoId}`, {
        routeKey: "/api/productos/:id",
        token: adminToken,
      });
      assertHttp(productoNoVisible, 404, "GET producto de otra empresa");

      const modificarProductoAjeno = await request("PUT", `/api/productos/${productoAjenoId}`, {
        routeKey: "/api/productos/:id",
        token: adminToken,
        body: { nombre: `Intento de modificación ${entorno.runId}`, precio_venta: 999 },
      });
      assertHttp(modificarProductoAjeno, 404, "PUT producto de otra empresa");

      const productoAjenoDespues = await prisma.productos.findUnique({
        where: { id: productoAjenoId },
        select: { nombre: true, precio_venta: true, empresas_id: true },
      });
      assert.equal(productoAjenoDespues.nombre, productoAjenoAntes.nombre);
      assert.equal(Number(productoAjenoDespues.precio_venta), Number(productoAjenoAntes.precio_venta));
      assert.equal(productoAjenoDespues.empresas_id, empresaSecundariaId);

      const insumoAjenoAntes = await prisma.insumos.findUnique({
        where: { id: insumoAjenoId },
        select: { nombre: true, stock_actual: true, empresas_id: true },
      });

      const insumoNoVisible = await request("GET", `/api/insumos/${insumoAjenoId}`, {
        routeKey: "/api/insumos/:id",
        token: adminToken,
      });
      assertHttp(insumoNoVisible, 404, "GET insumo de otra empresa");

      const modificarInsumoAjeno = await request("PUT", `/api/insumos/${insumoAjenoId}`, {
        routeKey: "/api/insumos/:id",
        token: adminToken,
        body: { nombre: `Intento de modificación ${entorno.runId}` },
      });
      assertHttp(modificarInsumoAjeno, 404, "PUT insumo de otra empresa");

      const insumoAjenoDespues = await prisma.insumos.findUnique({
        where: { id: insumoAjenoId },
        select: { nombre: true, stock_actual: true, empresas_id: true },
      });
      assert.equal(insumoAjenoDespues.nombre, insumoAjenoAntes.nombre);
      assert.equal(Number(insumoAjenoDespues.stock_actual), Number(insumoAjenoAntes.stock_actual));
      assert.equal(insumoAjenoDespues.empresas_id, empresaSecundariaId);
    });

    await testConDiagnostico(t, "Crear insumos y validar ajustes y conciliaciones", async (tInsumos) => {
      const insumosIniciales = await request("GET", "/api/insumos", {
        routeKey: "/api/insumos",
        token: adminToken,
      });
      assertHttp(insumosIniciales, 200, "GET /api/insumos");

      const crearInsumo = await request("POST", "/api/insumos", {
        routeKey: "/api/insumos",
        token: adminToken,
        body: {
          nombre: `Insumo Suite ${entorno.runId}`,
          unidad_medida: "kg",
          stock_actual: 10,
          stock_minimo: 1,
          precio_unidad: 10,
        },
      });
      assertHttp(crearInsumo, 201, "POST /api/insumos");
      insumoId = crearInsumo.json?.data?.id;
      assert.ok(insumoId);

      const insumo = await request("GET", `/api/insumos/${insumoId}`, {
        routeKey: "/api/insumos/:id",
        token: adminToken,
      });
      assertHttp(insumo, 200, "GET /api/insumos/:id");

      const insumoAntes = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true, precio_unidad: true },
      });
      const movimientosAntes = await prisma.movimientos_insumos.count({
        where: { insumos_id: insumoId },
      });

      const ajusteNegativo = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
        routeKey: "/api/insumos/:id/ajuste",
        token: adminToken,
        body: { stock_real: -1, motivo: "Prueba negativa de la suite" },
      });
      assertHttp(ajusteNegativo, 400, "Ajuste con stock negativo");

      const ajusteEmpleado = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
        routeKey: "/api/insumos/:id/ajuste",
        token: employeeToken,
        body: { stock_real: 99, motivo: "El empleado no debe ajustar inventario" },
      });
      assertHttp(ajusteEmpleado, 403, "Ajuste con rol empleado");

      const insumoTrasRechazos = await prisma.insumos.findUnique({
        where: { id: insumoId },
        select: { stock_actual: true, precio_unidad: true },
      });
      assert.equal(Number(insumoTrasRechazos.stock_actual), Number(insumoAntes.stock_actual));
      assert.equal(Number(insumoTrasRechazos.precio_unidad), Number(insumoAntes.precio_unidad));
      assert.equal(await prisma.movimientos_insumos.count({ where: { insumos_id: insumoId } }), movimientosAntes);

      const ajuste = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
        routeKey: "/api/insumos/:id/ajuste",
        token: adminToken,
        body: { stock_real: 9, motivo: "Ajuste controlado de suite" },
      });
      assertHttp(ajuste, 200, "POST /api/insumos/:id/ajuste");

      await testConDiagnostico(tInsumos, "Recuperación histórica: reconstruye movimientos y conserva precio con stock cero", async () => {
        const crearInsumoRecuperacion = await request("POST", "/api/insumos", {
          routeKey: "/api/insumos",
          token: adminToken,
          body: {
            nombre: `Insumo Recuperación ${entorno.runId}`,
            unidad_medida: "kg",
            stock_actual: 0,
            stock_minimo: 0,
            precio_unidad: 10,
          },
        });

        assertHttp(crearInsumoRecuperacion, 201, "Crear insumo para recuperación");

        insumoRecuperacionId = crearInsumoRecuperacion.json?.data?.id;
        assert.ok(insumoRecuperacionId);

        // Simula un insumo heredado sin base histórica confiable.
        await prisma.insumos.update({
          where: { id: insumoRecuperacionId },
          data: {
            estado_costo: null,
            stock_base: null,
            valor_base: null,
            fecha_base: null,
            movimiento_base_id: null,
          },
        });

        // Movimiento activo posterior al corte: debe sumarse a la base.
        await prisma.movimientos_insumos.create({
          data: {
            insumos_id: insumoRecuperacionId,
            tipo: "entrada",
            cantidad: 2,
            costo_total: 20,
            anulado: false,
            usuarios_id: admin.id,
          },
        });

        // Movimiento anulado posterior al corte: no debe modificar el inventario.
        await prisma.movimientos_insumos.create({
          data: {
            insumos_id: insumoRecuperacionId,
            tipo: "entrada",
            cantidad: 99,
            costo_total: 990,
            anulado: true,
            usuarios_id: admin.id,
          },
        });

        const datosRecuperacion = {
          stock_base: 10,
          valor_base: 100,
          precio_referencia: 10,
          movimiento_corte_id: 0,
          motivo: "Recuperación histórica controlada de la suite",
        };

        const recuperacionEmpleado = await request("POST", `/api/insumos/${insumoRecuperacionId}/recuperacion-historica`, {
          routeKey: "/api/insumos/:id/recuperacion-historica",
          token: employeeToken,
          body: datosRecuperacion,
        });

        assertHttp(recuperacionEmpleado, 403, "Bloquear recuperación para empleado");

        const recuperacion = await request("POST", `/api/insumos/${insumoRecuperacionId}/recuperacion-historica`, {
          routeKey: "/api/insumos/:id/recuperacion-historica",
          token: adminToken,
          body: datosRecuperacion,
        });

        assertHttp(recuperacion, 201, "Recuperar base histórica del insumo");

        const recuperado = await prisma.insumos.findUnique({
          where: { id: insumoRecuperacionId },
        });

        // Base 10 + entrada activa 2 = 12.
        // La entrada anulada de 99 no debe incluirse.
        assert.equal(Number(recuperado.stock_actual), 12);
        assert.equal(Number(recuperado.precio_unidad), 10);
        assert.equal(Number(recuperado.stock_base), 10);
        assert.equal(Number(recuperado.valor_base), 100);
        assert.equal(Number(recuperado.movimiento_base_id), 0);
        assert.equal(recuperado.estado_costo, "historico_calculado");

        // No debe permitir reemplazar una base que ya quedó completa.
        const segundaRecuperacion = await request("POST", `/api/insumos/${insumoRecuperacionId}/recuperacion-historica`, {
          routeKey: "/api/insumos/:id/recuperacion-historica",
          token: adminToken,
          body: datosRecuperacion,
        });

        assertHttp(segundaRecuperacion, 400, "Impedir sobrescritura de base histórica completa");

        // Segundo caso: stock cero, valor cero y precio de referencia positivo.
        const crearInsumoCero = await request("POST", "/api/insumos", {
          routeKey: "/api/insumos",
          token: adminToken,
          body: {
            nombre: `Insumo Cero ${entorno.runId}`,
            unidad_medida: "unidad",
            stock_actual: 0,
            stock_minimo: 0,
            precio_unidad: 7,
          },
        });

        assertHttp(crearInsumoCero, 201, "Crear insumo con stock cero");

        insumoCeroId = crearInsumoCero.json?.data?.id;
        assert.ok(insumoCeroId);

        await prisma.insumos.update({
          where: { id: insumoCeroId },
          data: {
            estado_costo: null,
            stock_base: null,
            valor_base: null,
            fecha_base: null,
            movimiento_base_id: null,
          },
        });

        const recuperacionCero = await request("POST", `/api/insumos/${insumoCeroId}/recuperacion-historica`, {
          routeKey: "/api/insumos/:id/recuperacion-historica",
          token: adminToken,
          body: {
            stock_base: 0,
            valor_base: 0,
            precio_referencia: 7,
            movimiento_corte_id: 0,
            motivo: "Verificar conservación del precio con stock cero",
          },
        });

        assertHttp(recuperacionCero, 201, "Recuperar base con stock cero");

        const recuperadoCero = await prisma.insumos.findUnique({
          where: { id: insumoCeroId },
        });

        assert.equal(Number(recuperadoCero.stock_actual), 0);
        assert.equal(Number(recuperadoCero.valor_base), 0);
        assert.equal(Number(recuperadoCero.precio_unidad), 7);
        assert.equal(recuperadoCero.estado_costo, "verificado");
      });

      const conciliacion = await request("POST", `/api/insumos/${insumoId}/conciliacion`, {
        routeKey: "/api/insumos/:id/conciliacion",
        token: adminToken,
        body: { stock_real: 9, valor_total: 90, motivo: "Conciliación controlada de suite" },
      });
      assertHttp(conciliacion, 201, "POST /api/insumos/:id/conciliacion");

      await testConDiagnostico(tInsumos, "La base conciliada impide cambios manuales y ajustes inválidos", async () => {
        const antes = await prisma.insumos.findUnique({
          where: { id: insumoId },
          select: {
            stock_actual: true,
            precio_unidad: true,
            stock_base: true,
            valor_base: true,
            movimiento_base_id: true,
            estado_costo: true,
          },
        });
        const movimientosBase = await prisma.movimientos_insumos.count({
          where: { insumos_id: insumoId },
        });
        const conciliacionesBase = await prisma.conciliaciones_insumos.count({
          where: { insumos_id: insumoId },
        });

        const ajusteSinDiferencia = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
          routeKey: "/api/insumos/:id/ajuste",
          token: adminToken,
          body: { stock_real: 9, motivo: "Conteo sin diferencia de la suite" },
        });
        assertHttp(ajusteSinDiferencia, 200, "Ajuste sin diferencia");
        assert.equal(ajusteSinDiferencia.json?.data?.sinCambios, true);

        const ajustePrecisionInvalida = await request("POST", `/api/insumos/${insumoId}/ajuste`, {
          routeKey: "/api/insumos/:id/ajuste",
          token: adminToken,
          body: { stock_real: 9.0001, motivo: "Precisión superior a tres decimales" },
        });
        assertHttp(ajustePrecisionInvalida, 400, "Ajuste con precisión inválida");

        const conciliarCeroConValor = await request("POST", `/api/insumos/${insumoId}/conciliacion`, {
          routeKey: "/api/insumos/:id/conciliacion",
          token: adminToken,
          body: { stock_real: 0, valor_total: 10, motivo: "Inventario cero con valor inválido" },
        });
        assertHttp(conciliarCeroConValor, 400, "Conciliación de stock cero con valor positivo");

        const conciliarStockSinValor = await request("POST", `/api/insumos/${insumoId}/conciliacion`, {
          routeKey: "/api/insumos/:id/conciliacion",
          token: adminToken,
          body: { stock_real: 9, valor_total: 0, motivo: "Inventario positivo sin valor verificable" },
        });
        assertHttp(conciliarStockSinValor, 400, "Conciliación con stock positivo y valor cero");

        const cambioManualStock = await request("PUT", `/api/insumos/${insumoId}`, {
          routeKey: "/api/insumos/:id",
          token: adminToken,
          body: { stock_actual: 8 },
        });
        assertHttp(cambioManualStock, 400, "Cambio manual de stock después de conciliar");

        const cambioManualCosto = await request("PUT", `/api/insumos/${insumoId}`, {
          routeKey: "/api/insumos/:id",
          token: adminToken,
          body: { precio_unidad: 20 },
        });
        assertHttp(cambioManualCosto, 400, "Cambio manual de costo después de conciliar");

        const despues = await prisma.insumos.findUnique({
          where: { id: insumoId },
          select: {
            stock_actual: true,
            precio_unidad: true,
            stock_base: true,
            valor_base: true,
            movimiento_base_id: true,
            estado_costo: true,
          },
        });
        assert.equal(Number(despues.stock_actual), Number(antes.stock_actual));
        assert.equal(Number(despues.precio_unidad), Number(antes.precio_unidad));
        assert.equal(Number(despues.stock_base), Number(antes.stock_base));
        assert.equal(Number(despues.valor_base), Number(antes.valor_base));
        assert.equal(despues.movimiento_base_id, antes.movimiento_base_id);
        assert.equal(despues.estado_costo, antes.estado_costo);
        assert.equal(await prisma.movimientos_insumos.count({ where: { insumos_id: insumoId } }), movimientosBase);
        assert.equal(await prisma.conciliaciones_insumos.count({ where: { insumos_id: insumoId } }), conciliacionesBase);
      });

      const conciliaciones = await request("GET", `/api/insumos/${insumoId}/conciliaciones`, {
        routeKey: "/api/insumos/:id/conciliaciones",
        token: adminToken,
      });
      assertHttp(conciliaciones, 200, "GET /api/insumos/:id/conciliaciones");
      assert.ok(Array.isArray(conciliaciones.json?.data));
      assert.ok(conciliaciones.json.data.length >= 1);

      const actualizarInsumo = await request("PUT", `/api/insumos/${insumoId}`, {
        routeKey: "/api/insumos/:id",
        token: adminToken,
        body: { nombre: `Insumo Suite Modificado ${entorno.runId}`, stock_minimo: 1 },
      });
      assertHttp(actualizarInsumo, 200, "PUT /api/insumos/:id");
    });

    await testConDiagnostico(t, "Crear productos, gestionar recetas, imagen e historial", async () => {
      const productoNegativo = await request("POST", "/api/productos", {
        routeKey: "/api/productos",
        token: adminToken,
        body: {
          nombre: `Producto precio negativo ${entorno.runId}`,
          precio_venta: -1,
        },
      });
      assertHttp(productoNegativo, 400, "POST producto con precio negativo");
      assert.equal(
        await prisma.productos.count({
          where: { empresas_id: empresaId, nombre: `Producto precio negativo ${entorno.runId}` },
        }),
        0,
      );

      const crearProducto = await request("POST", "/api/productos", {
        routeKey: "/api/productos",
        token: adminToken,
        body: {
          nombre: `Producto Suite ${entorno.runId}`,
          descripcion: "Producto temporal de integración.",
          precio_venta: 40,
          usa_energia: true,
        },
      });
      assertHttp(crearProducto, 201, "POST /api/productos");
      productoId = crearProducto.json?.data?.id;
      assert.ok(productoId);

      const productosLista = await request("GET", "/api/productos?page=1&limit=20", {
        routeKey: "/api/productos",
        token: adminToken,
      });
      assertHttp(productosLista, 200, "GET /api/productos");

      const producto = await request("GET", `/api/productos/${productoId}`, {
        routeKey: "/api/productos/:id",
        token: adminToken,
      });
      assertHttp(producto, 200, "GET /api/productos/:id");

      const actualizarProducto = await request("PUT", `/api/productos/${productoId}`, {
        routeKey: "/api/productos/:id",
        token: adminToken,
        body: {
          nombre: `Producto Suite Actualizado ${entorno.runId}`,
          descripcion: "Producto temporal actualizado por la suite.",
          precio_venta: 40,
          usa_energia: true,
        },
      });
      assertHttp(actualizarProducto, 200, "PUT /api/productos/:id");

      const productoAntesEmpleado = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { nombre: true, precio_venta: true },
      });
      const editarProductoEmpleado = await request("PUT", `/api/productos/${productoId}`, {
        routeKey: "/api/productos/:id",
        token: employeeToken,
        body: { nombre: `Edición prohibida ${entorno.runId}`, precio_venta: 999 },
      });
      assertHttp(editarProductoEmpleado, 403, "PUT producto con rol empleado");

      const productoDespuesEmpleado = await prisma.productos.findUnique({
        where: { id: productoId },
        select: { nombre: true, precio_venta: true },
      });
      assert.equal(productoDespuesEmpleado.nombre, productoAntesEmpleado.nombre);
      assert.equal(Number(productoDespuesEmpleado.precio_venta), Number(productoAntesEmpleado.precio_venta));

      const recetasAntes = await prisma.recetas.count({ where: { productos_id: productoId } });
      const recetaConInsumoAjeno = await request("PUT", `/api/productos/${productoId}/receta`, {
        routeKey: "/api/productos/:id/receta",
        token: adminToken,
        body: { insumos: [{ insumos_id: insumoAjenoId, cantidad: 0.1 }] },
      });
      assertHttp(recetaConInsumoAjeno, 400, "Receta con insumo de otra empresa");
      assert.equal(
        await prisma.recetas.count({ where: { productos_id: productoId } }),
        recetasAntes,
        "Una receta con insumo ajeno no debe reemplazar la receta existente.",
      );

      const receta = await request("PUT", `/api/productos/${productoId}/receta`, {
        routeKey: "/api/productos/:id/receta",
        token: adminToken,
        body: { insumos: [{ insumos_id: insumoId, cantidad: 0.1 }] },
      });
      assertHttp(receta, 200, "PUT /api/productos/:id/receta");

      const form = new FormData();
      form.append("imagen", new Blob([Buffer.from(PNG_1X1, "base64")], { type: "image/png" }), "suite.png");
      const imagen = await request("POST", `/api/productos/${productoId}/imagen`, {
        routeKey: "/api/productos/:id/imagen",
        token: adminToken,
        form,
      });
      assertHttp(imagen, 200, "POST /api/productos/:id/imagen");
      entorno.productImageUrl = imagen.json?.data?.imagen_url ?? null;
      assert.ok(entorno.productImageUrl?.startsWith("/uploads/productos/"));

      const historial = await request("GET", `/api/productos/${productoId}/historial?page=1&limit=20`, {
        routeKey: "/api/productos/:id/historial",
        token: adminToken,
      });
      assertHttp(historial, 200, "GET /api/productos/:id/historial");
    });

    await testConDiagnostico(t, "Eliminar los recursos de inventario creados", async () => {
      const eliminarProducto = await request("DELETE", `/api/productos/${productoId}`, {
        routeKey: "/api/productos/:id",
        token: adminToken,
      });
      assertHttp(eliminarProducto, 200, "DELETE /api/productos/:id");

      if (insumoCeroId) {
        const eliminarInsumoCero = await request("DELETE", `/api/insumos/${insumoCeroId}`, {
          routeKey: "/api/insumos/:id",
          token: adminToken,
        });
        assertHttp(eliminarInsumoCero, 200, "Eliminar insumo de stock cero");
      }

      if (insumoRecuperacionId) {
        const eliminarInsumoRecuperacion = await request("DELETE", `/api/insumos/${insumoRecuperacionId}`, {
          routeKey: "/api/insumos/:id",
          token: adminToken,
        });
        assertHttp(eliminarInsumoRecuperacion, 200, "Eliminar insumo de recuperación");
      }

      const eliminarInsumo = await request("DELETE", `/api/insumos/${insumoId}`, {
        routeKey: "/api/insumos/:id",
        token: adminToken,
      });
      assertHttp(eliminarInsumo, 200, "DELETE /api/insumos/:id");
    });
  },
});
