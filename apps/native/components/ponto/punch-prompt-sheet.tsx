import {
  formatMinute,
  PUNCH_ROLE_LABEL,
  type MissedPunch,
  type PunchPrompt,
  type PunchPromptOption,
} from "@upcraft/ponto/pontoDay";
import { Minus, Plus } from "lucide-react-native";
import { useEffect, useState } from "react";
import { Pressable, Text, View } from "react-native";

import { MISSED_REASON_MAX_LENGTH } from "@upcraft/ponto/missedRequests";

import { AppButton, Field, Sheet } from "@/components/ui";
import { themedStyles, useTheme } from "@/lib/look";
import { space } from "@/lib/theme";

const STEP_MINUTES = 5;

/**
 * Pergunta curta antes de registrar, quando algo não bate (marcação
 * esquecida, toque repetido, volta depois da saída). Os horários esquecidos
 * já vêm sugeridos: a pessoa confere, escreve a justificativa (obrigatória,
 * o RH lê antes de aprovar) e toca num botão. Fechar não registra.
 */
export function PunchPromptSheet({
  prompt,
  nowMinute,
  onChoose,
  onClose,
}: {
  prompt: PunchPrompt | null;
  /** Horário da marcação (o esquecido não pode passar dele). */
  nowMinute: number;
  /** `reason`: justificativa dos horários esquecidos (vazia sem eles). */
  onChoose: (option: PunchPromptOption, reason: string) => void;
  onClose: () => void;
}) {
  const { colors, type } = useTheme();
  const styles = useStyles();
  const [missed, setMissed] = useState<MissedPunch[]>([]);
  const [reason, setReason] = useState("");
  useEffect(() => {
    setMissed(prompt?.missed ?? []);
    setReason("");
  }, [prompt]);
  const reasonMissing = reason.trim() === "";

  const shift = (index: number, delta: number) => {
    setMissed((current) =>
      current.map((item, i) => {
        if (i !== index) return item;
        const prev = i > 0 ? current[i - 1]!.minute : -1;
        const next = i < current.length - 1 ? current[i + 1]!.minute : nowMinute;
        const minute = Math.min(next - 1, Math.max(prev + 1, item.minute + delta));
        return { ...item, minute };
      })
    );
  };

  const choose = (option: PunchPromptOption) => {
    // A opção "esqueci" leva os horários como a pessoa deixou.
    if (option.missed.length > 0) onChoose({ ...option, missed }, reason.trim());
    else onChoose(option, "");
  };

  return (
    <Sheet
      open={prompt !== null}
      onClose={onClose}
      title={prompt?.title ?? ""}
      subtitle={prompt?.message || undefined}
      footer={
        prompt ? (
          <>
            {prompt.options.map((option, index) => (
              <AppButton
                key={option.key}
                label={option.label}
                size="lg"
                block
                trailing={null}
                variant={option.cancel ? "ghost" : index === 0 ? "primary" : "secondary"}
                disabled={option.missed.length > 0 && reasonMissing}
                onPress={() => choose(option)}
              />
            ))}
          </>
        ) : null
      }
    >
      {missed.map((item, index) => (
        <View key={item.slot} style={styles.row}>
          <Text style={[type.bodyStrong, { color: colors.text, flex: 1 }]}>
            {PUNCH_ROLE_LABEL[item.slot]}
          </Text>
          <StepButton label={`Menos ${STEP_MINUTES} minutos`} onPress={() => shift(index, -STEP_MINUTES)}>
            <Minus size={20} color={colors.text} />
          </StepButton>
          <Text style={styles.time}>{formatMinute(item.minute)}</Text>
          <StepButton label={`Mais ${STEP_MINUTES} minutos`} onPress={() => shift(index, STEP_MINUTES)}>
            <Plus size={20} color={colors.text} />
          </StepButton>
        </View>
      ))}
      {missed.length > 0 ? (
        <Field
          label="Justificativa"
          placeholder="Ex.: esqueci o celular no carro"
          value={reason}
          onChangeText={setReason}
          maxLength={MISSED_REASON_MAX_LENGTH}
          multiline
          helper="Obrigatória. O RH lê antes de aprovar o horário."
        />
      ) : null}
    </Sheet>
  );
}

function StepButton({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  const { colors } = useTheme();
  const styles = useStyles();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [styles.step, pressed && { backgroundColor: colors.surfaceMuted }]}
    >
      {children}
    </Pressable>
  );
}

const useStyles = themedStyles(({ colors, radius, type }) => ({
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  time: {
    ...type.title,
    color: colors.text,
    minWidth: 64,
    textAlign: "center",
    fontVariant: ["tabular-nums"],
  },
  step: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: "center",
    justifyContent: "center",
  },
}));
