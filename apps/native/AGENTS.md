# apps/native

App mobile da RLP Engenharia (Expo 55, expo-router). O plano do redesign, as decisões e a
especificação tela a tela ficam no projeto "RLP" do claude.ai
(`claude/rlpapp-native-redesign.md`, `-navegacao.md`, `-notificacoes.md`, `-spec-telas.md`).

## Estrutura

- `app/(tabs)`: barra de abas do escritório, montada por perfil (`lib/profile.ts`:
  `resolveProfile`; `lib/profile-tabs.ts`: `PROFILE_TABS`). A permissão tira as abas que a
  pessoa não abre e leva as áreas liberadas fora do perfil para Mais › Outros acessos
  (`lib/screen-access.ts`, sobre o mapa de telas de `@rlpapp/shared/auth/screens`). Áreas com abas internas (Estoque, Compras, RH) usam
  `components/navigation/area-tabs.tsx`; Engenharia é uma pilha com menu.
- `app/campo`: app do técnico (`qr_operator`), com uma área para cada trabalho
  (`lib/field-area.ts`), cada uma com tela inicial e abas próprias. **Manutenção**: Hoje (próximo
  cliente e rotina do dia) · Agenda · Escanear · Ponto · Mais. **Obra**: Obra (a obra em que a
  pessoa está, a equipe e os serviços) · Serviços · Escanear · Ponto · Mais. Quem tem
  `ordens.campo` entra em Manutenção e troca em Mais; os demais só têm Obra. A área escolhida e a
  última obra ficam no aparelho. Pendentes não tem aba: a tela inicial avisa e Mais leva até lá.
  As telas de dentro da obra ficam em `(obras,servicos)`, compartilhadas pelas duas abas (cada uma
  com a sua pilha).
- `app/os`: ordens de serviço em tela cheia (detalhe, conversa, visita, equipamento do PMOC),
  usadas pelo técnico e por quem é do escritório e também atende (Mais › Ordens de serviço).
  Componentes em `components/ordens-servico`.
- `app/obra/[projectId]`: obra no escritório, com a faixa de abas por permissão no `_layout`.
- Tela nova entra no mapa (`packages/shared/src/auth/screens.ts`); `lib/screen-routes.test.ts`
  falha sem isso. Testes (vitest) só para lógica pura, em `lib/*.test.ts`.
- Telas empilhadas na raiz (`app/_layout.tsx`): notificações, aprovações, takeoff, lote,
  funcionário, ponto da equipe, equipamento, minhas marcações, portal do cliente.

## Visual

- Tudo sai de `lib/theme.ts` e dos componentes de `components/ui` (design system da Paloma
  adaptado ao celular). Não use `className`, `@rlpapp/ui/native` nem `Alert.alert`.
- Feedback (A2 §7): toast para ação concluída, `Banner` para situação da tela, erro no campo,
  `ConfirmDialog` para o que não tem volta, `Sheet` para formulário curto.
- Status de equipamento: `lib/equipment-status.ts` (Instalando · Operacional · Atenção · Erro);
  o cliente vê `lib/client-status.ts`.

## Avisos

- O backend grava os avisos em `notifications` e o app abre cada um pela chave `target`
  (`lib/notifications.ts` → `hrefForNotification`, por perfil). Destino novo: some a chave lá
  e em `packages/backend/convex/model/notifications/notify.ts`.
- Lembretes do ponto (`target: "ponto"`, categoria `ponto`) abrem a aba Ponto; a chave da
  categoria aparece em Mais › Notificações para quem tem `ponto.registrar`
  (`pushCategoriesFor`). Os horários ficam em Configurar ponto.
- Ordens de serviço (`target: "ordem_servico"`) abrem `/os/<id>` em qualquer perfil; a categoria
  `ordens_servico` aparece para quem tem `ordens.campo` ou `ordens.read`.
- O app registra o token Expo depois do login (`components/push-registration.tsx`) e o
  desliga no Sair. Push precisa de build nativo novo (EAS); atualização OTA não entrega
  `expo-notifications` / `expo-device`. APNs está no EAS (chave `YL63MH497Z`). Android
  ainda precisa do `google-services.json` (FCM) em `app.json` → `android.googleServicesFile`
  e da chave de serviço FCM V1 no EAS; sem isso o aviso fica só no sino no Android.

## Localização em serviço

O app compartilha a **última posição** de quem bate ponto só enquanto a pessoa está em serviço
(da entrada à saída, fora o almoço), para o mapa da equipe. As regras (LGPD e CLT) e o texto do
aviso moram em `@rlpapp/shared/rh/liveLocation`; o servidor (`timeClockLocation`) tem a palavra
final e apaga a posição no almoço, na saída e no prazo.

- `lib/location-sharing.ts`: a tarefa em segundo plano (`TaskManager.defineTask`, no escopo do
  módulo, importado pelo `app/_layout.tsx` via `components/location-sharing-sync.tsx`), o token
  e o prazo no `expo-secure-store` e o estado que a tela lê. A tarefa envia só a posição mais
  nova de cada leva para `POST /time-clock/location`, descarta o que não sobe (sem fila, sem
  trajeto) e encerra sozinha no prazo ou no 410.
- `lib/use-location-sharing.ts`: liga só com o recurso ligado pelo RH, a ciência do aviso e o
  dia lido no aparelho em serviço (`sharesLocationWhen`, com a fila offline); desliga na hora, sem
  rede, no almoço, na saída, no prazo, no Sair, com o recurso desligado ou a permissão retirada.
- Tela: `components/ponto/location-sharing-card.tsx` (estado e "Ver aviso") e
  `location-notice-sheet.tsx` ("Li e estou ciente"). O RH liga por pessoa em Ponto da equipe ›
  Pessoas.
- **A permissão "sempre" (segundo plano) não é pedida, de propósito.** A leitura começa com o app
  na tela e segue com a permissão "durante o uso": no Android num serviço em primeiro plano com
  aviso fixo, no iPhone com o indicador de localização. No `app.json`,
  `isAndroidBackgroundLocationEnabled` fica `false` e `ACCESS_BACKGROUND_LOCATION` está em
  `blockedPermissions`. Não chame `requestBackgroundPermissionsAsync`. No Android, sem a
  permissão de notificações o app não compartilha (o aviso fixo é o que a pessoa vê).
- A marcação de ponto não depende de nada disso: a tela de ponto só ganha o cartão, cercado por
  `LocationSharingBoundary`. Não ponha chamada de localização em serviço no caminho da marcação.
- Precisa de build nativo novo (EAS): entrou o `expo-task-manager`, o serviço em primeiro plano
  do Android e o modo `location` do iOS. Por isso a versão subiu para 1.2.0 (`runtimeVersion` é
  `appVersion`): atualização OTA não chega aos binários 1.1.0, e o dev client precisa ser gerado
  de novo.

## Sem sinal

- Fila de registros de campo: `lib/offline-queue.ts`; fila de ponto: `lib/punch-queue.ts`;
  fila do cadastro em campo (Estoque › Cadastro): `lib/capture-queue.ts`, com a cópia do
  catálogo em `lib/capture-catalog.ts` para conferir duplicatas sem sinal;
  envio: `components/offline-sync.tsx`.
- Visita de OS: `lib/service-visits.ts` guarda a visita do check-in ao envio (uma chave por visita,
  salva a cada resposta) e `lib/service-visit-sync.ts` envia o check-in e, depois do check-out, a
  visita com as fotos. Falta de GPS nunca impede o check-in (`lib/visit-point.ts`). Regras do que
  falta preencher: `lib/service-visit-form.ts`.
- `useProfile` usa a última cópia do usuário quando não há sinal, para o app abrir no subsolo.
- Leitura com cópia no aparelho: `lib/use-cached-query.ts` (devolve também a hora da cópia).
- Hora do servidor: `lib/server-clock.ts` (diferença servidor ↔ aparelho, relógio monotônico e
  a referência que a marcação da fila leva para o servidor conferir o relógio do aparelho) e
  `lib/use-server-clock.ts` (relógio da tela de marcação). Não use `Date.now()` para mostrar a
  hora do ponto; o `capturedAt` da marcação continua sendo o relógio do aparelho.

## Publicação nas lojas

- O perfil `production` do `eas.json` gera o build (`autoIncrement`) e o `submit.production`
  define o destino: Android na faixa de produção da Play Store já liberado (`completed`), iOS no
  App Store Connect / TestFlight.
- `pnpm -F native build:prod` (ou `build:android:prod` / `build:ios:prod`) roda `eas build
  --auto-submit`: o envio às lojas sai sozinho ao fim do build.
- `pnpm -F native release:prod` dispara o workflow `.eas/workflows/production-release.yml`
  (só manual; pergunta a plataforma), que encadeia build e submit na EAS.

## Verificação

```bash
pnpm -F native lint
pnpm -F native check-types
```
