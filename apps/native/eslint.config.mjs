import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

export default [
  { ignores: [".expo/**", "android/**", "ios/**", "node_modules/**"] },
  {
    files: ["**/*.{ts,tsx}"],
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
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "react-native",
              importNames: ["Alert"],
              message:
                "Use useToast para ação concluída, Banner para a situação da tela e ConfirmDialog para o que não tem volta (@/components/ui).",
            },
            {
              name: "@expo-google-fonts/inter",
              message:
                'O índice embute os 18 arquivos da fonte (6 MB). Importe só o peso: "@expo-google-fonts/inter/400Regular".',
            },
            {
              name: "@expo-google-fonts/manrope",
              message:
                'O índice embute todos os pesos da fonte. Importe só o peso: "@expo-google-fonts/manrope/700Bold".',
            },
            ...["expo-symbols", "expo-router/unstable-native-tabs"].map((name) => ({
              name,
              message:
                "As fontes de ícone que ele usa no Android ficam fora do app (metro.config.js). Use lucide-react-native ou phosphor-react-native.",
            })),
            ...["@clerk/expo/native", "@clerk/expo/google", "@clerk/expo/apple"].map((name) => ({
              name,
              message:
                "O módulo nativo do Clerk fica fora do app (expo.autolinking.exclude no package.json). O login é a tela própria, em app/(auth).",
            })),
          ],
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "JSXAttribute[name.name='className']",
          message: "O visual sai de @/lib/theme e StyleSheet, não de className.",
        },
        {
          selector: "Identifier[name='requestBackgroundPermissionsAsync']",
          message:
            'A localização "sempre" não é pedida, de propósito (LGPD/CLT, @rlpapp/shared/rh/liveLocation): o compartilhamento segue com a permissão "durante o uso".',
        },
        {
          selector:
            "MemberExpression[object.name=/^(user|me|currentUser)$/][property.name=/^(role|department)$/]",
          message: 'Use can(currentUser, "funcionalidade.verbo"): role e department são legado.',
        },
      ],
    },
  },
  {
    files: ["{app,components}/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-properties": [
        "error",
        ...["e", "err", "error"].map((object) => ({
          object,
          property: "message",
          message: "A message de um ConvexError é o JSON dele: use getErrorMessage (@/lib/errors).",
        })),
      ],
    },
  },
];
