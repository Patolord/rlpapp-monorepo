import { afterEach, describe, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { runInPonto, setup, withUser } from "./helpers";

async function seedHr() {
  const t = setup();
  const hr = await withUser(t, {
    clerkId: "hr-employees",
    name: "RH",
    role: "operator",
    department: "rh",
  });
  const engineer = await withUser(t, {
    clerkId: "eng-employees",
    name: "Eng",
    role: "engenheiro",
    department: "engenharia",
  });
  return { t, hr, engineer };
}

describe("employees API", () => {
  test("desligar pela edição arquiva a ficha e tira a marcação de ponto", async () => {
    const { t, hr } = await seedHr();
    const employeeId = await hr.mutation(api.employees.create, { name: "Caio Teste" });
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        name: "Caio Teste",
        clerkId: "caio",
        roles: [],
        permissionGrants: ["ponto.registrar", "ponto.localizacao"],
        isActive: true,
        createdAt: Date.now(),
      });
      await ctx.db.patch("employees", employeeId, { userId: id });
      return id;
    });

    await hr.mutation(api.employees.update, {
      employeeId,
      jobTitle: "Ajudante",
      status: "terminated",
    });
    const { employee, user } = await t.run(async (ctx) => ({
      employee: await ctx.db.get("employees", employeeId),
      user: await ctx.db.get("users", userId),
    }));
    expect(employee).toMatchObject({ status: "terminated", jobTitle: "Ajudante" });
    expect(employee?.archivedAt).toBeDefined();
    expect(user?.permissionGrants ?? []).not.toContain("ponto.registrar");
    expect(user?.permissionGrants ?? []).not.toContain("ponto.localizacao");

    // Sai da lista de quem trabalha; o filtro "Desligado" acha a ficha arquivada.
    expect(await hr.query(api.employees.list, {})).toHaveLength(0);
    expect(await hr.query(api.employees.list, { status: "terminated" })).toHaveLength(1);
  });

  test("ficha criada já como desligada nasce arquivada", async () => {
    const { t, hr } = await seedHr();
    const employeeId = await hr.mutation(api.employees.create, {
      name: "Rita Teste",
      status: "terminated",
    });
    const employee = await t.run((ctx) => ctx.db.get("employees", employeeId));
    expect(employee?.archivedAt).toBeDefined();
  });

  test("RH can create, update and archive employees", async () => {
    const { hr } = await seedHr();
    const employeeId = await hr.mutation(api.employees.create, {
      name: "Alan Pereira Ferreira",
      code: "125",
      jobTitle: "AJUDANTE GERAL",
      baseSalaryCents: 199_016,
      paymentMethod: "pix",
    });
    await hr.mutation(api.employees.update, {
      employeeId,
      jobTitle: "AJUD GERAL",
      status: "on_leave",
    });
    const listed = await hr.query(api.employees.list, {});
    expect(listed[0]?.jobTitle).toBe("AJUD GERAL");
    expect(listed[0]?.status).toBe("on_leave");

    await hr.mutation(api.employees.archive, { employeeId });
    const active = await hr.query(api.employees.list, {});
    expect(active).toHaveLength(0);
    const archived = await hr.query(api.employees.list, {
      includeArchived: true,
    });
    expect(archived[0]?.archivedAt).not.toBeNull();

    await hr.mutation(api.employees.restore, { employeeId });
    const restored = await hr.query(api.employees.list, {});
    expect(restored).toHaveLength(1);
    expect(restored[0]?._id).toBe(employeeId);

    await hr.mutation(api.employees.archive, { employeeId });
    await expect(
      hr.mutation(api.employees.update, {
        employeeId,
        jobTitle: "AJUDANTE",
      })
    ).rejects.toThrow(/arquivado/i);
  });

  test("staff group drives payroll defaults and can filter the list", async () => {
    const { t, hr } = await seedHr();
    const tecnico = await hr.mutation(api.employees.create, {
      name: "Rodrigo Técnico",
      staffGroup: "manutencao",
      baseSalaryCents: 450_000,
    });
    const analista = await hr.mutation(api.employees.create, {
      name: "Ana Analista",
      staffGroup: "escritorio",
    });
    const ajudante = await hr.mutation(api.employees.create, {
      name: "Beto Ajudante",
    });
    // Cadastro anterior à equipe: sem o campo no banco.
    await t.run(async (ctx) => {
      await ctx.db.insert("employees", {
        name: "Carlos Legado",
        nameNormalized: "carlos legado",
        status: "active",
        paymentMethod: "pix",
        baseSalaryCents: 0,
        receivesFoodBasket: true,
        dailyTransitCents: 2140,
        defaultTransportFoodDays: 22,
        createdAt: Date.now(),
      });
    });

    const byId = new Map(
      (await hr.query(api.employees.list, {})).map((row) => [row._id, row])
    );
    expect(byId.get(tecnico)).toMatchObject({
      staffGroup: "manutencao",
      receivesFoodBasket: true,
      dailyTransitCents: 2140,
      defaultTransportFoodDays: 22,
      baseSalaryCents: 450_000,
    });
    expect(byId.get(analista)).toMatchObject({
      staffGroup: "escritorio",
      receivesFoodBasket: true,
      dailyTransitCents: 2140,
      defaultTransportFoodDays: 22,
    });
    expect(byId.get(ajudante)).toMatchObject({
      staffGroup: "obra",
      receivesFoodBasket: true,
      dailyTransitCents: 2140,
      defaultTransportFoodDays: 22,
    });

    const obra = await hr.query(api.employees.list, { staffGroup: "obra" });
    expect(obra.map((row) => row.name).sort()).toEqual([
      "Beto Ajudante",
      "Carlos Legado",
    ]);
    expect(obra.every((row) => row.staffGroup === "obra")).toBe(true);

    // Valores explícitos vencem o padrão da equipe.
    const tecnicaSemVt = await hr.mutation(api.employees.create, {
      name: "Dora Técnica",
      staffGroup: "manutencao",
      dailyTransitCents: 1000,
      defaultTransportFoodDays: 10,
      receivesFoodBasket: false,
    });
    const dora = await hr.query(api.employees.get, { employeeId: tecnicaSemVt });
    expect(dora).toMatchObject({
      staffGroup: "manutencao",
      dailyTransitCents: 1000,
      defaultTransportFoodDays: 10,
      receivesFoodBasket: false,
    });

    // Trocar a equipe não mexe nos valores já cadastrados.
    await hr.mutation(api.employees.update, {
      employeeId: ajudante,
      staffGroup: "escritorio",
    });
    const beto = await hr.query(api.employees.get, { employeeId: ajudante });
    expect(beto).toMatchObject({
      staffGroup: "escritorio",
      receivesFoodBasket: true,
    });
  });

  test("blocks engenharia and duplicate identity", async () => {
    const { hr, engineer } = await seedHr();
    await hr.mutation(api.employees.create, {
      name: "Andrea Schil Pellegrini",
      cpf: "529.982.247-25",
    });
    await expect(
      engineer.query(api.employees.list, {})
    ).rejects.toThrow(/recursos humanos/i);
    await expect(
      hr.mutation(api.employees.create, { name: "Andrea Schil Pellegrini" })
    ).rejects.toThrow(/nome/i);
    await expect(
      hr.mutation(api.employees.create, {
        name: "Outra Pessoa",
        cpf: "52998224725",
      })
    ).rejects.toThrow(/CPF/i);
  });
});

const CPF = "52998224725";
const OTHER_CPF = "11144477735";

async function seedLogin() {
  const t = setup();
  const hr = await withUser(t, { clerkId: "hr-login", name: "RH", roles: ["rh"] });
  const finance = await withUser(t, {
    clerkId: "fin-login",
    name: "Financeiro",
    roles: ["rh"],
    permissionDenials: ["rh.funcionarios.login"],
  });
  await withUser(t, { clerkId: "ana-login", name: "Ana", roles: ["engenharia"] });
  const anaId = await t.run(async (ctx) => {
    const user = await ctx.db
      .query("users")
      .withIndex("by_clerkId", (q) => q.eq("clerkId", "ana-login"))
      .unique();
    return user!._id;
  });
  const employeeId = await hr.mutation(api.employees.create, {
    name: "Ana Souza",
    cpf: CPF,
    jobTitle: "Engenheira",
    hiredAt: Date.parse("2025-02-03T00:00:00-03:00"),
  });
  return { t, hr, finance, anaId, employeeId };
}

async function pontoCpfOf(t: ReturnType<typeof setup>, userId: string) {
  return await runInPonto(t, async (ctx) => {
    const row = await ctx.db
      .query("clockPersonCpfs")
      .withIndex("by_user_and_through", (q) => q.eq("userId", userId).eq("through", undefined))
      .unique();
    return row?.cpf ?? null;
  });
}

describe("login do funcionário", () => {
  test("ligar a ficha leva CPF, admissão e cargo ao ponto; editar a ficha regrava", async () => {
    const { t, hr, anaId, employeeId } = await seedLogin();
    const suggestions = await hr.query(api.employees.linkableUsers, { employeeId });
    expect(suggestions[0]).toMatchObject({ _id: anaId, suggested: true });

    await hr.mutation(api.employees.linkUser, { employeeId, userId: anaId });
    expect(await pontoCpfOf(t, anaId)).toBe(CPF);
    const info = await hr.query(api.employees.loginInfo, { employeeId });
    expect(info).toMatchObject({ user: { _id: anaId, clocksIn: false }, pontoCpf: CPF });
    const [row] = await hr.query(api.employees.list, {});
    expect(row).toMatchObject({ userId: anaId, login: "Ana" });
    const details = await runInPonto(t, (ctx) => ctx.db.query("clockPersonDetails").collect());
    expect(details).toMatchObject([{ userId: anaId, admissionDate: "2025-02-03", jobTitle: "Engenheira" }]);

    await hr.mutation(api.employees.update, { employeeId, cpf: OTHER_CPF });
    expect(await pontoCpfOf(t, anaId)).toBe(OTHER_CPF);
    // Já ligada: não aparece para outra ficha.
    const otherId = await hr.mutation(api.employees.create, { name: "Outra Pessoa" });
    const forOther = await hr.query(api.employees.linkableUsers, { employeeId: otherId });
    expect(forOther.map((user) => user._id)).not.toContain(anaId);
    await expect(
      hr.mutation(api.employees.linkUser, { employeeId: otherId, userId: anaId })
    ).rejects.toThrow("Ana já está ligado à ficha de Ana Souza");
  });

  test("quem bate ponto não perde a ficha nem o CPF; arquivar retira o ponto", async () => {
    const { t, hr, anaId, employeeId } = await seedLogin();
    await hr.mutation(api.employees.linkUser, { employeeId, userId: anaId });
    await hr.mutation(api.timeClock.setClocksIn, { userId: anaId, enabled: true });

    await expect(hr.mutation(api.employees.update, { employeeId, cpf: null })).rejects.toThrow(
      "bate ponto e precisa de CPF"
    );
    await expect(
      hr.mutation(api.employees.linkUser, { employeeId, userId: null })
    ).rejects.toThrow("Ana bate ponto e o CPF do ponto vem desta ficha");

    await hr.mutation(api.employees.archive, { employeeId });
    const ana = await t.run((ctx) => ctx.db.get("users", anaId));
    expect(ana?.permissionGrants ?? []).not.toContain("ponto.registrar");
    // O CPF fica no ponto: as marcações já feitas continuam com ele.
    expect(await pontoCpfOf(t, anaId)).toBe(CPF);
  });

  test("ligar e criar login exigem rh.funcionarios.login", async () => {
    const { finance, anaId, employeeId } = await seedLogin();
    await expect(
      finance.mutation(api.employees.linkUser, { employeeId, userId: anaId })
    ).rejects.toThrow();
    await expect(
      finance.action(api.employees.createLogin, {
        employeeId,
        username: "ana.souza",
        password: "senha-forte-123",
        clocksIn: false,
      })
    ).rejects.toThrow();
  });

  describe("criar login pela ficha", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.unstubAllEnvs();
    });

    function stubClerk(options: { failCreate?: { code: string; message: string } } = {}) {
      vi.stubEnv("CLERK_SECRET_KEY", "sk_test_abc");
      const calls: { method: string; path: string; body: unknown }[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (input: string | URL, init?: RequestInit) => {
          const url = new URL(String(input));
          const body = init?.body ? JSON.parse(String(init.body)) : undefined;
          calls.push({ method: init?.method ?? "GET", path: url.pathname, body });
          if (init?.method === "POST" && url.pathname.endsWith("/users")) {
            if (options.failCreate) {
              return new Response(JSON.stringify({ errors: [options.failCreate] }), { status: 422 });
            }
            return new Response(JSON.stringify({ id: "user_clerk_1", username: body.username }), { status: 200 });
          }
          return new Response("{}", { status: 200 });
        })
      );
      return calls;
    }

    test("cria a conta só com usuário e senha, sem acessos, ligada à ficha e com o ponto", async () => {
      const { t, hr, employeeId } = await seedLogin();
      const calls = stubClerk();
      const userId = await hr.action(api.employees.createLogin, {
        employeeId,
        username: " Ana.Souza ",
        password: "senha-forte-123",
        clocksIn: true,
      });
      expect(calls[0]).toMatchObject({ method: "POST", body: { username: "ana.souza", first_name: "Ana" } });
      const user = await t.run((ctx) => ctx.db.get("users", userId));
      expect(user).toMatchObject({ name: "Ana Souza", username: "ana.souza", roles: [], clerkId: "user_clerk_1" });
      expect(user?.email).toBeUndefined();
      expect(user?.permissionGrants).toEqual(["ponto.registrar"]);
      expect(await pontoCpfOf(t, userId)).toBe(CPF);
      const employee = await t.run((ctx) => ctx.db.get("employees", employeeId));
      expect(employee?.userId).toBe(userId);

      await expect(
        hr.action(api.employees.createLogin, {
          employeeId,
          username: "ana2",
          password: "senha-forte-123",
          clocksIn: false,
        })
      ).rejects.toThrow("Ana Souza já tem login");
    });

    test("sem CPF na ficha o ponto não é liberado, antes de falar com o Clerk", async () => {
      const { hr } = await seedLogin();
      const calls = stubClerk();
      const noCpf = await hr.mutation(api.employees.create, { name: "Bruno Lima" });
      await expect(
        hr.action(api.employees.createLogin, {
          employeeId: noCpf,
          username: "bruno.lima",
          password: "senha-forte-123",
          clocksIn: true,
        })
      ).rejects.toThrow("Informe o CPF na ficha de Bruno Lima");
      expect(calls).toHaveLength(0);
    });

    test("recusa do Clerk sai em português e nada é gravado", async () => {
      const { t, hr, employeeId } = await seedLogin();
      stubClerk({ failCreate: { code: "form_identifier_exists", message: "taken" } });
      await expect(
        hr.action(api.employees.createLogin, {
          employeeId,
          username: "ana.souza",
          password: "senha-forte-123",
          clocksIn: false,
        })
      ).rejects.toThrow("Este login já está em uso");
      const users = await t.run((ctx) => ctx.db.query("users").collect());
      expect(users.some((user) => user.username === "ana.souza")).toBe(false);
    });
  });
});

describe("documentos e vínculo da ficha", () => {
  test("PIS com dígito verificador, UF da CTPS e vínculo CLT ou pró-labore", async () => {
    const { hr } = await seedHr();
    await expect(
      hr.mutation(api.employees.create, { name: "Caio Dias", pis: "123.45678.90-1" })
    ).rejects.toThrow("PIS inválido");
    await expect(
      hr.mutation(api.employees.create, { name: "Caio Dias", ctpsState: "XX" })
    ).rejects.toThrow("UF da CTPS inválida");
    const employeeId = await hr.mutation(api.employees.create, {
      name: "Caio Dias",
      pis: "120.53214.72-6",
      rg: " 12.345.678-9 ",
      ctpsNumber: "1234567",
      ctpsSeries: "0012",
      ctpsState: "sp",
      employmentType: "clt",
    });
    let employee = await hr.query(api.employees.get, { employeeId });
    expect(employee).toMatchObject({
      pis: "12053214726",
      rg: "12.345.678-9",
      ctpsNumber: "1234567",
      ctpsSeries: "0012",
      ctpsState: "SP",
      employmentType: "clt",
      userId: null,
      login: null,
    });
    await hr.mutation(api.employees.update, { employeeId, employmentType: "pro_labore", pis: null });
    employee = await hr.query(api.employees.get, { employeeId });
    expect(employee).toMatchObject({ employmentType: "pro_labore", pis: null });
  });
});
