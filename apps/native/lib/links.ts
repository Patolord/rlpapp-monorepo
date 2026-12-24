import { Linking } from "react-native";

/** Endereço do sistema web (as mesmas páginas de política, suporte e exclusão de conta). */
export const WEB_URL = "https://app.rlpeng.com.br";
export const LINKS = {
  privacy: `${WEB_URL}/politica-privacidade`,
  support: `${WEB_URL}/suporte`,
  deleteAccount: `${WEB_URL}/excluir-conta`,
} as const;

export function openUrl(url: string) {
  Linking.openURL(url).catch(() => undefined);
}

/** Endereço no mapa do celular (Google Maps, ou o navegador quando não há app). */
export function mapsSearchUrl(address: string): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
}

/** Abre o discador com o número já escrito. */
export function phoneUrl(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
