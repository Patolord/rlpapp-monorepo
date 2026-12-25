import { CameraView } from "expo-camera";
import { Flashlight, FlashlightOff, X } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CameraPermission, useQrReader } from "@/components/campo/use-qr-reader";
import { colors, radius, space, type } from "@/lib/theme";

interface QrScannerViewProps {
  /** Chamado uma única vez, com o token já extraído da leitura. */
  onToken: (token: string) => void;
  onClose: () => void;
  hint?: string;
  /** "Digitar código" embaixo do leitor (padrão: ligado). */
  allowTyping?: boolean;
}

/** Leitor de QR em tela cheia (ficha C3), com lanterna (decisão 14). */
export function QrScannerView({ onToken, onClose, hint, allowTyping = true }: QrScannerViewProps) {
  const insets = useSafeAreaInsets();
  const reader = useQrReader(onToken);
  const { torch } = reader;

  if (!reader.permission) return <View style={styles.black} />;
  if (!reader.permission.granted) {
    return (
      <View style={[styles.permission, { paddingTop: insets.top }]}>
        <CameraPermission reader={reader} allowTyping={allowTyping} onClose={onClose} />
      </View>
    );
  }

  return (
    <View style={styles.black}>
      <CameraView
        style={StyleSheet.absoluteFill}
        facing="back"
        enableTorch={torch}
        barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
        onBarcodeScanned={reader.onBarcodeScanned}
      />

      <View pointerEvents="none" style={styles.overlay}>
        <View style={styles.frame} />
        <Text style={styles.hint}>{hint ?? "Aponte a câmera para o QR code da etiqueta"}</Text>
      </View>

      <Pressable
        onPress={onClose}
        style={[styles.round, { top: insets.top + space.sm, left: space.lg }]}
        hitSlop={8}
        accessibilityRole="button"
        accessibilityLabel="Fechar leitor"
      >
        <X size={22} color="#FFFFFF" />
      </Pressable>
      <Pressable
        onPress={reader.toggleTorch}
        style={[styles.round, { top: insets.top + space.sm, right: space.lg }, torch && styles.roundOn]}
        hitSlop={8}
        accessibilityRole="switch"
        accessibilityState={{ checked: torch }}
        accessibilityLabel="Lanterna"
      >
        {torch ? <Flashlight size={22} color={colors.text} /> : <FlashlightOff size={22} color="#FFFFFF" />}
      </Pressable>

      {allowTyping ? (
        <View style={[styles.bottom, { paddingBottom: insets.bottom + space.lg }]}>
          <Pressable onPress={reader.typeCode} accessibilityRole="button" style={styles.typeCode}>
            <Text style={[type.bodyStrong, { color: colors.text }]}>Digitar código</Text>
          </Pressable>
        </View>
      ) : null}
      {reader.typeSheet}
    </View>
  );
}

const styles = StyleSheet.create({
  black: { flex: 1, backgroundColor: "#000000" },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center" },
  frame: { width: 248, height: 248, borderRadius: radius.lg, borderWidth: 3, borderColor: "rgba(255,255,255,0.9)" },
  hint: { ...type.body, color: "#FFFFFF", textAlign: "center", marginTop: space.xl, paddingHorizontal: space.xxl },
  round: {
    position: "absolute",
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(0,0,0,0.55)",
  },
  roundOn: { backgroundColor: "#FFFFFF" },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center" },
  typeCode: {
    height: 48,
    paddingHorizontal: space.xxl,
    borderRadius: radius.sm,
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  permission: { flex: 1, backgroundColor: colors.bg },
});
