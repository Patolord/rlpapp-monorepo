import { Redirect, type Href } from "expo-router";

import { LoadingScreen } from "@/components/auth/loading-screen";
import { MyObrasList } from "@/components/campo/my-obras-list";
import { ObraHome } from "@/components/campo/obra-home";
import { useMyObras } from "@/components/campo/use-my-obras";
import { Screen, ScreenHeader } from "@/components/ui";
import { FIELD_AREA_PATH } from "@/lib/field-area";
import { useFieldArea } from "@/lib/use-field-area";
import { BellButton } from "@/components/notifications/bell-button";

/** Entrada do app de campo. Na área de Obra, a obra em que a pessoa está. */
export default function CampoInicioScreen() {
  const field = useFieldArea();
  if (!field) return <LoadingScreen />;
  if (field.area !== "obra") return <Redirect href={FIELD_AREA_PATH[field.area] as Href} />;
  return <ObraAreaHome />;
}

function ObraAreaHome() {
  const mine = useMyObras();
  if (mine.current) return <ObraHome obra={mine.current} canChange={(mine.obras?.length ?? 0) > 1} />;
  return (
    <Screen>
      <ScreenHeader title="Minhas obras" large right={<BellButton />} />
      <MyObrasList mine={mine} onChosen={() => undefined} />
    </Screen>
  );
}
