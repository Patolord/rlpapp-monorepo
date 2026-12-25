import { useRouter, type Href } from "expo-router";
import { useMemo, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigRow, GroupTitle, IconBox } from "@/components/campo/field-ui";
import { VisitStart } from "@/components/ordens-servico/visit-start";
import { EmptyState, Field, LoadingState, SearchField } from "@/components/ui";
import { colors, fieldContent, space } from "@/lib/field-theme";
import { plural } from "@/lib/format";
import { BuildingsIcon, PlusIcon } from "@/lib/icons";
import { findCustomers, lastCustomers } from "@/lib/service-order-agenda";
import { useFieldAgenda, useFieldCatalog } from "@/lib/use-field-orders";

/** Nova visita: quem é o cliente. Os últimos atendidos vêm primeiro; digitar busca em todos. */
export function NewOrderView() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { data: catalog, cacheChecked } = useFieldCatalog();
  const { data: agenda } = useFieldAgenda();
  const [search, setSearch] = useState("");
  const [typing, setTyping] = useState(false);

  const customers = useMemo(() => catalog?.customers ?? [], [catalog]);
  const recent = useMemo(() => lastCustomers(agenda?.recent ?? [], customers), [agenda, customers]);
  const term = search.trim();
  const found = useMemo(() => findCustomers(customers, term), [customers, term]);

  if (typing) return <UnlistedCustomer initialName={term} />;
  if (catalog === undefined && !cacheChecked) return <LoadingState />;

  const row = (customer: (typeof customers)[number]) => (
    <BigRow
      key={customer._id}
      title={customer.name}
      // A lista guardada por uma versão anterior do app não tem os locais.
      subtitle={(customer.sites ?? []).length > 1 ? plural(customer.sites.length, "local", "locais") : customer.address}
      onPress={() => router.push(`/os/cliente/${customer._id}` as Href)}
    />
  );

  return (
    <View style={styles.screen}>
      <View style={styles.search}>
        <SearchField placeholder="Buscar cliente ou endereço" value={search} onChangeText={setSearch} />
      </View>
      <FlatList
        data={found}
        keyExtractor={(customer) => customer._id}
        renderItem={({ item }) => row(item)}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + space.xxl }]}
        ListHeaderComponent={
          !term && recent.length > 0 ? (
            <View style={styles.group}>
              <GroupTitle title="Últimos atendidos" />
              {recent.map(row)}
              <GroupTitle title="Todos os clientes" />
            </View>
          ) : null
        }
        ListEmptyComponent={
          <EmptyState
            icon={<BuildingsIcon size={26} color={colors.primary} weight="fill" />}
            title={term ? "Nenhum cliente com esse nome" : "Lista de clientes ainda não baixada"}
            description={term ? undefined : "Conecte à internet uma vez, ou escreva o nome do cliente abaixo."}
          />
        }
        ListFooterComponent={
          <BigRow
            title={term && found.length === 0 ? `Atender "${term}"` : "Cliente fora da lista"}
            leading={<IconBox icon={PlusIcon} size={44} />}
            onPress={() => setTyping(true)}
          />
        }
      />
    </View>
  );
}

/** Cliente ainda sem cadastro: vale o nome escrito, e o escritório vincula depois. */
function UnlistedCustomer({ initialName }: { initialName: string }) {
  const [name, setName] = useState(initialName);
  const [address, setAddress] = useState("");
  return (
    <VisitStart customer={{ name, address }}>
      <Field label="Cliente" value={name} onChangeText={setName} placeholder="Nome do cliente" maxLength={120} />
      <Field label="Endereço (opcional)" value={address} onChangeText={setAddress} maxLength={200} />
    </VisitStart>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  search: { paddingHorizontal: space.screen, paddingTop: space.sm, paddingBottom: space.xs },
  list: { ...fieldContent, paddingTop: space.xs, gap: space.sm },
  group: { gap: space.sm },
});
