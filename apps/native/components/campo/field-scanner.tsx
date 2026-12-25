import { CameraView } from "expo-camera";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { DeepCard, DeepProgress, type FieldIcon } from "@/components/campo/field-ui";
import { CameraPermission, useQrReader } from "@/components/campo/use-qr-reader";
import { colors, fonts, radius, space } from "@/lib/field-theme";
import { FlashlightIcon, KeyboardIcon } from "@/lib/icons";

/** O que está sendo atendido, para a pessoa conferir antes de ler a etiqueta. */
export type ScanContext = { title: string; done: number; total: number };

/** Leitor de etiquetas das áreas do técnico: câmera, lanterna e o código digitado. */
export function FieldScanner({
  onToken,
  context,
}: {
  /** Chamado uma única vez, com o token já extraído da leitura. */
  onToken: (token: string) => void;
  context?: ScanContext | null;
}) {
  const reader = useQrReader(onToken);
  const { permission, torch } = reader;

  if (permission && !permission.granted) return <CameraPermission reader={reader} />;

  return (
    <View style={styles.screen}>
      {context ? (
        <DeepCard style={styles.context}>
          <View style={styles.contextTop}>
            <Text style={styles.contextTitle} numberOfLines={1}>
              {context.title}
            </Text>
            {context.total > 0 ? (
              <Text style={styles.contextCount}>
                {context.done} de {context.total}
              </Text>
            ) : null}
          </View>
          {context.total > 0 ? <DeepProgress done={context.done} total={context.total} /> : null}
        </DeepCard>
      ) : null}

      <View style={styles.camera}>
        {permission ? (
          <CameraView
            style={StyleSheet.absoluteFill}
            facing="back"
            enableTorch={torch}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={reader.onBarcodeScanned}
          />
        ) : null}
        <View pointerEvents="none" style={styles.overlay}>
          <View style={styles.frame}>
            {CORNERS.map((corner, index) => (
              <View key={index} style={[styles.corner, corner]} />
            ))}
          </View>
          <Text style={styles.hint}>Aponte para o QR da etiqueta</Text>
        </View>
      </View>

      <View style={styles.actions}>
        <ScanButton label="Lanterna" icon={FlashlightIcon} on={torch} onPress={reader.toggleTorch} />
        <ScanButton label="Digitar código" icon={KeyboardIcon} onPress={reader.typeCode} />
      </View>
      {reader.typeSheet}
    </View>
  );
}

function ScanButton({
  label,
  icon: Icon,
  on,
  onPress,
}: {
  label: string;
  icon: FieldIcon;
  /** Liga e desliga: azul cheio quando ligado. */
  on?: boolean;
  onPress: () => void;
}) {
  const color = on ? colors.onPrimary : colors.text;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole={on === undefined ? "button" : "switch"}
      accessibilityState={on === undefined ? undefined : { checked: on }}
      accessibilityLabel={label}
      style={({ pressed }) => [
        styles.button,
        { backgroundColor: on ? colors.primary : pressed ? colors.surfacePressed : colors.surface },
      ]}
    >
      <Icon size={26} color={color} weight="fill" />
      <Text style={[styles.buttonText, { color }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );
}

const EDGE = 5;
const CORNERS = [
  { top: 0, left: 0, borderTopWidth: EDGE, borderLeftWidth: EDGE, borderTopLeftRadius: 22 },
  { top: 0, right: 0, borderTopWidth: EDGE, borderRightWidth: EDGE, borderTopRightRadius: 22 },
  { bottom: 0, left: 0, borderBottomWidth: EDGE, borderLeftWidth: EDGE, borderBottomLeftRadius: 22 },
  { bottom: 0, right: 0, borderBottomWidth: EDGE, borderRightWidth: EDGE, borderBottomRightRadius: 22 },
] as const;

const styles = StyleSheet.create({
  screen: { flex: 1, gap: space.md, paddingHorizontal: space.screen, paddingBottom: space.md, backgroundColor: colors.bg },
  context: { gap: space.md },
  contextTop: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.md },
  contextTitle: { flex: 1, minWidth: 0, fontSize: 21, lineHeight: 27, fontFamily: fonts.heavy, color: colors.onDeep },
  contextCount: { fontSize: 23, lineHeight: 29, fontFamily: fonts.heavy, color: colors.onDeep },
  camera: { flex: 1, minHeight: 260, borderRadius: radius.lg, overflow: "hidden", backgroundColor: "#3D4147" },
  overlay: { ...StyleSheet.absoluteFillObject, alignItems: "center", justifyContent: "center", gap: space.xxl },
  frame: { width: 246, height: 246, maxWidth: "80%" },
  corner: { position: "absolute", width: 58, height: 58, borderColor: "#FFFFFF" },
  hint: { fontSize: 19, lineHeight: 25, fontFamily: fonts.heavy, color: "#FFFFFF", textAlign: "center", paddingHorizontal: space.lg },
  actions: { flexDirection: "row", gap: 10 },
  button: {
    flexGrow: 1,
    minHeight: 72,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
  },
  buttonText: { flexShrink: 1, fontSize: 18, lineHeight: 23, fontFamily: fonts.heavy },
});
