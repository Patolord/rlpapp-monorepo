// Em qual local do cliente é a visita: a administradora ou a rede de lojas tem
// vários, e o histórico, as orientações e o endereço são de cada um.

/** A visita é num endereço que ainda não está cadastrado. */
export const OTHER_SITE = "outro";

type Site = { _id: string; name: string; address: string | null };

export type VisitPlace<Item extends Site> = {
  site: Item | null;
  /** Há mais de um local, e o técnico ainda não disse em qual está. */
  asking: boolean;
};

export function visitPlace<Item extends Site>(sites: readonly Item[], chosen: string | null): VisitPlace<Item> {
  if (sites.length === 1) return { site: sites[0], asking: false };
  const site = sites.find((item) => item._id === chosen) ?? null;
  return { site, asking: sites.length > 1 && site === null && chosen !== OTHER_SITE };
}

/**
 * O que mostrar do histórico: tudo até o técnico escolher; depois, só o do local
 * e o que ainda não tem local definido. Em "outro local", só o sem local.
 */
export function atPlace<Item extends { siteId?: string | null }>(
  items: readonly Item[],
  { site, asking }: VisitPlace<Site>
): Item[] {
  return asking ? [...items] : items.filter((item) => !item.siteId || item.siteId === site?._id);
}
