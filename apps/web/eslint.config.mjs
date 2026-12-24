// For more info, see https://github.com/storybookjs/eslint-plugin-storybook#configuration-flat-config-format
import storybook from "eslint-plugin-storybook";

import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const LEGACY_ACCESS = ["role", "department"].map((field) => ({
  selector: `MemberExpression[object.name=/^(user|me|currentUser)$/][property.name='${field}']`,
  message: 'Use can(currentUser, "funcionalidade.verbo") ou useCan: role e department são legado.',
}));

const CONVEX_ERROR_MESSAGE = {
  selector:
    "MemberExpression[object.type='Identifier'][object.name=/^(e|err|error|erro)$/][property.name='message']",
  message:
    "A message de um ConvexError é o JSON dele: use errorMessage (@rlpapp/shared/errors) ou runWithToast (@/lib/errors).",
};

const ROUTE_LOADER = {
  selector: "CallExpression[callee.callee.name=/^create.*Route/] Property[key.name='loader']",
  message: "Dados do Convex vêm dos hooks de convex/react, que já são reativos; rota não tem loader.",
};

const QUERY_CLIENT_IMPORTS = {
  regex: "^@(tanstack/react-query|convex-dev/react-query)$",
  message: "Use useQuery/useMutation de convex/react. O QueryClient existe só para o SSR (router.tsx e __root.tsx).",
};

const ROUTE_UI_IMPORTS = {
  regex: "^@/components/ui/(table|dialog|sheet|alert-dialog)$",
  message:
    "A rota guarda Route e o componente da página. Tabela, dialog e formulário vão para src/components/<área>/.",
};

// Rotas de antes da regra. A lista só encolhe: ao extrair a tabela ou o dialog, tire a rota daqui.
const ROUTES_WITH_INLINE_UI = [
  "backoffice/empreiteiros/index",
  "compras/cotacoes/index",
  "compras/eventos-preco/index",
  "compras/fornecedores/index",
  "compras/takeoffs/index",
  "engenharia/medicoes",
  "rh/funcionarios/index",
].map((route) => `src/routes/${route}.tsx`);

export default [{ ignores: ["src/routeTree.gen.ts", "dist/**", ".vercel/**"] }, {
  files: ["src/**/*.{ts,tsx}"],
  languageOptions: {
    parser: tseslint.parser,
    parserOptions: {
      projectService: true,
      tsconfigRootDir: import.meta.dirname,
    },
  },
  plugins: {
    "@typescript-eslint": tseslint.plugin,
    "react-hooks": reactHooks,
  },
  rules: {
    "react-hooks/rules-of-hooks": "error",
    "react-hooks/exhaustive-deps": "warn",
    "@typescript-eslint/no-floating-promises": "error",
  },
}, {
  files: ["src/**/*.{ts,tsx}"],
  ignores: ["src/router.tsx", "src/routes/__root.tsx"],
  rules: { "no-restricted-imports": ["error", { patterns: [QUERY_CLIENT_IMPORTS] }] },
}, {
  files: ["src/{components,hooks}/**/*.{ts,tsx}"],
  rules: { "no-restricted-syntax": ["error", ...LEGACY_ACCESS, CONVEX_ERROR_MESSAGE] },
}, {
  files: ["src/routes/**/*.tsx"],
  rules: {
    "no-restricted-syntax": ["error", ...LEGACY_ACCESS, CONVEX_ERROR_MESSAGE, ROUTE_LOADER],
  },
}, {
  files: ["src/routes/**/*.tsx"],
  ignores: ["src/routes/__root.tsx", ...ROUTES_WITH_INLINE_UI],
  rules: {
    "no-restricted-imports": ["error", { patterns: [QUERY_CLIENT_IMPORTS, ROUTE_UI_IMPORTS] }],
  },
}, ...storybook.configs["flat/recommended"]];
