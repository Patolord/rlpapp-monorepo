/** Ferramentas MCP do quadro de orçamentos (Engenharia → Orçamentos). */

import type { ToolSpec } from "../manifest";

const CARD_FIELDS = {
  title: "Customer and site, as shown on the card.",
  client: "Customer name when there is no customerId.",
  prcNumber: 'Proposal number (PRC), e.g. "26.37033".',
  assigneeIds: "Users responsible (list_quote_board_assignees).",
  dueDate: "Deadline as YYYY-MM-DD.",
};

export const ORCAMENTOS_TOOLS: readonly ToolSpec[] = [
  {
    name: "list_quote_board",
    function: "budgetBoard:list",
    title: "List quote board",
    description:
      "Cards of the quote board (orçamentos) by stage: para_fazer (to do), em_andamento (in progress), concluido (done), obsoleto. Each has customer, PRC number, people responsible, deadline and SharePoint folder.",
  },
  {
    name: "list_quote_board_assignees",
    function: "budgetBoard:listAssignees",
    title: "List quote board assignees",
    description: "Users who can be responsible for a quote card.",
  },
  {
    name: "create_quote_card",
    function: "budgetBoard:create",
    title: "Create quote card",
    description: "Add a quote request to the board. Check list_quote_board first to avoid a duplicate. Returns the card id.",
    fieldDescriptions: CARD_FIELDS,
  },
  {
    name: "update_quote_card",
    function: "budgetBoard:update",
    title: "Update quote card",
    description:
      "Change a quote card. title is always required; other omitted fields stay as they are and null clears them. Use move_quote_card to change the stage.",
    idempotent: true,
    fieldDescriptions: CARD_FIELDS,
  },
  {
    name: "move_quote_card",
    function: "budgetBoard:move",
    title: "Move quote card",
    description: "Move a quote card to a stage. The SharePoint folder stays where it is.",
    idempotent: true,
    fieldDescriptions: { index: "Position in the column; 0 is the top." },
  },
];
