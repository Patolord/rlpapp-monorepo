import { LoadingScreen } from "@/components/auth/loading-screen";
import { FieldAccount } from "@/components/mais/field-account";
import { useProfile } from "@/lib/profile";

/** Minha conta do técnico, aberta por Mais. */
export default function CampoContaScreen() {
  const me = useProfile();
  if (!me) return <LoadingScreen />;
  return <FieldAccount user={me.user} profile={me.profile} />;
}
