import { useRouter, type Href } from "expo-router";

import { MyObrasList } from "@/components/campo/my-obras-list";
import { ObraServices } from "@/components/campo/obra-services";
import { useMyObras } from "@/components/campo/use-my-obras";

/** Aba Serviços da área de Obra: os da obra em que a pessoa está. */
export default function CampoServicosScreen() {
  const router = useRouter();
  const mine = useMyObras();
  if (mine.current) return <ObraServices projectId={mine.current._id} />;
  return <MyObrasList mine={mine} onChosen={() => router.navigate("/campo/servicos" as Href)} />;
}
