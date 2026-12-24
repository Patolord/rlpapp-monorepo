import { ESLint } from "eslint";
import { expect, test } from "vitest";

test("o lint recusa gravar uma tabela fora do arquivo que a mantém", async () => {
  const eslint = new ESLint({
    overrideConfigFile: true,
    baseConfig: await singleWriterConfig(),
  });
  const code = 'ctx.db.patch("materials", id, { status: "archived" });';
  const [refused] = await eslint.lintText(code, { filePath: "convex/model/inventory/capture.ts" });
  expect(refused!.messages[0]?.message).toContain("materialRecord.ts");
  const [allowed] = await eslint.lintText(code, {
    filePath: "convex/model/procurement/materialRecord.ts",
  });
  expect(allowed!.messages).toEqual([]);
});

/** Só as regras de sintaxe da configuração do backend, sem o parser de tipos. */
async function singleWriterConfig() {
  const { default: config } = await import("../eslint.config.mjs");
  return (config as { files?: string[]; ignores?: string[]; rules?: Record<string, unknown> }[])
    .filter((entry) => entry.rules?.["no-restricted-syntax"])
    .map(({ files, ignores, rules }) => ({
      files,
      ...(ignores ? { ignores } : {}),
      rules: { "no-restricted-syntax": rules!["no-restricted-syntax"] },
    })) as ESLint.Options["baseConfig"] & object;
}
