import { describe, expect, test } from "vitest";
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { setup } from "./helpers";

async function seedFieldInventory() {
  const t = setup();
  const ids = await t.run(async (ctx) => {
    const now = Date.now();
    const warehouseUserId = await ctx.db.insert("users", {
      name: "Operador Estoque",
      clerkId: "wh-req",
      roles: ["estoque"],
      isActive: true,
      createdAt: now,
    });
    const purchasingUserId = await ctx.db.insert("users", {
      name: "Compras",
      clerkId: "buy-req",
      roles: ["compras"],
      isActive: true,
      createdAt: now,
    });
    const engineerUserId = await ctx.db.insert("users", {
      name: "Engenheiro",
      clerkId: "eng-req",
      roles: ["engenheiro"],
      isActive: true,
      createdAt: now,
    });
    const techUserId = await ctx.db.insert("users", {
      name: "Técnico Campo",
      clerkId: "tech-req",
      roles: ["qr_operator"],
      isActive: true,
      createdAt: now,
    });
    const otherTechUserId = await ctx.db.insert("users", {
      name: "Outro Técnico",
      clerkId: "tech-req-other",
      roles: ["qr_operator"],
      isActive: true,
      createdAt: now,
    });
    const projectId = await ctx.db.insert("projects", {
      name: "Obra Campo",
      slug: "obra-campo",
      responsibleId: engineerUserId,
      technicianIds: [techUserId],
      floors: [],
      createdAt: now,
    });
    const familyId = await ctx.db.insert("materialFamilies", {
      name: "Cobre",
      nameNormalized: "cobre",
      category: "tubo",
      baseUnit: "m",
      active: true,
      createdAt: now,
      updatedAt: now,
    });
    const copperId = await ctx.db.insert("materials", {
      name: "Tubo de Cobre 1/4",
      familyId,
      identityKey: "field-copper-14",
      category: "tubo",
      unit: "m",
      active: true,
      status: "active",
      createdAt: now,
    });
    const tapeId = await ctx.db.insert("materials", {
      name: "Fita Isolante",
      familyId,
      identityKey: "field-tape",
      category: "eletrica",
      unit: "un",
      active: true,
      status: "active",
      createdAt: now,
    });
    return {
      warehouseUserId,
      purchasingUserId,
      engineerUserId,
      techUserId,
      otherTechUserId,
      projectId,
      copperId,
      tapeId,
    };
  });

  return {
    t,
    ids,
    warehouse: t.withIdentity({ subject: "wh-req" }),
    purchasing: t.withIdentity({ subject: "buy-req" }),
    engineer: t.withIdentity({ subject: "eng-req" }),
    tech: t.withIdentity({ subject: "tech-req" }),
    otherTech: t.withIdentity({ subject: "tech-req-other" }),
  };
}

async function sendToObra(
  purchasing: ReturnType<ReturnType<typeof setup>["withIdentity"]>,
  warehouse: ReturnType<ReturnType<typeof setup>["withIdentity"]>,
  projectId: Id<"projects">,
  materialId: Id<"materials">,
  quantity: number
) {
  const entry = await purchasing.mutation(api.inventory.createDocument, {
    type: "entry",
    lines: [{ materialId, quantity }],
  });
  await purchasing.mutation(api.inventory.postDocument, {
    documentId: entry.documentId,
  });
  const transfer = await warehouse.mutation(api.inventory.createDocument, {
    type: "transfer",
    projectId,
    lines: [{ materialId, quantity }],
  });
  await warehouse.mutation(api.inventory.postDocument, {
    documentId: transfer.documentId,
  });
  return transfer.documentId;
}

async function projectBalance(
  t: ReturnType<typeof setup>,
  projectId: Id<"projects">,
  materialId: Id<"materials">
) {
  return t.run(async (ctx) => {
    const location = await ctx.db
      .query("inventoryLocations")
      .withIndex("by_project", (q) => q.eq("projectId", projectId))
      .unique();
    if (!location) return 0;
    const balance = await ctx.db
      .query("inventoryBalances")
      .withIndex("by_location_material", (q) =>
        q.eq("locationId", location._id).eq("materialId", materialId)
      )
      .unique();
    return balance?.quantity ?? 0;
  });
}

describe("pedidos de material da obra", () => {
  test("técnico sem atribuição não lê o estoque da obra", async () => {
    const { ids, otherTech } = await seedFieldInventory();
    await expect(
      otherTech.query(api.inventoryRequests.listObraBalances, {
        projectId: ids.projectId,
      })
    ).rejects.toThrow("Acesso negado a esta obra");
  });

  test("acabou zera o saldo e pedido não movimenta estoque até o envio", async () => {
    const { t, ids, purchasing, warehouse, tech, engineer } =
      await seedFieldInventory();
    await sendToObra(purchasing, warehouse, ids.projectId, ids.copperId, 10);

    const before = await tech.query(api.inventoryRequests.listObraBalances, {
      projectId: ids.projectId,
    });
    expect(before).toHaveLength(1);
    expect(before[0]?.quantity).toBe(10);
    expect(before[0]?.sentQuantity).toBe(10);

    await tech.mutation(api.inventoryRequests.markDepleted, {
      projectId: ids.projectId,
      materialId: ids.copperId,
    });
    expect(await projectBalance(t, ids.projectId, ids.copperId)).toBe(0);

    await sendToObra(purchasing, warehouse, ids.projectId, ids.copperId, 6);
    expect(await projectBalance(t, ids.projectId, ids.copperId)).toBe(6);

    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 8,
          reason: "replenishment",
        },
      ],
    });
    expect(await projectBalance(t, ids.projectId, ids.copperId)).toBe(6);

    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Necessário para concluir a instalação",
    });
    expect(await projectBalance(t, ids.projectId, ids.copperId)).toBe(6);

    const approved = await warehouse.query(
      api.inventoryRequests.listOfficeRequests,
      { status: "approved" }
    );
    expect(approved).toHaveLength(1);
    expect(approved[0]?._id).toBe(requestId);
  });

  test("pedido com acabou consome o restante e continua pendente sem transferir", async () => {
    const { t, ids, purchasing, warehouse, tech } = await seedFieldInventory();
    await sendToObra(purchasing, warehouse, ids.projectId, ids.copperId, 4);

    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 10,
          reason: "replenishment",
          markedDepleted: true,
        },
      ],
    });

    expect(await projectBalance(t, ids.projectId, ids.copperId)).toBe(0);
    const mine = await tech.query(api.inventoryRequests.listObraRequests, {
      projectId: ids.projectId,
    });
    expect(mine[0]?._id).toBe(requestId);
    expect(mine[0]?.status).toBe("pending");
    expect(mine[0]?.items[0]?.markedDepleted).toBe(true);
  });

  test("técnico não cria material e não vê o estoque central", async () => {
    const { ids, tech } = await seedFieldInventory();
    await expect(
      tech.mutation(api.inventory.quickCreateMaterial, {
        name: "Material clandestino",
      })
    ).rejects.toThrow();

    const catalog = await tech.query(api.inventoryRequests.searchCatalog, {
      search: "Fita",
    });
    expect(catalog.some((item) => item.materialId === ids.tapeId)).toBe(true);

    await expect(
      tech.query(api.inventory.listBalances, {
        paginationOpts: { numItems: 10, cursor: null },
      })
    ).rejects.toThrow();
  });

  test("estoque marca como enviado após transferência concluída", async () => {
    const { t, ids, purchasing, warehouse, tech, engineer } =
      await seedFieldInventory();
    await sendToObra(purchasing, warehouse, ids.projectId, ids.tapeId, 2);

    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.tapeId,
          quantity: 5,
          reason: "replenishment",
        },
      ],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Ok",
    });

    const documentId = await sendToObra(
      purchasing,
      warehouse,
      ids.projectId,
      ids.tapeId,
      5
    );
    await warehouse.mutation(api.inventoryRequests.markFulfilled, {
      requestId,
      documentId,
    });

    const requests = await tech.query(api.inventoryRequests.listObraRequests, {
      projectId: ids.projectId,
    });
    expect(requests[0]?.status).toBe("fulfilled");
    expect(await projectBalance(t, ids.projectId, ids.tapeId)).toBe(7);
  });

  test("estorno de transferência reduz o total enviado à obra", async () => {
    const { ids, purchasing, warehouse, tech } = await seedFieldInventory();
    const documentId = await sendToObra(
      purchasing,
      warehouse,
      ids.projectId,
      ids.copperId,
      10
    );
    const before = await tech.query(api.inventoryRequests.listObraBalances, {
      projectId: ids.projectId,
    });
    expect(before[0]?.sentQuantity).toBe(10);

    await warehouse.mutation(api.inventory.reverseDocument, {
      documentId,
      reason: "Envio duplicado",
    });

    const after = await tech.query(api.inventoryRequests.listObraBalances, {
      projectId: ids.projectId,
    });
    const copper = after.find((row) => row.materialId === ids.copperId);
    expect(copper?.sentQuantity).toBe(0);
    expect(copper?.quantity).toBe(0);
  });

  test("não-revisor não aprova pedido", async () => {
    const { ids, warehouse, purchasing, tech } = await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 2,
          reason: "replenishment",
        },
      ],
    });

    await expect(
      warehouse.mutation(api.inventoryRequests.reviewRequest, {
        requestId,
        decision: "approve",
        reason: "Não deveria",
      })
    ).rejects.toThrow("estoque.solicitacoes");
    await expect(
      purchasing.mutation(api.inventoryRequests.reviewRequest, {
        requestId,
        decision: "approve",
        reason: "Não deveria",
      })
    ).rejects.toThrow("estoque.solicitacoes");
  });

  test("recusa exige justificativa não vazia", async () => {
    const { ids, tech, engineer } = await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 2,
          reason: "replenishment",
        },
      ],
    });

    await expect(
      engineer.mutation(api.inventoryRequests.reviewRequest, {
        requestId,
        decision: "reject",
        reason: "   ",
      })
    ).rejects.toThrow("Informe a justificativa");
  });

  test("somente o autor cancela pedido pendente", async () => {
    const { ids, tech, engineer } = await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 2,
          reason: "replenishment",
        },
      ],
    });

    await expect(
      engineer.mutation(api.inventoryRequests.cancelRequest, { requestId })
    ).rejects.toThrow("Só quem pediu pode cancelar");
  });

  test("cancelamento recusa pedido que não está pendente", async () => {
    const { ids, tech, engineer } = await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.copperId,
          quantity: 2,
          reason: "replenishment",
        },
      ],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Ok",
    });

    await expect(
      tech.mutation(api.inventoryRequests.cancelRequest, { requestId })
    ).rejects.toThrow("Somente pedidos pendentes podem ser cancelados");
  });

  test("envio recusa pedido ainda pendente", async () => {
    const { ids, purchasing, warehouse, tech } = await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.tapeId,
          quantity: 5,
          reason: "replenishment",
        },
      ],
    });
    const documentId = await sendToObra(
      purchasing,
      warehouse,
      ids.projectId,
      ids.tapeId,
      5
    );

    await expect(
      warehouse.mutation(api.inventoryRequests.markFulfilled, {
        requestId,
        documentId,
      })
    ).rejects.toThrow("Só é possível enviar pedidos já aprovados");
  });

  test("envio recusa transferência de outra obra", async () => {
    const { t, ids, purchasing, warehouse, tech, engineer } =
      await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.tapeId,
          quantity: 5,
          reason: "replenishment",
        },
      ],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Ok",
    });

    const otherProjectId = await t.run(async (ctx) => {
      return await ctx.db.insert("projects", {
        name: "Outra Obra",
        slug: "outra-obra",
        responsibleId: ids.engineerUserId,
        technicianIds: [ids.techUserId],
        floors: [],
        createdAt: Date.now(),
      });
    });
    const documentId = await sendToObra(
      purchasing,
      warehouse,
      otherProjectId,
      ids.tapeId,
      5
    );

    await expect(
      warehouse.mutation(api.inventoryRequests.markFulfilled, {
        requestId,
        documentId,
      })
    ).rejects.toThrow("A transferência precisa ser da mesma obra do pedido");
  });

  test("envio recusa transferência sem material do pedido", async () => {
    const { ids, purchasing, warehouse, tech, engineer } =
      await seedFieldInventory();
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        {
          materialId: ids.tapeId,
          quantity: 5,
          reason: "replenishment",
        },
      ],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Ok",
    });
    const documentId = await sendToObra(
      purchasing,
      warehouse,
      ids.projectId,
      ids.copperId,
      5
    );

    await expect(
      warehouse.mutation(api.inventoryRequests.markFulfilled, {
        requestId,
        documentId,
      })
    ).rejects.toThrow(
      "A transferência precisa incluir pelo menos um material do pedido"
    );
  });
});

describe("envio em partes e estorno", () => {
  async function approvedRequest() {
    const seeded = await seedFieldInventory();
    const { ids, tech, engineer, warehouse, purchasing } = seeded;
    const requestId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [
        { materialId: ids.tapeId, quantity: 8, reason: "replenishment" },
        { materialId: ids.copperId, quantity: 5, reason: "replenishment" },
      ],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId,
      decision: "approve",
      reason: "Ok",
    });
    const send = async (materialId: Id<"materials">, quantity: number) => {
      const documentId = await sendToObra(
        purchasing,
        warehouse,
        ids.projectId,
        materialId,
        quantity
      );
      await warehouse.mutation(api.inventoryRequests.markFulfilled, { requestId, documentId });
      return documentId;
    };
    const read = async () => {
      const request = (await warehouse.query(api.inventoryRequests.getRequest, { requestId }))!;
      return { status: request.status, sent: request.items.map((item) => item.sentQuantity) };
    };
    return { ...seeded, requestId, send, read };
  }

  test("o pedido só vira enviado quando tudo saiu", async () => {
    const { ids, send, read } = await approvedRequest();
    await send(ids.tapeId, 1);
    expect(await read()).toEqual({ status: "approved", sent: [1, 0] });
    await send(ids.tapeId, 7);
    expect(await read()).toEqual({ status: "approved", sent: [8, 0] });
    await send(ids.copperId, 5);
    expect(await read()).toEqual({ status: "fulfilled", sent: [8, 5] });
  });

  test("estornar uma transferência reabre o pedido e desconta o enviado", async () => {
    const { ids, warehouse, send, read } = await approvedRequest();
    await send(ids.tapeId, 8);
    const documentId = await send(ids.copperId, 5);
    await warehouse.mutation(api.inventory.reverseDocument, { documentId, reason: "Obra errada" });
    expect(await read()).toEqual({ status: "approved", sent: [8, 0] });
    await send(ids.copperId, 5);
    expect(await read()).toEqual({ status: "fulfilled", sent: [8, 5] });
  });

  test("estornar o estorno devolve o envio ao pedido", async () => {
    const { ids, warehouse, send, read } = await approvedRequest();
    await send(ids.tapeId, 8);
    const documentId = await send(ids.copperId, 5);
    const reversalId = await warehouse.mutation(api.inventory.reverseDocument, {
      documentId,
      reason: "Obra errada",
    });
    expect(await read()).toEqual({ status: "approved", sent: [8, 0] });
    await warehouse.mutation(api.inventory.reverseDocument, {
      documentId: reversalId,
      reason: "Era a obra certa",
    });
    expect(await read()).toEqual({ status: "fulfilled", sent: [8, 5] });
  });

  test("mesclar materiais mantém o que o pedido já recebeu", async () => {
    const { t, ids, purchasing, send, read } = await approvedRequest();
    await t.run(async (ctx) => {
      const { unit } = (await ctx.db.get("materials", ids.copperId))!;
      await ctx.db.patch("materials", ids.tapeId, { unit });
    });
    await send(ids.tapeId, 8);
    await purchasing.mutation(api.materials.merge, {
      sourceId: ids.tapeId,
      targetId: ids.copperId,
    });
    // Os dois itens do pedido viram um só: 13 pedidos, 8 enviados.
    expect(await read()).toEqual({ status: "approved", sent: [8] });
    await send(ids.copperId, 5);
    expect(await read()).toEqual({ status: "fulfilled", sent: [13] });
  });

  test("estorno também reabre pedido enviado antes de a transferência guardar o pedido", async () => {
    const { t, ids, requestId, purchasing, warehouse, read } = await approvedRequest();
    const documentId = await sendToObra(purchasing, warehouse, ids.projectId, ids.tapeId, 1);
    await t.run((ctx) =>
      ctx.db.patch("inventoryRequests", requestId, {
        status: "fulfilled",
        fulfilledByDocumentId: documentId,
      })
    );
    expect(await read()).toEqual({ status: "fulfilled", sent: [1, 0] });
    await warehouse.mutation(api.inventory.reverseDocument, { documentId, reason: "Engano" });
    expect(await read()).toEqual({ status: "approved", sent: [0, 0] });
  });

  test("encerrar o que não vai mais sair, só depois de um envio parcial", async () => {
    const { ids, requestId, warehouse, send, read } = await approvedRequest();
    await expect(
      warehouse.mutation(api.inventoryRequests.closePartiallySent, { requestId })
    ).rejects.toThrow("já saiu em parte");
    await send(ids.tapeId, 8);
    await warehouse.mutation(api.inventoryRequests.closePartiallySent, { requestId });
    expect(await read()).toEqual({ status: "fulfilled", sent: [8, 0] });
  });

  test("uma transferência não atende dois pedidos", async () => {
    const { ids, tech, engineer, warehouse, send } = await approvedRequest();
    const documentId = await send(ids.tapeId, 8);
    const otherId = await tech.mutation(api.inventoryRequests.createRequest, {
      projectId: ids.projectId,
      items: [{ materialId: ids.tapeId, quantity: 8, reason: "new" }],
    });
    await engineer.mutation(api.inventoryRequests.reviewRequest, {
      requestId: otherId,
      decision: "approve",
      reason: "Ok",
    });
    await expect(
      warehouse.mutation(api.inventoryRequests.markFulfilled, { requestId: otherId, documentId })
    ).rejects.toThrow("já atende outro pedido");
  });
});
