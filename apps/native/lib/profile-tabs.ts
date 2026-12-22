/** Perfil do app (ver `resolveProfile` em `lib/profile.ts`). */
export type Profile =
  | "cliente"
  | "tecnico"
  | "diretoria"
  | "engenharia"
  | "compras"
  | "estoque"
  | "rh"
  | "sem_area";

/** Abas da barra principal (escritório e diretoria). O técnico usa app/campo. */
export type MainTab = "index" | "obras" | "engenharia" | "compras" | "estoque" | "rh" | "areas" | "ponto" | "mais";

export const PROFILE_TABS: Record<Exclude<Profile, "tecnico">, MainTab[]> = {
  diretoria: ["index", "obras", "areas", "ponto", "mais"],
  engenharia: ["index", "obras", "engenharia", "ponto", "mais"],
  compras: ["index", "obras", "compras", "ponto", "mais"],
  estoque: ["index", "obras", "estoque", "ponto", "mais"],
  rh: ["index", "rh", "ponto", "mais"],
  sem_area: ["index", "ponto", "mais"],
  cliente: [],
};
