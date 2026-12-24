import { useCameraPermissions } from "expo-camera";
import * as Haptics from "expo-haptics";
import { Camera } from "lucide-react-native";
import { useRef, useState } from "react";
import { Linking, Text, View } from "react-native";

import { AppButton, Field, Sheet } from "@/components/ui";
import { themedStyles, useTheme } from "@/lib/look";
import { normalizeTypedToken, parseQrToken } from "@/lib/qr-token";
import { space } from "@/lib/theme";

/**
 * Leitura de uma etiqueta, pela câmera ou pelo código digitado, sem a tela.
 * `onToken` é chamado uma única vez, com o token já extraído.
 */
export function useQrReader(onToken: (token: string) => void) {
  const [permission, requestPermission] = useCameraPermissions();
  const [scanned, setScanned] = useState(false);
  const [torch, setTorch] = useState(false);
  const [typing, setTyping] = useState(false);
  const [code, setCode] = useState("");
  const handledRef = useRef(false);

  function submitCode() {
    const token = normalizeTypedToken(code);
    if (!token) return;
    handledRef.current = true;
    setTyping(false);
    onToken(token);
  }

  function handleScanned(value: string) {
    if (handledRef.current) return;
    handledRef.current = true;
    setScanned(true);
    // Confirma a leitura no tato, sem atrasar a navegação.
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {
      // Falha no haptic não deve afetar a leitura.
    });
    onToken(parseQrToken(value));
  }

  return {
    permission,
    requestPermission,
    torch,
    toggleTorch: () => setTorch((on) => !on),
    typeCode: () => setTyping(true),
    /** Para o `CameraView`: para de ler depois da primeira etiqueta. */
    onBarcodeScanned: scanned ? undefined : (result: { data: string }) => handleScanned(result.data),
    typeSheet: (
      <Sheet
        open={typing}
        onClose={() => setTyping(false)}
        title="Digitar código"
        subtitle="O código fica embaixo do QR, na etiqueta."
        footer={<AppButton label="Abrir etiqueta" block disabled={!normalizeTypedToken(code)} onPress={submitCode} />}
      >
        <Field
          label="Código da etiqueta"
          value={code}
          onChangeText={setCode}
          autoCapitalize="characters"
          autoCorrect={false}
          autoFocus
          returnKeyType="go"
          onSubmitEditing={submitCode}
        />
      </Sheet>
    ),
  };
}

export type QrReader = ReturnType<typeof useQrReader>;

/** Pedido da câmera, com a saída de digitar o código. */
export function CameraPermission({
  reader,
  allowTyping = true,
  onClose,
}: {
  reader: QrReader;
  allowTyping?: boolean;
  onClose?: () => void;
}) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const blocked = reader.permission?.canAskAgain === false;
  return (
    <View style={styles.wrap}>
      <View style={styles.icon}>
        <Camera size={28} color={colors.primary} />
      </View>
      <Text style={[type.title, styles.center]}>Câmera para ler as etiquetas</Text>
      <Text style={[type.body, styles.center, { color: colors.textSecondaryOnBg }]}>
        {blocked
          ? "A câmera está bloqueada para o app. Libere nos ajustes do celular para escanear os QR codes."
          : "O app usa a câmera só para ler o QR code das etiquetas dos equipamentos."}
      </Text>
      <View style={styles.actions}>
        {blocked ? (
          <AppButton label="Abrir ajustes do celular" block onPress={() => void Linking.openSettings()} />
        ) : (
          <AppButton label="Permitir câmera" block onPress={() => void reader.requestPermission()} />
        )}
        {allowTyping ? <AppButton label="Digitar código" variant="secondary" block onPress={reader.typeCode} /> : null}
        {onClose ? <AppButton label="Voltar" variant="ghost" block onPress={onClose} /> : null}
      </View>
      {reader.typeSheet}
    </View>
  );
}

const useStyles = themedStyles(({ colors, radius }) => ({
  wrap: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: space.xxl, alignItems: "center", gap: space.md },
  icon: {
    width: 64,
    height: 64,
    borderRadius: radius.md,
    backgroundColor: colors.primarySoft,
    alignItems: "center",
    justifyContent: "center",
    marginTop: space.xxl,
  },
  center: { textAlign: "center", color: colors.text },
  actions: { alignSelf: "stretch", gap: space.sm, marginTop: space.lg },
}));
