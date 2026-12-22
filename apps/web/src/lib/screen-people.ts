import {
  ROLE_LABELS,
  getPermissions,
  getRolePermissions,
  isStaff,
  resolveHomeArea,
  type Permission,
  type Role,
} from "@rlpapp/shared/auth/permissions";
import {
  SCREEN_AUDIENCE_LABELS,
  SCREEN_PLATFORM_LABELS,
  canOpenScreen,
  screenAccess,
  type Screen,
  type ScreenKey,
  type ScreenPlatform,
  type ScreenUser,
} from "@rlpapp/shared/auth/screens";

export const PLATFORMS: readonly ScreenPlatform[] = ["web", "native"];

/** Pessoa como `users.list` devolve (só o que o mapa de telas lê). */
export type Person = {
  _id: string;
  name: string;
  roles: Role[];
  permissionGrants: Permission[];
  permissionDenials: Permission[];
};

export type ScreenOpening = {
  platforms: ScreenPlatform[];
  /** O que dá a tela à pessoa: os acessos dela, um ajuste ou o público. */
  reasons: string[];
};

/** A pessoa como os apps a veem, com as permissões já calculadas. */
export function toScreenUser(person: Person): ScreenUser {
  return {
    roles: person.roles,
    permissions: getPermissions(person),
    isStaff: isStaff(person),
    homeArea: resolveHomeArea(person),
  };
}

function reasonsFor(
  person: Person,
  user: ScreenUser,
  screen: Screen,
  platform: ScreenPlatform
): string[] {
  const access = screenAccess(screen, platform);
  if (access === null) return [];
  if (typeof access === "string") return [SCREEN_AUDIENCE_LABELS[access]];
  const held = access.filter((permission) => user.permissions.includes(permission));
  const roles = person.roles.filter((role) => {
    const granted = getRolePermissions([role]);
    return held.some((permission) => granted.includes(permission));
  });
  return roles.length > 0
    ? roles.map((role) => `Acesso ${ROLE_LABELS[role]}`)
    : ["Ajuste individual"];
}

/** Onde a pessoa abre a tela e por quê; `null` se não abre em lugar nenhum. */
export function openingFor(
  person: Person,
  screen: Screen & { key: ScreenKey }
): ScreenOpening | null {
  const user = toScreenUser(person);
  const platforms = PLATFORMS.filter((platform) => canOpenScreen(user, screen.key, platform));
  if (platforms.length === 0) return null;
  const reasons = platforms.flatMap((platform) => reasonsFor(person, user, screen, platform));
  return { platforms, reasons: [...new Set(reasons)] };
}

/** "Web e celular", "Web" ou "Celular". */
export function describePlatforms(platforms: readonly ScreenPlatform[]): string {
  return platforms.length === PLATFORMS.length
    ? "Web e celular"
    : platforms.map((platform) => SCREEN_PLATFORM_LABELS[platform]).join("");
}

/** Plataformas em que a tela existe. */
export function platformsOf(screen: Screen): ScreenPlatform[] {
  return PLATFORMS.filter((platform) => screen[platform]);
}
