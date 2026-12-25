import { defineSchema } from "convex/server";
import { aiTables } from "./schema/ai";
import { budgetBoardTables } from "./schema/budgetBoard";
import { cashflowTables } from "./schema/cashflow";
import { contractsTables } from "./schema/contracts";
import { engineeringTables } from "./schema/engineering";
import { fieldServicesTables } from "./schema/fieldServices";
import { hrTables } from "./schema/hr";
import { identityTables } from "./schema/identity";
import { inventoryTables } from "./schema/inventory";
import { notificationsTables } from "./schema/notifications";
import { photosTables } from "./schema/photos";
import { procurementTables } from "./schema/procurement";
import { resultsTables } from "./schema/results";
import { salesTables } from "./schema/sales";
import { serviceOrdersTables } from "./schema/serviceOrders";
import { whatsappTables } from "./schema/whatsapp";

// Tabelas e validadores ficam em `schema/<domínio>.ts`; aqui só se monta o schema.
export default defineSchema({
  ...identityTables,
  ...engineeringTables,
  ...fieldServicesTables,
  ...serviceOrdersTables,
  ...contractsTables,
  ...cashflowTables,
  ...budgetBoardTables,
  ...procurementTables,
  ...resultsTables,
  ...salesTables,
  ...inventoryTables,
  ...photosTables,
  ...hrTables,
  ...notificationsTables,
  ...aiTables,
  ...whatsappTables,
});
