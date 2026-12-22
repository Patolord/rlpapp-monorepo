import {
  SCREENS,
  getScreen,
  type Screen,
  type ScreenKey,
} from "@rlpapp/shared/auth/screens";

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
