import { api } from "@rlpapp/backend/convex/_generated/api";
import { ClerkProvider, useAuth } from "@clerk/tanstack-react-start";
import { auth } from "@clerk/tanstack-react-start/server";
import { env } from "@rlpapp/env/web";
import {
  Asset,
  HeadContent,
  Scripts,
  createRootRouteWithContext,
  useMatches,
  useRouteContext,
  useTags,
} from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { type ConvexReactClient, useConvexAuth, useMutation } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import { lazy, useEffect, useRef } from "react";

// Devtools só em desenvolvimento — excluído do bundle de produção
const TanStackRouterDevtools = import.meta.env.PROD
  ? () => null
  : lazy(() =>
      import("@tanstack/react-router-devtools").then((mod) => ({
        default: mod.TanStackRouterDevtools,
      }))
    );

import { FieldCacheSessionGuard } from "@/components/field-cache-session-guard";
import { OfflineSync } from "@/components/offline-sync";
import { PwaRegister } from "@/components/pwa-register";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { type AuthSnapshot, type LoadedClerk, resolveClientAuth } from "@/lib/auth-snapshot";
import { isStaticDocument } from "@/lib/static-document";
import appCss from "../index.css?url";
import publicPagesCss from "../public-pages.css?url";

const fetchClerkAuth = createServerFn({ method: "GET" }).handler(
  async (): Promise<AuthSnapshot> => {
    try {
      const { userId } = await auth();
      return { userId, unavailable: false };
    } catch (error) {
      console.error("[fetchClerkAuth] Error:", error);
      return { userId: null, unavailable: true };
    }
  }
);

export interface RouterAppContext {
  convexClient: ConvexReactClient;
}

export const Route = createRootRouteWithContext<RouterAppContext>()({
  head: ({ matches }) => ({
    meta: [
      {
        charSet: "utf-8",
      },
      {
        name: "viewport",
        content: "width=device-width, initial-scale=1, viewport-fit=cover",
      },
      {
        title: "RLP Engenharia",
      },
      {
        name: "description",
        content:
          "Registro de instalação e manutenção de equipamentos em campo",
      },
      // O app não deve aparecer em buscadores. As páginas públicas que
      // precisam ser encontradas (suporte, política de privacidade, exclusão
      // de conta) declaram o próprio `robots`, que prevalece sobre este; a
      // lista delas se repete no header `X-Robots-Tag` do `vercel.json`. No
      // staging o mesmo arquivo manda `noindex` em todas, pelo host.
      {
        name: "robots",
        content: "noindex, nofollow",
      },
      {
        name: "theme-color",
        content: "#0f172a",
      },
      {
        name: "apple-mobile-web-app-capable",
        content: "yes",
      },
      {
        name: "apple-mobile-web-app-status-bar-style",
        content: "default",
      },
      {
        name: "apple-mobile-web-app-title",
        content: "RLP",
      },
    ],
    links: [
      {
        rel: "stylesheet",
        href: isStaticDocument(matches) ? publicPagesCss : appCss,
      },
      {
        rel: "icon",
        href: "/favicon.ico",
        sizes: "any",
      },
      {
        rel: "icon",
        type: "image/png",
        href: "/favicon.png",
        sizes: "32x32",
      },
      {
        rel: "apple-touch-icon",
        href: "/pwa-192.png",
      },
      {
        rel: "manifest",
        href: "/manifest.webmanifest",
      },
      {
        rel: "preconnect",
        href: "https://fonts.googleapis.com",
      },
      {
        rel: "preconnect",
        href: "https://fonts.gstatic.com",
        crossOrigin: "anonymous",
      },
    ],
  }),

  shellComponent: RootDocument,
  beforeLoad: async () => {
    const { userId } =
      typeof window === "undefined"
        ? await fetchClerkAuth()
        : await resolveClientAuth(window.Clerk as LoadedClerk | undefined, fetchClerkAuth);
    return { userId };
  },
});

function EnsureUser() {
  const { isAuthenticated } = useConvexAuth();
  const ensureUser = useMutation(api.users.ensureUser);
  const called = useRef(false);

  useEffect(() => {
    if (isAuthenticated && !called.current) {
      called.current = true;
      const fromQr =
        sessionStorage.getItem("qr_login_token") !== null ||
        window.location.pathname.startsWith("/q/");
      sessionStorage.removeItem("qr_login_token");
      ensureUser(fromQr ? { origin: "qr" } : {}).catch(console.error);
    }
  }, [isAuthenticated, ensureUser]);

  return null;
}

/** <head> sem os modulepreload dos scripts que esta página não carrega. */
function StaticHead() {
  return useTags()
    .filter((tag) => tag.tag !== "link" || tag.attrs?.rel !== "modulepreload")
    .map((tag) => <Asset {...tag} key={JSON.stringify(tag)} />);
}

function RootDocument({ children }: { children: React.ReactNode }) {
  const context = useRouteContext({ from: Route.id });
  const isStatic = useMatches({ select: isStaticDocument });

  if (isStatic) {
    return (
      <html lang="pt-BR">
        <head>
          <StaticHead />
        </head>
        <body>{children}</body>
      </html>
    );
  }

  return (
    <html lang="pt-BR">
      <head>
        <HeadContent />
      </head>
      <body>
        <ClerkProvider
          publishableKey={env.VITE_CLERK_PUBLISHABLE_KEY}
          signInUrl="/"
          signUpUrl="/"
          afterSignOutUrl="/"
          signInFallbackRedirectUrl="/app"
          signUpFallbackRedirectUrl="/app"
        >
          <ConvexProviderWithClerk client={context.convexClient} useAuth={useAuth}>
            <EnsureUser />
            <FieldCacheSessionGuard />
            <PwaRegister />
            <OfflineSync />
            <TooltipProvider>
              {children}
            </TooltipProvider>
            <Toaster richColors />
          </ConvexProviderWithClerk>
        </ClerkProvider>
        <TanStackRouterDevtools position="bottom-left" />
        <Scripts />
      </body>
    </html>
  );
}
