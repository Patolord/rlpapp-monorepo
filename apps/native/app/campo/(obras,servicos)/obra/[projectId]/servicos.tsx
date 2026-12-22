import { useLocalSearchParams } from "expo-router";

import { ObraServices } from "@/components/campo/obra-services";

export default function CampoObraServicosScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  return <ObraServices projectId={projectId} />;
}
