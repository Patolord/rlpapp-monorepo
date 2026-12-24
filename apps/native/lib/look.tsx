import { createContext, useContext, type ReactNode } from "react";
import { StyleSheet, type ImageStyle, type TextStyle, type ViewStyle } from "react-native";

import { fieldTheme } from "@/lib/field-theme";
import { officeTheme, type Theme } from "@/lib/theme";

// ---------------------------------------------------------------------------
// O app tem dois visuais: o do escritório (`lib/theme.ts`) e o das áreas do
// técnico (`lib/field-theme.ts`). Os componentes usados pelos dois (botão,
// campo, cartão, ponto) leem o visual daqui; o que só existe no campo importa
// `lib/field-theme.ts` direto.
// ---------------------------------------------------------------------------

export type Look = "office" | "field";

const THEMES: Record<Look, Theme> = { office: officeTheme, field: fieldTheme };

const LookContext = createContext<Look>("office");

/** Tudo dentro fica com o visual das áreas do técnico, inclusive as folhas e os avisos. */
export function FieldLook({ children }: { children: ReactNode }) {
  return <LookContext.Provider value="field">{children}</LookContext.Provider>;
}

export function useLook(): Look {
  return useContext(LookContext);
}

export function useTheme(): Theme {
  return THEMES[useContext(LookContext)];
}

type Styles<T> = { [K in keyof T]: ViewStyle | TextStyle | ImageStyle };

/** `StyleSheet.create` com uma versão por visual; devolve o hook que escolhe a certa. */
export function themedStyles<T extends Styles<T>>(create: (theme: Theme) => T & Styles<T>): () => T {
  const sheets = {
    office: StyleSheet.create<T>(create(officeTheme)),
    field: StyleSheet.create<T>(create(fieldTheme)),
  };
  return () => sheets[useContext(LookContext)];
}
