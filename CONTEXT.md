# Domain language

The vocabulary of RLP Engenharia's business and of this code. One concept, one
name: a term here means the same thing in conversations, the UI, the code and
the docs. `packages/backend/tests/glossary.test.ts` fails when a table or a
domain of `convex/model/` is missing from this file.

## How the language is used

- **UI text is pt-BR; code is English.** This file is the translation table:
  each term gives the word the user sees (UI) and the identifiers the code uses
  (Code). New code uses the Code name; it never invents a second translation.
- **Loanwords.** A few business terms have no faithful English word, or the
  English word would collide with another concept. The code keeps the pt-BR
  word: *medição* (`medicoes`, because "measurement" is what the estimator does
  in the takeoff app), *BDI*, *obra* in URL segments (`obraSlug`; URLs are UI).
- **Frozen identifiers.** Table names, enum values stored in documents and
  permission keys (`obras.read`, `medicoes.aprovar`) are part of the data:
  renaming one needs a migration. Some are pt-BR for historical reasons
  (measurement statuses, punch kinds, staff groups, equipment kinds); they are
  listed below as they are. New tables and enums are English.
- **Errors speak the UI language.** A refusal is a typed `ConvexError`
  (`notFound`, `alreadyExists`, `ruleViolation` in `convex/lib/domainErrors.ts`)
  whose pt-BR message uses the UI term ("Obra não encontrada"), so the user,
  the MCP agent and `/api/v1` all read the same sentence.
- **One label per value.** When web and the mobile app both show an enum, its
  pt-BR label is defined once in `packages/shared` (e.g.
  `EQUIPMENT_STATUS_LABELS`, `INVENTORY_DOCUMENT_STATUS_LABELS`) and both
  import it; an app may add its own color or icon, not its own word.
- **Avoid** lines name synonyms that must not be used for that concept.

## Context map

Each domain of `packages/backend/convex/model/` owns its tables (`schema/<domain>.ts`)
and the rules about them. A domain may only call the domains it depends on;
ESLint enforces the arrows (`DOMAIN_DEPENDENCIES` in
`packages/backend/eslint.config.mjs`), so the graph stays acyclic. Reading
another domain's table for a lookup is fine; changing it goes through that
domain's model functions.

| Domain (`model/…`) | Business area (UI) | Depends on |
| --- | --- | --- |
| `kernel` | Shared kernel: photo thumbnails, text normalization, CPF/CNPJ, bulk import results | — |
| `identity` | Usuários, acessos, agentes (MCP), auditoria | — |
| `notifications` | Notificações (sino e push) | — |
| `engineering` | Engenharia: obras, estrutura do prédio, equipamentos, etiquetas QR, campo | notifications |
| `contracts` | Clientes, empreiteiros, contratos, medições | engineering, notifications |
| `procurement` | Compras: materiais, fornecedores, preços, takeoffs, App Takeoff | engineering, notifications |
| `results` | Resultado das obras: custo orçado, despesas, imposto e lucro previsto | engineering |
| `sales` | Orçamentos → Propostas: a proposta ao cliente e a aprovação que vira obra | engineering, contracts, procurement, results, fieldServices, notifications |
| `inventory` | Estoque: locais, movimentações, saldos, reposição, pedidos de obra | engineering, procurement, notifications |
| `hr` | RH: funcionários, folha de pagamento e a ligação do app com o ponto (componente `@upcraft/ponto`) | notifications |
| `cashflow` | Financeiro → Caixa: saldo, contas a pagar e a receber e a previsão de 90 dias | contracts, engineering, hr, notifications |
| `ai` | Assistente da obra | engineering |
| `budgetBoard` | Engenharia → Orçamentos: quadro de orçamentos (kanban) | — |
| `fieldServices` | Serviços de campo: disciplinas da obra e etapas registradas pela equipe | engineering |
| `serviceOrders` | Ordens de serviço (OS) de manutenção, formulários, check-ins, rotinas de preventiva, PMOC, rota do dia, relatório ao cliente e orçamentos de reparo | engineering, notifications |
| `sharepoint` | Arquivos: bibliotecas do SharePoint (Microsoft Graph), a TRELLO de orçamentos | — |
| `whatsapp` | WhatsApp / Atendimentos: conversas do Chatwoot, o vínculo com cliente e obra e os atendimentos com protocolo | engineering, contracts, procurement, inventory, serviceOrders, notifications |

Every domain may use `kernel`; `kernel` uses none. Cross-cutting
infrastructure (auth, permissions, audit, errors, crypto) lives in `convex/lib/`
and is not a domain.

## Identity and access

### User
UI: "Usuário". Code: `users`.
A person who signs in (Clerk). Not an employee record: payroll lives in
Employee, and the time clock belongs to the user. A user may have no employee
record (an outside partner, a consultant); every active employee should have a
user (Employee login).

### Access role
UI: the role names in Configurações → Usuários ("Engenharia", "Compras",
"Estoque", "Recursos Humanos", "App Takeoff", "Técnico de campo", "Portal do
cliente", "Diretoria", "Administração"). Code: `users.roles` (`accessRoles`).
Combinable grants of feature permissions. The legacy single `role` and
`department` fields are read only by a migration.

### Permission
UI: the permission labels in Configurações → Usuários. Code: keys like
`obras.read`, `medicoes.aprovar` (`packages/shared/src/auth/permissions.ts`),
`users.permissionGrants`, `users.permissionDenials`.
One capability on one feature. Roles grant sets of them; grants and denials
adjust one user. Apps check `can(user, "x.y")`, never role names.

### Screen
UI: "Tela" (Configurações → Telas e acessos). Code: `SCREENS`, `ScreenKey`
(`packages/shared/src/auth/screens.ts`).
One place in the web or mobile app, with its area and the permission that
opens it. Menus and tabs are built from this list; the backend still enforces.

### Field technician
UI: "Técnico de campo". Code: access role `qr_operator`; `projects.technicianIds`.
A person on site who scans labels, registers equipment and logs work.
Avoid: operator (in prose).

### Field area
UI: "Manutenção", "Obra" ("Trocar de área"). Code: `FieldArea`
(`apps/native/lib/field-area.ts`).
The version of the mobile field app a technician is in: its own home screen
and tabs. Anyone with `ordens.campo` has both; everyone else has only Obra.

### Web area
UI: "Diretoria", "Engenharia", "Escritório" ("Trocar de área"). Code: `WebArea`
(`apps/web/src/lib/web-areas.ts`).
The version of the dashboard a person is in: its own home page and side menu.
It changes what is at hand, never the access: menus still show only the
screens the person's permissions open. Avoid: department.

### Portal user
UI: "Portal do cliente". Code: access role `client`; `projects.portalUserIds`.
An authenticated person granted read access to one or more customer
projects. A portal user is not the customer record itself.

### Agent token
UI: "Agentes (MCP)", "Token". Code: `agentTokens` (`kind: "agent"`).
A long-lived credential an AI agent uses to act as its owner through the MCP
server or `/api/v1`, with full or read-only access. Each tool call is logged in
`agentTokenCalls` ("Atividade recente").

### Device token
UI: "App desktop" badge on the Agents page. Code: `agentTokens` with
`kind: "device"`; one-time login codes in `takeoffAuthCodes`.
The token the takeoff desktop app receives when a user signs in through
`/takeoff/conectar` (PKCE). One per installation.

### Audit log
UI: "Atividade recente". Code: `auditLogs`, `logAudit` (`convex/lib/audit.ts`).
Who changed which record, when, and the field-level before/after. A write made
through an agent token carries `agentTokenId` (the user is still the token's
owner), and `source` holds the external reference the record came from.

### External reference
UI: not shown. Code: `externalSource` + `externalId` (`schema/externalRef.ts`,
`model/kernel/externalRef.ts`) on `contracts`, `medicoes`, `quoteProposals`,
`suppliers` and `projectDocuments`; written as "CO:26.37787".
The document a record came from: the kind of source ("CO" purchase order, "NF"
invoice, "PRC" proposal) and its identifier there. The pair is unique per
table, and each of those resources has an `upsert` keyed by it, so an
automation can repeat a load without duplicating: it creates the record or, if
the pair exists, updates it. `projectDocuments:upsert` is the exception: it
creates or returns the existing document unchanged (the new PDF is discarded);
its metadata changes go through `projectDocuments:update`. Records entered by
hand have none. Purchase orders also carry the pair ("CO" + the number), but
there it is informative and not unique: an order number repeats across
projects, so a purchase order is keyed by number + project instead.
Avoid: external key, import id.

## Notifications

### Notification
UI: "Notificação", "aviso"; the bell is "o sino". Code: `notifications`,
`notify()` (`model/notifications/notify.ts`).
A message to one person, written in the mutation that caused it and kept 60
days. It may also go out as a push.

### Push device
UI: not shown. Code: `pushTokens`, `pushTickets`.
A phone registered for push (Expo token). Pending Expo receipts are push
tickets; a phone that uninstalled the app is disabled from its receipt.

### Notification preferences
UI: "Preferências de notificação". Code: `notificationPreferences`.
Which categories a person does not want as push, and whether the quiet hours
(21h–6h) apply. The bell always receives everything.

## Engineering

### Project
UI: "Obra". Code: `projects` (`projectId`; URL segment `obraSlug`).
A construction project delivered for a customer. Statuses: `planning`
("Planejamento"), `in_progress` ("Em andamento"), `completed` ("Concluída"),
`paused` ("Pausada"), `archived` ("Arquivada"). `notes` ("Observações") is
free text about the project. `legacyNumber` ("Número da obra", e.g. 1779) is
the number in the legacy system, unique; `prcNumber` the commercial proposal
(PRC) it came from, `openedAt` when it was opened there, and
`sharePointFolderUrl`/`sharePointFolderItemId` its folder in SharePoint.
`projects:upsertByLegacyNumber` loads projects by that number, customer
optional.
Avoid: job, site, building (for the record).

### Geofence
UI: "Cerca". Code: `projects.geofence`.
Center and radius of a project's site. A time clock punch inside it counts for
that project.

### Project location
UI: "Mapa", "Posição no mapa". Code: `projects.location` (`source`: `geocoded`,
`manual`), `projects.addressLookup`; `projectPosition`
(`model/engineering/projectLocation.ts`).
Where a project sits on the map ("Mapa", `/mapa`). It is found automatically
from the project's typed address by the geocoder (OpenStreetMap's Nominatim,
with BrasilAPI for the CEP; the last search is kept in `addressLookup`); when
only the street is found the position is `approximate` ("Posição aproximada").
The center of the geofence, when there is one, wins over the address, and a
pin corrected by hand ("Corrigir posição no mapa", a secondary option) wins
over both. Searches wait in one queue: a project whose
`addressLookup.status` is `queued` is waiting, and a single worker
(`addressLookupQueue` holds its lease) takes one project at a time, spaced as
the service asks. Nobody asks for a search: it runs when the address changes,
when the map is opened and on a cron. On the map each person appears where their last time clock
punch of the day was, while in service, or at their live location when they
share it (see Live location).
Avoid: coordinates, GPS (for the project's position).

### Project document
UI: "Documentos". Code: `projectDocuments`.
A PDF attached to a project by engineering, optionally visible to all or to
chosen field technicians ("Técnicos escolhidos").

### Building structure
The physical breakdown of a project, used to place equipment:

- **Tower**: UI "Torre" (or block). Code: `towers`.
- **Floor**: UI "Andar". Code: `floors`. Avoid: "pavimento".
- **Environment**: UI "Ambiente". Code: `environments` (`environmentId`).
  A room or space of a floor ("Sala de Estar", "Apto 201"), drawn on the
  building grid; may span floors (duplex) or form an L. Not the takeoff
  desktop's Location, and not a deployment environment.
- **Project unit (legacy)**: UI "Unidade", "Apartamento". Code: `projectUnits`.
  The older apartment-based layout (floor → "final"). Old projects still use
  it; new projects use towers, floors and environments.

### System
UI: "Sistema". Code: `systems` (`systemId`; `projectEquipment.system` holds its name).
An HVAC system of one project ("VRF 1", "Split") grouping equipment that may
sit in different environments (condenser on the roof, evaporators in the
apartments).

### Planned equipment
UI: "Equipamento" (the project's planned panel). Code: `projectEquipment`;
`kind`: `condensadora` / `evaporadora`.
A line of the project's equipment plan (the old "Tabela Global de
Equipamentos"): model, capacity, place and system. It becomes installed when
linked to an installed equipment. Its startup ("Startup": the commissioning by
the manufacturer) is recorded on it: `serialNumber`, `startupDate`,
`startupTicketNumber` ("Chamado") and `responsibleId`.
Avoid: calling it just "equipment" in code; say planned equipment.

### Installed equipment
UI: "Equipamento". Code: `equipment`. Statuses (`equipmentStatusValidator`):
`installing` ("Instalando"), `operational` ("Operacional"), `warning`
("Atenção"), `error` ("Erro"), from `packages/shared/src/engenharia/equipment.ts`.
A physical unit registered on site by a field technician, with a QR label and
a photo of its nameplate, linked to the planned equipment it fulfils.

### QR label
UI: "Etiqueta", "Etiquetas QR". Code: `qrCodes` (`token`).
A printed label whose token identifies one installed equipment. Scanning it
("Escanear etiqueta") opens the equipment in the field app.

### Label batch
UI: "Lote". Code: `qrBatches` (`batchId`).
A set of labels sent to the printer, optionally destined to one project: a
label of that batch cannot be used on another project.

### Equipment log
UI: "Manutenção" ("Nova Manutenção"), type "Instalação" or "Manutenção".
Code: `maintenanceLogs` (`type`: `installation` / `maintenance`).
A field record on an installed equipment: tags, tests (vacuum, pressure,
communication, gas), photos and status.

### Equipment history
UI: "Histórico". Code: `equipmentHistory`, `logEquipmentHistory`.
The timeline of a planned equipment: installation, tests, status changes,
checklist items, with who and where.

### Checklist
UI: "Checklist". Code: `checklistTemplates` (a reusable template, per project
or global), `checklistItems` (its items instantiated on one planned
equipment).

## Field services

### Project discipline
UI: "Disciplina" of a project (Infra AC, Exaustão, Pressurização…). Code:
`projectDisciplines`.
A kind of service engineering expects on one project, optionally tied to a
tab of the published budget (its locations and planned materials come from
there). It may be executed by another team, whose work the field technician
only follows. Not the takeoff desktop's Discipline tab itself, though one can
be linked to it.

### Budget discipline
UI: "Disciplina" of a purchase order. Code: `DISCIPLINES`, `disciplineOf`
(`@rlpapp/shared/compras/disciplines`).
The fixed list RLP splits budgets and purchases by, following the tabs of the
budget workbook, so what was bought can be compared with what was budgeted. A
material or a service ("Dutos", "Cobre") is not one: it serves several. An
order issued from 01/01/2027 needs one to leave draft.
Avoid: confusing it with a Project discipline, whose name is free on each project.

### Service stage
UI: "Etapa" ("Etapas registradas"). Code: `serviceStages` (`outcome`:
`continues` / `concluded`).
A step of work the team records in the field for a discipline at a location,
with photos and the people who did it; it either continues later (and says
what is missing) or concludes the service. Engineering checks it.
Avoid: confusing it with a budget card's stage.

### Photo thumbnail
UI: not named. Code: `photoThumbs`.
A small copy of a stored photo, made by the device that sent it and shown in
lists. Photos without one (old photos, old apps) are shown in full. Time clock
photos never have one.

### Service order
UI: "Ordem de serviço (OS)". Code: `serviceOrders` (domain `serviceOrders`;
`status`: `scheduled` / `in_progress` / `completed` / `canceled`).
One maintenance visit to a customer: who goes, check-in and check-out with
position, the answered form, photos, signatures and how it ended. The office
schedules it, a maintenance plan generates it, or the technician opens it on
arrival (possibly for a customer not registered yet). It has nothing to do
with a project's service stages.
Avoid: "atendimento" (WhatsApp conversations) and "tarefa".

### Service order form
UI: "Formulário". Code: `serviceOrderForms`.
The questions a technician answers on a visit. Its questions never change:
editing archives it and creates another, so a past order keeps what was asked.
Avoid: the equipment startup checklist (`checklistTemplates`).

### Service order message
UI: "Conversa" of the OS. Code: `serviceOrderMessages`.
Messages between the office and the technician about one service order. Never
reaches the customer; that is Atendimentos.

### Visit place
UI: the pin and the order in "Rota do dia". Code: `visitPlaces`.
Where one visited address is. Comes from the technician's check-in or, before
the first visit, from looking the address up. A visit at an agreed time keeps
its time in the route; one that was scheduled by itself goes where it fits best.

### Customer report
UI: "Relatório para o cliente". Code: `serviceOrders.reportToken`, `reportSent`.
The finished visit as a page the customer opens from a link, without signing in.
The system only prepares the message: a person sends it and marks it as sent.

### Visit problem
UI: "Problema encontrado". Code: `serviceOrders.problems`.
Something the technician found broken on a visit, with photos and the machine it
is on. The visit may still end as done: the problem is work to sell, not work
left undone (that is the pending note). Avoid: "pendência".

### Repair quote
UI: "Orçamento de reparo" (number "OR 0001"), menu "Orçamentos de reparo".
Code: `repairQuotes` (`token`, `sent`, `decision`, `repairOrderId`).
The price of fixing what a visit found. A reported problem drafts one; the
office prices it and a person sends the link. The client approves or declines on
a page without signing in, or the office records the answer. Approving opens the
corrective service order (`serviceOrders.repairQuoteId`). Its status is computed
(`repairQuoteStatus`), never stored.
Avoid: quote proposal (supplier prices), budget card (a new project's quote).

### Maintenance site
UI: "Local", menu "Locais". Code: `maintenanceSites` (`siteId`).
A building, store or floor that receives maintenance, for one customer. Visits,
routines and PMOC plans belong to it. It exists with or without a project: most
condominiums were never one. A finished project is handed over ("Entregar para
manutenção", `handOverProject`): the project stays as it is and points to the
site (`projects.maintenanceSiteId`), and what it installed shows up among the
site's equipment. The site's customer can differ from the project's, because a
construtora hires the project and the condomínio hires the maintenance. A
customer's first site is created by itself, from the customer record. `notes`
("Orientações para o técnico") never reach the customer.
Avoid: "obra" (a construction project), "unidade"; `visitPlaces` is only where an
address is on the map, and "Local de estoque" is a stock location.

### Customer page
UI: "Página do cliente", menu "Páginas dos clientes". Code: `customerLinks`,
`customerPages`.
What one customer follows from a private link, without signing in: visits, PMOC
reports, equipment and requests. The link belongs to one person, can be limited
to one maintenance site, expires, and staff can turn it off. It never shows
internal notes, GPS or contacts.
Avoid: "portal do cliente" (Portal user), which has a login and shows projects.

### Customer request
UI: "Pedido" of a customer page. Code: `customerRequests` (`status`: `open` /
`scheduled` / `closed`).
What the customer wrote on their page. A person opens a service order for it or
closes it with a reply the customer reads. If that order is canceled, the
request is open again.
Avoid: "pedido de obra" (Material request).

### Maintenance routine
UI: "Rotina de preventiva", menu "Preventivas". Code: `maintenanceRoutines`.
How often one site gets a preventive visit outside PMOC: interval, day of
the month, technician and, if there is one, the last month of the contract. It
generates service orders ahead of time (`routineId`, `competence`), on working
days. A preventive visit the technician opens on arrival takes over the one
the routine had scheduled.

### Maintenance plan (PMOC)
UI: "Plano de PMOC". Code: `maintenancePlans`.
The Plano de Manutenção, Operação e Controle of one site (or part of it, `name`): term,
technical lead, activities with their frequency and the equipment covered. It
generates one service order per month (its `competence`, "2026-12").

### Maintenance plan equipment
UI: "Equipamentos" of a PMOC plan. Code: `maintenancePlanEquipment`.
A machine in the customer's unit covered by the plan. When RLP installed it, `projectEquipmentId` points to the
project's equipment, so nobody types it again.

### Equipment check
UI: "Equipamentos conferidos". Code: `serviceOrderEquipmentChecks`.
What was done to one plan equipment on one PMOC visit: each activity due that
month as Sim / Não / N/A, with note and photos.

## WhatsApp

### Inbox conversation
UI: "WhatsApp", "Atendimentos". Code: `whatsappConversationLinks`
(`chatwootConversationId`, `chatwootContactId`, `phoneNormalized`).
A WhatsApp chat from Chatwoot (account of RLP Engenharia) linked to a
Customer and optionally a Budget card (`budgetCardId`) or Project, so the office sees the customer's works,
contracts and takeoffs beside the thread. Statuses of the Chatwoot
conversation (`open`, `pending`, `snoozed`, `resolved`) stay in Chatwoot;
this table only stores the link. The phone is normalized to Brazilian
E.164 digits (`55` + DDD + number) for matching.
Avoid: ticket, chat session (the AI assistant's).

### WhatsApp line
UI: "Linha". Code: `inboxId` (a Chatwoot inbox).
One of RLP's WhatsApp numbers connected to Chatwoot (the company line and
Lilian's); each conversation arrives on one line. Each user attends one line at
most, `users.whatsappInboxId`, administrators and directors included, and sees
nothing without one; membership in Chatwoot does not matter. Two people may
share a line unless `users.whatsappInboxPrivate` ("Linha particular") is set:
then nobody else can be given it, and only its owner undoes it (also in Minha
conta).
Avoid: "caixa de entrada" in the UI (Chatwoot's word for it).

### Message template
UI: "Modelo". Code: `messageTemplate`, `listMessageTemplates`, `sendTemplateMessage`.
A message text approved by Meta for one WhatsApp line, with fields to fill in
(`{{cliente}}`). It is the only message WhatsApp accepts when the customer has
not written in the last 24 hours. Created in Meta's WhatsApp Manager and synced
by Chatwoot; the rlpapp only fills in the text and sends it.
Avoid: "template" in the UI, "resposta pronta" (Chatwoot's canned responses).

### Reply draft
UI: "Rascunho", "Rascunho pronto". Code: `whatsappReplyDrafts`, `whatsappDrafts`.
A reply an agent (an `rlp_` token) left ready for a conversation: text inside
the 24 hours, a message template outside them. One per conversation. A person
reviews and sends it; the backend refuses any message to the customer that comes
from an agent token. It goes away when someone replies or discards it.

### Proposal follow-up
UI: "Propostas para retomar". Code: `whatsappFollowUps`,
`whatsappConversationLinks.followUpDismissedAt`.
A finished budget card (`concluido`) linked to a conversation where RLP wrote
last and the customer has been silent for 3 days or more. "Não retomar" takes it
off the list.

### Awaiting reply
UI: "Aguardando retorno". Code: `awaitingReply`.
An open conversation whose last word is the customer's (Chatwoot's
`waiting_since`, or the last message is incoming): the office owes an answer.
A direct contact never counts.

### Case
UI: "Atendimento", with its "Protocolo" (`RLP-2026-00123`). Code:
`whatsappCases` (`status`: `open` / `closed`), history in `whatsappCaseEvents`.
A customer request someone chose to track from an inbox conversation: subject,
assignee, deadline and, at the end, a resolution. Conversations never open one
by themselves. Seen by whoever attends the line and by an assignee who received
it from someone else (`assignedByUserId`), who may not attend the line, so they
read the summary, not the conversation. It can generate one service order.
Avoid: ticket; "chamado" (a service order type).

### Direct contact
UI: "Direto". Code: `whatsappDirectContacts`.
A Chatwoot contact (family, staff, someone who talks straight to a person) kept
out of "Aguardando retorno" on every line.

## Contracts

### Customer
UI: "Cliente". Code: `customers`, `customerContacts`.
The person or organization purchasing work delivered through a project.

### Contractor
UI: "Empreiteiro". Code: `contractors`, `contractorContacts`.
A third party hired to perform work for a project.
Avoid: supplier (a supplier sells materials).

### Contract
UI: "Contrato". Code: `contracts`; `direction`: `client_sale` ("Venda ao
cliente") or `contractor_hire` ("Contratação de empreiteiro"); `kind`: `base`
("Contrato base") or `addendum` ("Aditivo", `parentContractId`).
An agreement either to sell services to a customer or to hire a contractor.
Its value is the sum of its service items. `contractNumber` ("Número do
contrato") is the number on the signed document; `retentionPercent`
("Retenção") the share of each medição the customer withholds;
`materialsValueCents` ("Material") and `laborValueCents` ("Mão de obra") split
the value as the proposal does, and the material part of a project's sales
contracts is the ceiling for its purchase orders.

### Service item
UI: "Itens de serviço". Code: `contractServiceItems`.
A priced line of work in a contract.

### Medição
UI: "Medição". Code: `medicoes` (loanword, see above); `basis`: `percentual`
("% do contrato"), `valor_fixo` ("Valor fixo"), `progresso_equipamentos`
("Progresso de equipamentos"); `status`: `rascunho` → `aprovada` → `paga`.
A record of billable progress against a customer-sale contract with a
project, numbered within the contract. Not a takeoff marking.
Its billing ("Faturamento", `medicaoBillingFields`) is editable in any status:
the invoice (`invoiceNumber` "NF", `invoiceIssuedAt`, `dueDate` "Vencimento"),
what was deducted (`retentionCents` "Retenção", `directBillingCents`
"Faturamento direto": material the supplier bills straight to the customer).
What came in (`receivedAt`, `receivedCents`) goes on an `aprovada` medição and
makes it `paga`; undoing `paga` clears it. The status is computed from
`approvedAt`, `paidAt` and the receipt (`medicaoRecords`).
Avoid: measurement (in code); invoice for the medição itself.

## Sales

### Client proposal
UI: "Proposta" (Orçamentos → "Propostas"). Code: `clientProposals`,
`clientProposals:approve`; stages computed from the budget: `open`
("Aguardando cliente"), `in_project` ("Já em obra"), `approved` ("Aprovada").
What RLP offers a client from a published budget: the price per discipline with
BDI plus the printed terms ("Condições"). Approving it ("Cliente aprovou")
creates, in one step, the project (or uses an existing one), the contract, the
discipline budget, the field disciplines and the shopping list.
Avoid: quote proposal (a supplier's price), budget card (the kanban).

## Results

### Project result
UI: "Resultado". Code: `calculateProjectResult` (`model/results/calc.ts`),
`projectResults:getProject`, `projectResults:ranking`.
What a project is expected to earn: customer-sale contracts minus tax minus
expected cost ("Lucro previsto"). Cost has three lines: material (purchase
orders that count), labor (contractor-hire contracts plus own labor) and other
expenses. *Committed* ("Comprometido") is what is already ordered, contracted or
spent; *expected* ("Custo previsto") is the budget, or what engineering expects
instead, and never less than committed. It is not cash: what was received lives
in the Medição. Avoid: margin (that is `expectedMarginPercent`), BDI.

### Project cost budget
UI: "Custo orçado". Code: `projectBudgets`.
The cost a project was sold with, per line and without BDI, plus the tax rate
on what RLP invoices. Typed in or copied from a published budget (`takeoffId`).
A missing field means "not informed yet", which is different from zero.

### Discipline budget
UI: "Por disciplina" (project tab "Resultado"). Code: `projectDisciplineBudgets`.
What each approved sheet of a client proposal sold for and costs, copied when the
client approves. It stays as sold even if the budget is published again; the
purchase orders of the same discipline are compared with it.

### Project expense
UI: "Despesa". Code: `projectExpenses` (`category`: `labor` "Mão de obra
própria", `freight` "Frete", `rental` "Aluguel de equipamento", `travel`
"Viagem e deslocamento", `meals` "Alimentação", `other` "Outras").
A cost of the project that has neither a purchase order nor a contract.

## Procurement

### Material
UI: "Material". Code: `materials` (`sku` "SKU", e.g. MAT-000123; `status`:
`draft`, `active`, `archived`, and `active` computed from it; `mergedIntoId`
after a merge).
A catalog item independent of how much stock exists at any location.
SKU numbers come from `materialSkuCounters`.

### Material family and variant
UI: "Família", "Variante". Code: `materialFamilies`, `materials.variantLabel`,
`materials.identityKey`.
A family is the base product ("Tubo de cobre"); a material is one variant of
it (size, gauge, finish). The identity key is family plus defining attributes,
so the same variant is never registered twice.

### Alias
UI: "Alias", "Nome alternativo". Code: `materialAliases`.
Another name people use for a material ("cobre 1/4"), used by lookups and the
assistant to find it.

### Supplier
UI: "Fornecedor". Code: `suppliers`, `supplierContacts`.
A vendor that provides materials. A supplier is distinct from a contractor.

### Supplier material
UI: "Fornecedor vinculado" (in the material sheet). Code: `supplierMaterials`.
The link between a supplier and a material: the supplier's code and
description, purchase unit, lead time and whether it is the preferred one.

### Price event
UI: "Eventos de Preço", "Preço registrado"; review queue "Fila de Revisão".
Code: `priceEvents`; `source`: `manual`, `quote` ("Cotação"), `purchase`
("Compra"), `invoice` ("Nota fiscal"), `whatsapp`, `supplier_form`
("Formulário"), `excel_import` ("Planilha"); `reviewStatus`.
One observed unit price of a material (or of a raw description) from a
supplier at a date. Suggested prices and price history are computed from them.
Avoid: quote (a quote is one source of price events).

### Quote proposal
UI: "Proposta"; the week's comparison is the "Rodada da semana" and its
"Mapa de cotação". Code: `quoteProposals` (`weekStart`); its prices are price
events with `quoteProposalId`.
The prices one supplier sent at once, with payment terms, freight and
validity. Proposals of the same week form the round that the quote map
compares supplier by material.
Avoid: quote (alone), budget.

### Purchase order
UI: "Ordem de compra", "OC"; the project tab "Compras" and Compras → "Ordens de
compra". Code: `purchaseOrders` (`number` like "26.37838CO", `status`:
`draft` ("Rascunho"), `awaiting_authorization` ("Aguardando autorização"),
`authorized` ("Autorizada"), `delivered` ("Entregue"), `invoiced`
("Faturada"), `cancelled` ("Cancelada"); `billing`: `direct` ("Faturamento
direto", the supplier bills the customer) or `rlp`; `deliveryLocation`:
`obra`, `rlp`, `oficina`; `supersedesId` for a reissued order). Labels in
`@rlpapp/shared/compras/purchaseOrders`.
An order RLP placed with a supplier for one project: amount, dates of issue,
authorization, expected and actual delivery, the supplier's invoice ("NF") and
the order PDF. The number ("AA.NNNNNCO", two digits of the year of issue and a
sequence that runs across years) can repeat across projects, so an order is
identified by number + project (`purchaseOrders:upsert`, `bulkUpsert`). From
01/01/2027 every order is born in the app; the purchasing spreadsheet becomes
read-only and only orders issued before that date can be bulk loaded.
Authorizing an order ("Autorizar") needs `compras.autorizar` on top of `compras.write`
(by default only the director role; anyone else by an individual grant);
orders issued before that date load already authorized without it.
Every Monday at 08:00 the weekly check ("Conferência das OCs", `purchaseOrders:reconciliation`) goes as a notification to whoever has `compras.write`, only when something needs action.
Avoid: pedido (alone: a material request is "Pedido de material"), quote
proposal (orders were stored as proposals before this table existed).

### Shopping list
UI: "Lista de compras" (project tab "Compras"). Code: `purchaseOrders:shoppingList`,
`purchaseOrderLines` (what an order made from the list buys).
What is still to be bought for a project: the materials of its approved budgets,
added up per item and sheet, minus the lines of its live orders. Nothing about
the balance is stored, so cancelling an order puts its items back on the list.
Avoid: material request ("Pedido de material", from the site to the stock).

### Material import row
UI: not shown. Code: `materialImportRows`.
The memory of which source spreadsheet row created which material, so
importing the same sheet twice changes nothing.

### Purchasing takeoff
UI: "Takeoff" (under Compras), "Itens do takeoff". Code: `takeoffs`,
`takeoffItems`; takeoff `status`: `draft`, `pricing` ("Em precificação"),
`quoted` ("Cotado"), `approved` ("Aprovado"), `archived`; item `status`:
`draft`, `needs_review` ("Revisar"), `matched` ("Vinculado"),
`sent_to_supplier`, `quoted`, `selected`, `purchased` ("Comprado").
A list of materials and quantities for a project kept in the backend, whose
lines purchasing links to catalog materials and prices. A budget published
from the takeoff desktop arrives as a purchasing takeoff (`source: "desktop"`).
Not the same as the takeoff desktop.

### Material proposal
UI: not named. Code:
`takeoffMaterialProposals`.
A request from the takeoff desktop to create or match a catalog material for
an item the catalog lacks. One per client id, so retries are safe.

### App Takeoff settings
UI: "App Takeoff" → "Gerais e presets". Code: `takeoffKits` (company kits,
"Presets (kits)"), `takeoffSettings` (weights, base prices per kg, VRF brands,
labour, duct norms), `takeoffPriceHistory` (history of base prices per kg).
Company defaults the takeoff desktop downloads with the catalog and applies
under each user's local changes.

### Takeoff web project
UI: RLP Takeoff on the web (`/takeoff/app`), projects saved in the cloud.
Code: `takeoffWorkspaces` (the project file in storage), `takeoffWorkspaceFiles`
(its PDF drawings).
The same project the desktop saves as a `.takeoff.json` file, kept in the
backend instead, with `externalId` equal to the project id.
An outside agent works on it without the editor: it sends marks, lines and
questions ("Perguntas do agente", `agentQuestions` in the project file), which
wait as suggestions for the review. An open decision ("O que falta decidir",
`openDecisions` in `@rlpapp/takeoff-core`) is derived from the project, never
stored: an unpriced line, a page with no scale, an unanswered question.

### Takeoff AI agent
UI: "Agente de IA" (in the takeoff app; App Takeoff → IA on the dashboard),
"Memória", "Execuções". Code: `takeoffAgentMemory` (company conventions the
agent reads on every takeoff), `takeoffAgentRuns` (one per message sent),
`takeoffAgentCalls` (model calls within a run), `takeoffAgentMonthlyUsage`
(cost per user and month, for budgets).
The AI assistant inside the takeoff app, called through the backend proxy so
usage and memory are shared and measured.

### Takeoff agent pass
UI: "Passada" (the full takeoff the agent does when the user clicks "Fazer o
levantamento completo"), with its phases "Leitura", "Plano", "Marcação",
"Conferência". Code: `takeoffAgentPasses` (one per pass, driven by a durable
workflow in `takeoffAgentPass.ts`), `passPhase` on `takeoffAgentRuns` (each run
of a phase is one run). UI: "Por fase da passada" (App Takeoff → IA), with
"Padrão da empresa" for what a phase does not set. Code: `phaseOverrides` on
the agent settings (model, effort and turn limit per phase).
The backend owns the sequence (which phase runs, how many times, the wait for
the plan's approval); the editor sees the drawing and the takeoff, so it
reports where the takeoff stands and runs the phase it is told to. Distinct
from a run: a pass is made of several runs, one per run of a phase.
"Marcação" runs one unit at a time, each in a conversation of its own. UI:
"Unidades da marcação", shown under the phases as "Exaustão ✓ · Infra AC 2/4 ·
Kits", and "Fase: Marcação · Exaustão" on a run (App Takeoff → IA). Code:
`markingUnits` in the editor (derived from the takeoff, never stored),
`unitAttempts` and `markingUnits` on `takeoffAgentPasses`, `passUnit` on
`takeoffAgentRuns`. A unit is a discipline of the budget with the inventory
entries tied to its lines, plus "Kits" (entries quantified by a kit) and "Sem
disciplina" (entries tied to nothing that has a discipline). Each unit has its
own runs, so one that does not get done is run again by itself.
"Conferência" is an audit of the marking that the agent closes itself
(`finish_check`), with its report and the "Pendências justificadas pelo
agente": the gaps of the final review it left open, each with a reason the
estimator reads in the review of suggestions (`aiWorkflow.closing` on the
takeoff).
The plan gets one of two answers: "Aprovar plano" (`approvePlan`, which keeps
what was approved on the pass as `approvedPlan`) or "Pedir ajustes"
(`requestPlanRevision`: the same pass plans again with the user's text, and
nothing is recorded as approved).

### Reading on the server
UI: "Leitura das plantas no servidor" (App Takeoff → IA, off by default), and
in the agent panel "Enviando as plantas para leitura: 3 de 12". Code:
`serverReading` on the agent settings, `reading` on `takeoffAgentPasses`,
`takeoffAgentPassPages` (one per page the editor sent: its pictures in storage
while the reading lasts, then what the model read on it), `takeoffAgentReading.ts`.
The "Leitura" phase of a pass done by the backend instead of a conversation in
the browser: the editor uploads readable pictures of every page once, the
workflow reads the pages in parallel with one model call each, and the editor
applies the merged result to the inventory. The reading in the browser is the
default and what every failure falls back to. The pictures are client
drawings: they belong to the pass and are deleted when the reading or the pass
ends.

### Review lessons
UI: "Lições da revisão" (the run, in App Takeoff → IA and in the editor's
chat), "Aprender com esta revisão" (the offer when a review of the agent's
suggestions is completed), "Aprender com a revisão automaticamente" (the
company setting). Code: `purpose: "review_lessons"` on `takeoffAgentRuns`,
`autoReviewLessons` on the agent settings, `aiReviewLog` on the takeoff (what
the person accepted, corrected and discarded, kept as it happens).
A short run of the agent, outside the pass, that reads what a person decided
in the review and proposes entries for the company's memory, each waiting for
approval like any proposal. A "lição" is such a proposal: a rule for the next
takeoffs, not a note about this one.
Avoid: feedback, training (the model is not trained; the memory is data it is
handed).

## Inventory

### Inventory location
UI: "Estoque central" or the project's stock ("Obra"); "Local de estoque".
Code: `inventoryLocations` (`type`: `central` / `project`).
A place that holds stock: the central warehouse or one project.

### Movement
UI: "Movimentação" ("Nova movimentação"). Code: `inventoryDocuments`,
`inventoryDocumentItems`; `type`: `entry` ("Entrada"), `transfer` ("Envio
para obra"), `consumption` ("Consumo"), `return` ("Retorno"), `adjustment`
("Ajuste"), `reversal` ("Estorno"); `status`: `draft` ("Rascunho"),
`pending_approval` ("Aguardando aprovação"), `approved` ("Exceção aprovada"),
`posted` ("Concluída"), `rejected` ("Recusada"), `reversed` ("Estornada"),
from `packages/shared/src/estoque/movements.ts`.
A document that moves materials between locations. Posting it writes stock
events and updates balances; a posted movement is never edited, only reversed.
One that breaks a compatibility rule waits for approval.
Avoid: transaction, order.

### Field capture
UI: "Cadastro" (Estoque › Cadastro in the app), "Revisão de rascunhos" in
Compras. Code: `materialCaptures` (`clientId`, `outcome`, `quantityMode`).
A material counted or registered on the phone at a location, online or from
the offline queue: it matches an existing material or creates a draft one,
and posts the counted quantity to the balance. Draft materials are reviewed
by purchasing.
Avoid: inventory count (alone), import.

### Shelf label
UI: "Etiquetas de prateleira". Code: `model/inventory/shelfLabels.ts`; no
table.
A printed label with the SKU's QR code for a central-warehouse shelf.
Not a QR label, which identifies one installed equipment.

### Stock event
UI: not shown. Code: `inventoryEvents` (`quantityDelta`).
One line of the stock ledger: a quantity in or out of one location, written
when a movement is posted.

### Inventory balance
UI: "Saldo". Code: `inventoryBalances`.
The quantity of one material available at one inventory location.

### Replenishment policy
UI: "Política de reposição": "Estoque mínimo", "Ponto de reposição", "Meta de
estoque", "Prazo de reposição". Code: `inventoryStockPolicies`
(`minimumQuantity`, `reorderPoint`, `targetQuantity`, `leadTimeDays`);
state `replenishmentState`: `unconfigured` ("Sem política"), `healthy` ("OK"),
`reorder` ("Repor"), `below_minimum` ("Crítico").
When a material at a location needs buying.

### Compatibility rule
UI: "Regras de compatibilidade". Code: `inventoryCompatibilityRules`.
A pair of materials (or categories) that must not go together, or must share
an attribute; a movement breaking one needs approval.

### Material request
UI: "Pedido de material", "Pedidos de obra". Code: `inventoryRequests`,
`inventoryRequestItems`; `status`: `pending`, `approved`, `rejected`,
`cancelled`, `fulfilled` ("Enviado").
A project's request for materials from the central warehouse, fulfilled by one
or more transfer movements (`inventoryDocuments.fulfillsRequestId`). Until
everything is sent it stays `approved` and the UI says "Enviado em parte";
reversing a transfer reopens it. "Encerrar pedido" (`closedAt`) ends it with
what was already sent, and the UI says "Encerrado com falta".
Avoid: purchase order.

## HR

### Employee
UI: "Funcionário". Code: `employees`; `staffGroup`: `obra`, `manutencao`,
`escritorio` ("Equipe"; sócios não são equipe, entram pelo vínculo); `status`: `active`, `on_leave` ("Afastado"),
`terminated` ("Desligado").
A person on the payroll. Not a user, but linked to one (Employee login). Holds
the CPF, admission date and job title that the time clock uses, plus PIS, RG,
CTPS and `employmentType` ("Vínculo": `clt`, `pro_labore` "Sócio / Pró-labore",
`pj`; absent counts as CLT), the documents the directors' payroll sheet tracks.
Only CLT employees enter the payroll run (`entersPayroll` in the shared package):
partners and contractors may have an employee record for their documents and a
login, but stay out of the payroll and its counts. A partner who only needs to
sign in gets just a user, with no employee record.

### Employee login
UI: "Login e ponto" (RH → Funcionários → detalhe). Code: `employees.userId`,
`model/hr/employeeLogin.ts`, permission `rh.funcionarios.login`.
The user an employee signs in as: at most one non-archived employee per user.
HR either links an existing user or creates one from the employee record, with
username and password only (no email) and no access role, just
`ponto.registrar` when enabled. Only a linked employee with a CPF clocks in;
the CPF, admission date and job title go from the employee to the time clock
(`model/hr/employeePonto.ts`). Archiving the employee removes `ponto.registrar`.

### Payroll run
UI: "Folha de pagamento", "Folha"; its month is the "Competência". Code:
`payrollRuns` (`status`: `draft` / `closed`), `payrollLines` (one snapshot of
each employee in the run).
The monthly payroll: earnings, deductions, vouchers and the total to pay
each employee. A closed run is not edited until reopened.

### Employee loan
UI: "Empréstimo". Code: `employeeLoans`.
A loan to an employee, paid back in monthly installments deducted in the payroll.

### Alimony
UI: "Pensão". Code: `employeeAlimonies`, `payrollAlimonyLines`.
A monthly payment to a beneficiary on behalf of an employee, its own line of
the payroll, not part of the employee's deductions or total.

### REP-P component
UI: not named (it is the "Ponto" of the panel and the app). Code: Convex
component `ponto` from `@upcraft/ponto` (`packages/upcraft-ponto`, mounted in
`convex/convex.config.ts`), its client `Ponto` and the app's glue in
`model/hr/ponto.ts`.
The electronic time clock (REP-P, Portaria 671) as a program of its own,
developed by UpCraftCrew and licensed to RLP: it owns every table of the time
clock (punches, NSR, REP events, schedules, treatment, settings, Hora Legal
checks) and builds the fiscal files, the receipt and the timesheet. Users,
permissions, notifications, worksites, photos and the audit log stay in the
app: the app passes the person (`{ userId, name }`), the permission answers
and the geofenced worksites, and receives back what to audit and which days
changed. Ids of the component cross to the app as text.

### Clock person
UI: "Quem bate ponto" (Ponto → Configurar). Code: `clockPeople` (component).
The component's copy of a user as the time clock needs it (name, login,
active, has the permission to clock in, removed), kept by the app on every
change to the user (`people.sync`, which demands the CPF from whoever starts
to clock in and moves the ARP) and refreshed before operations on a person
(`people.refresh`). The user stays the app's.

### Time clock migration
UI: not named (maintenance; the app keeps punches waiting for connection).
Code: `clockComponentState` (component), `convex/timeClockMigration.ts`,
`model/hr/timeClockMigration.ts`, component `migration.ts`.
The one-time copy of the time clock that lived in the app's own tables (the
`clock*` tables and `timeClockCounters` of `schema/hr.ts`, read-only after it)
into the component, with the same NSRs, hashes and times; the old id stays in
`legacyId` and the old `_creationTime` in `createdAt`. Until the switch
(`goLive`) the component refuses to record, and the app keeps offline punches
queued. Runbook in the README (Ponto → Migração para o componente).

### Time clock punch
UI: "Ponto", "Marcação". Code: `clockPunches`; `kind`: `entrada`,
`almoco_saida` ("Saída almoço"), `almoco_retorno` ("Retorno almoço"),
`saida`.
One clock-in or clock-out of a user, with photo and/or position, a sequential
number (NSR, from `timeClockCounters`, shared with the REP events) and, as
the AFD record "7" requires, the CPF the person had (`cpf`), the server's
recording time (`recordedAt`) and the legal SHA-256 hash (`afdHash`),
chained to the previous punch's, all stored when the punch is made. That hash
is the one on the receipt and in the AFD. A person without a CPF still
punches (zeros in the AFD); enabling someone to clock in requires a CPF. The
kind comes from the reading of the day.

### Punch flag
UI: "Alerta" of a punch ("Sem localização", "Sem foto", "Foto antiga",
"Relógio do aparelho divergente", "Enviada com muito atraso", "Toque
repetido"). Code: `clockPunches.flags`; labels in
`@upcraft/ponto/punchFlags`.
What broke a rule when the punch was made. The punch is never refused for
it: it is registered and HR sees the alert. Its time is the server's when
online; offline it is the device's clock at capture (never in the future),
which a slow device clock can put earlier than the real moment (see offline
clock check).
Avoid: rejected punch, invalid punch.

### Offline clock check
UI: "Relógio do aparelho conferido / divergente / mexido / não conferido",
"Hora estimada" (Ponto → Dia → pessoa; Mensal → Integridade). Code:
`clockPunches.clockCheck` and `clockEvidence`, `@upcraft/ponto/clockSync`
(`assessOfflineClock`), component `model/timeClockDeviceClock.ts`.
For a punch made without internet, the check of the device's clock done when
it reaches the server, from what the app sends with it: the app's monotonic
clock at capture and at sending (and whether the app reopened in between),
the device time at sending and the last device↔server offset measured before
the punch. The server estimates the real time and the bounds it must lie in;
a device clock off by more than 30 s ("divergente") or a device time outside
the bounds ("mexido", changed around the punch) gets the "Relógio do aparelho
divergente" flag. The punch keeps the device time (it is what the AFD records,
marked offline): the estimate is information beside it. Old app versions send
nothing, and their offline punches show as "não conferido".

### Hora Legal check
UI: "Relógio do REP-P" (Ponto → Configurações, and a warning above every tab
of the panel). Code: `clockServerTimeChecks`, component `horaLegal.ts` and
`model/timeClockHoraLegal.ts`, `convex/timeClockHoraLegal.ts`, cron "ponto: conferir hora legal".
The hourly measurement of the server clock (the REP-P's clock) against the
Hora Legal Brasileira of the Observatório Nacional (Portaria 671, Anexo IX,
item 2: at most 30 s), read over HTTP from the ON's legal time page, with
NTP.br's HTTPS `Date` header as a fallback. Only measures, never adjusts the
clock. Kept for 5 years. HR is warned when the offset passes 30 s or three
checks in a row fail.

### Punch chain
UI: "Selo da cadeia", "Conferir cadeia" (Ponto → Mensal). Code:
`clockPunches.hashVersion` 2 and `prevHash`; component `model/timeClockIntegrity.ts`.
A version 2 punch's hash covers what was recorded (NSR, person, punch and
capture times, position, photo, offline, the role answered in the app, flags)
and the hash of the previous punch (by NSR; the NSRs in between belong to REP
events), so changing one of those or deleting a punch or event breaks the
chain. The check also recomputes each punch's AFD hash. Fields derived later (worksite name,
geofence status, time label) are not covered. Punches from before version 2
are checked by their own hash but have no link to the previous one. The seal
is the NSR and hash of the latest punch, kept outside the system when the
month closes.

### REP event
UI: "Eventos do REP" (Ponto → Configurar). Code: `clockRepEvents`,
component `model/timeClockArp.ts`; records in `@upcraft/ponto/afd`.
An operation of the REP-P other than a punch, kept in the ARP ("Armazenamento
de Registro de Ponto") with the next NSR of the same sequence as the punches:
the employer's identification (AFD record "2", when HR saves a change), an
employee included, changed or excluded (record "5", following who clocks in,
their CPF and name) and sensitive events (record "6": service unavailable or
back, registered by HR). Never changed or deleted. The clock is the server's,
kept by the infrastructure and only measured by the REP-P (Hora Legal check),
so there are no clock adjustments (record "4").

### Punch receipt
UI: "Comprovante de Registro de Ponto do Trabalhador" (app: after punching and
in Minhas marcações). Code: `@upcraft/ponto/punchReceipt`,
component `model/timeClockReceipt.ts`, `timeClockPunch.myReceipt`.
What Portaria 671 art. 79 requires for each punch: NSR, employer (as in the
last record "2" before it), place, person and CPF, date and time, INPI number
and the AFD hash. The PDF ("Baixar PDF" in the app, the download button in the
person's day on the panel; `timeClockSigning.receiptPdf`,
`@upcraft/ponto/signing`) is built on request from the same rows and
signed in PAdES with the REP signing certificate; it is never stored.

### Clock day
UI: not named ("homem-dia" report). Code: `clockDays`.
The daily summary of one user's punches, the base of the monthly man-day
report.

### Work schedule
UI: "Horário" (RH > Ponto > Horários; "Jornada" for one day). Code:
`clockWorkSchedules` (the current week of each), `clockWorkScheduleVersions`
(the week from each `effectiveFrom` on), `clockScheduleChanges` (who follows
which: the company default without `userId`, a person with it); rules in
`@upcraft/ponto/workSchedules`.
A named weekly schedule ("Horário Comercial Obra"): for each weekday one or two
work periods (Entrada 1 / Saída 1, Entrada 2 / Saída 2) or a day off ("Folga"),
and whether lunch is free ("Almoço livre": its time may move, only its length
counts). Each person who clocks in follows one, or the company default. A day
is read against its weekday. Every change is valid from today on, so past days
keep the schedule of their time; rows from before the named schedules keep a
single `schedule` for every day and are still read that way. A used schedule
is never deleted, only made inactive.
Avoid: escala, turno.

### Forgotten punch
UI: "Horário esquecido", "Horário informado" (asked in the app, approved by
HR). Code:
`clockPunchRequests`.
A time a person says they clocked in or out without punching, or that HR
adds. It never becomes a punch: the timesheet shows it apart from the
registered punches. The person always gives a justification ("Justificativa",
stored in `note`) and can only inform days up to `missedRequestMaxAgeDays`
back (3 to 7, in the clock settings); older days only HR can add. HR sees how
many forgotten punches each person had in the month ("Esquecimentos no mês",
`getMonthMissedCounts`); canceled requests do not count.
Avoid: correction, edited punch.

### Punch adjustment
UI: HR's "Tratamento" of a punch (change its role, disregard it, or return
to the automatic reading). Code: `clockPunchAdjustments`.
A punch is never changed; the latest adjustment of each punch is the one in
effect, and all of them are kept.

### Clock settings
UI: "Configurar ponto". Code: `clockSettings`.
Whether photo and position are required, the duplicate window, how many days
back a person can inform a forgotten punch and the man-day cost.
`repIdentity` holds the employer, INPI number and developer that go in the
fiscal files.

### Clock person CPF
UI: "CPF" (Ponto → Configurar → Quem bate ponto, read-only). Code: `clockPersonCpfs`.
The CPF of a user who clocks in, copied from the linked employee
(Employee login) whenever the employee's CPF changes; nobody edits it in the
time clock. Required before enabling someone to clock in and never removed
while they clock in (only changed). The first CPF covers unassigned
records, including those of inactive users. When HR changes or removes it,
`through` preserves the old CPF up to the last punch or request recorded
on the server. Later offline submissions use the CPF in effect on receipt.

### Clock person details
UI: "Admissão", "Cargo/função" (Ponto → espelho de ponto → Dados do
trabalhador, read-only). Code: `clockPersonDetails`.
The admission date and job title of a user who clocks in, for the timesheet,
copied from the linked employee (`employees.hiredAt`, `employees.jobTitle`).
A field still empty is read straight from the linked employee.

### Fiscal time files
UI: "Arquivos fiscais", "AFD", "AEJ" (Ponto → Mensal). Code:
`@upcraft/ponto/repFiles`, component `model/timeClockRepFiles.ts`.
The files the labor inspection and the courts ask for (Portaria 671): the AFD
lists every punch with its NSR and a SHA-256 chain, the AEJ lists the punches
read as entry or exit, the informed times and the contracted hours. They are
official only with the program registered at the INPI and signed by the
developer: the server builds each file (`timeClockSigning.afdFile`,
`aejFile`) and delivers it with a detached CAdES signature (`.p7s`, the file
name plus ".p7s") made with the REP signing certificate over the exact bytes
downloaded. The AFD carries, in NSR order, the punches (record "7", with the
hash stored at punch time) and the REP events (records "2", "5", "6") of the
period; a punch recorded without a CPF goes out with zeros and a warning.

### Timesheet
UI: "Espelho de ponto" (Ponto → Mensal → Por pessoa → Espelho; app: Minhas
marcações → Espelho do mês). Code: `@upcraft/ponto/timeSheet`,
component `model/timeClockSheet.ts`, `model/hr/timeClockSheet.ts` (payroll fill),
`convex/timeClockSheet.ts`.
The monthly report of one person required by Portaria 671 (art. 84): employer
and worker identification, the contracted hours, for each day the punches as
registered (with NSR) and as treated (included and disregarded, with the
reason), the worked duration and the month totals. The treated punches come
from the same reading as the AEJ (`fiscalDayItems`, `aejDayMarks`), so the two
never disagree. HR sees anyone's; each person sees only their own. The PDF is
built on the server and signed in PAdES with the REP signing certificate (art.
84 does not require it).
Avoid: folha de ponto, cartão de ponto.

### REP signing certificate
UI: "Certificado de assinatura" (Ponto → Configurações). Code:
`@upcraft/ponto/signing` (`certificate.ts`; the cryptography in `cms.ts`,
`pades.ts`, `signingCertificate.ts`), `timeClockSigning.certificateStatus`,
`@upcraft/ponto/repSignature`.
The ICP-Brasil A1 certificate (e-CNPJ) of the REP-P developer (UpCraftCrew)
that signs the outputs of the REP (Portaria 671, arts. 86 to 88): the punch
receipt PDF in PAdES, the AFD and the AEJ with a detached CAdES `.p7s`, and
the timesheet PDF. It lives only in the deployment's environment variables
(`PONTO_SIGNING_PFX_BASE64`, continued in `_2`/`_3`, and
`PONTO_SIGNING_PFX_PASSWORD`) and is read only inside the app's Node actions
(`convex/timeClockSigning.ts`; Convex components cannot run Node); the panel
sees its holder, CNPJ, issuer and validity, never the key. Without it (or
expired, or unreadable) every file still downloads, unsigned, with a warning
("Arquivo sem assinatura: ...").
Avoid: certificado da empresa (it is the developer's, not RLP's).

### Live location
UI: "Localização em serviço" (app: card na tela de ponto; painel: Ponto →
Configurar e os mapas). Code: `clockLiveLocations`,
`model/hr/timeClockLocation.ts`, `@rlpapp/shared/rh/liveLocation`.
The last position of a person while they are working, sent by the app for the
team map. It exists only for people with the personal permission
`ponto.localizacao` (switched on by HR per person) and only while the day
reads as in service (`on_site`): lunch, a mid-day absence, the exit punch, HR
switching it off and a deadline of six hours after the last punch (never past
midnight) all delete the row. One row per person, overwritten at each update:
there is no route history. Seeing it takes `rh.ponto.localizacao`. It is not a
punch and never enters the AFD or the AEJ; a person without it still punches
normally.

### Location notice
UI: "Aviso de localização em serviço", "Ciente em ..." (app: aviso antes de
compartilhar; painel: Ponto → Configurar). Code: `clockLocationNotices`,
`LIVE_LOCATION_NOTICE` and `LIVE_LOCATION_NOTICE_VERSION` in
`@rlpapp/shared/rh/liveLocation`.
The text a person reads in the app before any position is shared, and the
record that they acknowledged it (one row per person and notice version, never
deleted). It is evidence that the person was informed, not consent: the legal
basis of the live location is the employer's legitimate interest. A change in
the meaning of the text bumps the version and asks everyone again.

## Cash flow

Only the directors see it by default (`caixa.read`, `caixa.write`); the payroll
appears as one total, without names.

### Cash forecast
UI: "Caixa" (Financeiro). Code: `cashflow.forecast`, `projectCash`
(`@rlpapp/shared/financeiro/cashflow`).
The bank balance of each of the next 90 days, computed on read and never
stored: medições to receive, purchase orders, contractors, payroll, taxes and
cash entries. What is still to be measured is an expected movement
(`expected`, "previstas"), drawn apart from what is already owed.

### Tight week
UI: "Semana apertada", "Falta" (`short`), "Depende das medições" (`depends`).
Code: `CashWeek.status`, `model/cashflow/weeklyCheck.ts`.
A week whose worst day is below the minimum balance. `short` stays below it
even with the expected medições; `depends` only closes with them. The directors
are told on Mondays.

### Bank balance
UI: "Saldo". Code: `cashBalances`.
The sum of every account at the end of a day, typed by a person. The newest one
is where the forecast starts: what was paid up to that day is already in it.

### Cash entry
UI: "Lançamento", "Contas lançadas à mão". Code: `cashEntries`.
Money in or out that has no record elsewhere in the app: rent, a loan, the
monthly fee of a maintenance contract. Once or every month.

### Payment plan
UI: "Parcelas". Code: `cashPaymentPlans`.
When a purchase order or a contractor's contract is paid, in one or more
installments (`installments`). Without one, a purchase order is assumed to be
paid `payableDays` after delivery, and a contractor waits in the review list.

### Cash settings
UI: "Ajustes". Code: `cashSettings`.
The minimum balance, the payroll charges and revenue tax percentages, and the
default terms. A blank one is unknown, not zero: the screen says it is missing.

### Cash review
UI: "Fora da conta, para conferir". Code: `review` in `cashflow.forecast`.
Amounts owed but left out of the forecast until a person confirms: late
receivables, purchase orders past the assumed date, contracts with no
installments.

## Assistant

### Assistant conversation
UI: "Assistente", "Conversas da obra". Code: `aiChatSessions`,
`aiChatMessages`; proposed actions are intents (`model/ai/intents.ts`).
A user's chat with the AI assistant about one project. Its intents propose
structure and equipment changes the user applies.

## Budget board

### Budget card
UI: "Quadro de orçamentos" (Engenharia → Orçamentos), "Card"; stages
`para_fazer` ("Para Fazer"), `em_andamento` ("Em Andamento"), `concluido`
("Concluído"), `obsoleto` ("Obsoletos"). Code: `budgetCards` (`stage`,
`folderStage`).
The optional `customerId` links to a Customer. The `client` text also supports leads without a record.
One budget being prepared for a client: stage, people responsible, due date
and notes. The board is the source of truth; the budget's folder in the
SharePoint TRELLO folder is only checked against it (`folderStage` says where
the folder was found, `missing` when nowhere).
Avoid: proposal (a quote proposal is a supplier's prices), takeoff.

### SharePoint library
UI: "Arquivos". Code: `model/sharepoint` (`SHAREPOINT_LIBRARIES`); no table.
The company's SharePoint sites the app and the MCP agents may read or write,
each limited to listed folders. The TRELLO folder (`z/Orçamentos/TRELLO`) holds
one subfolder per budget stage.

## Takeoff desktop

### Takeoff Desktop

RLP Takeoff, the desktop app (`apps/takeoff`) in which an estimator measures
drawings and prices the result as a budget sheet (“planilha orçamentária”).
Its projects are local `*.takeoff.json` files. Not the same as a purchasing
takeoff.

### Drawing

One PDF of a takeoff desktop project. The product interface calls it a
“planta.” Markings, page scales and the regions of locations belong to a
drawing; items and locations are shared by the whole project.

### Marking

A count, run or area drawn on a drawing page for one item. The product
interface calls it a “marcação.” A marking is not a medição, which is billable
progress on a contract.

### Location

A named place (floor, apartment, room) of the whole project, drawn as one or
more regions; each region lies on one page of one drawing, and the markings
inside a region are grouped under the location in the budget. The product
interface calls it a “local” or “ambiente.” It lives in the desktop project
file and is not the backend's Environment.

### Discipline

A tab of a takeoff desktop budget workbook (Exaustão, Infra AC, AC Pesado…),
with its own extras and BDI. The product interface calls it a “disciplina” or
“aba.” It is a sales grouping chosen by the estimator, not a property of the
material: each item has its own discipline, and a marking may name another
(“Marcar em” while drawing, or the selection's “Disciplina”), so one item can be
split over several tabs, each with the quantity of its markings.

### Kit

A preset that creates one linked marking per material from a single run or
click (a split's line set: copper, insulation and cable together). Company
kits are edited in App Takeoff (`takeoffKits`).

### Item

A line of a takeoff desktop budget: a material or service with a unit, budget
group, material and labour unit prices and optional waste. Its quantity is
measured from its markings (runs also add their vertical lengths), except for
a duct network or VRF system, whose markings price it rather than measure it.
A duct network always has quantity 1 (“cj”); a VRF system has a number of
identical sets (“cj”) entered by hand.

### Duct Network

A budget item whose sheet metal, insulation, flanges, supports and labour are
computed from the rectangular duct runs drawn on it (NBR 16401). The product
interface calls it a “rede de dutos.”

### VRF System

A budget item for one VRF refrigerant system (condenser and evaporators),
priced from its refrigerant runs, with tube diameters sized by the brand's
tables. The product interface calls it a “sistema VRF.”

### BDI

The multiplier applied to a discipline tab's grand total (“TOTAL GERAL”) to
reach its selling price; 1.42 means 42 % on top of cost. The project sets a
default and each discipline tab may override it, so the selling price of the
whole budget is the sum of the tabs' selling prices, not the overall total
times one BDI.
