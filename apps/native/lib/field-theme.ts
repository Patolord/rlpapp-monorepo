import type { TextStyle, ViewStyle } from "react-native";

import { colors as office, space as officeSpace, status, type Theme, type Tone } from "@/lib/theme";

// ---------------------------------------------------------------------------
// Visual das áreas do técnico (Manutenção e Obra): "Console completo", do
// arquivo rlpapp-telas.pen. Letra grande e pesada, blocos sem contorno e uma
// cor por estado, para ler de pé, no sol e de luva. Tem os mesmos nomes de
// `lib/theme.ts`, para uma tela trocar de visual trocando só o import.
// ---------------------------------------------------------------------------

export const colors = {
  ...office,
  bg: "#F2F4F8",
  bgTint: "#E4E6EA",
  surfaceMuted: "#EDEFF4",
  surfacePressed: "#E9EDF5",
  border: "#E3E7EE",
  divider: "#E3E7EE",
  controlBorder: "#D5D9E2",
  text: "#0A1F47",
  label: "#0A1F47",
  textSecondary: "#5F6675",
  textSecondaryOnBg: "#5F6675",
  textMuted: "#5F6675",
  icon: "#5F6675",
  primarySoft: "#E8EEFB",
  infoSoft: "#E8EEFB",
  onPrimary: "#FFFFFF",
  track: "#D5D9E2",
  toast: "#0A1F47",
  /** Bloco escuro (próxima visita, avanço) e o que vai por cima dele. */
  deep: "#0A1F47",
  deepRaised: "#2A3C60",
  onDeep: "#FFFFFF",
  onDeepSoft: "#DCE6FA",
  onDeepTrack: "#FFFFFF40",
  /** Bolinha do que ainda não foi feito. */
  idle: "#B4BAC6",
} as const;

export const radius = { sm: 18, md: 22, lg: 28, menu: 18, pill: 999 } as const;

export const space = { ...officeSpace, screen: 18 } as const;

export const control = {
  heightLg: 60,
  height: 60,
  heightSm: 48,
  icon: 52,
  row: 76,
  outline: 0,
  chip: 48,
} as const;

/** Famílias do pacote `@expo-google-fonts/manrope` (um arquivo por peso). */
export const fonts = {
  medium: "Manrope_600SemiBold",
  bold: "Manrope_700Bold",
  heavy: "Manrope_800ExtraBold",
} as const;

export const type = {
  display: { fontSize: 30, lineHeight: 36, fontFamily: fonts.heavy, letterSpacing: -0.6 },
  title: { fontSize: 24, lineHeight: 29, fontFamily: fonts.heavy, letterSpacing: -0.3 },
  heading: { fontSize: 21, lineHeight: 26, fontFamily: fonts.heavy },
  subtitle: { fontSize: 20, lineHeight: 24, fontFamily: fonts.heavy },
  body: { fontSize: 17, lineHeight: 24, fontFamily: fonts.medium },
  bodyStrong: { fontSize: 18, lineHeight: 23, fontFamily: fonts.heavy },
  bodySm: { fontSize: 16, lineHeight: 21, fontFamily: fonts.bold },
  label: { fontSize: 16, lineHeight: 21, fontFamily: fonts.heavy },
  caption: { fontSize: 14, lineHeight: 18, fontFamily: fonts.bold },
  eyebrow: { fontSize: 19, lineHeight: 24, fontFamily: fonts.heavy },
} as const satisfies Record<string, TextStyle>;

export const face = {
  input: { fontSize: 18, fontFamily: fonts.bold },
  fieldLabel: { fontSize: 16, lineHeight: 21, fontFamily: fonts.heavy },
  medium: { fontFamily: fonts.bold },
  strong: { fontFamily: fonts.heavy },
  badge: { fontFamily: fonts.heavy },
  chip: { fontSize: 16, fontFamily: fonts.heavy },
  button: { fontSize: 19, fontFamily: fonts.heavy },
  buttonSm: { fontSize: 16, fontFamily: fonts.heavy },
} as const satisfies Record<string, TextStyle>;

export const shadow = { xs: {}, md: {} } as const satisfies Record<string, ViewStyle>;

export type { Tone };

export const tone: Theme["tone"] = {
  neutral: { bg: colors.surfaceMuted, fg: colors.textSecondary, dot: status.neutral },
  info: { bg: colors.primarySoft, fg: colors.primary, dot: status.info },
  success: { bg: colors.successSoft, fg: colors.success, dot: status.success },
  warning: { bg: colors.warningSoft, fg: colors.warning, dot: status.warning },
  danger: { bg: colors.dangerSoft, fg: colors.danger, dot: status.danger },
};

export const fieldTheme: Theme = { colors, radius, control, type, face, shadow, tone };

/** Conteúdo padrão de uma tela rolável do técnico. */
export const fieldContent = {
  paddingHorizontal: space.screen,
  paddingBottom: space.xxl,
  gap: space.md,
} as const satisfies ViewStyle;
