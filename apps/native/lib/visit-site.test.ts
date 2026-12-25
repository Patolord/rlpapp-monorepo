import { describe, expect, test } from "vitest";

import { atPlace, OTHER_SITE, visitPlace } from "./visit-site";

const site = (id: string) => ({ _id: id, name: id, address: null });
const loja1 = site("loja-1");
const loja2 = site("loja-2");
const history = [
  { id: "a", siteId: "loja-1" },
  { id: "b", siteId: "loja-2" },
  { id: "antiga", siteId: null },
];
const ids = (items: { id: string }[]) => items.map((item) => item.id);

describe("local da visita", () => {
  test("com um local só, ninguém pergunta", () => {
    expect(visitPlace([loja1], null)).toEqual({ site: loja1, asking: false });
    expect(visitPlace([], null)).toEqual({ site: null, asking: false });
  });

  test("com vários, espera a escolha", () => {
    expect(visitPlace([loja1, loja2], null).asking).toBe(true);
    expect(visitPlace([loja1, loja2], "loja-2")).toEqual({ site: loja2, asking: false });
    expect(visitPlace([loja1, loja2], OTHER_SITE)).toEqual({ site: null, asking: false });
  });

  test("o histórico é o do local escolhido, com o que não tem local", () => {
    expect(ids(atPlace(history, visitPlace([loja1, loja2], null)))).toEqual(["a", "b", "antiga"]);
    expect(ids(atPlace(history, visitPlace([loja1, loja2], "loja-1")))).toEqual(["a", "antiga"]);
    expect(ids(atPlace(history, visitPlace([loja1, loja2], OTHER_SITE)))).toEqual(["antiga"]);
  });
});
