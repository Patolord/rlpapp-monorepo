import { v, type Infer } from "convex/values";
import type { Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";

// Para quem dá para mandar um link do cliente (relatório, orçamento de reparo).

const MAX_CONTACTS = 50;

/** O cadastro do cliente e os contatos dele que têm telefone ou e-mail. */
export const recipientsValidator = v.array(
  v.object({
    name: v.string(),
    role: v.union(v.string(), v.null()),
    phone: v.union(v.string(), v.null()),
    email: v.union(v.string(), v.null()),
  })
);

export async function customerRecipients(
  ctx: QueryCtx,
  customerId: Id<"customers"> | undefined
): Promise<Infer<typeof recipientsValidator>> {
  if (!customerId) return [];
  const customer = await ctx.db.get("customers", customerId);
  const contacts = await ctx.db
    .query("customerContacts")
    .withIndex("by_customer", (q) => q.eq("customerId", customerId))
    .take(MAX_CONTACTS);
  const people = [
    ...contacts
      .filter((contact) => contact.active !== false)
      .map(({ name, role, phone, email }) => ({ name, role, phone, email })),
    ...(customer
      ? [{ name: customer.name, role: "Cadastro do cliente", phone: customer.phone, email: customer.email }]
      : []),
  ];
  return people
    .filter((person) => person.phone || person.email)
    .map((person) => ({
      name: person.name,
      role: person.role ?? null,
      phone: person.phone ?? null,
      email: person.email ?? null,
    }));
}
