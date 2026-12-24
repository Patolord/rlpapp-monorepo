import { LoadingScreen } from "@/components/auth/loading-screen";
import { FieldMais } from "@/components/mais/field-mais";
import { useProfile } from "@/lib/profile";

export default function CampoMaisScreen() {
  const me = useProfile();
  if (!me) return <LoadingScreen />;
  return <FieldMais user={me.user} profile={me.profile} />;
}
