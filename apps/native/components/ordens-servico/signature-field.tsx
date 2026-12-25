import { useState } from "react";
import { Modal, Pressable, StyleSheet, Text, View, type GestureResponderEvent, type LayoutChangeEvent } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { AppButton, Field } from "@/components/ui";
import type { VisitSignature } from "@/lib/service-visits";
import { colors, radius, space, type } from "@/lib/field-theme";
import { CheckCircleIcon, PencilLineIcon } from "@/lib/icons";

/** O servidor aceita até 40 mil caracteres; uma assinatura comum usa uns 3 mil. */
const MAX_PATH = 39_000;

/** Só a área riscada: o quadro é bem maior que a assinatura, que sumiria reduzida. */
function strokeViewBox({ path, width, height }: Pick<VisitSignature, "path" | "width" | "height">): string {
  const numbers = (path.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
  const xs = numbers.filter((_, i) => i % 2 === 0);
  const ys = numbers.filter((_, i) => i % 2 === 1);
  if (ys.length === 0) return `0 0 ${width} ${height}`;
  const min = (values: number[]) => values.reduce((a, b) => Math.min(a, b));
  const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b));
  const pad = 8;
  const [left, top] = [min(xs) - pad, min(ys) - pad];
  return `${left} ${top} ${max(xs) + pad - left} ${max(ys) + pad - top}`;
}

export function SignatureImage({ signature, height = 96 }: { signature: Pick<VisitSignature, "path" | "width" | "height">; height?: number }) {
  return (
    <Svg width="100%" height={height} viewBox={strokeViewBox(signature)}>
      <Path d={signature.path} stroke={colors.text} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
    </Svg>
  );
}

/** Assinatura na tela: mostra a que foi feita e abre o quadro para assinar. */
export function SignatureField({
  label,
  signature,
  askName,
  onChange,
}: {
  label: string;
  signature: VisitSignature | undefined;
  /** Quem assina pelo cliente não é usuário do app: pede o nome. */
  askName?: boolean;
  onChange: (signature: VisitSignature | undefined) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityLabel={signature ? `${label}, assinada. Assinar de novo` : `${label}. Assinar`}
        style={({ pressed }) => [styles.box, signature && styles.boxDone, pressed && { backgroundColor: colors.surfacePressed }]}
      >
        <View style={styles.boxTop}>
          <Text style={styles.label}>{label}</Text>
          {signature ? <CheckCircleIcon size={28} color={colors.success} weight="fill" /> : null}
        </View>
        {signature ? (
          <>
            <SignatureImage signature={signature} />
            {signature.name ? <Text style={styles.name}>{signature.name}</Text> : null}
          </>
        ) : (
          <View style={styles.sign}>
            <PencilLineIcon size={24} color={colors.primary} weight="fill" />
            <Text style={[type.heading, { color: colors.primary }]}>Assinar</Text>
          </View>
        )}
      </Pressable>
      {open ? (
        <SignaturePad
          title={label}
          askName={askName}
          initialName={signature?.name ?? ""}
          onCancel={() => setOpen(false)}
          onDone={(next) => {
            onChange(next);
            setOpen(false);
          }}
        />
      ) : null}
    </>
  );
}

function SignaturePad({
  title,
  askName,
  initialName,
  onCancel,
  onDone,
}: {
  title: string;
  askName?: boolean;
  initialName: string;
  onCancel: () => void;
  onDone: (signature: VisitSignature) => void;
}) {
  const insets = useSafeAreaInsets();
  const [path, setPath] = useState("");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [name, setName] = useState(initialName);
  const [submitted, setSubmitted] = useState(false);
  const missingName = askName && !name.trim();

  function draw(command: "M" | "L", event: GestureResponderEvent) {
    const { locationX, locationY } = event.nativeEvent;
    // O dedo pode sair do quadro: o traço para na borda.
    const x = Math.round(Math.min(Math.max(locationX, 0), size.width));
    const y = Math.round(Math.min(Math.max(locationY, 0), size.height));
    setPath((current) => {
      if (current.length > MAX_PATH) return current;
      // Um toque sem arrastar vira um ponto (o pingo do "i").
      return command === "M" ? `${current}M${x} ${y}L${x} ${y}` : `${current}L${x} ${y}`;
    });
  }

  function handleLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    // O teclado muda a altura do quadro: o traço já feito mantém a medida dele.
    if (path === "") setSize({ width: Math.round(width), height: Math.round(height) });
  }

  function handleDone() {
    setSubmitted(true);
    if (path === "" || missingName) return;
    onDone({ path, ...size, ...(askName ? { name: name.trim() } : {}) });
  }

  return (
    <Modal visible animationType="slide" onRequestClose={onCancel} statusBarTranslucent>
      <KeyboardAvoidingView
        behavior="padding"
        style={[styles.modal, { paddingTop: insets.top + space.lg, paddingBottom: insets.bottom + space.lg }]}
      >
        <Text style={[type.title, { color: colors.text }]}>{title}</Text>
        {askName ? (
          <Field
            label="Nome de quem assina"
            value={name}
            onChangeText={setName}
            maxLength={80}
            autoCapitalize="words"
            error={submitted && missingName ? "Escreva o nome" : undefined}
          />
        ) : null}
        <View
          style={styles.pad}
          onLayout={handleLayout}
          accessibilityLabel="Quadro de assinatura"
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={(event) => draw("M", event)}
          onResponderMove={(event) => draw("L", event)}
        >
          <View pointerEvents="none" style={StyleSheet.absoluteFill}>
            {path ? (
              <Svg width={size.width} height={size.height}>
                <Path d={path} stroke={colors.text} strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" fill="none" />
              </Svg>
            ) : (
              <View style={styles.hint}>
                <Text style={[type.body, { color: colors.textMuted }]}>Assine aqui com o dedo</Text>
              </View>
            )}
          </View>
        </View>
        {submitted && path === "" ? <Text style={styles.error}>Falta a assinatura</Text> : null}
        <View style={styles.buttons}>
          <AppButton label="Cancelar" variant="secondary" onPress={onCancel} style={styles.button} />
          <AppButton label="Limpar" variant="secondary" disabled={path === ""} onPress={() => setPath("")} style={styles.button} />
        </View>
        <AppButton label="Usar assinatura" block onPress={handleDone} />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  box: { gap: space.sm, minHeight: 116, padding: 18, borderRadius: radius.lg, backgroundColor: colors.surface, borderWidth: 3, borderColor: colors.primary },
  // Assinada, deixa de pedir atenção.
  boxDone: { borderColor: colors.surface },
  boxTop: { minHeight: 28, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: space.sm },
  label: { ...type.subtitle, flex: 1, color: colors.text },
  sign: { flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 },
  name: { ...type.bodySm, color: colors.textSecondary, textAlign: "center" },
  modal: { flex: 1, backgroundColor: colors.bg, paddingHorizontal: space.screen, gap: space.lg },
  pad: {
    flex: 1,
    minHeight: 160,
    borderRadius: radius.lg,
    borderWidth: 3,
    borderColor: colors.primary,
    backgroundColor: colors.surface,
    overflow: "hidden",
  },
  hint: { flex: 1, alignItems: "center", justifyContent: "center" },
  buttons: { flexDirection: "row", gap: space.md },
  button: { flex: 1 },
  error: { ...type.bodySm, color: colors.destructive },
});
