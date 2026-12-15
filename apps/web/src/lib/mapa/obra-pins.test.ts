import { describe, expect, it } from "vitest";

import {
  addressActionLabel,
  addressSavedMessage,
  filterObras,
  isLookingUp,
  lookupsToRequest,
  missingPositionReason,
  normalizeAddress,
  obraStatusColor,
  OBRA_STATUS_COLOR,
  splitByPosition,
  statusesInUse,
  type ObraPin,
} from "./obra-pins";

function pin(overrides: Partial<ObraPin> & { name: string }): ObraPin {
  return {
    projectId: overrides.name as ObraPin["projectId"],
    slug: overrides.name.toLowerCase().replace(/\s+/g, "-"),
    legacyNumber: null,
    status: "in_progress",
    customerName: null,
    address: null,
    latitude: null,
    longitude: null,
    positionSource: null,
    positionApproximate: false,
    lookupStatus: null,
    ...overrides,
  };
}

const PAULISTA = pin({
  name: "Edifício Paulista",
  legacyNumber: 312,
  customerName: "Construtora Aurora",
  address: "Av. Paulista, 1000 - São Paulo",
  latitude: -23.5649,
  longitude: -46.6527,
  positionSource: "geocoded",
});
const GALPAO = pin({
  name: "Galpão Guarulhos",
  status: "planning",
  address: "Rod. Presidente Dutra, km 225",
  lookupStatus: "not_found",
});
const CLINICA = pin({
  name: "Clínica Água Branca",
  status: null,
  latitude: -23.52,
  longitude: -46.68,
  positionSource: "manual",
});
const SEM_ENDERECO = pin({ name: "Anexo 2", status: "paused" });

describe("splitByPosition", () => {
  it("separa as obras com posição das sem posição, em ordem alfabética", () => {
    const { placed, unplaced } = splitByPosition([PAULISTA, GALPAO, CLINICA, SEM_ENDERECO]);
    expect(placed.map((p) => p.name)).toEqual(["Clínica Água Branca", "Edifício Paulista"]);
    expect(unplaced.map((p) => p.name)).toEqual(["Anexo 2", "Galpão Guarulhos"]);
  });

  it("trata a obra com só uma das coordenadas como sem posição", () => {
    const { placed, unplaced } = splitByPosition([pin({ name: "Meia", latitude: -23.5 })]);
    expect(placed).toEqual([]);
    expect(unplaced).toHaveLength(1);
  });

  it("aceita a posição na linha do Equador ou no meridiano de Greenwich", () => {
    const { placed } = splitByPosition([pin({ name: "Zero", latitude: 0, longitude: 0 })]);
    expect(placed).toHaveLength(1);
  });

  it("ordena números dentro do nome pelo valor", () => {
    const { unplaced } = splitByPosition([pin({ name: "Torre 10" }), pin({ name: "Torre 2" })]);
    expect(unplaced.map((p) => p.name)).toEqual(["Torre 2", "Torre 10"]);
  });
});

describe("missingPositionReason", () => {
  it("diz que a busca está rodando enquanto ela não termina", () => {
    expect(missingPositionReason("pending")).toBe("Buscando o endereço…");
    expect(missingPositionReason("not_requested")).toBe("Buscando o endereço…");
  });

  it("explica cada motivo em português, com o que fazer", () => {
    expect(missingPositionReason("not_found")).toBe(
      "Endereço não encontrado. Confira rua, número e cidade."
    );
    expect(missingPositionReason("failed")).toBe(
      "Busca indisponível agora. Nova tentativa automática em alguns minutos."
    );
    expect(missingPositionReason(null)).toBe("Sem endereço cadastrado");
  });
});

describe("isLookingUp", () => {
  it("vale para a busca na fila e para a que ainda vai entrar nela", () => {
    expect(isLookingUp("pending")).toBe(true);
    expect(isLookingUp("not_requested")).toBe(true);
  });

  it("não vale quando a busca terminou ou a obra não tem endereço", () => {
    expect(isLookingUp("not_found")).toBe(false);
    expect(isLookingUp("failed")).toBe(false);
    expect(isLookingUp(null)).toBe(false);
  });
});

describe("addressActionLabel", () => {
  it("corrige o endereço que existe e informa o que falta", () => {
    expect(addressActionLabel(GALPAO)).toBe("Corrigir endereço");
    expect(addressActionLabel(SEM_ENDERECO)).toBe("Informar endereço");
  });
});

describe("normalizeAddress", () => {
  it("tira os espaços sobrando", () => {
    expect(normalizeAddress("  Av. Paulista,  1000 \n- São Paulo ")).toBe(
      "Av. Paulista, 1000 - São Paulo"
    );
  });

  it("devolve null para o campo vazio", () => {
    expect(normalizeAddress("")).toBeNull();
    expect(normalizeAddress("   ")).toBeNull();
  });
});

describe("addressSavedMessage", () => {
  it("avisa que o pin aparece sozinho quando ele acompanha o endereço", () => {
    expect(addressSavedMessage(GALPAO, "Rod. Presidente Dutra, km 225 - Guarulhos")).toBe(
      "Endereço salvo. O pin aparece em instantes."
    );
    expect(addressSavedMessage(PAULISTA, "Av. Paulista, 1001")).toBe(
      "Endereço salvo. O pin aparece em instantes."
    );
  });

  it("não promete pin novo para a obra marcada à mão ou pela cerca do ponto", () => {
    expect(addressSavedMessage(CLINICA, "R. Turiassu, 10")).toBe("Endereço salvo.");
    expect(addressSavedMessage({ positionSource: "geofence" }, "R. Turiassu, 10")).toBe(
      "Endereço salvo."
    );
  });

  it("diz que o endereço foi removido quando o campo fica vazio", () => {
    expect(addressSavedMessage(PAULISTA, null)).toBe("Endereço removido.");
  });
});

describe("lookupsToRequest", () => {
  const NA_FILA = pin({ name: "Na fila", address: "R. A, 1", lookupStatus: "pending" });
  const FORA_DA_FILA = pin({ name: "Fora da fila", address: "R. B, 2", lookupStatus: "not_requested" });
  const FALHOU = pin({ name: "Falhou", address: "R. C, 3", lookupStatus: "failed" });

  it("ao abrir a tela, pede as buscas que não entraram na fila e as que falharam", () => {
    const keys = lookupsToRequest([PAULISTA, GALPAO, NA_FILA, FORA_DA_FILA, FALHOU], new Set(), true);
    expect(keys).toHaveLength(2);
  });

  it("depois de aberta, só pede a busca que ainda não entrou na fila", () => {
    expect(lookupsToRequest([FALHOU, NA_FILA], new Set(), false)).toEqual([]);
    expect(lookupsToRequest([FALHOU, FORA_DA_FILA], new Set(), false)).toHaveLength(1);
  });

  it("não pede de novo o que já pediu", () => {
    const requested = new Set(lookupsToRequest([FORA_DA_FILA, FALHOU], new Set(), true));
    expect(lookupsToRequest([FORA_DA_FILA, FALHOU], requested, true)).toEqual([]);
    expect(lookupsToRequest([FORA_DA_FILA], requested, false)).toEqual([]);
  });

  it("pede de novo quando o endereço da obra muda", () => {
    const requested = new Set(lookupsToRequest([FORA_DA_FILA], new Set(), false));
    const changed = { ...FORA_DA_FILA, address: "R. B, 20" };
    expect(lookupsToRequest([changed], requested, false)).toHaveLength(1);
  });

  it("não pede nada quando não há busca por fazer", () => {
    expect(lookupsToRequest([PAULISTA, GALPAO, SEM_ENDERECO, NA_FILA], new Set(), true)).toEqual([]);
  });
});

describe("filterObras", () => {
  const all = [PAULISTA, GALPAO, CLINICA, SEM_ENDERECO];

  it("sem busca e com todos os status, devolve tudo", () => {
    expect(filterObras(all, { search: "  ", status: "all" })).toEqual(all);
  });

  it("busca sem diferenciar acentos nem maiúsculas", () => {
    expect(filterObras(all, { search: "galpao", status: "all" })).toEqual([GALPAO]);
    expect(filterObras(all, { search: "AGUA", status: "all" })).toEqual([CLINICA]);
  });

  it("busca por número da obra, cliente e endereço", () => {
    expect(filterObras(all, { search: "312", status: "all" })).toEqual([PAULISTA]);
    expect(filterObras(all, { search: "aurora", status: "all" })).toEqual([PAULISTA]);
    expect(filterObras(all, { search: "dutra", status: "all" })).toEqual([GALPAO]);
  });

  it("exige todas as palavras, em qualquer campo", () => {
    expect(filterObras(all, { search: "paulista aurora", status: "all" })).toEqual([PAULISTA]);
    expect(filterObras(all, { search: "paulista guarulhos", status: "all" })).toEqual([]);
  });

  it("filtra por status, inclusive obra sem status", () => {
    expect(filterObras(all, { search: "", status: "planning" })).toEqual([GALPAO]);
    expect(filterObras(all, { search: "", status: "none" })).toEqual([CLINICA]);
  });

  it("combina busca e status", () => {
    expect(filterObras(all, { search: "paulista", status: "planning" })).toEqual([]);
  });
});

describe("statusesInUse", () => {
  it("lista só os status presentes, na ordem do ciclo de vida", () => {
    expect(statusesInUse([SEM_ENDERECO, CLINICA, PAULISTA, GALPAO])).toEqual([
      "planning",
      "in_progress",
      "paused",
      "none",
    ]);
    expect(statusesInUse([])).toEqual([]);
  });
});

describe("obraStatusColor", () => {
  it("usa a cor de 'sem status' quando a obra não tem status", () => {
    expect(obraStatusColor(null)).toBe(OBRA_STATUS_COLOR.none);
    expect(obraStatusColor("paused")).toBe(OBRA_STATUS_COLOR.paused);
  });
});
