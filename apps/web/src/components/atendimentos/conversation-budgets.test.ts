import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

import { ConversationBudgets } from "./conversation-budgets";

const query = vi.hoisted(() => vi.fn());
vi.mock("convex/react", () => ({ useQuery: query }));

const budget = {
  _id: "card",
  title: "Omini Dome Lapa",
  client: "Omini",
  prcNumber: "26.37773PRC",
  stage: "em_andamento",
  assignees: [{ name: "Maria Silva" }],
  folder: { webUrl: "https://sp/pasta" },
};

function render(canWrite: boolean, linked: boolean) {
  query.mockReturnValue({ linked: linked ? budget : null, options: linked ? [] : [budget] });
  return renderToStaticMarkup(
    createElement(ConversationBudgets, {
      context: {
        link: linked ? { budgetCardId: budget._id } : null,
        customer: { _id: "customer", name: "Omini" },
      } as ComponentProps<typeof ConversationBudgets>["context"],
      canWrite,
      busy: false,
      onChange: vi.fn(),
    })
  );
}

test("mostra os dados comerciais da proposta e a origem da sugestão sem ações de escrita", () => {
  const html = render(false, false);
  for (const value of [
    "26.37773PRC",
    "Omini Dome Lapa",
    "Em Andamento",
    "Maria Silva",
    "https://sp/pasta",
    "Sugestão pelo nome da empresa",
  ]) {
    expect(html).toContain(value);
  }
  expect(html).not.toContain("<button");
  expect(html).not.toContain("<input");
});

test("oferece busca, vínculo e remoção de orçamento conforme o estado da conversa", () => {
  const initial = render(true, false);
  expect(initial).toContain("Buscar orçamento para vincular");
  expect(initial).toContain("Vincular");
  expect(initial).not.toContain("Desvincular");
  const linked = render(true, true);
  expect(linked).toContain("Orçamento vinculado");
  expect(linked).toContain("Desvincular");
  expect(linked).not.toContain("Sugestão pelo nome");
});
