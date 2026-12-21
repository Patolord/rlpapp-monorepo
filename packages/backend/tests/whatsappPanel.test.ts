import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api } from "../convex/_generated/api";
import { setup, withUser } from "./helpers";

const conversation = { chatwootConversationId: 101 };
const sender = {
  id: 55,
  name: "Maria Silva",
  email: "maria@example.com",
  phone_number: "+5511985782307",
  additional_attributes: { company_name: "Omini", city: "São Paulo" },
};
const engineer = {
  clerkId: "eng",
  roles: ["engenharia" as const],
  permissionGrants: ["atendimentos.todas_linhas" as const],
};
const buyer = { ...engineer, clerkId: "buyer", roles: ["compras" as const] };
const profile = {
  expectedPhone: sender.phone_number,
  name: "Maria",
  email: "maria@omini.com",
  role: "Diretora",
};
const edits: unknown[] = [];

beforeEach(() => {
  vi.stubEnv("CHATWOOT_API_TOKEN", "test");
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  edits.length = 0;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/conversations/101")) {
      return Response.json({ id: 101, inbox_id: 16, meta: { sender } });
    }
    if (url.endsWith("/contacts/55")) {
      if (init.method === "PUT") edits.push(JSON.parse(String(init.body)));
      return Response.json({ payload: sender });
    }
    return new Response(null, { status: 404 });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

test("cadastra cliente e pessoa sem obra e identifica o contato após vínculo e edição", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  const customerId = await eng.action(api.whatsapp.registerCustomerContact, {
    ...conversation,
    ...profile,
    customerName: "Omini",
  });
  const context = await eng.action(api.whatsapp.getContext, conversation);
  expect(context.link).toMatchObject({ customerId, projectId: null, budgetCardId: null });
  expect(context.customer).toMatchObject({
    matchedContactName: profile.name,
    matchedContactPhone: sender.phone_number,
    matchedContactRole: profile.role,
    matchedContactEmail: profile.email,
  });
  await eng.mutation(api.customers.updateContact, {
    contactId: context.customer!.matchedContactId!,
    role: "Gerente",
    email: null,
  });
  await eng.action(api.whatsapp.unlink, conversation);
  const found = await eng.action(api.whatsapp.getContext, conversation);
  expect(found.matchKind).toBe("phone");
  expect(found.customer).toMatchObject({
    matchedContactRole: "Gerente",
    matchedContactEmail: null,
  });
  await expect(
    eng.action(api.whatsapp.registerCustomerContact, {
      ...conversation,
      ...profile,
      customerId,
    })
  ).rejects.toThrow(/já está cadastrado/);
  const restricted = await withUser(t, buyer);
  const redacted = await restricted.action(api.whatsapp.getContext, conversation);
  expect(redacted.customer).toMatchObject({
    matchedContactName: null,
    matchedContactId: null,
    matchedContactRole: null,
    matchedContactEmail: null,
  });
  await expect(
    restricted.action(api.whatsapp.registerCustomerContact, {
      ...conversation,
      ...profile,
      customerName: "Teste",
    })
  ).rejects.toThrow(/clientes/);
});

test("vincula um cliente existente sem obra e impede cadastro parcial em caso de conflito", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  const customerId = await eng.mutation(api.customers.create, {
    name: "Omini",
    phone: "11 8578-2307",
  });
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "Outra obra",
      customerId,
      floors: [],
      createdAt: Date.now(),
    })
  );
  await eng.action(api.whatsapp.link, { ...conversation, customerId });
  expect((await eng.action(api.whatsapp.getContext, conversation)).history).toBeNull();
  await eng.action(api.whatsapp.registerCustomerContact, {
    ...conversation,
    ...profile,
    customerId,
  });
  expect(
    (await eng.action(api.whatsapp.getContext, conversation)).customer?.matchedContactName
  ).toBe(profile.name);
  await eng.action(api.whatsapp.link, { ...conversation, projectId });
  await expect(
    eng.action(api.whatsapp.registerCustomerContact, {
      ...conversation,
      ...profile,
      customerName: "Outro",
    })
  ).rejects.toThrow(/Desvincule/);
  expect(await eng.query(api.customers.list, {})).toHaveLength(1);
});

test("edita só o remetente confirmado no Chatwoot, preserva atributos e respeita o bloqueio", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  expect((await eng.action(api.whatsapp.getContext, conversation)).sender).toMatchObject({
    company: "Omini",
    email: sender.email,
  });
  const args = {
    ...conversation,
    expectedContactId: 55,
    name: "Maria",
    email: "",
    company: "Dome",
  };
  const restricted = await withUser(t, buyer);
  await expect(restricted.action(api.whatsapp.editChatwootContact, args)).rejects.toThrow(
    /Chatwoot/
  );
  await expect(
    eng.action(api.whatsapp.editChatwootContact, {
      ...args,
      expectedContactId: 88,
    })
  ).rejects.toThrow(/mudou/);
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "false");
  await expect(eng.action(api.whatsapp.editChatwootContact, args)).rejects.toThrow(
    /CHATWOOT_SEND_ENABLED/
  );
  expect(edits).toEqual([]);
  vi.stubEnv("CHATWOOT_SEND_ENABLED", "true");
  await eng.action(api.whatsapp.editChatwootContact, args);
  expect(edits).toEqual([
    {
      name: "Maria",
      email: null,
      additional_attributes: { city: "São Paulo", company_name: "Dome" },
    },
  ]);
  const log = await t.run((ctx) => ctx.db.query("auditLogs").order("desc").first());
  expect(log).toMatchObject({ tableName: "chatwootContacts", recordId: "55" });
});

test("propostas do cadastro e por nome legado, busca por PRC e vínculo antes de existir obra", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  const customerId = await eng.mutation(api.customers.create, { name: "Omini" });
  const [owner] = await eng.query(api.budgetBoard.listAssignees, {});
  const budgetCardId = await eng.mutation(api.budgetBoard.create, {
    customerId,
    stage: "em_andamento",
    title: "Omini Dome Lapa",
    prcNumber: "26.37773PRC",
    assigneeIds: [owner!._id],
  });
  await t.run((ctx) =>
    ctx.db.patch("budgetCards", budgetCardId, {
      folderItemId: "id",
      folderWebUrl: "https://sp/pasta",
    })
  );
  const legacy = await eng.mutation(api.budgetBoard.create, {
    client: "ÓMINI",
    stage: "para_fazer",
    title: "Segunda proposta",
  });
  await eng.mutation(api.budgetBoard.create, {
    client: "Omini",
    stage: "concluido",
    title: "Finalizada",
  });
  const list = await eng.query(api.budgetBoard.forConversation, { customerId, client: "Omini" });
  expect(list.options.map((card) => card._id)).toEqual([legacy, budgetCardId]);
  const search = await eng.query(api.budgetBoard.forConversation, { search: "2637773prc" });
  expect(search.options).toMatchObject([
    {
      _id: budgetCardId,
      client: "Omini",
      stage: "em_andamento",
      assignees: [owner],
      folder: { webUrl: "https://sp/pasta" },
    },
  ]);
  await eng.action(api.whatsapp.link, { ...conversation, budgetCardId });
  const linked = await eng.action(api.whatsapp.getContext, conversation);
  expect(linked.link).toMatchObject({ customerId, budgetCardId, projectId: null });
  const restricted = await withUser(t, buyer);
  expect(
    (await restricted.action(api.whatsapp.getContext, conversation)).link?.budgetCardId
  ).toBeNull();
  await expect(
    restricted.action(api.whatsapp.link, { ...conversation, budgetCardId })
  ).rejects.toThrow(/quadro/);
  await expect(restricted.action(api.whatsapp.unlink, conversation)).rejects.toThrow(/quadro/);
  await eng.mutation(api.budgetBoard.move, { cardId: budgetCardId, stage: "concluido", index: 0 });
  const closed = await eng.query(api.budgetBoard.forConversation, {
    linkedId: budgetCardId,
    customerId,
  });
  expect(closed.linked?.stage).toBe("concluido");
  expect(closed.options).toEqual([]);
  await eng.action(api.whatsapp.link, { ...conversation, budgetCardId: null });
  expect((await eng.action(api.whatsapp.getContext, conversation)).link).toMatchObject({
    customerId,
    budgetCardId: null,
  });
});

test("um vínculo no cadastro prevalece sobre o texto e não mistura clientes da obra e do orçamento", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  const customerId = await eng.mutation(api.customers.create, { name: "Omini" });
  const otherId = await eng.mutation(api.customers.create, { name: "Outra empresa" });
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", {
      name: "Outra obra",
      customerId: otherId,
      floors: [],
      createdAt: Date.now(),
    })
  );
  const title = "Dome Lapa";
  const cardId = await eng.mutation(api.budgetBoard.create, {
    client: "Omini",
    stage: "para_fazer",
    title,
  });
  await eng.action(api.whatsapp.link, { ...conversation, budgetCardId: cardId });
  expect((await eng.action(api.whatsapp.getContext, conversation)).link?.customerId).toBeNull();
  await eng.action(api.whatsapp.link, { ...conversation, customerId });
  await eng.mutation(api.budgetBoard.update, { cardId, title, customerId });
  const byName = await eng.query(api.budgetBoard.forConversation, { client: "Omini" });
  expect(byName.options).toEqual([]);
  const byId = await eng.query(api.budgetBoard.forConversation, { customerId });
  expect(byId.options[0]?._id).toBe(cardId);
  await expect(eng.action(api.whatsapp.link, { ...conversation, projectId })).rejects.toThrow(
    /clientes diferentes/
  );
  const link = (await eng.action(api.whatsapp.getContext, conversation)).link;
  expect(link).toMatchObject({ budgetCardId: cardId, customerId, projectId: null });
  await eng.mutation(api.budgetBoard.update, { cardId, title, customerId: null, client: "Lead" });
  expect((await eng.query(api.budgetBoard.list, {})).cards[0]).toMatchObject({
    client: "Lead",
    customerId: null,
  });
});

test("busca de cliente ignora documentos sem relação com o nome e recusa telefone desatualizado", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  await t.run((ctx) =>
    ctx.db.insert("customers", {
      name: "Alfa",
      nameNormalized: "alfa",
      taxIdNormalized: "123456789",
      active: true,
      createdAt: Date.now(),
    })
  );
  const customerId = await eng.mutation(api.customers.create, { name: "Ômini" });
  const rows = await eng.query(api.customers.list, { search: "omini", activeOnly: true });
  expect(rows.map((customer) => customer._id)).toEqual([customerId]);
  await expect(
    eng.action(api.whatsapp.registerCustomerContact, {
      ...conversation,
      ...profile,
      customerId,
      expectedPhone: "+5511980000000",
    })
  ).rejects.toThrow(/telefone mudou/);
  expect((await eng.query(api.customers.get, { customerId }))?.contacts).toEqual([]);
});

test("desvincula obra e orçamento mesmo depois de cliente, obra ou card saírem do cadastro", async () => {
  const t = setup();
  const eng = await withUser(t, engineer);
  const customerId = await eng.mutation(api.customers.create, { name: "Omini" });
  const cardId = await eng.mutation(api.budgetBoard.create, {
    customerId,
    stage: "para_fazer",
    title: "Dome Lapa",
  });
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projects", { name: "Dome Lapa", customerId, floors: [], createdAt: Date.now() })
  );
  await eng.action(api.whatsapp.link, { ...conversation, budgetCardId: cardId, projectId });
  await t.run(async (ctx) => {
    await ctx.db.patch("customers", customerId, { active: false, archivedAt: Date.now() });
    await ctx.db.patch("projects", projectId, { archivedAt: Date.now() });
    await ctx.db.delete("budgetCards", cardId);
  });
  await eng.action(api.whatsapp.link, { ...conversation, projectId: null });
  await eng.action(api.whatsapp.link, { ...conversation, budgetCardId: null });
  const { link } = await eng.action(api.whatsapp.getContext, conversation);
  expect(link).toMatchObject({ customerId, projectId: null, budgetCardId: null });
  for (const stale of [{ projectId }, { budgetCardId: cardId }]) {
    await expect(eng.action(api.whatsapp.link, { ...conversation, ...stale })).rejects.toThrow(
      /não encontrad/
    );
  }
  await eng.action(api.whatsapp.unlink, conversation);
  await expect(eng.action(api.whatsapp.link, { ...conversation, customerId })).rejects.toThrow(
    /Cliente não encontrado/
  );
});
