import {
  MANUAL_SERVICE_ORDER_TYPES,
  SERVICE_ORDER_TYPE_LABELS,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useMemo, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBanner } from "@/components/campo/offline-banner";
import { AppButton, ChoiceGroup, Field, PickerField, useToast } from "@/components/ui";
import { colors, fieldContent, space, type } from "@/lib/field-theme";
import { MapPinIcon } from "@/lib/icons";
import { useFieldCatalog, useStartVisit } from "@/lib/use-field-orders";

/** OS aberta pelo técnico no cliente: tipo, cliente e check-in. */
export function NewOrderView() {
  const insets = useSafeAreaInsets();
  const toast = useToast();
  const { data: catalog } = useFieldCatalog();
  const { starting, startNew } = useStartVisit();
  const [orderType, setOrderType] = useState<ServiceOrderType>("preventive");
  const [customerId, setCustomerId] = useState<Id<"customers"> | null>(null);
  const [typedName, setTypedName] = useState("");
  const [address, setAddress] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const options = useMemo(
    () => (catalog?.customers ?? []).map((customer) => ({ value: customer._id, label: customer.name, description: customer.address })),
    [catalog]
  );
  const customer = catalog?.customers.find((item) => item._id === customerId);
  const customerName = customer?.name ?? typedName.trim();
  const missingCustomer = submitted && !customerName ? "Escolha o cliente ou escreva o nome" : undefined;

  function handleStart() {
    setSubmitted(true);
    if (!customerName) {
      // O campo do cliente pode estar fora da tela, acima do botão.
      toast.error("Escolha o cliente ou escreva o nome.");
      return;
    }
    void startNew({
      type: orderType,
      customerId: customer?._id,
      customerName,
      address: customer ? (customer.address ?? undefined) : address.trim() || undefined,
    });
  }

  return (
    <KeyboardAwareScrollView
      bottomOffset={24}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + space.xxl }]}
    >
      <OfflineBanner detail="A OS fica salva no aparelho e envia sozinha quando o sinal voltar." />
      <PickerField
        label="Cliente"
        value={customerId}
        options={options}
        onChange={setCustomerId}
        placeholder="Escolher na lista"
        searchable
        clearable
        loading={catalog === undefined}
        error={missingCustomer}
        emptyText="A lista de clientes ainda não foi baixada neste aparelho."
      />
      {customerId === null ? (
        <>
          <Field label="Cliente fora da lista" value={typedName} onChangeText={setTypedName} placeholder="Nome do cliente" maxLength={120} />
          <Field label="Endereço (opcional)" value={address} onChangeText={setAddress} maxLength={200} />
        </>
      ) : null}
      <ChoiceGroup
        label="Tipo de serviço"
        value={orderType}
        columns={1}
        options={MANUAL_SERVICE_ORDER_TYPES.map((value) => ({ value, label: SERVICE_ORDER_TYPE_LABELS[value] }))}
        onChange={setOrderType}
      />
      <AppButton
        label="Fazer check-in"
        loadingLabel="Marcando a localização…"
        block
        loading={starting}
        icon={<MapPinIcon size={22} color={colors.onPrimary} weight="fill" />}
        onPress={handleStart}
      />
      <Text style={styles.note}>O check-in guarda a hora e o local de chegada.</Text>
    </KeyboardAwareScrollView>
  );
}

const styles = StyleSheet.create({
  content: { ...fieldContent, gap: space.xl },
  note: { ...type.bodySm, color: colors.textSecondaryOnBg, textAlign: "center" },
});
