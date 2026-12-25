# rlpapp

Sistema de gestão da RLP: engenharia (QR codes de equipamentos, registro de instalações e manutenções em campo) e RH.

Monorepo com [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack): React, TanStack Start, Convex, Expo e Turborepo.

## Stack

- **TypeScript** — type safety em todo o monorepo
- **TanStack Start** — app web com SSR e TanStack Router
- **Expo / React Native** — app mobile
- **Tauri 2 (Rust) + React** — app desktop de takeoff e orçamento a partir de PDF (Windows e macOS)
- **TailwindCSS + shadcn/ui** — UI
- **Convex** — backend reativo (banco de dados + funções serverless + crons)
- **Clerk** — autenticação (sync via webhook para a tabela `users` do Convex)
- **Turborepo + pnpm** — build e gerenciamento do monorepo

## Estrutura

```
rlpapp/
├── apps/
│   ├── web/           # App web (React + TanStack Start) — porta 3001
│   ├── native/        # App mobile (React Native + Expo)
│   └── takeoff/       # App desktop de takeoff (Tauri + React; ver apps/takeoff/README.md)
├── packages/
│   ├── backend/       # Backend Convex (schema, funções, crons, webhook Clerk)
│   ├── env/           # Validação de variáveis de ambiente (zod)
│   ├── shared/        # Código puro compartilhado; inclui o cálculo de dutos NBR 16401 (único, usado pelo takeoff)
│   └── config/        # tsconfig compartilhado e testes de estrutura do repositório
```

## Setup

### 1. Instalar dependências

```bash
pnpm install
```

### 2. Configurar o Convex

```bash
pnpm run dev:setup
```

Siga os prompts para criar/conectar um projeto Convex. Isso gera o `packages/backend/.env.local`.

### 3. Configurar secrets com Doppler

O CLI precisa estar instalado e autenticado (`brew install dopplerhq/cli/doppler` + `doppler login`).

```bash
pnpm secrets:setup
```

Isso associa o diretório ao projeto Doppler `rlpeng` / config `dev`. Os scripts `pnpm dev*` injetam os secrets via `doppler run` — não é necessário copiar `.env` localmente.

Para editar secrets: `doppler open` ou o [dashboard](https://dashboard.doppler.com).

### 4. Configurar o Clerk

Guia oficial: [Convex + Clerk](https://docs.convex.dev/auth/clerk)

1. Crie uma aplicação no [Clerk Dashboard](https://dashboard.clerk.com) e copie as chaves para os `.env`.
2. Crie um JWT Template chamado `convex` no Clerk.
3. No **Convex Dashboard** (Settings > Environment Variables), defina:
   - `CLERK_JWT_ISSUER_DOMAIN` — domínio do issuer do Clerk
   - `CLERK_WEBHOOK_SECRET` — secret do webhook (Clerk Dashboard > Webhooks, endpoint `https://<deployment>.convex.site/clerk-users-webhook`, eventos `user.created`, `user.updated`, `user.deleted`)
   - `CLERK_SECRET_KEY` — chave secreta do Clerk; usada por Configurações → Usuários para criar contas e enviar convites pela Backend API.
   - `MATERIAL_LOOKUP_TOKEN` — opcional; habilita `GET https://<deployment>.convex.site/materials/lookup?q=<texto>` (header `Authorization: Bearer <token>`) para agentes externos consultarem a descrição canônica de um material. Sem ele o endpoint responde 503. Gere com `npx convex env set MATERIAL_LOOKUP_TOKEN "$(openssl rand -hex 24)"`
   - **WhatsApp / Atendimentos** (Chatwoot da RLP Engenharia em `https://chatwoot.upcraftcrew.com`, conta `4`): `CHATWOOT_API_TOKEN` (obrigatório para a tela `/atendimentos`; sem ele a página avisa e não quebra), `CHATWOOT_BASE_URL` (padrão `https://chatwoot.upcraftcrew.com`), `CHATWOOT_ACCOUNT_ID` (padrão `4`) e `CHATWOOT_SEND_ENABLED`. Só com `CHATWOOT_SEND_ENABLED=true` o ambiente edita contatos do Chatwoot (permissão `atendimentos.contatos`), responde clientes e marca como lida a conversa aberta no rlpapp (o "não lidas" do Chatwoot zera para o dono do token); sem ela a tela só lê e o campo de resposta avisa que o envio está desligado. Defina `CHATWOOT_SEND_ENABLED=true` só no deployment Convex de produção. O token da conta 4 lê conversas reais: em dev, preview e staging deixe sem token (a tela mostra o aviso), use-o sem `CHATWOOT_SEND_ENABLED` para só ler, ou aponte `CHATWOOT_BASE_URL`/`CHATWOOT_ACCOUNT_ID` para uma conta de teste. Header da API: `api_access_token`. Use um único token de **administrador** do Chatwoot por ambiente. Cada resposta enviada fica na auditoria (`whatsappMessages`) com o usuário do rlpapp, já que no Chatwoot ela sai como o dono do token.
     - Cada pessoa vê uma linha só, a do cadastro: **Configurações → Usuários**, edite e escolha **WhatsApp → Linha de atendimento**. Vale também para Administração e Diretoria, e não depende de a pessoa ter usuário no Chatwoot. Sem linha, a tela avisa e não mostra conversa nenhuma; a pessoa ainda recebe atendimentos com protocolo.
     - **Linha particular** (mesma tela): ninguém mais pode receber aquela linha no cadastro. Só a própria pessoa desfaz (também em **Minha conta**), a não ser que o cadastro dela seja desativado. Não muda o acesso de quem entra direto no Chatwoot.
     - **Atendimentos com protocolo** (aba “Com protocolo”): toda conversa é direta até alguém clicar em “Abrir atendimento”, que gera `RLP-<ano>-<número>` com responsável e prazo. Um cron avisa no celular quando o prazo vence. O aviso ao cliente só sai nas 24 h seguintes à última mensagem dele. “Registrar por email” usa a transcrição do Chatwoot (precisa do SMTP configurado lá) e só aceita alguém da equipe como destinatário.
     - Fora das 24 h desde a última mensagem do cliente, o WhatsApp só aceita **modelo aprovado**. Crie o modelo no Gerenciador do WhatsApp (Meta), em cada linha que for usá-lo, com variáveis nomeadas (`{{cliente}}`, `{{data}}`), espere a aprovação e sincronize em Chatwoot → Configurações → Modelos. A conversa passa a oferecer “Enviar modelo”. Modelos com imagem, arquivo ou link variável só saem pelo Chatwoot.
   - App desktop **RLP Takeoff**: catálogo e propostas de material só pela **conta da empresa** (botão "Entrar" no topo do app → página `/takeoff/conectar` do app web → token de dispositivo listado e revogável em Minha conta › Agentes). O app chama como o próprio usuário as funções Convex tipadas `takeoffCatalog.current` (materiais ativos com preço vigente, `materialPrice` e `laborPrice` em reais por unidade, mais os kits e as demais configurações de App Takeoff) e `takeoffMaterials.proposeAsUser` (material novo, que nasce como rascunho para compras ativar, ou estimativa de preço, que entra na fila de revisão de preços). Requer `API_JWT_PRIVATE_KEY` (a mesma chave da API `/api/v1`). O antigo token compartilhado (`TAKEOFF_CATALOG_TOKEN`, rotas `GET /takeoff/catalog` e `POST /takeoff/materials`) foi removido; a variável pode ser apagada dos deployments. Ver `apps/takeoff/README.md` → "Conta da empresa (login)".

**Convites por email** (Configurações → Usuários → Convidar usuário): o administrador informa só o email e os acessos; o backend cria uma *invitation* no Clerk (`userAdmin.adminInviteUser`) e o cadastro já aparece na lista como "Convite pendente". O link do email leva à página `/convite` do app web, onde a pessoa escolhe nome, login, senha e telefone; o `user.created` do webhook (ou o `ensureUser` do primeiro login) vincula a conta ao cadastro pelo email. Para isso, no Clerk Dashboard:
- **User & Authentication**: `Username` e `Password` habilitados para cadastro (o login do app é usuário + senha), `Name` habilitado (a página de convite pede nome e sobrenome) e `Email address` como identificador (o convite já chega verificado).
- **Restrictions → Sign-up mode**: `Restricted` (só quem tem convite cria conta); invitations funcionam nesse modo.
- Se o instance limitar URLs de redirecionamento, libere `https://app.rlpeng.com.br/convite` (e as origens de preview que usar). O app envia a própria origem como `redirect_url`.
- Quem não tem email continua podendo ser cadastrado pelo modo "Login e senha" do mesmo modal.

### 4.1 Ponto

O ponto é marcado pelo app RLP (mobile): a própria pessoa, logada com o seu usuário, registra a
marcação com foto e/ou localização, inclusive sem internet (a fila offline envia depois). Não há
integração externa; a única configuração de servidor é o certificado de assinatura (abaixo,
"Assinatura eletrônica"), e sem ele tudo funciona, com os arquivos saindo sem assinatura.

- **Quem bate ponto**: usuários com a permissão `ponto.registrar` ("Bater ponto pelo app"). Nenhum
  acesso a concede, nem diretoria e administração: o RH libera por usuário em **RH > Ponto >
  Configurações** (ou a administração em Configurações → Usuários). Quem bate ponto é funcionário:
  o usuário precisa estar ligado a uma ficha (`employees.userId`, RH > Funcionários → detalhe →
  "Login e ponto") com CPF, e o CPF, a admissão e o cargo vão da ficha para o ponto
  (`model/hr/employeePonto.ts`); o ponto não tem cópia editável. Sem CPF o ponto não é liberado;
  quem já batia ponto sem CPF continua marcando, com zeros no AFD, e aparece num aviso em
  Configurações.
- **Login do funcionário** (`rh.funcionarios.login`, `convex/employees.ts`): todo funcionário ativo
  deve ter um login; um usuário pode não ter ficha. Pela ficha o RH liga um usuário que já existe
  (os de nome igual vêm sugeridos) ou cria a conta no Clerk só com login e senha, sem e-mail e sem
  acessos, com o ponto liberado se a ficha tem CPF (`employees.createLogin`; se a gravação falhar,
  a conta do Clerk é apagada). A lista de funcionários marca quem está "Sem login". Arquivar a
  ficha retira o ponto do login.
- **Vínculo** (`employees.employmentType`: CLT, Sócio / Pró-labore, PJ; vazio conta como CLT): só
  CLT entra na folha mensal (criação, cópia do mês anterior e inclusão manual,
  `entersPayroll` em `@rlpapp/shared/rh/employeeDocuments`), como a contabilidade separa a folha
  CLT do pró-labore. Sócio que só precisa entrar no app fica só com usuário (Configurações →
  Usuários), sem ficha; a lista de Funcionários filtra por vínculo.
- **Onde**: as obras cadastradas. Cada obra pode ter uma cerca do ponto (`projects.geofence`, centro e
  raio), definida em **RH > Ponto > Configurações**; a marcação dentro da cerca conta para a obra.
- **Painel** (`rh.ponto.read`): Agora (onde está cada pessoa), Dia, Mensal (homem-dia por obra e
  pessoa, com custo estimado), Horários e Configurações (`rh.ponto.write`: regras da marcação,
  cercas, quem bate ponto e o horário de cada um, e lembretes).
- **O que cada marcação é** (entrada, saída almoço, volta, saída, extra): não é gravado nem vem da
  ordem do dia. É a leitura do dia (`packages/upcraft-ponto/src/logic/pontoDay.ts`), a partir da jornada
  daquele dia da semana no horário da pessoa (abaixo), do que a pessoa respondeu no app e do
  tratamento do RH. Esquecer uma marcação não empurra as outras.
- **No app**: um botão só, que já diz o que vai registrar. Quando algo não bate (marcação
  esquecida, toque repetido, almoço fora de hora, volta depois da saída) o app pergunta antes, com
  os horários sugeridos; nenhuma marcação é bloqueada ou limitada (Portaria MTP 671/2021). Horário
  esquecido vira pedido para o RH (`clockPunchRequests`), nunca uma marcação, e sempre leva uma
  justificativa (sem ela, o horário enviado junto com uma marcação fica de fora e o comprovante
  avisa). A pessoa só informa dias até o prazo do RH (Configurações → Horário esquecido, de 3 a 7
  dias, padrão 5; `packages/upcraft-ponto/src/logic/missedRequests.ts`); depois disso, só o RH inclui.
  Lembretes locais avisam da volta do almoço e da saída (além dos lembretes por push, abaixo).
- **Esquecimentos no mês**: o painel Mensal conta, por pessoa, os horários esquecidos do mês
  (informados pela pessoa, recusados e incluídos pelo RH; pedido desfeito não conta) e destaca quem
  chega a 3. Cada pedido pendente mostra a justificativa e o "Nº esquecimento no mês".
- **Tratamento do RH** (Dia → pessoa): aprovar ou recusar horários informados, incluir horário,
  mudar o tipo ou desconsiderar uma marcação. Recusar, incluir, mudar o tipo ou desconsiderar exige
  motivo; aprovar aceita observação opcional (`clockPunchAdjustments` e auditoria). A marcação
  registrada (horário, NSR, hash) nunca muda.
- **REP-P** (Portaria MTP 671/2021, Anexo IX; programa registrado no INPI pela UpCraftCrew como
  desenvolvedora): cada marcação grava, no momento em que é feita, o CPF da pessoa, a hora da
  gravação e o hash SHA-256 do registro "7" do AFD, encadeado ao da marcação anterior
  (`packages/upcraft-ponto/src/component/model/timeClockArp.ts`, leiaute em `packages/upcraft-ponto/src/logic/afd.ts`). Esse é o hash do
  comprovante e do AFD (a cadeia interna de conferência continua ao lado). Os demais eventos do REP
  (`clockRepEvents`) usam a mesma sequência de NSR das marcações, iniciada em 1: registro "2" a
  cada mudança da identificação do empregador (Configurações → Arquivos fiscais), "5" quando
  alguém passa a bater ponto ou deixa de bater (I/E) ou muda de nome (A) ou de CPF (E + I) e "6"
  para os eventos sensíveis que o RH registra em Configurações → Eventos do REP (serviço
  indisponível "08", disponível "07", retorno de energia "02"). O relógio é o do servidor, que o
  REP-P só confere (abaixo) e nunca ajusta, então não há registro "4". O AFD do período sai com
  tudo isso em ordem de NSR e o trailer conta cada tipo.
- **Relógio e Hora Legal** (Anexo IX, itens 2 a 5; regras em `@upcraft/ponto/clockSync`):
  - *Servidor*: a Portaria pede relógio sincronizado com a Hora Legal Brasileira (HLB) do
    Observatório Nacional, com no máximo 30 s de diferença. O relógio do REP-P é o do servidor do
    Convex (sincronizado pela infraestrutura). O cron `ponto: conferir hora legal` lê a hora do
    ON de hora em hora e grava a diferença (`clockServerTimeChecks`, guardada 5 anos;
    `packages/upcraft-ponto/src/component/model/timeClockHoraLegal.ts`). Funções do Convex não falam NTP (UDP), então a leitura é
    por HTTP: o relógio da página "Hora Legal Brasileira" da Divisão Serviço da Hora do ON
    (`http://www.horalegalbrasil.mct.on.br/RelogioServidor.php`, segundos Unix; o ON não tem
    HTTPS nesse serviço) e, se ele falhar, o cabeçalho `Date` do HTTPS do NTP.br. Erro da
    leitura: meia ida e volta mais meio segundo. Acima de 30 s, ou com 3 conferências seguidas
    sem leitura, ou sem conferência há mais de 3 h, o painel do ponto mostra um aviso no topo de
    todas as abas; o histórico fica em Configurações → Relógio do REP-P. Nada disso muda ou
    bloqueia marcação. Como o sistema não ajusta o relógio (nem há quem o ajuste), não existe
    evento de ajuste para o registro "4": uma diferença acima do limite é problema de
    infraestrutura, tratado pelo suporte.
  - *App*: o relógio da tela de marcação é a hora do servidor, o relógio do celular corrigido pela
    diferença medida numa ida e volta (`timeClockPunch.serverTime`, ao abrir a tela, quando a
    internet volta e a cada 5 min). Sem conferência desde que o app abriu, a tela avisa e usa a
    última diferença salva no aparelho; sem nenhuma, mostra o relógio do celular e diz que não foi
    conferido.
  - *Marcação sem internet*: a hora continua a do celular (é o que o AFD grava, com o indicador
    off-line). O app guarda com ela o relógio monotônico (`performance.now()`), a execução do app
    e a última diferença para o servidor, e manda na hora do envio a hora do celular e o
    monotônico de novo. O servidor estima a hora real e os limites em que ela cabe
    (`clockPunches.clockCheck`, ao lado da marcação): relógio do celular mais de 30 s errado
    ("divergente") ou hora fora dos limites ("mexido") ganham o alerta "Relógio do aparelho
    divergente"; o RH vê a hora estimada no dia da pessoa e a contagem em Mensal → Integridade. O
    monotônico pode parar com o celular dormindo, por isso só vale como limite (o tempo real nunca
    é menor); um relógio que não para (`elapsedRealtime` do Android) exigiria módulo nativo e
    build novo, e não foi preciso. Versões antigas do app não mandam a referência: a marcação
    entra igual e aparece como "não conferida". Funciona por atualização OTA, sem build novo.
- **Comprovante** (art. 79): a resposta da marcação traz o "Comprovante de Registro de Ponto do
  Trabalhador" (NSR, empregador com CNPJ e CNO/CAEPF como estava na marcação, local, pessoa e CPF,
  data e hora com fuso, registro no INPI e o hash), mostrado no app logo depois de marcar; depois,
  cada marcação abre o seu em Minhas marcações e nas marcações de hoje
  (`timeClockPunch.myReceipt`). Os dados e o texto ficam em
  `packages/upcraft-ponto/src/logic/punchReceipt.ts`. O PDF (arts. 80 e 88, § 1º) sai dessas mesmas linhas,
  assinado em PAdES: no app, "Baixar PDF" no comprovante logo depois de marcar e em Minhas
  marcações (abre o "Compartilhar" do celular, sem build novo); no painel, o botão de download de
  cada marcação no dia da pessoa (`timeClockSigning.receiptPdf`: a pessoa só baixa os seus, o RH
  qualquer um). É gerado a cada pedido, não guardado: os dados gravados da marcação não mudam, e a
  assinatura sai com o certificado vigente.
- **Passagem para o REP-P**: as marcações antigas mantêm o NSR. Depois do deploy, ligue cada
  usuário que bate ponto à ficha dele (que leva o CPF ao ponto) e rode `npx convex run migrations:startRepRegistry` (uma vez, idempotente): grava o
  registro "2" e a inclusão ("5") de quem bate ponto, com os NSR seguintes, e agenda o cálculo do
  hash do registro "7" das marcações antigas, em ordem de NSR, com o CPF que o AFD já usava.
  Enquanto ele roda, o comprovante mostra o hash "em cálculo" e o AFD de um período com marcação
  pendente espera.
- **Horários** (RH > Ponto > Horários, `convex/timeClockSchedules.ts`, regras em
  `packages/upcraft-ponto/src/logic/workSchedules.ts`): horários semanais com nome ("Horário Comercial Obra"),
  ativos ou inativos. Cada dia da semana tem um período (Entrada 1 / Saída 1) ou dois (com
  Entrada 2 / Saída 2), com o total do dia e da semana, ou fica de folga; "Almoço livre" deixa o
  almoço variar até 1 h antes ou depois do previsto (só a duração conta). Na aba Funcionários o RH
  escolhe quem segue o horário (também dá para trocar em Configurações → Quem bate ponto); quem não
  está em nenhum segue o horário marcado como padrão da empresa. O horário do dia da semana é o
  que a leitura do dia usa, e também os horários sugeridos para uma marcação esquecida, os lembretes
  locais do app, o lembrete de entrada (não sai na folga) e o horário contratual do AEJ. Na folga
  trabalhada, a leitura usa a entrada e a saída do primeiro dia de trabalho da semana, sem almoço
  previsto. Toda mudança (os horários de um horário, o horário de uma pessoa, o padrão) vale de
  hoje em diante: a semana de cada horário tem histórico (`clockWorkScheduleVersions`) e quem segue
  qual também (`clockScheduleChanges`), então os dias anteriores continuam lidos pelo horário da
  época. Horário já usado não é apagado, fica inativo. Tolerâncias, DSR, horas extras e adicional
  noturno ainda não são calculados.
- **Jornada antiga**: antes dos horários havia uma jornada só (entrada, saída e almoço numa faixa,
  igual todos os dias), da empresa ou própria da pessoa. As linhas antigas de
  `clockScheduleChanges` (`schedule`) ficam e continuam lidas assim, e valem até o RH escolher um
  horário. Depois do deploy, `npx convex run migrations:migrateWorkSchedules` (uma vez,
  idempotente) converte a jornada que vale hoje em horários ("Horário da empresa", o padrão, e
  "Jornada própria N"), de hoje em diante, com os dias dos lembretes como dias de trabalho.
- **Espelho de ponto** (Portaria 671, art. 84; `@upcraft/ponto/timeSheet`, o `sheet.ts` do
  componente, `convex/timeClockSheet.ts`): por pessoa e mês, o empregador, o
  trabalhador (CPF, admissão, cargo), o horário contratual de cada dia, as marcações registradas
  com o NSR, as tratadas (incluídas com `*`, desconsideradas e tipo mudado pelo RH, com o motivo) e
  a jornada do dia (pares completos de entrada e saída, em horas de relógio, sem hora noturna
  reduzida) com os totais do mês; dia ímpar, sem marcação ou com horário aguardando o RH sai como
  pendente. As marcações e os motivos são os mesmos do AEJ (`fiscalDayItems` em
  `timeClockRepFiles.ts`). O RH abre em Mensal (botão "Espelho" na linha da pessoa) ou no dia da
  pessoa ("Espelho do mês"), imprime (A4 deitado) ou baixa o PDF; quem bate ponto vê só o próprio
  no app (Minhas marcações → Espelho do mês) e compartilha o PDF, sem build novo. Admissão e cargo
  vêm da ficha do funcionário ligada ao usuário (gravados no ponto em `clockPersonDetails` a cada
  edição da ficha). O PDF é gerado no servidor (`@upcraft/ponto/signing`,
  pdf-lib, action `timeClockSheet.sheetPdf`) e assinado em PAdES como o comprovante (o art. 84
  não exige).
- **Assinatura eletrônica** (Portaria 671, arts. 86 a 88; `convex/timeClockSigning.ts`,
  `@upcraft/ponto/signing`; componentes do Convex não rodam Node, então a assinatura é uma
  biblioteca que a action do app chama com as variáveis dele): o certificado ICP-Brasil A1 (e-CNPJ) da UpCraftCrew, a
  desenvolvedora do REP-P, assina no servidor o comprovante em PDF (PAdES, SubFilter
  `ETSI.CAdES.detached`), o AFD e o AEJ (CAdES destacado: o `.p7s` com o nome do arquivo mais
  ".p7s", baixado junto, sobre os bytes exatos do arquivo) e o espelho. Por isso o AFD e o AEJ são
  montados no servidor (`timeClockSigning.afdFile`/`aejFile`) e não mais no navegador. O
  CMS leva SHA-256, o certificado e a cadeia que vierem no `.pfx`, e os atributos content-type,
  message-digest, signing-certificate-v2 e (só no CAdES) signing-time. Sem o certificado, vencido
  ou com a senha errada, os arquivos saem do mesmo jeito, sem assinatura e com o aviso "Arquivo sem
  assinatura: ...". RH → Ponto → Configurações → Certificado de assinatura mostra titular, CNPJ,
  emissor e validade (aviso 30 dias antes de vencer), lidos no servidor; a chave e a senha nunca
  saem do backend nem vão para log. Variáveis (no Convex, não no web):

  | Variável | Valor |
  | --- | --- |
  | `PONTO_SIGNING_PFX_BASE64` | o arquivo `.pfx`/`.p12` do e-CNPJ A1 em base64, numa linha |
  | `PONTO_SIGNING_PFX_BASE64_2`, `_3` | opcionais: a continuação do base64 quando passa de 8 KiB (limite de uma variável do Convex; um `.pfx` com a cadeia ICP-Brasil inteira pode passar). O servidor junta `PFX_BASE64` + `_2` + `_3` |
  | `PONTO_SIGNING_PFX_PASSWORD` | a senha do `.pfx` |

  Guarde as três no Doppler (`rlpeng`, `dev` para desenvolvimento; a fonte da verdade) e copie
  para cada deployment do Convex, que não lê o Doppler: o de desenvolvimento, o de staging e o de
  produção (`--prod`), e as variáveis padrão de preview no Convex Dashboard se os previews
  precisarem assinar. Sem um certificado real, deixe-as vazias em dev. Para gerar e gravar (Git
  Bash; no PowerShell 5.1 passe o valor como argumento, nunca por pipe, que acrescenta BOM):

  ```bash
  base64 -w0 certificado.pfx > pfx.b64                  # macOS: base64 -i certificado.pfx | tr -d '\n'
  wc -c pfx.b64                                         # acima de 8192: divida (split -b 8000 pfx.b64 parte_)
  doppler secrets set PONTO_SIGNING_PFX_BASE64="$(cat pfx.b64)" PONTO_SIGNING_PFX_PASSWORD='senha'
  cd packages/backend
  doppler run -- sh -c 'npx convex env set PONTO_SIGNING_PFX_BASE64 "$PONTO_SIGNING_PFX_BASE64" &&
    npx convex env set PONTO_SIGNING_PFX_PASSWORD "$PONTO_SIGNING_PFX_PASSWORD"'
  # produção: as mesmas linhas com --prod (doppler run --config prd, se houver)
  rm pfx.b64
  ```

  Ao renovar o certificado, troque as variáveis: os PDFs e arquivos gerados dali em diante saem
  com o novo (nada é guardado assinado). O ICP-Brasil não entra em teste: nos testes o certificado
  é gerado na hora (`packages/upcraft-ponto/tests/signing/fixtures.ts`). A política de assinatura
  ICP-Brasil (AD-RB, atributo signature-policy-identifier) e o carimbo do tempo não são incluídos;
  a Portaria pede só os padrões CAdES e PAdES com certificado ICP-Brasil.
- **Lembretes** (push no app, avisos N18/N19): em Configurações o RH define um horário para avisar
  quem bate ponto e ainda não marcou a entrada (menos quem está de folga pelo horário), outro para
  quem deixou o dia sem saída, e os dias da semana (padrão: segunda a sexta; feriados não
  contam). O cron `ponto: lembretes` roda a cada 5 min e dispara cada um uma vez por dia
  (o componente diz quem está na hora, `convex/model/hr/timeClockReminders.ts` avisa); ao marcar o ponto, o lembrete não lido sai do sino.
  Cada pessoa desliga em Mais › Notificações › Ponto.
- **Localização em serviço** (opcional, por pessoa): em Configurações o RH liga o recurso para quem
  trabalha em campo (permissão pessoal `ponto.localizacao`). Depois que a pessoa lê o aviso no app e
  dá ciência (`clockLocationNotices`), o app compartilha a **última posição** dela enquanto está em
  serviço, e quem tem `rh.ponto.localizacao` ("Ver localização da equipe em serviço") a vê nos mapas.
  As regras, aplicadas no servidor (`convex/model/hr/timeClockLocation.ts`):
  - só em serviço: abre depois de uma entrada ou volta do almoço, e a posição é apagada na saída, no
    almoço, numa ausência no meio do dia ou quando o RH desliga;
  - prazo: sem nova marcação, some sozinha 6 horas depois da última, e nunca passa da meia-noite;
  - uma linha por pessoa (`clockLiveLocations`), sobrescrita a cada envio (5 min ou 150 m): não há
    histórico de trajeto, e a posição não entra no AFD nem no AEJ;
  - o ponto não depende dela: sem permissão do aparelho ou sem sinal, a marcação segue igual.

  O app não pede a permissão "sempre" do sistema: usa um serviço em primeiro plano iniciado pela
  marcação, com aviso fixo no Android e o indicador de localização no iPhone. Os envios em segundo
  plano chegam em `POST /time-clock/location` com um token do próprio compartilhamento (o servidor
  guarda o hash); o app manda a hora da leitura e a do envio, e o servidor conta a idade da posição
  pela diferença, sem depender do relógio do aparelho. Precisa de build novo do app (EAS, versão
  1.2.0).

Privacidade: as fotos das marcações ficam no storage do Convex e nunca são expostas por URL. O painel
abre cada foto sob demanda pelo endpoint autenticado `/time-clock/photo/<punchId>` (exige
`rh.ponto.read` a cada pedido, resposta `no-store`), e o service worker do PWA trata `/rh/ponto`, `/mapa`
e as fotos como somente rede (nada fica em cache offline).

Antes de ligar a localização em serviço, a empresa precisa fazer a parte dela (o sistema não faz):
avisar a equipe por escrito (política interna ou termo de ciência), registrar o teste de legítimo
interesse (LGPD, arts. 7º, IX, e 10) e, de preferência, um relatório de impacto, combinar o uso do
celular pessoal com quem não tem aparelho da empresa, e dar a permissão de ver o mapa só a quem
acompanha a equipe. A política de privacidade do app (`/politica-privacidade`) descreve o recurso.

#### Componente REP-P (`@upcraft/ponto`)

O ponto é um componente do Convex da UpCraftCrew (`packages/upcraft-ponto`, registrado no INPI
como programa próprio e licenciado à RLP), montado em `convex/convex.config.ts`. Ele guarda todas
as tabelas do ponto (marcações, NSR, eventos do REP, horários, tratamento, configurações,
conferências da Hora Legal) e monta o AFD, o AEJ, o comprovante e o espelho. Usuários,
permissões, avisos, obras, fotos e auditoria continuam no app: as funções públicas
`convex/timeClock*.ts` são as mesmas de antes (nomes e argumentos, que os apps já instalados
chamam), conferem a permissão e chamam o componente com quem pediu (`model/hr/ponto.ts`). O
pacote não importa nada de `@rlpapp/*` nem do `convex/` do app:

- `src/logic`: regras puras (dia, AFD/AEJ, comprovante, espelho, relógio), usadas também pelo web e
  pelo app;
- `src/component`: o componente (esquema, funções, `_generated` commitado);
- `src/client`: a classe `Ponto`, que repassa ao app a auditoria e os dias que mudaram;
- `src/signing`: CMS/PAdES e os PDFs, só em action Node do app;
- `src/test.ts`: `register(t)` para o convex-test.

Testes do pacote: `pnpm -F @upcraft/ponto test` (lógica, componente sozinho e assinatura); os do
app, com o componente registrado, em `packages/backend/tests/timeClock*.test.ts`.

#### Migração para o componente

Produção tem marcações nas tabelas antigas do app (`clock*` e `timeClockCounters` em
`schema/hr.ts`). Depois do deploy com o componente, o ponto fica em manutenção até a virada: o app
recusa gravar (o app de ponto trata como falta de conexão e guarda as marcações no aparelho, que
saem sozinhas depois), e o painel lê o componente, que só mostra tudo quando a cópia acaba
(minutos). Cada passo é idempotente e retoma de
onde parou; nada nas tabelas antigas muda (ficam só para leitura e saem num deploy futuro).

1. Deploy (merge no `master`). A partir daqui o ponto não grava.
2. `npx convex run --prod timeClockMigration:start`: o componente entra em importação, copia o
   cadastro das pessoas e agenda a cópia das tabelas, em lotes de 200, na ordem de
   `_creationTime` (`importNext` agenda o seguinte; o progresso fica no componente, na mesma
   transação de cada lote). Os registros vão com os mesmos valores (NSR, hashes, horários,
   `recordedAt`); o id antigo fica em `legacyId` (ids antigos que um aparelho ou uma tela
   tenham continuam valendo) e o `_creationTime` antigo em `createdAt`. Referências entre tabelas
   (horário, marcação tratada) são refeitas. Nenhum hash cobre id ou `_creationTime`, então as
   cadeias continuam conferindo. As fotos ficam no storage do app, com o mesmo id.
3. `npx convex run --prod timeClockMigration:status` até `component.next` virar `null` (parou no
   meio? rode `start` de novo, ele continua dali).
4. `npx convex run --prod timeClockMigration:verify`: copia de novo o cadastro das pessoas, confere
   a contagem de cada tabela (antiga × componente), o NSR (contador antigo × do componente) e as
   duas cadeias de hashes do NSR 1 ao último. Passando, marca a conferência; senão, devolve o que
   não bateu (`problems`). Um problema que já existia antes da cópia (o mesmo `verifyPunchChain`
   nas tabelas antigas) pode ser aceito com `timeClockMigration:markVerified`.
5. `npx convex run --prod timeClockMigration:goLive`: fixa o empregador da cadeia interna ("RLP
   ENGENHARIA", o das marcações antigas) e o componente passa a gravar. As marcações guardadas nos
   aparelhos entram com o NSR seguinte.
6. Se as tabelas antigas não tinham os dados do REP-P (horários e ARP): `migrations:migrateWorkSchedules`
   e `migrations:startRepRegistry`, como abaixo de "Passagem para o REP-P" e "Jornada antiga".

Para recomeçar do zero durante a importação, o componente tem `migration:clearBatch` e
`migration:resetImport` (Dashboard → Functions → componente `ponto`). Num deployment sem
tabelas antigas (dev, previews, staging), o ponto grava direto no componente, sem migração; se
ele já tinha usuários (ou depois do `staging:seed`, que não copia dados do componente, que são de
RH), rode `npx convex run timeClockMigration:refreshPeople` uma vez para o componente conhecer
quem bate ponto.

### 4.2 Mapa

**Mapa** (`/mapa`, permissão `obras.read`) mostra todas as obras ativas num mapa. O pin sai sozinho
do endereço digitado na obra: ninguém marca nada no mapa. A busca roda quando o endereço é criado ou
muda, quando alguém abre o Mapa e a cada 30 min (cron `mapa: buscar enderecos das obras`); se o
serviço falhar, ela é refeita sozinha em ~10 min. Endereço não encontrado se resolve corrigindo o
texto do endereço ("Corrigir endereço", no próprio mapa). O centro da cerca do ponto, quando existe,
vale mais que o endereço, e o pin corrigido à mão (`projects:setLocation`, `obras.write`, opção
secundária do mapa) vale mais que os dois.

A busca (`convex/model/engineering/addressGeocoder.ts` e `addressParsing.ts`) lê o texto livre
(rua, número, bairro, cidade, UF, CEP; descarta torre, andar, conjunto, sala), consulta o CEP na
BrasilAPI para descobrir a cidade e procura as coordenadas no Nominatim, o geocodificador público do
OpenStreetMap, tentando até 4 formas do endereço (uma busca a cada ~1,2 s, como o serviço pede).
Endereço sem cidade é procurado na Grande São Paulo (`HOME_VIEWBOX`). Quando só a rua é achada, o
pin fica nela e o mapa avisa "posição aproximada". Não há chave nem variável de ambiente; o
endereço e o CEP da obra são enviados a esses dois serviços. Ao melhorar a busca, aumente
`ADDRESS_GEOCODER_VERSION`: os "não encontrado" antigos voltam para a fila.

Quem tem `rh.ponto.read` vê também a equipe em serviço (na obra, em almoço ou em saída temporária),
cada pessoa no lugar da última marcação do dia. Quem tem `rh.ponto.localizacao` vê, no lugar da
marcação, a última posição de quem compartilha a localização em serviço (ver 4.1), com a idade da
posição.

### 5. Rodar em desenvolvimento

```bash
pnpm run dev
```

- Web: [http://localhost:3001](http://localhost:3001)
- Mobile: use o app Expo Go
- Backend: `npx convex dev` roda junto (nunca use `npx convex deploy` em desenvolvimento)

## Scripts

- `pnpm run dev` — todos os apps em modo dev
- `pnpm run dev:web` — apenas o web
- `pnpm run dev:native` — apenas o mobile (Expo)
- `pnpm run dev:takeoff` — app desktop de takeoff numa janela nativa (precisa de Rust; ver `apps/takeoff/README.md`)
- `pnpm run dev:server` — apenas o backend Convex
- `pnpm run dev:setup` — configura o projeto Convex
- `pnpm run build` — build de todos os apps
- `pnpm run lint` — ESLint em todos os pacotes
- `pnpm run check-types` — typecheck (`tsc --noEmit`) em todos os pacotes

## Orçamentos do app desktop no dashboard

O app desktop de takeoff (`apps/takeoff`) publica o orçamento de um projeto no dashboard pela mutation `takeoffs.publishFromDesktop` (permissão de engenharia, auditada):

- **Payload**: montado por `buildPublishBudget(project, { externalId, projectId })` em `apps/takeoff/src/lib/publishBudget.ts`, a partir das mesmas abas → seções → linhas da planilha orçamentária. O tipo do argumento fica em `@rlpapp/shared/takeoff/desktopBudget` (sem Convex); o backend confere em tempo de compilação que o validador descreve o mesmo formato.
- **Linhas**: uma por item × aba (disciplina / sistema) × seção (local ou grupo), com `externalLineId` estável, quantidade com perdas, preços unitários de material e mão de obra em centavos e `materialId` vindo do `catalogId` do item (ids que não existem no catálogo ficam sem vínculo e voltam em `unknownMaterialIds`). O cabeçalho (proposta, orçamentista, cliente, obra) e o resumo por aba (BDI, extras %, totais) vão em `budget`.
- **Republicar é idempotente**: o takeoff é achado por `source: "desktop"` + `externalId` (o id do projeto no desktop); linhas novas entram, as existentes são atualizadas e as que saíram são apagadas. Linhas em que a Compras já trabalhou — cotação registrada ou status `sent_to_supplier` / `quoted` / `selected` / `purchased` — nunca são apagadas nem alteradas: ficam marcadas (`externalRemovedAt`) e voltam em `kept`. Um material vinculado pela Compras é mantido quando o desktop não manda outro; já o preço estimado das demais linhas volta ao do desktop a cada publicação.
- **Dashboard**: na obra, **Orçamento** mostra o takeoff com o selo "Takeoff desktop", quem publicou e quando, as linhas agrupadas por aba e seção, subtotais, extras, TOTAL GERAL e preço com BDI por aba, e as ações de sempre por linha (usar preço de referência, cotação, criar SKU). **Compras → Takeoffs** e **Compras da obra** mostram a origem de cada takeoff.

O botão "Publicar no app" do desktop (login Clerk + cliente Convex) chama essa mutation; o desktop precisa guardar no projeto um id estável para usar como `externalId`.

## Configuração do app desktop no dashboard (App Takeoff)

A seção **App Takeoff** da sidebar (engenharia e compras) reúne o que é editado no dashboard e reflete no RLP Takeoff de todos os usuários, para ninguém mexer nela achando que é um cadastro de Compras ou de Engenharia. Ela tem três páginas, cada uma com uma barra única "Publicar alterações": **Dutos** (`/takeoff/dutos`: mão de obra por kg e os parâmetros de dutos de cada norma), **VRF** (`/takeoff/vrf`: mão de obra por evaporadora e as marcas) e **Gerais e presets** (`/takeoff/gerais`: preço por kg e peso do cobre e da chapa, com gráficos da variação do preço por kg, e os kits). Os preços por kg são registros datados na tabela `takeoffPriceHistory` (`takeoffSettings.savePriceRecord`, um por insumo e dia, e `removePriceRecord`): o preço publicado ao app é sempre o do registro mais recente, e os registros alimentam os gráficos (`takeoffSettings.priceHistory`); `takeoffSettings:backfillPriceHistory` reconstrói o histórico anterior a ela a partir do log de auditoria, uma vez por deployment. Todas seguem o mesmo modelo: o que está publicado é o padrão de todos; cada usuário do app pode sobrescrever no próprio computador (kits, pesos, marcas, chapas, preços por kg) ou no takeoff (mão de obra e parâmetros da norma), e o padrão atualizado substitui só o que ele não mexeu. O app não traz mais um catálogo de materiais embutido: sem o catálogo da empresa, ele só tem as entradas salvas pelo usuário e a tabela de pesos.

- **Tabela `takeoffKits`** (`packages/backend/convex/takeoffKits.ts`): os padrões da empresa, no mesmo formato de `Kit` em `@rlpapp/shared/takeoff/kits`. `key` é o id que o app usa; os kits de fábrica do app têm chaves fixas (`kit-9-000-inverter`), e "Carregar kits de fábrica" (`seedDefaults`) cadastra os que faltam sem tocar nos existentes. Remover desativa (a chave fica reservada).
- **Código do material**: cada componente pode levar o `sku` (MAT-000123) do material de compras; o app liga o item àquele material (preço, cotação, propostas) mesmo que o nome mude, e um componente sem código é um item próprio, buscado pelo nome. No formulário do kit, escolher um material da lista grava o código, e ao salvar os componentes ficam na ordem cobre, isolamento e cabo, por bitola crescente (`@rlpapp/shared/takeoff/kitCatalog`).
- **Publicação**: os kits ativos vão no campo `kits` de `takeoffCatalog.current`, ao lado dos materiais. O app os recebe a cada atualização do catálogo (ao abrir, ao entrar com a conta, em "Atualizar catálogo").
- **No app**: os kits da empresa são o padrão; cada usuário pode editar, remover ou criar kits no próprio computador, e essas alterações ficam como *override* local: o padrão atualizado substitui só o que o usuário não mexeu ("Restaurar padrão" volta à versão da empresa). Enquanto a empresa não publica nenhum kit, o app usa os de fábrica embutidos nele.
- **Tabela `takeoffSettings`** (`packages/backend/convex/takeoffSettings.ts`): um documento por tipo, `weights` (linhas da tabela de materiais por peso + kg/m² por bitola), `basePrices` (R$/kg por insumo), `vrfBrands` (regras das marcas), `labor` (R$/kg de chapa e R$ por evaporadora, `@rlpapp/shared/takeoff/labor`) e `ductNormas` (limites de bitola, espessuras e folgas por norma, `DuctNormaDefaults` em `@rlpapp/shared/engenharia/ducts`), nas formas de `@rlpapp/shared/takeoff/weights` e `vrfBrands`. `saveWeights`, `saveBasePrices`, `saveVrfBrands`, `saveLabor` e `saveDuctNormas` substituem o documento inteiro; `seedDefaults` carrega a tabela de fábrica de um tipo ainda não publicado (ou publicado vazio). Publicados no catálogo como `weights`, `basePrices`, `vrfBrands`, `labor` e `ductNormas` (null = nunca publicado: o app mantém a tabela do fornecedor ou da planilha embutida nele).
- **No app**, o mesmo modelo dos kits: tabela de pesos e marcas por chave (nome dobrado, id da marca), chapas e preços por kg chave a chave (`lib/overrides.ts`, campos `remote*`, `*Overrides` e `*Removed` do catálogo local); os diálogos marcam "modificado aqui" / "só aqui" e têm "Restaurar padrão".

## API HTTP para agentes (`/api/v1`)

Qualquer função pública do backend pode ser chamada por HTTP, direto no deployment Convex, com um token de agente (`rlp_…`, criado em **Minha conta → Agentes**):

```bash
API=https://<deployment>.convex.site/api/v1
curl "$API/functions?search=supplier" -H "Authorization: Bearer rlp_…"
curl "$API/query" -H "Authorization: Bearer rlp_…" -H "Content-Type: application/json" \
  -d '{"path":"suppliers:list","args":{}}'
curl "$API/mutation" -H "Authorization: Bearer rlp_…" -H "Content-Type: application/json" \
  -d '{"path":"customers:create","args":{"name":"Cliente"}}'
```

O gateway (`packages/backend/convex/gateway/v1.ts`) confere o token, valida caminho, tipo, acesso e argumentos pelo catálogo de funções e executa a chamada em nome do dono com um JWT ES256 curto assinado pelo próprio deployment. Tokens `read_only` só executam queries; `agentTokens:*` nunca é exposto. Não envolve o Vercel: a única configuração é a chave de assinatura no Convex:

```bash
cd packages/backend
node scripts/generate-api-signing-key.mjs
npx convex env set --prod API_JWT_PRIVATE_KEY '<jwk impresso>'
npx convex deploy
```

Contrato completo (endpoints, erros, descoberta de funções, receitas para automações) em [`docs/API.md`](docs/API.md). Para uma automação repetir uma carga sem duplicar, contratos, medições, propostas, fornecedores e documentos de obra aceitam uma referência externa (`externalSource` + `externalId`, única por tabela) e têm um `upsert` por ela: cria o registro ou, se a referência já existe, atualiza-o. Ordens de compra (`purchaseOrders:upsert`/`bulkUpsert`) usam número + obra como chave, porque o número da OC se repete entre obras; obras entram pelo número legado (`projects:upsertByLegacyNumber`). Em documentos de obra, `projectDocuments:upsert` cria ou devolve o documento existente sem alterá-lo (o PDF novo é descartado); nome, descrição e acesso mudam com `projectDocuments:update`.

## MCP (agentes de IA)

O app web expõe um servidor MCP **2026-07-28** em `/mcp` (Streamable HTTP, stateless, com fallback para clientes de 2025). Claude Code, Claude Desktop, Cursor ou qualquer cliente MCP se conectam a ele de duas formas:

1. **Token de agente (recomendado, sem configuração na Vercel).** Cada usuário interno cria os seus em **Minha conta → Agentes (MCP)** (`/conta/agentes`) e configura o cliente com `Authorization: Bearer rlp_…`. O token age em nome do dono, com os mesmos acessos e permissões, e pode ser `read_only` (só consultas) ou `full_access` (também grava). Revogar vale na hora.
2. **OAuth do Clerk** com o scope `rlp:engineering:read` (fluxo original; ver "Clerk: scope e clientes OAuth"). Conexões OAuth são sempre somente-leitura: só existe o escopo de leitura.

Tokens não gerenciam tokens: criar, renomear e revogar exigem uma sessão humana no app (um token vazado não consegue se perpetuar criando outro). A verificação no Convex tem timeout de 5 s; se o backend não responder, o `/mcp` devolve 503 em vez de 401.

Com token de agente, o Convex confere o token (`POST /agent-tokens/verify`) e devolve um JWT curto do dono, assinado com a mesma `API_JWT_PRIVATE_KEY` da API HTTP e com as claims `agent_token.id` / `agent_token.permission`; a rota chama as funções com ele. Com OAuth, a rota emite um JWT de delegação RS256 (`aud: convex`, `sub` = Clerk user ID). Nos dois casos as funções existentes continuam sendo a fonte de verdade do RBAC. `lib/agentTokens.ts` (backend) rejeita centralmente tokens revogados e tokens somente-leitura em mutations.

### Ferramentas

**Carregar só o que o agente usa.** São mais de 260 ferramentas, e a definição de cada uma ocupa contexto do modelo em toda conversa (a lista inteira passa de 230 mil caracteres). `?areas=` na URL limita às áreas escolhidas: `https://app.rlpeng.com.br/mcp?areas=obras,compras`. Áreas: `obras`, `manutencao`, `clientes`, `contratos`, `orcamentos`, `takeoff`, `compras`, `estoque`, `rh`, `painel`, `equipe`, `arquivos` e `atendimentos`. Isso é economia, não controle de acesso: o que o agente pode fazer depende só do dono do token e da permissão dele.

- **6 ferramentas de engenharia embutidas** (`list_projects`, `resolve_project`, `get_project_overview`, `get_project_hierarchy`, `get_equipment`, `get_project_report`), que removem tokens de QR e ids de storage da resposta.
- **Ferramentas curadas** geradas a partir do catálogo de funções (`apps/web/src/lib/mcp/manifest.ts`): obras, torres/andares/ambientes/sistemas, unidades, equipamentos planejados, checklists, clientes, empreiteiros, contratos, medições, documentos (`attach_project_document_pdf` cadastra o PDF por `contentBase64` ou `sourceUrl`, como no Takeoff Web), materiais (incluindo duplicatas e merge), fornecedores, preços, takeoffs de compras, **Takeoff Web** (`list_takeoff_workspaces`, `get_takeoff_workspace`, `create_takeoff_workspace`, `update_takeoff_workspace`, `archive_takeoff_workspace` / `restore_takeoff_workspace`, `attach_takeoff_workspace_pdf`, `submit_takeoff_quantities`, `get_takeoff_budget`, `export_takeoff_xlsx`: workspaces de plantas PDF em `/takeoff/app`, tabela `takeoffWorkspaces` — não confundir com `list_takeoffs` / `create_takeoff`, que são as listas de materiais de compras), estimativas rápidas do App Takeoff (`estimate_split_installation`, `estimate_bathroom_exhaust`: as mesmas calculadoras do app desktop, com preços do catálogo e BDI), estoque (movimentos, políticas de estoque, regras), requisições, funcionários, folha (linhas, fechamento, empréstimos), ponto, ordens de serviço e planos de PMOC, ordens de compra, quadro de orçamentos, arquivos do SharePoint e os próprios tokens. O schema de entrada de cada uma vem do validador real da função Convex (`exportArgs()`), servido por `mcpCatalog.list`; só aparecem as funções que o usuário pode chamar, e tokens `read_only` só veem queries (e as actions marcadas `readOnly` no manifesto).
- **Takeoff Web (workspaces).** O dono do token precisa de `takeoff.use` (acesso App Takeoff). Escritas exigem token `full_access` (OAuth do Clerk continua somente-leitura). `create_takeoff_workspace` aceita `name`, `client`, `site`, `proposalNumber`, `estimator`, `system`; gera `externalId` se omitido (`update_takeoff_workspace` não altera `externalId`). Para anexar plantas, `attach_takeoff_workspace_pdf` recebe `contentBase64` (até 3,5 MiB) **ou** `sourceUrl` https (até 32 MiB — em geral o `downloadUrl` de `read_sharepoint_file`). Não há ferramenta de `generateUploadUrl` / `registerPdf`: ids de storage e URLs de upload não entram no MCP. A resposta de `get_takeoff_workspace` também omite esses campos. A URL da planta na resposta vale até o arquivo ser apagado.
- **Levantamento por um agente de fora.** Com a planta anexada, `submit_takeoff_quantities` recebe a escala das páginas, os ambientes, as linhas com as marcações (pontos na página, nunca comprimentos nem preços) e as perguntas ao orçamentista; o app mede pela escala, usa o preço do catálogo e grava tudo como sugestão a revisar em `/takeoff/app`. Um envio com erro não grava nada e lista cada problema; repetir o envio não dobra quantidades. `get_takeoff_budget` devolve abas, ambientes, linhas, totais, o que falta decidir e as respostas às perguntas; `export_takeoff_xlsx` gera a Planilha Orçamentária e devolve um link que vale uma hora. Redes de dutos retangulares e sistemas VRF ainda se fazem no editor.
- **Arquivos do SharePoint** (`list_sharepoint_libraries`, `list_sharepoint_folder`, `read_sharepoint_file`, `save_sharepoint_file`, `create_sharepoint_folder`; backend em `packages/backend/convex/sharepoint.ts`): o app "RLP App - SharePoint (backend)" do Entra ID, com `Sites.Selected`, tem escrita no site Projetos e leitura no Publico; as pastas liberadas ficam em `convex/model/sharepoint/libraries.ts`, como caminhos a partir da raiz (`*` vale por qualquer nome, como o ano). Hoje: leitura e escrita em `z/Orçamentos/TRELLO` (orçamentos em andamento) e "Projetos Orçamento", no Projetos; leitura das propostas prontas em `*/Propostas/PRC`, no Publico. Exige as permissões `arquivos.read` / `arquivos.write` (diretoria e administração têm; os demais por ajuste individual) e as variáveis `MS_GRAPH_TENANT_ID`, `MS_GRAPH_CLIENT_ID` e `MS_GRAPH_CLIENT_SECRET` no deployment Convex (no Doppler `dev` já existem; produção usa um segredo próprio do app). Busca pelo Graph não funciona com `Sites.Selected`, então a listagem filtra por nome; não há apagar nem mover. Cada gravação entra na auditoria (`tableName: "sharepoint"`).
- **WhatsApp (Atendimentos).** O agente vê só a linha do dono do token: lê conversas, deixa rascunhos (`save_whatsapp_reply_draft`), abre, passa e encerra atendimentos, gera OS e lista propostas para retomar. Mensagem ao cliente e email só saem de uma pessoa logada no app: o backend recusa o envio com token de agente, também pela API `/api/v1`.
- `whoami`, `search_functions` (busca em todas as funções públicas) e, com `MCP_ALLOW_RAW_CALLS=1` no app web, `call_function` (qualquer função pública por nome, com validação de argumentos).
- Cada chamada feita com token de agente, e cada emissão do JWT em `/agent-tokens/verify`, fica registrada em `agentTokenCalls` e aparece em "Atividade recente" na página Agentes (30 dias de retenção).

O catálogo (`packages/backend/convex/mcp/catalog.generated.ts`) é gerado por `pnpm --filter @rlpapp/backend generate:catalog` — roda automaticamente antes de `convex dev` e o `check-types` do backend falha se estiver desatualizado. Para criar o primeiro token sem passar pelo app:

```bash
cd packages/backend
npx convex run agentTokens:createForUser '{"login":"voce@rlpeng.com.br","name":"CLI","permission":"full_access"}'
```

### Cliente

```bash
claude mcp add --transport http rlp https://app.rlpeng.com.br/mcp \
  --header "Authorization: Bearer rlp_…"
```

Grok pela API da xAI (`POST /v1/responses`), em `tools`:

```json
{
  "type": "mcp",
  "server_label": "rlp",
  "server_url": "https://app.rlpeng.com.br/mcp?areas=obras,compras",
  "authorization": "rlp_…"
}
```

No Grok Bot, peça na conversa para adicionar um servidor MCP personalizado com essa URL e o cabeçalho `Authorization: Bearer rlp_…`.

```json
{
  "mcpServers": {
    "rlp": {
      "url": "https://app.rlpeng.com.br/mcp",
      "headers": { "Authorization": "Bearer rlp_…" }
    }
  }
}
```

Em desenvolvimento a URL é `http://localhost:3001/mcp`. A página Agentes mostra estes trechos já preenchidos ao criar um token.

### 1. Gerar o par de chaves de delegação (só para o OAuth)

Tokens de agente não precisam destas etapas: basta a `API_JWT_PRIVATE_KEY` no Convex, a mesma da [API HTTP](#api-http-para-agentes-apiv1).

```bash
pnpm --dir apps/web exec node --input-type=module -e "
import { generateKeyPair, exportPKCS8, exportJWK } from 'jose';
const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
const pkcs8 = await exportPKCS8(privateKey);
const jwk = await exportJWK(publicKey);
jwk.kid = 'mcp-delegation';
jwk.use = 'sig';
jwk.alg = 'RS256';
const jwks = { keys: [jwk] };
const dataUri = 'data:application/json;base64,' + Buffer.from(JSON.stringify(jwks)).toString('base64');
console.log('MCP_JWT_PRIVATE_KEY (uma linha, para Vercel):');
console.log(JSON.stringify(pkcs8));
console.log('MCP_JWT_JWKS:');
console.log(dataUri);
"
```

### 2. Variáveis no Vercel (app web, só para o OAuth)

| Variável | Exemplo |
| --- | --- |
| `MCP_RESOURCE_URL` | opcional; `https://app.rlpeng.com.br/mcp`. Sem ela, a URL do host chamado |
| `MCP_JWT_ISSUER` | `https://app.rlpeng.com.br/mcp` (issuer distinto do Clerk) |
| `MCP_JWT_PRIVATE_KEY` | PKCS#8 PEM; no Vercel use `\n` escapado (saída do `JSON.stringify` acima) |
| `MCP_JWT_KEY_ID` | `mcp-delegation` (opcional) |
| `MCP_ALLOWED_HOSTS` | opcional; troca a lista padrão (produção, staging, `localhost:3001` e os hosts da Vercel do deployment) |
| `VITE_CONVEX_SITE_URL` | opcional; `https://<deployment>.convex.site`, onde fica `POST /agent-tokens/verify`. Derivada de `VITE_CONVEX_URL` quando ausente |
| `MCP_ALLOW_RAW_CALLS` | opcional; `1` expõe `call_function` |
| `VITE_CONVEX_URL` | URL do deployment Convex |
| `VITE_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` | já usadas pelo app |

A rota recusa `Host` fora da allow-list. Clientes MCP costumam omitir `Origin`; a ausência de `Origin` **não** é rejeitada.

### 3. Variáveis no Convex Dashboard (só para o OAuth)

| Variável | Valor |
| --- | --- |
| `MCP_JWT_ISSUER` | o mesmo `iss` da etapa 2 |
| `MCP_JWT_JWKS` | data URI gerada na etapa 1 |

O provider JWT customizado só é registrado quando as duas variáveis existem. `applicationID` / `aud` permanece `convex`.

### 4. Clerk: scope e clientes OAuth (só para o fluxo OAuth)

1. No Clerk Dashboard, crie o scope customizado `rlp:engineering:read` e marque-o como necessário no consentimento do MCP.
2. **Não habilite Dynamic Client Registration irrestrito.**
3. **Cursor:** pré-registre um OAuth app público com redirect URLs:
   - `https://www.cursor.com/agents/mcp/oauth/callback`
   - `http://localhost:8787/callback`
4. **Claude:** use CIMD quando estiver habilitado no Clerk; senão, pré-registre um cliente separado.

Discovery:
- Recurso: `/.well-known/oauth-protected-resource/mcp`
- Authorization server: `/.well-known/oauth-authorization-server` (metadados do Clerk)

## CI

GitHub Actions (`.github/workflows/ci.yml`) roda lint, typecheck e testes em PRs e em pushes para `master`, numa única invocação do Turbo (`turbo run lint check-types test`), com o cache do Turbo (`.turbo/cache`) guardado entre runs via `actions/cache`. Um pacote que não mudou desde a última run (do `master` ou da própria branch) tem suas tarefas reaproveitadas em vez de re-executadas; uma mudança só em páginas do `apps/web` re-executa apenas as tarefas do `web`. Mudança num pacote de `packages/` re-executa também quem depende dele (tarefa `transit` do `turbo.json`).

As regras de estrutura do repositório (tamanho e nome de arquivo, lugar dos testes, rótulo em dobro, links e comandos dos documentos) são testes em `packages/config/tests`, sempre executados. As listas `oversized.json` e `duplicated-labels.json` guardam o que já existia antes da regra e só encolhem. `pr-title.yml` confere o título do PR (`Área: descrição`).

As runs no `master` são as que alimentam os caches das PRs (pnpm store e Turbo), por isso não são canceladas por `concurrency`.

O app desktop (`apps/takeoff`) tem mais dois workflows: `takeoff-rust.yml` (`cargo fmt` e `clippy`, só quando `apps/takeoff/src-tauri` muda) e `takeoff-release.yml` (instaladores Windows/macOS assinados, publicados em `Patolord/takeoff-releases` a cada tag `takeoff-vX.Y.Z`).

### Runners

Todos os jobs dos workflows rodam nos runners gerenciados da [Avrea](https://docs.avrea.com/runners/) (uma VM isolada por job), escolhidos pelo rótulo do `runs-on`: `avrea-ubuntu-latest` (2 vCPU, 8 GB) nos jobs curtos e `avrea-ubuntu-latest-4-vcpu` no `ci.yml` e no `takeoff-rust.yml`. Para mudar o tamanho, troque o sufixo (`-8-vcpu`, `-16-vcpu`...). Os builds do `takeoff-release.yml` usam `avrea-windows-2025-8-vcpu` e `avrea-macos-latest-8-vcpu`. Os jobs só saem da fila com o GitHub App da Avrea instalado no repositório. O `actions/cache` (pnpm, Turbo, Cargo) funciona igual, pelo serviço de cache do GitHub.

### Previews do Convex

O build de preview da Vercel (`apps/web/vercel.json`) roda `npx convex deploy` com a chave de preview, que cria um deployment de preview no Convex com o nome do branch. O time tem um limite de deployments (40 no plano atual); quando ele estoura, o build de preview falha com `DeploymentQuotaReached`.

`convex-preview-cleanup.yml` apaga esses previews pela [Management API do Convex](https://docs.convex.dev/management-api):

- quando um PR fecha (com merge ou não), apaga o preview do branch dele;
- todo dia (e pelo `workflow_dispatch`, que por padrão só lista), apaga os previews cujo branch não tem PR aberto.

Só deployments do tipo `preview` são tocados. Para funcionar, o repositório precisa:

do secret **`CONVEX_MANAGEMENT_TOKEN`**: um token de acesso do time no Convex (Team Settings › Access Tokens, https://dashboard.convex.dev/team/settings/access-tokens).

O projeto é descoberto a partir do deployment de produção (`rosy-crow-250`). Se ele mudar, defina a variável `CONVEX_DEPLOYMENT_NAME` (ou `CONVEX_PROJECT_ID`) no repositório.

Sem o secret, o workflow só avisa e não apaga nada.

### Atualização de dependências (Renovate)

O [Renovate](https://docs.renovatebot.com/) (GitHub App instalado no repositório) abre os PRs de atualização, configurado em [`renovate.json5`](renovate.json5). Ele cobre os `package.json` e o catálogo do `pnpm-workspace.yaml`, o `Cargo.toml` do app desktop, os workflows do GitHub Actions e a versão do turbo em `scripts/vercel-ignore-build.sh`.

Como cada push num PR que mexe no `pnpm-lock.yaml` gasta deployments da Vercel e do Convex, a configuração é econômica:

- roda às segundas antes das 9h (horário de Brasília) e não empurra commits fora desse horário;
- só propõe versões publicadas há pelo menos 3 dias;
- minor e patch vêm agrupados (um PR para npm, um para o internal-agent, um para Rust, um para Actions); Convex (`convex`, `convex-helpers`, `convex-test`, `@convex-dev/*`), Tauri (npm e crates) e turbo têm PR próprio;
- só refaz o branch quando há conflito, não a cada merge no `master`;
- majors e as dependências do SDK do Expo no app mobile esperam aprovação: marque a caixa na issue **Painel de dependências (Renovate)**. As do Expo se atualizam com `npx expo install --fix`, porque o SDK fixa as versões compatíveis;
- o `lightningcss` fica de fora (fixado de propósito nos `overrides`).

Os PRs passam pelo CI normal; revise e faça merge como qualquer outro. No PR do Convex, rode `pnpm dev:server` no branch e commite o que mudar em `convex/_generated`. Para testar uma mudança na configuração: `npx --package renovate -- renovate-config-validator --strict`.

## Deploy

- **Staging:** cada merge no `master` publica o web e o backend em `https://staging.rlpeng.com.br`. Ver [Staging](#staging).
- **Produção:** só por release (Actions → **Release**). Ver [Releases](#releases).
- **Web:** build com `pnpm run build` (saída do TanStack Start) — requer as env vars `VITE_*` no ambiente de build.
- **Site institucional (rlpeng.com.br):** fica fora do monorepo, no repositório [`Patolord/rlp-site`](https://github.com/Patolord/rlp-site) (Astro + EmDash no Cloudflare Workers).
- **Mobile:** EAS, junto da release (opção `mobile`) ou com `pnpm -F native release:prod`.
- **Desktop (takeoff):** `pnpm release X.Y.Z` em `apps/takeoff` e push da tag `takeoff-vX.Y.Z`; os apps instalados se atualizam sozinhos.

### Vercel: quando cada app builda

Dois projetos da Vercel apontam para este repositório: `rlpapp-web` (`apps/web`) e `rlpapp-internal-agent` (`apps/internal-agent`). O build do web também roda `npx convex deploy`, então é ele que publica o backend do Convex (preview por branch, staging no `staging`, produção no commit de release do `master`). O time está no plano grátis, com **100 deployments por dia** somando todos os projetos.

A cada push, dois filtros decidem se um projeto builda:

1. **"Skip deployment" da Vercel** (Settings → Build and Deployment → Root Directory, ligado nos dois). Usa o grafo do workspace pnpm (dependências `workspace:*` declaradas nos `package.json`) e pula o projeto antes de criar o deployment; esses pulos **não contam** no limite diário. Só que qualquer arquivo fora de `apps/*` e `packages/*` (`README.md`, `AGENTS.md`, `docs/`, `.github/`, `scripts/`…) conta como mudança global e libera os dois.
2. **Ignored Build Step** (`ignoreCommand` em cada `vercel.json`): [`scripts/vercel-ignore-build.sh`](scripts/vercel-ignore-build.sh), que roda `turbo query affected` para o app. O app builda se mudou algo nele, num pacote de que ele depende (para o web: `packages/backend`, `shared`, `ui`, `env`, `config`), nas dependências dele no `pnpm-lock.yaml`, no `turbo.json`, no `package.json` ou no `pnpm-workspace.yaml` da raiz. A base é o último deployment com sucesso do projeto no branch (`VERCEL_GIT_PREVIOUS_SHA`); em preview, se o branch saiu do `master` depois desse deployment (branch reaproveitado depois de um merge), a base passa a ser esse ponto do `master`, porque o que já está no `master` não pede preview. Produção não usa essa comparação: só builda o commit de release (ver [Releases](#releases)). Sem base, preview compara com o ponto em que o branch saiu do `master` (ou builda, se não der para descobrir). Um build cancelado aqui **conta** no limite (mas não gasta minutos de build nem cria preview no Convex).

**Previews só do web.** O internal-agent não faz deployment de preview: o `vercel.json` dele tem `"git": {"deploymentEnabled": {"**": false, "master": true}}`, então só o `master` cria deployment nele (quando um branch casa com mais de uma regra, vale a que for `true`). Antes, cada push de qualquer PR com arquivo fora de `apps/*`/`packages/*` criava um deployment nele, quase sempre cancelado, e todos contavam no limite.

**Pushes custam deployments.** Cada push num branch que mexe no web (ou no backend, shared, ui, env) é um build de preview do web e um deployment de preview no Convex. Junte os commits e faça push quando o trabalho estiver pronto para revisão, não a cada commit (vale para agentes também: ver `AGENTS.md`).

Para forçar um build que o script pularia: Redeploy no dashboard desmarcando "Use project's Ignore Build Step". Para testar o script localmente: `cd apps/web && VERCEL_ENV=preview VERCEL_GIT_PREVIOUS_SHA=<sha> bash ../../scripts/vercel-ignore-build.sh; echo $?` (0 = pula, 1 = builda).

### Releases

O merge no `master` não chega à produção. Para publicar o que está no staging: Actions → **Release** → Run workflow (`release.yml`). Ele:

1. confere que o staging está igual ao `master`, com o CI verde e publicado no staging sem erro;
2. cria no `master` o commit `Release app-v…`, que só muda o `release.json`. É o único tipo de commit que a Vercel builda para produção: o backend vai para o Convex de produção e o web para `app.rlpeng.com.br`;
3. espera a produção ficar no ar e só então cria a tag `app-vAAAA.MM.DD` e a release no GitHub, com a lista de PRs;
4. com `mobile` diferente de `nenhum`, gera o app e envia às lojas (precisa do secret `EXPO_TOKEN`).

Com `dry_run`, só confere e lista o que entraria. Se o deploy falhar, a versão anterior continua no ar e nenhuma tag é criada: corrija no `master` e rode de novo, ou faça Redeploy na Vercel e rode a release outra vez, que ela retoma de onde parou.

**Voltar atrás.** Na Vercel, Instant Rollback volta só o web. O backend e os dados não voltam: a correção é um PR novo, que passa pelo staging e sai em outra release.

Não mude o `release.json` num PR: o merge publicaria em produção.

### Staging

`https://staging.rlpeng.com.br` é um ambiente fixo para testar antes de ir para produção, com banco próprio que não some entre um deploy e outro:

| Peça | Staging |
| --- | --- |
| Web | projeto `rlpapp-web` da Vercel, branch `staging` (o domínio está preso ao branch) |
| Backend | deployment Convex `energized-grouse-17`, do tipo `prod` com a referência `staging` (`npx convex … --deployment staging`). Não expira e não é tocado pela limpeza de previews, que só apaga deployments do tipo `preview` |
| Login | instância de **desenvolvimento** do Clerk (`mature-jaguar-60`), a mesma do `pnpm dev`. As contas de produção não existem lá |

**Publicar.** Cada push no branch `staging` builda o web e publica o backend no deployment de staging (é o mesmo `npx convex deploy` do `vercel.json`; a chave do branch decide o destino). O branch é só de deploy: não recebe PR. Quem o move é o workflow `staging.yml`: a cada merge no `master`, ou por Actions → **Staging** → Run workflow, com qualquer branch, para testar algo antes do merge (fica lá até o próximo merge no `master`).

O Ignored Build Step não compara o `staging` com o `master`: compara com o último deployment do próprio staging e, sem essa base (force push), builda sempre. Como o banco é persistente, um schema que não aceita os dados que já estão lá faz o deploy falhar, do mesmo jeito que em produção; é para isso que o staging serve. Para recomeçar, rode o seed de novo.

**Configuração** (já feita; para refazer ou conferir):

- Vercel, variáveis de *Preview* restritas ao branch `staging`: `CONVEX_DEPLOY_KEY` (deploy key do deployment de staging: Convex Dashboard → deployment `staging` → Settings → Deploy Keys), `VITE_CONVEX_URL` e `VITE_CONVEX_SITE_URL` (`https://energized-grouse-17.convex.cloud` / `.convex.site`), `VITE_CLERK_PUBLISHABLE_KEY` e `CLERK_SECRET_KEY` (as `pk_test_…` / `sk_test_…` da instância de desenvolvimento). Elas valem por cima das variáveis de Preview comuns. O build ([`scripts/vercel-build-web.sh`](scripts/vercel-build-web.sh)) só publica do branch `staging` com a chave desse deployment: a CLI do Convex recusa chave de deployment `prod` em build de Preview, e o script desliga essa checagem apenas nesse caso. O `apps/web/vercel.json` manda `X-Robots-Tag: noindex` em todas as páginas desse domínio, inclusive nas públicas que em produção são indexadas (suporte, política de privacidade, exclusão de conta). O domínio fica atrás do login da Vercel (Vercel Authentication): a proteção do projeto só libera os domínios de produção, e o do staging pertence a um branch de Preview. Quem não é membro do time na Vercel não abre o staging; para liberar, é em Settings → Deployment Protection do projeto, e desligar a proteção abre também os previews de PR.
- Convex, variáveis do deployment de staging: `CLERK_SECRET_KEY` (a `sk_test_…`), `API_JWT_PRIVATE_KEY` (uma chave só do staging) e `WEB_APP_URL=https://staging.rlpeng.com.br` (origem aceita pelo proxy do agente do Takeoff). IA, SharePoint e token do Expo ficam sem configurar: nada no staging escreve em sistema externo além do Clerk de desenvolvimento.
- DNS (Cloudflare): `CNAME staging` para o destino que a Vercel indica em Settings → Domains, sem o proxy da Cloudflare (nuvem cinza).
- Opcional: um endpoint de webhook na instância de desenvolvimento do Clerk para `https://energized-grouse-17.convex.site/clerk-users-webhook`, com o secret em `CLERK_WEBHOOK_SECRET` no deployment. Sem ele o cadastro é criado no primeiro login (`ensureUser`); só a exclusão de conta no Clerk deixa de refletir.

**Seed** (`packages/backend/scripts/staging-seed.mjs`). Deixa o staging com os dados de trabalho de produção e um login de teste por acesso:

```bash
pnpm -F @rlpapp/backend staging:seed                    # dados + logins
pnpm -F @rlpapp/backend staging:seed --only logins      # só os logins (troca a senha de todos)
pnpm -F @rlpapp/backend staging:seed --only data
```

1. Exporta um snapshot de produção, sem os arquivos do storage, para uma pasta temporária da máquina que roda o seed. Esse snapshot é completo (inclui RH) e é apagado no fim, com erro ou sem, e também se o seed for interrompido (Ctrl+C, `kill`). Só um encerramento à força (`kill -9`, queda da máquina) deixa a pasta `rlp-staging-seed-*` no diretório temporário do sistema; nesse caso apague-a à mão. Rode o seed numa máquina de confiança.
2. Deixa só as tabelas de `COPIED_TABLES` (`scripts/staging-seed-snapshot.mjs`): cadastros, obras, contratos, materiais, estoque e takeoff. **Não entram no staging**: RH inteiro (funcionários, folha, pensões, ponto), tokens de agente e de dispositivo, tokens de push, avisos, auditoria e conversas com o assistente. Uma tabela nova do schema precisa entrar em uma das duas listas; `tests/stagingSeed.test.ts` falha sem isso. O estado dos workflows também fica de fora, então a passada do agente de takeoff que estava em andamento chega encerrada.
3. Importa no staging com `--replace-all`: **apaga o que havia lá**.
4. Cria ou regrava os logins de teste (`testLogins:seed`), todos com a mesma senha: `--password`, a variável `STAGING_TEST_PASSWORD` ou, sem as duas, uma senha sorteada e mostrada no fim.

| Login | Acesso |
| --- | --- |
| `teste_diretoria` | Diretoria |
| `teste_admin` | Administração |
| `teste_engenheiro` | Engenheiro |
| `teste_engenharia` | Engenharia |
| `teste_compras` | Compras |
| `teste_estoque` | Estoque |
| `teste_rh` | Recursos Humanos |
| `teste_takeoff` | App Takeoff |
| `teste_tecnico` | Técnico de campo |
| `teste_cliente` | Portal do cliente |

O script precisa da CLI do Convex logada num usuário do time (ou das deploy keys em `STAGING_SEED_SOURCE_DEPLOY_KEY` / `STAGING_SEED_TARGET_DEPLOY_KEY`). Ele recusa produção como destino de duas formas: pelo nome e perguntando ao próprio deployment se ele usa a instância de desenvolvimento do Clerk (`testLogins:enabled`); as funções de `testLogins` também recusam com uma chave `sk_live_…`. Os logins de teste servem em qualquer deployment de desenvolvimento, não só no staging: `npx convex run testLogins:seed '{"password":"…"}'`.

O que o seed não traz: os arquivos (PDFs, fotos e plantas aparecem na lista, mas não abrem) e os cadastros de RH. Os usuários de produção vêm no cadastro, com os acessos deles; quem tiver conta na instância de desenvolvimento do Clerk com o mesmo email entra no staging já vinculado ao próprio cadastro.
