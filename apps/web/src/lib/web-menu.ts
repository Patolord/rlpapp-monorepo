import {
  SCREENS,
  SCREEN_AREAS,
  getScreen,
  screensFor,
  type Screen,
  type ScreenArea,
  type ScreenKey,
  type ScreenUser,
} from "@rlpapp/shared/auth/screens";

export type WebMenuItem = { key: ScreenKey; label: string; to: string; exact: boolean };

export type WebMenuGroup = { key: ScreenArea; label: string; items: WebMenuItem[] };

/** Menu lateral da pessoa: as telas do mapa que ela abre, por área. */
export function webMenu(user: ScreenUser | null | undefined): WebMenuGroup[] {
  const screens = screensFor(user, "web").filter((screen) => screen.web?.menu);
  return SCREEN_AREAS.map((area) => ({
    key: area.key,
    label: area.label,
    items: screens
      .filter((screen) => screen.area === area.key)
      .map((screen) => ({
        key: screen.key,
        label: screen.label,
        to: screen.web!.path,
        exact: screen.web!.exact ?? false,
      })),
  })).filter((group) => group.items.length > 0);
}

/** Rota do mapa ("/pmoc/$planId") como expressão que casa com ela e o que está abaixo. */
function routePattern(route: string): RegExp {
  const source = route
    .split("/")
    .map((part) => (part.startsWith("$") ? "[^/]+" : part))
    .join("/");
  return new RegExp(`^${source}(?:/|$)`);
}

const WEB_ROUTES = SCREENS.flatMap(({ key }) => {
  const place = getScreen(key).web;
  if (!place) return [];
  return [place.path, ...(place.details ?? [])].map((route) => ({
    key,
    route,
    pattern: routePattern(route),
  }));
  // A rota mais específica primeiro: "/compras/ordens" antes de "/compras".
}).sort((a, b) => b.route.length - a.route.length);

/** Tela do mapa que responde por um endereço do web. */
export function screenAtPath(path: string): (Screen & { key: ScreenKey }) | null {
  const match = WEB_ROUTES.find(({ pattern }) => pattern.test(path));
  return match ? { ...getScreen(match.key), key: match.key } : null;
}
