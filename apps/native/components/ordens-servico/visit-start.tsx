import {
  MANUAL_SERVICE_ORDER_TYPES,
  SERVICE_ORDER_TYPE_LABELS,
  type ServiceOrderType,
} from "@rlpapp/shared/manutencao/serviceOrders";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { KeyboardAwareScrollView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { BigAction, FootBar } from "@/components/campo/field-ui";
import { OfflineBanner } from "@/components/campo/offline-banner";
import { PickerField } from "@/components/ui";
import { colors, fieldContent, space } from "@/lib/field-theme";
import { MapPinIcon } from "@/lib/icons";
import { useStartVisit } from "@/lib/use-field-orders";

const TYPE_OPTIONS = MANUAL_SERVICE_ORDER_TYPES.map((value) => ({ value, label: SERVICE_ORDER_TYPE_LABELS[value] }));

/** Último passo antes da visita: confere o cliente, escolhe o serviço e faz o check-in. */
export function VisitStart({
  customer,
  site,
  asking,
  another,
  children,
}: {
  customer: { _id?: Id<"customers">; name: string; address?: string };
  site?: { _id: Id<"maintenanceSites">; name: string } | null;
  /** O cliente tem vários locais, e falta escolher um. */
  asking?: boolean;
  /** Já há uma visita aberta neste cliente: começar outra deixa de ser a ação principal. */
  another?: boolean;
  children: React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { starting, startNew } = useStartVisit();
  // Quase toda visita é preventiva: já vem escolhida.
  const [orderType, setOrderType] = useState<ServiceOrderType>("preventive");
  const name = customer.name.trim();

  return (
    <View style={styles.screen}>
      <KeyboardAwareScrollView
        bottomOffset={24}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={fieldContent}
      >
        <OfflineBanner detail="A visita fica salva no aparelho e envia sozinha quando o sinal voltar." />
        {children}
      </KeyboardAwareScrollView>
      <View style={{ paddingBottom: insets.bottom + space.sm }}>
        <FootBar>
          <PickerField
            label="Serviço"
            value={orderType}
            options={TYPE_OPTIONS}
            onChange={(value) => setOrderType(value ?? "preventive")}
          />
          <BigAction
            label={
              starting
                ? "Marcando a localização…"
                : asking
                  ? "Escolha o local acima"
                  : another
                    ? "Abrir outra visita"
                    : "Fazer check-in"
            }
            variant={another ? "soft" : "primary"}
            icon={MapPinIcon}
            disabled={starting || !name || asking}
            onPress={() =>
              void startNew({
                type: orderType,
                customerId: customer._id,
                customerName: name,
                siteId: site?._id,
                siteName: site?.name,
                address: customer.address?.trim() || undefined,
              })
            }
          />
        </FootBar>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
});
