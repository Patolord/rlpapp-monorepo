/// <reference types="vitest/config" />
import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { nitro } from "nitro/vite";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";
import tsconfigPaths from "vite-tsconfig-paths";
import { fileURLToPath } from 'node:url';
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin';
import { playwright } from '@vitest/browser-playwright';
const dirname = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url));

// Divisão do JS do navegador em poucos arquivos: cada pedido custa ~2 KB só de cabeçalhos, e o que
// vem de node_modules fica separado do nosso código para um deploy não obrigar a baixá-lo de novo.
const isLib = (id: string) => /[\\/]node_modules[\\/]/.test(id);
// Estes importam o roteador do app (módulos virtuais); agrupá-los arrastaria o app para o vendor.
const isStartRuntime = (id: string) => /@tanstack[\\/](?:react-)?start/.test(id);
const isVendor = (id: string) => isLib(id) && !isStartRuntime(id);
const isIcon = (id: string) => /lucide-react[\\/]dist[\\/]esm[\\/]icons[\\/]/.test(id);
const isApp = (id: string) => !isLib(id) && !id.includes("\0") && !/routes[\\/]|routeTree\.gen|[\\/]src[\\/](?:router|start)\.tsx?/.test(id);
const isPublicForm = (id: string) =>
  /packages[\\/]ui[\\/]src|shared[\\/]src[\\/]usernames|components[\\/]ui[\\/](?:input|label|card)\.tsx|@base-ui[\\/]react[\\/]esm[\\/](?:input|field)[\\/]|icons[\\/]triangle-alert/.test(id);
const isFieldShell = (id: string) =>
  /shared[\\/]src[\\/](?:auth|whatsapp[\\/]labels)|components[\\/](?:campo[\\/]field-page-shell|ui[\\/]badge)|src[\\/]lib[\\/](?:areas|screen-at-path|engenharia[\\/]obra-paths)\.ts/.test(id);
// Entre quantas telas um módulo precisa ser dividido para ir ao arquivo comum a todas.
const COMMON_SHARE_COUNT = 12;
const clientChunkGroups = [
  // O que toda página carrega (`$initial`: estático a partir da entrada).
  { name: "react", test: /node_modules[\\/](?:react|react-dom|scheduler)[\\/]/, tags: ["$initial" as const], priority: 70 },
  { name: "vendor", test: (id: string) => isVendor(id) && !isIcon(id), tags: ["$initial" as const], priority: 60 },
  { name: "base", test: isApp, tags: ["$initial" as const], priority: 50 },
  // O pouco que login e convite usam, para eles não baixarem o `ui` inteiro.
  { name: "form", test: isPublicForm, minShareCount: 2, priority: 45 },
  // O mesmo para as telas de campo, usadas no celular da obra.
  { name: "field", test: isFieldShell, minShareCount: 2, priority: 44 },
  { name: "icons", test: isIcon, minShareCount: 2, priority: 40 },
  // O que a maioria das telas usa.
  { name: "ui-vendor", test: isVendor, minShareCount: COMMON_SHARE_COUNT, priority: 30 },
  { name: "ui", test: isApp, minShareCount: COMMON_SHARE_COUNT, priority: 20 },
  // O resto é agrupado pelo conjunto exato de telas que usa: ninguém baixa biblioteca de outra tela.
  { name: "lib", test: isVendor, minShareCount: 2, entriesAware: true, priority: 10 },
  { name: "shared", test: isApp, minShareCount: 2, entriesAware: true, priority: 5 }
];

// More info at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon
export default defineConfig({
  // Secrets come from Doppler (`doppler run`); do not load .env files.
  envDir: false,
  plugins: [tsconfigPaths(), tailwindcss(), tanstackStart(), nitro({
    preset: "vercel"
  }), viteReact(), VitePWA({
    registerType: "autoUpdate",
    // App SSR: o registro do SW é feito manualmente no cliente.
    injectRegister: false,
    // Nada de baixar o app de antemão: cada arquivo entra na cache quando é usado.
    includeManifestIcons: false,
    manifest: {
      name: "RLP Engenharia",
      short_name: "RLP",
      description: "Registro de instalação e manutenção de equipamentos em campo",
      lang: "pt-BR",
      start_url: "/qr-operador",
      display: "standalone",
      background_color: "#ffffff",
      theme_color: "#0f172a",
      icons: [{
        src: "/pwa-192.png",
        sizes: "192x192",
        type: "image/png"
      }, {
        src: "/pwa-512.png",
        sizes: "512x512",
        type: "image/png",
        purpose: "any maskable"
      }]
    },
    workbox: {
      importScripts: ["ponto-cache-cleanup.js"],
      globPatterns: [],
      // SSR: não existe index.html para fallback de navegação.
      navigateFallback: undefined,
      maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
      runtimeCaching: [{
        // Ponto, mapa e as telas iniciais que mostram a equipe (dados de
        // localização/fotos de pessoas) e qualquer pedido autenticado: só rede,
        // nunca em cache. Precisa vir antes das regras genéricas de páginas e
        // imagens.
        urlPattern: ({
          url,
          request
        }) => /^\/(?:rh\/ponto|mapa|app|engenharia\/equipes)(?:\/|$)|^\/engenharia\/?$/.test(url.pathname) || url.pathname.startsWith("/time-clock/photo/") || request.headers.has("authorization"),
        handler: "NetworkOnly"
      }, {
        // Páginas: rede primeiro, cache como fallback offline.
        urlPattern: ({
          request
        }) => request.mode === "navigate",
        handler: "NetworkFirst",
        options: {
          cacheName: "pages",
          networkTimeoutSeconds: 5,
          expiration: {
            maxEntries: 100,
            maxAgeSeconds: 60 * 60 * 24 * 30
          },
          cacheableResponse: {
            statuses: [0, 200]
          }
        }
      }, {
        // Nome com hash do conteúdo: o que está na cache nunca fica velho.
        urlPattern: ({
          url,
          sameOrigin
        }) => sameOrigin && url.pathname.startsWith("/assets/"),
        handler: "CacheFirst",
        options: {
          cacheName: "assets",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 60 * 60 * 24 * 30
          },
          cacheableResponse: {
            statuses: [200]
          }
        }
      }, {
        urlPattern: ({
          request
        }) => request.destination === "script" || request.destination === "style" || request.destination === "worker",
        handler: "StaleWhileRevalidate",
        options: {
          cacheName: "scripts",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 60 * 60 * 24 * 30
          }
        }
      }, {
        urlPattern: ({
          request
        }) => request.destination === "image" || request.destination === "font",
        handler: "CacheFirst",
        options: {
          cacheName: "media",
          expiration: {
            maxEntries: 200,
            maxAgeSeconds: 60 * 60 * 24 * 30
          },
          cacheableResponse: {
            statuses: [0, 200]
          }
        }
      }, {
        urlPattern: /^https:\/\/fonts\.(googleapis|gstatic)\.com\/.*/,
        handler: "CacheFirst",
        options: {
          cacheName: "google-fonts",
          expiration: {
            maxEntries: 30,
            maxAgeSeconds: 60 * 60 * 24 * 365
          },
          cacheableResponse: {
            statuses: [0, 200]
          }
        }
      }]
    }
  })],
  resolve: {
    alias: [{
      find: /^use-sync-external-store\/shim(\/index\.js)?$/,
      replacement: path.resolve(__dirname, "src/lib/use-sync-external-store-shim.ts")
    }]
  },
  server: {
    port: 3001
  },
  worker: {
    format: "es"
  },
  environments: {
    client: {
      build: {
        rolldownOptions: {
          output: {
            // Os grupos por conjunto de telas nascem com os nomes delas concatenados.
            chunkFileNames: (chunk) => `assets/${chunk.name.split("~")[0]}-[hash].js`,
            codeSplitting: { groups: clientChunkGroups }
          }
        }
      }
    }
  },
  optimizeDeps: {
    include: ["convex", "convex/react", "convex/react-clerk"]
  },
  ssr: {
    noExternal: ["convex"]
  },
  test: {
    projects: [{
      extends: true,
      plugins: [
      // The plugin will run tests for the stories defined in your Storybook config
      // See options at: https://storybook.js.org/docs/next/writing-tests/integrations/vitest-addon#storybooktest
      storybookTest({
        configDir: path.join(dirname, '.storybook')
      })],
      test: {
        name: 'storybook',
        browser: {
          enabled: true,
          headless: true,
          provider: playwright({}),
          instances: [{
            browser: 'chromium'
          }]
        }
      }
    }]
  }
});