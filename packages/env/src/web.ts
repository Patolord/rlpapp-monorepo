import { createEnv, type StandardSchemaV1 } from "@t3-oss/env-core";

// Este módulo vai para o navegador: sem zod, que pesaria em todas as páginas só
// para conferir três textos.
function textVar(message: string, isValid: (value: string) => boolean): StandardSchemaV1<string, string> {
  return {
    "~standard": {
      version: 1,
      vendor: "rlpapp",
      validate: (value) =>
        typeof value === "string" && isValid(value) ? { value } : { issues: [{ message }] },
    },
  };
}

const url = textVar("URL inválida ou ausente", (value) => URL.canParse(value));
const requiredText = textVar("Valor obrigatório ausente", (value) => value.length > 0);

export const env = createEnv({
  clientPrefix: "VITE_",
  client: {
    VITE_CONVEX_URL: url,
    VITE_CLERK_PUBLISHABLE_KEY: requiredText,
  },
  server: {
    CLERK_SECRET_KEY: requiredText,
  },
  runtimeEnv: {
    // Client vars from Vite
    VITE_CONVEX_URL: (import.meta as any).env?.VITE_CONVEX_URL,
    VITE_CLERK_PUBLISHABLE_KEY: (import.meta as any).env?.VITE_CLERK_PUBLISHABLE_KEY,
    // Server vars from process.env (only available on server)
    CLERK_SECRET_KEY: typeof process !== "undefined" ? process.env?.CLERK_SECRET_KEY : undefined,
  },
  skipValidation: typeof window !== "undefined",
  emptyStringAsUndefined: true,
});
