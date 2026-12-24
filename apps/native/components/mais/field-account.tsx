import Constants from "expo-constants";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { PersonAvatar } from "@/components/campo/person-avatar";
import { MenuRow } from "@/components/mais/field-mais";
import { useSignOut } from "@/components/mais/use-sign-out";
import { AppButton, Surface } from "@/components/ui";
import { colors, fieldContent, space, type } from "@/lib/field-theme";
import { QuestionIcon, ShieldCheckIcon, SignOutIcon, TrashIcon } from "@/lib/icons";
import { LINKS, openUrl } from "@/lib/links";
import { PROFILE_LABEL, type CurrentUser, type Profile } from "@/lib/profile";

/** Minha conta do técnico: quem está no aparelho, ajuda, privacidade e a saída. */
export function FieldAccount({ user, profile }: { user: CurrentUser; profile: Profile }) {
  const { askSignOut, dialog } = useSignOut(user);
  const name = user.name ?? user.username ?? "";
  const version = Constants.expoConfig?.version;
  return (
    <ScrollView contentContainerStyle={fieldContent} showsVerticalScrollIndicator={false}>
      <Surface style={styles.person}>
        <PersonAvatar name={name} />
        <View style={styles.personText}>
          <Text style={[type.heading, { color: colors.text }]} numberOfLines={2}>
            {name}
          </Text>
          <Text style={[type.bodySm, { color: colors.textSecondary }]}>
            {[PROFILE_LABEL[profile], user.username ? `@${user.username}` : null].filter(Boolean).join(" · ")}
          </Text>
        </View>
      </Surface>
      <MenuRow icon={QuestionIcon} title="Suporte" onPress={() => openUrl(LINKS.support)} />
      <MenuRow icon={ShieldCheckIcon} title="Política de privacidade" onPress={() => openUrl(LINKS.privacy)} />
      <MenuRow icon={TrashIcon} title="Excluir conta" danger onPress={() => openUrl(LINKS.deleteAccount)} />
      <AppButton
        label="Sair"
        variant="secondary"
        block
        icon={<SignOutIcon size={24} color={colors.primary} weight="fill" />}
        onPress={askSignOut}
      />
      {version ? <Text style={styles.version}>RLP Engenharia · versão {version}</Text> : null}
      {dialog}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  person: { flexDirection: "row", alignItems: "center", gap: space.md },
  personText: { flex: 1, minWidth: 0, gap: 2 },
  version: { ...type.caption, color: colors.textSecondaryOnBg, textAlign: "center" },
});
