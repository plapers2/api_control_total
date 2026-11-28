import assert from "node:assert/strict";
import { registrarSuiteModulo } from "../helpers/crear-suite-modulo.js";

registrarSuiteModulo({
  nombre: "Empresas y administración de miembros",
  endpoints: [
    "GET /api/empresas",
    "GET /api/empresas/:id",
    "PUT /api/empresas/:id",
    "GET /api/empresas/:id/miembros",
    "POST /api/empresas/:id/miembros",
    "DELETE /api/empresas/:id/miembros/:userId",
  ],
  ejecutar: async ({ t, entorno, request, prisma, assertHttp, testConDiagnostico }) => {
    const { admin, candidate } = entorno.users;
    const adminToken = entorno.tokens.admin;
    const empresaId = entorno.company.id;

    await testConDiagnostico(t, "Consultar y actualizar la empresa propia", async () => {
      const misEmpresas = await request("GET", "/api/empresas", {
        routeKey: "/api/empresas",
        token: adminToken,
      });
      assertHttp(misEmpresas, 200, "GET /api/empresas");
      assert.ok(misEmpresas.json?.data?.some((item) => item.empresas?.id === empresaId));

      const empresa = await request("GET", `/api/empresas/${empresaId}`, {
        routeKey: "/api/empresas/:id",
        token: adminToken,
      });
      assertHttp(empresa, 200, "GET /api/empresas/:id");
      assert.equal(empresa.json?.data?.id, empresaId);

      const descripcion = `Descripción actualizada por suite ${entorno.runId}`;
      const actualizarEmpresa = await request("PUT", `/api/empresas/${empresaId}`, {
        routeKey: "/api/empresas/:id",
        token: adminToken,
        body: { descripcion, activa: true },
      });
      assertHttp(actualizarEmpresa, 200, "PUT /api/empresas/:id");
      assert.equal(actualizarEmpresa.json?.data?.descripcion, descripcion);
    });

    await testConDiagnostico(t, "Agregar y retirar un miembro de la empresa", async () => {
      const miembrosEmpresa = await request("GET", `/api/empresas/${empresaId}/miembros`, {
        routeKey: "/api/empresas/:id/miembros",
        token: adminToken,
      });
      assertHttp(miembrosEmpresa, 200, "GET /api/empresas/:id/miembros");

      const rolEmpleado = await prisma.roles.findUnique({
        where: { nombre: "empleado" },
      });
      assert.ok(rolEmpleado, 'Debe existir el rol "empleado".');

      const agregarMiembro = await request("POST", `/api/empresas/${empresaId}/miembros`, {
        routeKey: "/api/empresas/:id/miembros",
        token: adminToken,
        body: { usuarios_id: candidate.id, roles_id: rolEmpleado.id },
      });
      assertHttp(agregarMiembro, 201, "POST /api/empresas/:id/miembros");

      const membresia = await prisma.usuarios_empresas.findUnique({
        where: {
          usuarios_id_empresas_id: {
            usuarios_id: candidate.id,
            empresas_id: empresaId,
          },
        },
      });
      assert.ok(membresia, "Debe existir la membresía del usuario agregado.");
      assert.equal(membresia.activo, true);
      assert.equal(membresia.roles_id, rolEmpleado.id);

      const quitarMiembro = await request(
        "DELETE",
        `/api/empresas/${empresaId}/miembros/${candidate.id}`,
        {
          routeKey: "/api/empresas/:id/miembros/:userId",
          token: adminToken,
        },
      );
      assertHttp(quitarMiembro, 204, "DELETE /api/empresas/:id/miembros/:userId");

      const membresiaDesactivada = await prisma.usuarios_empresas.findUnique({
        where: { id: membresia.id },
      });
      assert.equal(membresiaDesactivada?.activo, false);
    });

    await testConDiagnostico(t, "Impedir administrar una empresa ajena", async () => {
      const accesoOtraEmpresa = await request("GET", `/api/empresas/${empresaId + 999999}`, {
        routeKey: "/api/empresas/:id",
        token: adminToken,
      });
      assertHttp(accesoOtraEmpresa, 403, "GET /api/empresas/:id de otra empresa");
    });
  },
});
