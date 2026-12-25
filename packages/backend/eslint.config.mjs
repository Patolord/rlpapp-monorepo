import convexPlugin from "@convex-dev/eslint-plugin";
import tseslint from "typescript-eslint";

// Arquivos de lib/, gateway/, mcp/, schema/ e model/ não importam os arquivos
// públicos da raiz de convex/.
const NO_PUBLIC_FILE_IMPORT = {
  regex: "^(\\.\\./)+(?!_generated$|lib$|model$|schema$|mcp$)[A-Za-z]+(\\.js)?$",
  message:
    "lib/, model/, schema/ e gateway/ não importam arquivos públicos da raiz de convex/.",
};

// Domínios de model/ e de quais outros cada um pode importar (CONTEXT.md,
// "Mapa de contextos"). Todos podem usar o núcleo compartilhado (kernel), que
// não importa nenhum domínio. Domínio novo entra aqui.
export const DOMAIN_DEPENDENCIES = {
  kernel: [],
  identity: [],
  notifications: [],
  engineering: ["notifications"],
  contracts: ["engineering", "notifications"],
  procurement: ["engineering", "notifications"],
  results: ["engineering"],
  sales: ["engineering", "contracts", "procurement", "results", "fieldServices", "notifications"],
  inventory: ["engineering", "procurement", "notifications"],
  hr: ["notifications"],
  cashflow: ["contracts", "engineering", "hr", "notifications"],
  ai: ["engineering"],
  budgetBoard: [],
  sharepoint: [],
  fieldServices: ["engineering"],
  serviceOrders: ["engineering", "notifications"],
  whatsapp: ["engineering", "contracts", "procurement", "inventory", "serviceOrders", "notifications"],
};

// Tabelas com fato repetido em mais de um campo ou registro, e o único arquivo
// que as grava: quem escreve informa o fato, e o arquivo calcula o resto. Sem
// isso, cada fluxo novo é uma chance de gravar só metade da mudança.
export const RECORD_WRITERS = {
  equipment: "model/engineering/equipmentSlots",
  projectEquipment: "model/engineering/equipmentSlots",
  medicoes: "model/contracts/medicaoRecord",
  employees: "model/hr/employeeRecord",
  materials: "model/procurement/materialRecord",
  priceEvents: "model/procurement/priceEventRecord",
  purchaseOrders: "model/procurement/purchaseOrderStatus",
  inventoryRequests: "model/inventory/requestRecord",
};

const TYPED_ERRORS = [
  {
    selector: "NewExpression[callee.name='Error']",
    message:
      "Use notFound / alreadyExists / ruleViolation (lib/domainErrors) ou unauthenticated / forbidden (lib/accessErrors): `Error` comum vira \"Server Error\" em produção. Defeito interno que o usuário não resolve: eslint-disable-next-line com o motivo.",
  },
  {
    selector: "NewExpression[callee.name='ConvexError'] > Literal:first-child",
    message:
      "ConvexError com texto solto não tem código: use os construtores de lib/domainErrors.",
  },
];

// O arquivo público tem args, returns, wrapper e uma chamada; a lógica mora em
// model/<domínio>, onde outro arquivo pode reaproveitá-la.
const PUBLIC_FILE_IS_THIN = {
  selector: "Program > FunctionDeclaration",
  message: "Arquivo público não declara função auxiliar: mova para model/<domínio>.",
};

// Actions que só orquestram chamadas e declaram um auxiliar para isso, de antes
// da regra. A lista só encolhe.
const PUBLIC_FILES_WITH_HELPERS = ["push", "userAdmin", "whatsapp", "whatsappCases", "migrations"].map(
  (name) => `convex/${name}.ts`
);

/** Recusa a gravação direta das tabelas de RECORD_WRITERS, menos as de `file`. */
const singleWriter = (file) =>
  Object.entries(RECORD_WRITERS)
    .filter(([, writer]) => writer !== file)
    .map(([table, writer]) => ({
      selector: `CallExpression[callee.object.property.name='db'][callee.property.name=/^(insert|patch|replace)$/][arguments.0.value='${table}']`,
      message: `Grave ${table} por ${writer}.ts: é ele que mantém os campos repetidos de acordo.`,
    }));

export default [
  { ignores: ["convex/_generated/**", "node_modules/**"] },
  {
    // Diretivas eslint-disable obsoletas escondem o motivo real da exceção
    linterOptions: { reportUnusedDisableDirectives: "error" },
  },
  ...convexPlugin.configs.recommended,
  {
    files: ["convex/**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: { "@typescript-eslint": tseslint.plugin },
    rules: {
      // Regras opcionais do plugin Convex (fora do "recommended")
      // .collect() em query lê a tabela inteira; prefira índice + .take()/.paginate()
      "@convex-dev/no-collect-in-query": "warn",
      // Arquivos "use node" não podem ser importados pelo runtime padrão do Convex
      "@convex-dev/import-wrong-runtime": "error",

      // Promises não aguardadas em mutations causam comportamento imprevisível
      "@typescript-eslint/no-floating-promises": "error",
      "@typescript-eslint/no-misused-promises": "error",
      "@typescript-eslint/await-thenable": "error",

      // Validadores e tipos gerados cobrem tudo; `any` derruba essa garantia
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/switch-exhaustiveness-check": "error",
      "@typescript-eslint/no-deprecated": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          caughtErrors: "none",
          // `const { _id, ...rest } = doc` é o jeito idiomático de omitir campos
          ignoreRestSiblings: true,
        },
      ],
    },
  },
  // Arquivos da raiz de convex/ são a API pública (o caminho vira `api.x.y`).
  // Eles só importam de _generated, lib/, model/, schema/, mcp/ e gateway/ (rotas
  // HTTP registradas em http.ts); nunca uns dos outros. Código reaproveitado
  // mora em model/<domínio>.
  {
    files: ["convex/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^\\./(?!_generated/|lib/|model/|schema(/|$)|mcp/|gateway/)",
              message:
                "Arquivo público não importa outro arquivo público: mova o código para model/<domínio>.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["convex/{lib,gateway,mcp,schema}/*.ts"],
    // O catálogo gerado indexa todos os módulos públicos de propósito.
    ignores: ["convex/mcp/catalog.generated.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: [NO_PUBLIC_FILE_IMPORT] }],
    },
  },
  // Mapa de contextos (CONTEXT.md): cada domínio de model/ só importa os
  // domínios de que depende. O grafo é acíclico; quem fica "abaixo" não sabe
  // de quem fica "acima".
  ...Object.entries(DOMAIN_DEPENDENCIES).map(([domain, allowed]) => {
    const forbidden = Object.keys(DOMAIN_DEPENDENCIES).filter(
      (other) =>
        other !== domain && !allowed.includes(other) && (other !== "kernel" || domain === "kernel")
    );
    return {
      files: [`convex/model/${domain}/*.ts`],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              NO_PUBLIC_FILE_IMPORT,
              ...(forbidden.length
                ? [
                    {
                      regex: `^\\.\\./(${forbidden.join("|")})/`,
                      message: `model/${domain} só depende de: ${
                        domain === "kernel"
                          ? "nenhum domínio"
                          : [...allowed, "kernel"].join(", ")
                      } (mapa de contextos em CONTEXT.md). Mova o código para o domínio de baixo ou inverta a chamada.`,
                    },
                  ]
                : []),
            ],
          },
        ],
      },
    };
  }),
  // Recusa que o usuário pode causar sai como ConvexError tipado: `Error`
  // comum vira "Server Error" em produção e a mensagem some.
  {
    files: ["convex/*.ts", "convex/model/**/*.ts", "convex/lib/*.ts"],
    ignores: ["convex/migrations.ts", "convex/lib/apiCrypto.ts", "convex/lib/agentTokens.ts"],
    rules: {
      "no-restricted-syntax": ["error", ...TYPED_ERRORS, ...singleWriter()],
    },
  },
  {
    files: ["convex/*.ts"],
    ignores: PUBLIC_FILES_WITH_HELPERS,
    rules: {
      "no-restricted-syntax": ["error", ...TYPED_ERRORS, ...singleWriter(), PUBLIC_FILE_IS_THIN],
    },
  },
  ...[...new Set(Object.values(RECORD_WRITERS))].map((file) => ({
    files: [`convex/${file}.ts`],
    rules: {
      "no-restricted-syntax": ["error", ...TYPED_ERRORS, ...singleWriter(file)],
    },
  })),
];
