import { useRouter, type Href } from "expo-router";

import { MyObrasList } from "@/components/campo/my-obras-list";
import { useMyObras } from "@/components/campo/use-my-obras";

/** Trocar de obra: a escolhida vira a tela inicial da área de Obra. */
export default function MinhasObrasScreen() {
  const router = useRouter();
  return <MyObrasList mine={useMyObras()} onChosen={() => router.dismissTo("/campo" as Href)} />;
}
