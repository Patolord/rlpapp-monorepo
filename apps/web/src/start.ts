import { clerkMiddleware } from "@clerk/tanstack-react-start/server";
import { createMiddleware, createStart } from "@tanstack/react-start";

import { isMissingStaticFile } from "@/lib/missing-file";

const missingFileMiddleware = createMiddleware().server(({ request, next }) => {
  if (import.meta.env.PROD && isMissingStaticFile(new URL(request.url).pathname)) {
    return new Response("Não encontrado", {
      status: 404,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  }
  return next();
});

export const startInstance = createStart(() => {
  return {
    requestMiddleware: [
      missingFileMiddleware,
      clerkMiddleware({
        signInUrl: "/",
        signUpUrl: "/",
        signInFallbackRedirectUrl: "/app",
        signUpFallbackRedirectUrl: "/app",
      }),
    ],
  };
});
