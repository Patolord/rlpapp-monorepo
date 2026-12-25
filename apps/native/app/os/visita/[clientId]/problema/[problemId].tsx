import { useLocalSearchParams } from "expo-router";

import { FoundProblemView } from "@/components/ordens-servico/found-problem-view";

export default function FoundProblemScreen() {
  const { clientId, problemId } = useLocalSearchParams<{ clientId: string; problemId: string }>();
  return <FoundProblemView key={problemId} clientId={clientId} problemId={problemId} />;
}
