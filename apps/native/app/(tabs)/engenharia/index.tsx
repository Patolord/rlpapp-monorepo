import { api } from "@rlpapp/backend/convex/_generated/api";
import type { ScreenKey } from "@rlpapp/shared/auth/screens";
import { useQuery } from "convex/react";
import { useRouter, type Href } from "expo-router";
import { Briefcase, FileText, Fan, History, QrCode, Ruler, UserCheck, Users } from "lucide-react-native";
import React from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { Divider, ListRow, Pill, ScreenHeader, SectionTitle, Surface, screenStyles } from "@/components/ui";
import { useProfile } from "@/lib/profile";
import { opensScreen } from "@/lib/screen-access";
import { colors } from "@/lib/theme";

type Item = { screen: ScreenKey; href: Href; title: string; subtitle: string; icon: React.ReactNode; trailing?: React.ReactNode };

function Group({ title, items, note }: { title: string; items: Item[]; note?: string }) {
  const router = useRouter();
  const me = useProfile();
  const open = items.filter((item) => opensScreen(me?.user, item.screen));
  if (open.length === 0) return null;
  return (
    <View>
      <SectionTitle title={title} style={styles.section} />
      <Surface padded={false}>
        {open.map((item, i) => (
          <React.Fragment key={item.title}>
            {i > 0 ? <Divider inset={68} /> : null}
            <ListRow
              icon={item.icon}
              title={item.title}
              subtitle={item.subtitle}
              trailing={item.trailing}
              onPress={() => router.push(item.href)}
              style={styles.row}
            />
          </React.Fragment>
        ))}
      </Surface>
      {note ? <SectionTitle title={note} style={styles.note} /> : null}
    </View>
  );
}

/** Menu da área Engenharia (B6, ficha G1): só as telas que a pessoa abre. */
export default function EngenhariaMenuScreen() {
  const me = useProfile();
  const equipment = useQuery(api.equipment.list, opensScreen(me?.user, "engenharia.equipamentos") ? {} : "skip");
  const errors = equipment?.filter((e) => e.status === "error").length ?? 0;
  const ic = (Icon: typeof Fan) => <Icon size={20} color={colors.primary} strokeWidth={2} />;

  return (
    <ScrollView contentContainerStyle={[screenStyles.content, { gap: 4 }]}>
      <ScreenHeader title="Engenharia" subtitle="Equipamentos, etiquetas, contratos e cadastros" large style={styles.header} />
      <Group
        title="Campo"
        items={[
          {
            screen: "engenharia.equipamentos",
            href: "/(tabs)/engenharia/equipamentos",
            title: "Equipamentos",
            subtitle: equipment ? `${equipment.length} cadastrados pelas etiquetas` : "Cadastrados pelas etiquetas",
            icon: ic(Fan),
            trailing: errors > 0 ? <Pill label={`${errors} com erro`} tone="danger" /> : undefined,
          },
          { screen: "engenharia.etiquetas", href: "/(tabs)/engenharia/qr-codes", title: "Etiquetas QR", subtitle: "Lotes, gerar novos e códigos livres", icon: ic(QrCode) },
          { screen: "engenharia.registros", href: "/(tabs)/engenharia/registro", title: "Meus registros", subtitle: "O que foi registrado em campo", icon: ic(History) },
        ]}
      />
      <Group
        title="Contratos"
        items={[
          { screen: "engenharia.contratos", href: "/(tabs)/engenharia/contratos", title: "Contratos", subtitle: "Vendas ao cliente e empreiteiros", icon: ic(FileText) },
          { screen: "engenharia.medicoes", href: "/(tabs)/engenharia/medicoes", title: "Medições", subtitle: "Faturamento por obra", icon: ic(Ruler) },
        ]}
      />
      <Group
        title="Cadastros"
        items={[
          { screen: "backoffice.clientes", href: "/(tabs)/engenharia/clientes", title: "Clientes", subtitle: "Com contatos", icon: ic(Users) },
          { screen: "backoffice.empreiteiros", href: "/(tabs)/engenharia/empreiteiros", title: "Empreiteiros", subtitle: "Com contatos", icon: ic(Briefcase) },
        ]}
      />
      <Group
        title="Equipe"
        items={[{ screen: "configuracoes.usuarios", href: "/(tabs)/engenharia/usuarios", title: "Usuários", subtitle: "Criar, editar e desativar acessos", icon: ic(UserCheck) }]}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  header: { paddingHorizontal: 0 },
  section: { paddingHorizontal: 2 },
  note: { paddingHorizontal: 2, paddingTop: 6 },
  row: { borderWidth: 0, borderRadius: 0, shadowOpacity: 0, elevation: 0 },
});
