/**
 * Ferramentas MCP de contratos e medições.
 */

import type { ToolSpec } from "../manifest";

export const CONTRATOS_TOOLS: readonly ToolSpec[] = [
  // --------------------------------------------------------------------------
  // Contracts and measurements (medições)
  // --------------------------------------------------------------------------
  {
    name: "list_contracts",
    function: "contracts:list",
    title: "List contracts",
    description: "Contracts (sales to customers or contractor hires), optionally filtered by project or direction.",
  },
  {
    name: "get_contract",
    function: "contracts:get",
    title: "Get contract",
    description: "Full contract with service items and totals.",
  },
  {
    name: "create_contract",
    function: "contracts:create",
    title: "Create contract",
    description:
      "Create a contract. direction client_sale needs customerId; contractor_hire needs contractorId. kind addendum needs parentContractId. Service items carry the amounts in BRL cents (at least one, each above zero). contractNumber is the number on the signed document (e.g. \"397/26\"); retentionPercent the contractual retention. Returns the contract id.",
  },
  {
    name: "upsert_contract",
    function: "contracts:upsert",
    title: "Create or update contract by external reference",
    description:
      "Create the contract identified by externalSource + externalId (e.g. \"PRC\" + \"26.37475APRC\"), or update it when one already carries that reference. Same fields as create_contract. Use this instead of create_contract whenever the contract comes from a document, so running the same load twice never duplicates it. Returns the contract id and `created`.",
    idempotent: true,
  },
  {
    name: "update_contract",
    function: "contracts:update",
    title: "Update contract",
    description:
      "Change contract fields (title, contractNumber, retentionPercent, counterparties, notes) or replace its service items. Passing externalSource + externalId tags a contract entered by hand so upsert_contract recognizes it.",
    idempotent: true,
  },
  {
    name: "delete_contract",
    function: "contracts:remove",
    title: "Delete contract",
    description: "Delete a contract. Cannot be undone; confirm with the user first.",
    destructive: true,
  },
  {
    name: "get_contract_billing_overview",
    function: "contracts:getBillingOverview",
    title: "Contract billing overview",
    description: "Per-contract totals: contracted, measured, approved and paid amounts (BRL cents).",
  },
  {
    name: "list_measurement_contracts",
    function: "medicoes:listContracts",
    title: "List contracts eligible for measurement",
    description: "Customer-sale contracts of a project that can receive measurements (medições), with totals.",
  },
  {
    name: "list_measurements",
    function: "medicoes:listMedicoes",
    title: "List measurements",
    description: "Measurements (medições) of a project with status and amounts.",
  },
  {
    name: "get_project_progress",
    function: "medicoes:getProgress",
    title: "Project installation progress",
    description: "Installed vs planned equipment and the resulting percentage for a project.",
  },
  {
    name: "create_measurement",
    function: "medicoes:createMedicao",
    title: "Create measurement",
    description:
      "Record billable progress (medição) against a contract, either as a percentage of the contract or as an absolute amount in BRL cents. Returns the measurement id.",
    fieldDescriptions: {
      basis: "percentual or progresso_equipamentos → use `percent`; valor_fixo → use `amountCents`.",
    },
  },
  {
    name: "upsert_measurement",
    function: "medicoes:upsertMedicao",
    title: "Create or update measurement by external reference",
    description:
      "Create the measurement (medição) identified by externalSource + externalId (e.g. \"NF\" + \"15974\"), or update the one that already carries that reference. While it is a draft, value and date are rewritten; once approved or paid only the billing fields change and a different value is refused. Use this instead of create_measurement in automated loads so the same invoice is never entered twice. Returns the measurement id and `created`.",
    idempotent: true,
    fieldDescriptions: {
      basis: "percentual or progresso_equipamentos → use `percent`; valor_fixo → use `amountCents`.",
      invoiceNumber: "Service invoice (NF) number.",
    },
  },
  {
    name: "set_measurement_billing",
    function: "medicoes:setBilling",
    title: "Set measurement billing",
    description:
      "Record the invoice (in any status) and the receipt of a measurement: invoiceNumber, invoiceIssuedAt, dueDate, retentionCents, directBillingCents (material billed by the supplier straight to the customer), receivedAt and receivedCents. Only provided fields change; null clears one. A receipt needs an approved measurement and marks it paid, which requires the approval permission; it is refused on a draft.",
    idempotent: true,
  },
  {
    name: "update_measurement",
    function: "medicoes:updateMedicao",
    title: "Update measurement",
    description: "Change a measurement's description, basis, value or reference date.",
    idempotent: true,
  },
  {
    name: "set_measurement_status",
    function: "medicoes:setMedicaoStatus",
    title: "Set measurement status",
    description:
      "Move a measurement through its workflow (e.g. draft → approved → paid). Going back from paid to approved clears the recorded receipt.",
    idempotent: true,
  },
  {
    name: "delete_measurement",
    function: "medicoes:removeMedicao",
    title: "Delete measurement",
    description: "Delete a measurement. Cannot be undone.",
    destructive: true,
  },
  {
    name: "get_measurements_overview",
    function: "medicoes:getOverview",
    title: "Measurements overview",
    description:
      "Per-project contract totals vs measured, billed directly to the customer, approved and paid amounts (BRL cents).",
  },
  {
    name: "get_project_result",
    function: "projectResults:getProject",
    title: "Project result (expected profit)",
    description:
      "Contracts, tax, budgeted/committed/expected cost per line and expected profit of a project (BRL cents). `gaps` lists what is missing when profit is null.",
  },
  {
    name: "get_project_discipline_budget",
    function: "projectResults:byDiscipline",
    title: "Project budget by discipline",
    description:
      "Sold price, budgeted cost and purchase orders per discipline (BRL cents) of a project that came from an approved proposal; empty otherwise.",
  },
  {
    name: "list_client_proposals",
    function: "clientProposals:list",
    title: "List client proposals",
    description:
      "Budgets published by the Takeoff app and the stage of each proposal: open (waiting for the client), in_project or approved.",
  },
  {
    name: "get_client_proposal",
    function: "clientProposals:get",
    title: "Get client proposal",
    description:
      "One proposal: price and cost per sheet (BRL cents), printed terms, approval, and the project number and customer the approval would suggest.",
  },
  {
    name: "save_client_proposal_terms",
    function: "clientProposals:saveTerms",
    title: "Save proposal terms",
    description:
      "Replace the terms printed on a proposal (payment, deadline, validity, included, excluded, notes). Omitted fields are cleared.",
    idempotent: true,
  },
  {
    name: "approve_client_proposal",
    function: "clientProposals:approve",
    title: "Approve client proposal",
    description:
      "Record that the client approved a proposal. Creates the project (or uses an existing one), the contract, the cost budget per discipline and the shopping list, and notifies purchasing. undo_client_proposal_approval reverses it only while nothing was ordered or billed: call it only after a person confirms the client approved, and with which prices.",
    destructive: true,
    fieldDescriptions: {
      sheets: "Only the approved sheets, by exact name, each with its closed price in BRL cents.",
      contract:
        "base for a project without a sales contract, addendum for one that has it, none when the sale is already in a contract.",
      materialsValueCents:
        "Material part of the contract, the ceiling for purchase orders. Defaults to the share of material in the cost.",
    },
  },
  {
    name: "undo_client_proposal_approval",
    function: "clientProposals:undoApprove",
    title: "Undo client proposal approval",
    description:
      "Reverse an approval made by mistake: deletes its contract, restores the cost budget and archives the project it created. Refused once there is a purchase order, material request, measurement or field work; get_client_proposal returns the reason in approval.undoBlocker. Call it only after a person asks.",
    destructive: true,
  },
  {
    name: "rank_project_results",
    function: "projectResults:ranking",
    title: "Rank projects by profit variance",
    description:
      "All active projects ordered by how much expected profit fell below budget; incomplete projects come last.",
  },
];
