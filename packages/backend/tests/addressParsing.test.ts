import { describe, expect, test } from "vitest";
import { addressSearches } from "../convex/model/engineering/addressGeocoder";
import { parseAddress } from "../convex/model/engineering/addressParsing";

// O endereço da obra é texto livre: o parser separa o que a busca de
// coordenadas precisa e joga fora o que só atrapalha.

describe("parseAddress", () => {
  test("endereço completo: rua, número, bairro, cidade, UF e CEP", () => {
    expect(parseAddress("Av. Paulista, 1000 - Bela Vista, São Paulo - SP, 01310-100")).toEqual({
      text: "Avenida Paulista, 1000, Bela Vista, São Paulo, SP",
      street: "Avenida Paulista",
      number: "1000",
      localities: ["Bela Vista"],
      city: "São Paulo",
      state: "SP",
      cep: "01310100",
    });
  });

  test("sem cidade nem UF, o que vem depois do número fica como bairro", () => {
    expect(parseAddress("Alameda Lorena 2018, Jardins")).toMatchObject({
      street: "Alameda Lorena",
      number: "2018",
      localities: ["Jardins"],
      city: null,
      state: null,
    });
    expect(parseAddress("Rua Carlos Aranha, Jardim São Paulo")).toMatchObject({
      street: "Rua Carlos Aranha",
      number: null,
      localities: ["Jardim São Paulo"],
    });
  });

  test("complemento (torre, andar, conjunto, sala) não entra na busca", () => {
    expect(
      parseAddress(
        "Av. Brigadeiro Faria Lima, 3477 - Torre A - 4º andar - Itaim Bibi - São Paulo/SP - CEP 04538-133"
      )
    ).toMatchObject({
      text: "Avenida Brigadeiro Faria Lima, 3477, Itaim Bibi, São Paulo, SP",
      localities: ["Itaim Bibi"],
      city: "São Paulo",
      state: "SP",
      cep: "04538133",
    });
    expect(parseAddress("Alameda Santos 1165 conj 51")).toMatchObject({
      text: "Alameda Santos, 1165",
      street: "Alameda Santos",
      number: "1165",
    });
    expect(parseAddress("R. Funchal, nº 418, sala 12, Ed. E-Tower, Vila Olímpia")).toMatchObject({
      text: "Rua Funchal, 418, Vila Olímpia",
    });
  });

  test("número no nome da rua não é o número da porta", () => {
    expect(parseAddress("Rua 25 de Março, 100, São Paulo - SP")).toMatchObject({
      street: "Rua 25 de Março",
      number: "100",
      city: "São Paulo",
    });
    expect(parseAddress("Avenida 9 de Julho 2000")).toMatchObject({
      street: "Avenida 9 de Julho",
      number: "2000",
    });
    expect(parseAddress("Avenida 23 de Maio, São Paulo")).toMatchObject({
      street: "Avenida 23 de Maio",
      number: null,
    });
    // Rua que se chama só pelo número: o da porta vem depois da vírgula.
    expect(parseAddress("Rua 7, 100, São Paulo - SP")).toMatchObject({
      text: "Rua 7, 100, São Paulo, SP",
      street: "Rua 7",
      number: "100",
      localities: [],
    });
    expect(parseAddress("Rua 7 100")).toMatchObject({ street: "Rua 7", number: "100" });
    expect(parseAddress("Rua Projetada 7, 100, São Paulo - SP")).toMatchObject({
      street: "Rua Projetada 7",
      number: "100",
      localities: [],
      city: "São Paulo",
    });
  });

  test("texto sem vírgulas: rua, número, cidade e UF", () => {
    expect(parseAddress("Rua Funchal 418 São Paulo SP")).toMatchObject({
      street: "Rua Funchal",
      number: "418",
      localities: [],
      city: "São Paulo",
      state: "SP",
    });
    expect(parseAddress("Rua das Flores, 12, Campinas-SP, Brasil")).toMatchObject({
      text: "Rua das Flores, 12, Campinas, SP",
    });
  });

  test("sem número, km de rodovia e abreviações", () => {
    expect(parseAddress("Rod. Anhanguera km 104, Campinas")).toMatchObject({
      street: "Rodovia Anhanguera",
      number: null,
      localities: ["Campinas"],
    });
    expect(parseAddress("Rua Dr. Mário Ferraz, s/n - Jd. Europa")).toMatchObject({
      street: "Rua Doutor Mário Ferraz",
      number: null,
      localities: ["Jardim Europa"],
    });
  });

  test("texto vazio não é endereço; só o CEP é um endereço sem rua", () => {
    expect(parseAddress("   ")).toBeNull();
    expect(parseAddress("13010-000")).toMatchObject({ street: "", cep: "13010000" });
  });
});

describe("addressSearches", () => {
  const searches = (text: string, cep?: Parameters<typeof addressSearches>[1]) =>
    addressSearches(parseAddress(text)!, cep);

  test("com cidade e UF: primeiro sem o bairro, depois com ele", () => {
    expect(searches("Av. Paulista, 1000 - Bela Vista, São Paulo - SP, 01310-100")).toEqual([
      { query: "Avenida Paulista, 1000, São Paulo, SP", area: "anywhere" },
      { query: "Avenida Paulista, 1000, Bela Vista, São Paulo, SP", area: "anywhere" },
    ]);
  });

  test("sem cidade: o texto todo e depois rua e número só na região da RLP", () => {
    expect(searches("Alameda Lorena 2018, Jardins")).toEqual([
      { query: "Alameda Lorena, 2018, Jardins", area: "prefer_home" },
      { query: "Alameda Lorena, 2018", area: "home" },
    ]);
    expect(searches("Alameda Santos 1165 conj 51")).toEqual([
      { query: "Alameda Santos, 1165", area: "home" },
      { query: "Alameda Santos, 1165", area: "prefer_home" },
    ]);
  });

  test("o CEP dá a cidade que o texto não tem e a rua como está no cadastro", () => {
    expect(
      searches("R. Funchall, 418, 04551-060", {
        street: "Rua Funchal",
        city: "São Paulo",
        state: "SP",
      })
    ).toEqual([
      { query: "Rua Funchall, 418, São Paulo, SP", area: "anywhere" },
      { query: "Rua Funchal, 418, São Paulo, SP", area: "anywhere" },
      { query: "Rua Funchall, 418", area: "anywhere" },
    ]);
  });
});
