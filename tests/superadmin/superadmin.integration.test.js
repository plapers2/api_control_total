import assert from "node:assert/strict";
import { registrarSuiteModulo } from "../helpers/crear-suite-modulo.js";

registrarSuiteModulo({
  nombre: "Administración global de superadmin",
  endpoints: [
    "GET /api/superadmin/empresas",
    "POST /api/superadmin/empresas",
    "GET /api/superadmin/usuarios",
    "POST /api/superadmin/usuarios/:id/password-temporal",
  ],
  ejecutar: async ({ t, entorno, request, prisma, assertHttp, testConDiagnostico }) => {
    const { admin, pending } = entorno.users;
    const superadminToken = entorno.tokens.superadmin;
    const adminToken = entorno.tokens.admin;

    await testConDiagnostico(t, "Listar empresas y controlar el acceso de administradores", async () => {
      const listarEmpresas = await request("GET", "/api/superadmin/empresas", {
        routeKey: "/api/superadmin/empresas",
        token: superadminToken,
      });
      assertHttp(listarEmpresas, 200, "GET /api/superadmin/empresas");

      const sinPermisoSuperadmin = await request("GET", "/api/superadmin/empresas", {
        token: adminToken,
      });
      assertHttp(sinPermisoSuperadmin, 403, "GET /api/superadmin/empresas con administrador normal");
    });

    await testConDiagnostico(t, "Crear empresa y asignar un administrador existente", async () => {
      const crearEmpresa = await request("POST", "/api/superadmin/empresas", {
        routeKey: "/api/superadmin/empresas",
        token: superadminToken,
        body: {
          nombre: `__API_TEST_SECUNDARIA_${entorno.runId}__`,
          descripcion: "Empresa temporal secundaria de la suite.",
          admin: { usuarios_id: admin.id },
        },
      });
      assertHttp(crearEmpresa, 201, "POST /api/superadmin/empresas");

      const empresaSecundariaId = crearEmpresa.json?.data?.empresa?.id;
      assert.ok(empresaSecundariaId, "La creación debe devolver el ID de la empresa.");

      entorno.extraCompanyIds.push(empresaSecundariaId);

      const membresia = await prisma.usuarios_empresas.findUnique({
        where: {
          usuarios_id_empresas_id: {
            usuarios_id: admin.id,
            empresas_id: empresaSecundariaId,
          },
        },
        include: { roles: true },
      });

      assert.ok(membresia, "El administrador debe tener una membresía en la empresa secundaria.");
      assert.equal(membresia.activo, true);
      assert.equal(membresia.roles?.nombre, "admin");
    });

    await testConDiagnostico(t, "Listar usuarios y regenerar contraseña temporal", async () => {
      const listarUsuarios = await request("GET", "/api/superadmin/usuarios", {
        routeKey: "/api/superadmin/usuarios",
        token: superadminToken,
      });
      assertHttp(listarUsuarios, 200, "GET /api/superadmin/usuarios");
      assert.ok(
        listarUsuarios.json?.data?.some((usuario) => usuario.id === pending.id),
        "El listado debe incluir al usuario pendiente.",
      );

      const regenerarTemporal = await request(
        "POST",
        `/api/superadmin/usuarios/${pending.id}/password-temporal`,
        {
          routeKey: "/api/superadmin/usuarios/:id/password-temporal",
          token: superadminToken,
        },
      );
      assertHttp(regenerarTemporal, 200, "POST /api/superadmin/usuarios/:id/password-temporal");

      assert.equal(regenerarTemporal.json?.data?.usuario?.id, pending.id);
      assert.ok(
        regenerarTemporal.json?.data?.password_temporal,
        "El endpoint debe devolver la contraseña temporal.",
      );

      const usuarioPendiente = await prisma.usuarios.findUnique({
        where: { id: pending.id },
        select: { debe_cambiar_password: true },
      });
      assert.equal(usuarioPendiente?.debe_cambiar_password, true);
    });
  },
});
