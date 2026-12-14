import { describe, expect, it } from "vitest";

import {
  filterObras,
  missingPositionReason,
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
  it("explica cada motivo em português", () => {
    expect(missingPositionReason("pending")).toBe("Buscando o endereço…");
    expect(missingPositionReason("not_requested")).toBe("Endereço ainda não buscado");
    expect(missingPositionReason("not_found")).toBe("Endereço não encontrado");
    expect(missingPositionReason("failed")).toBe("A busca do endereço falhou");
    expect(missingPositionReason(null)).toBe("Sem endereço cadastrado");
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
