type QuantityItem = {
  rawDescription: string;
  quantity: number | null;
  unit: string | null;
  sheet: string | null;
  externalRemovedAt: number | null;
};

const textKey = (text: string | null) => (text ?? "").trim().toLocaleLowerCase("pt-BR");

/** O que vai em cada disciplina da proposta, somado por item e sem preço. */
export function proposalQuantities(items: readonly QuantityItem[], sheetNames: readonly string[]) {
  return sheetNames.flatMap((name) => {
    const rows = new Map<
      string,
      { key: string; description: string; unit: string; quantity: number }
    >();
    for (const item of items) {
      if (item.externalRemovedAt !== null || !item.quantity) continue;
      if (textKey(item.sheet) !== textKey(name)) continue;
      const key = `${textKey(item.rawDescription)}|${textKey(item.unit)}`;
      const row = rows.get(key);
      if (row) row.quantity += item.quantity;
      else {
        rows.set(key, {
          key,
          description: item.rawDescription,
          unit: item.unit ?? "",
          quantity: item.quantity,
        });
      }
    }
    return rows.size > 0 ? [{ name, items: [...rows.values()] }] : [];
  });
}
