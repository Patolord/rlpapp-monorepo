import { useLocalSearchParams, useRouter } from "expo-router";

import { FieldScanner } from "@/components/campo/field-scanner";
import { obraTitle, useFieldObra } from "@/components/campo/obra";

/** Leitor de QR dentro da obra: a etiqueta lida abre no contexto dela. */
export default function ObraScannerScreen() {
  const { projectId } = useLocalSearchParams<{ projectId: string }>();
  const router = useRouter();
  const obra = useFieldObra(projectId);

  return (
    <FieldScanner
      onToken={(token) =>
        router.replace({
          pathname: "/campo/obra/[projectId]/equipamento/[token]",
          params: { projectId: projectId!, token },
        })
      }
      context={obra ? { title: obraTitle(obra), done: obra.registeredCount, total: obra.qrCount } : null}
    />
  );
}
