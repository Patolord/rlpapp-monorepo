import { Stack } from "expo-router";

import { fieldStackOptions } from "@/components/navigation/field-header";

export const unstable_settings = {
  obras: { initialRouteName: "index" },
  servicos: { initialRouteName: "servicos" },
};

const OBRA_SCREENS = [
  { name: "index", options: { headerShown: false } },
  { name: "minhas-obras", options: { title: "Trocar de obra" } },
  { name: "outras-obras", options: { title: "Outras obras" } },
  { name: "meus-registros", options: { title: "Meus registros" } },
];
// Primeira tela da aba: não há para onde voltar.
const SERVICOS_SCREENS = [{ name: "servicos", options: { title: "Serviços", headerLeft: () => null } }];

/**
 * Abas Obra e Serviços do técnico, cada uma com a sua pilha. As telas de dentro
 * da obra (`obra/[projectId]`) são as mesmas nas duas, para o voltar levar à aba
 * de onde a pessoa saiu, com a barra de abas visível (A3 §6).
 */
export default function CampoObrasLayout({ segment }: { segment: string }) {
  return (
    <Stack screenOptions={fieldStackOptions}>
      {(segment === "(servicos)" ? SERVICOS_SCREENS : OBRA_SCREENS).map((screen) => (
        <Stack.Screen key={screen.name} {...screen} />
      ))}
      <Stack.Screen name="obra/[projectId]/index" options={{ title: "Obra" }} />
      <Stack.Screen name="obra/[projectId]/scanner" options={{ title: "Escanear" }} />
      <Stack.Screen name="obra/[projectId]/etiquetas" options={{ title: "Equipamentos" }} />
      <Stack.Screen name="obra/[projectId]/documentos" options={{ title: "Projetos" }} />
      <Stack.Screen name="obra/[projectId]/estoque" options={{ title: "Estoque" }} />
      <Stack.Screen name="obra/[projectId]/registros" options={{ title: "Meus registros" }} />
      <Stack.Screen name="obra/[projectId]/servicos" options={{ title: "Serviços" }} />
      <Stack.Screen name="obra/[projectId]/disciplina/[disciplineId]" options={{ title: "Disciplina" }} />
      <Stack.Screen name="obra/[projectId]/servico" options={{ title: "Serviço" }} />
      <Stack.Screen name="obra/[projectId]/equipe" options={{ title: "Equipe" }} />
      <Stack.Screen name="obra/[projectId]/equipamento/[token]" options={{ title: "Equipamento" }} />
    </Stack>
  );
}
