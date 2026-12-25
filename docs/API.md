# API HTTP para agentes (`/api/v1`)

Toda função pública do backend pode ser chamada por HTTP com um token de agente. Este documento
é o contrato da API: como autenticar, como descobrir funções, como ler erros e como uma
automação carrega dados sem duplicar.

Código: [`packages/backend/convex/gateway/v1.ts`](../packages/backend/convex/gateway/v1.ts).
Configuração do deployment: [`README.md`](../README.md) (API HTTP para agentes).

## Autenticação

Cada usuário interno cria seus tokens em **Minha conta → Agentes** (`/conta/agentes`). O token
(`rlp_…`) age em nome do dono, com os acessos e permissões dele, e é de dois tipos:

- `read_only`: só executa queries.
- `full_access`: também executa mutations e actions.

Envie-o em todas as chamadas:

```
Authorization: Bearer rlp_…
```

A base é `https://<deployment>.convex.site/api/v1` (o host `.convex.site` do deployment Convex,
não o do app web). Revogar um token vale na hora. Tokens não gerenciam tokens: `agentTokens:*`
nunca é exposto.

## Endpoints

| Método e caminho | O que faz |
| --- | --- |
| `GET /api/v1` | Índice dos endpoints (sem autenticação) |
| `GET /api/v1/me` | Em nome de quem o token age (`user`, `agent_token`) |
| `GET /api/v1/functions` | Catálogo das funções que a API executa |
| `POST /api/v1/query` | Executa uma query: `{ "path": "modulo:funcao", "args": {} }` |
| `GET /api/v1/query?path=…&args=…` | O mesmo, com `args` como JSON na query string |
| `POST /api/v1/mutation` | Executa uma mutation |
| `POST /api/v1/action` | Executa uma action |
| `POST /api/v1/run/<modulo:funcao>` | Executa uma função de qualquer tipo: `{ "args": {} }` |
| `POST /api/v1/auth/token` | Troca o token de agente por um JWT curto, para clientes Convex diretos |
| `GET /.well-known/jwks.json` | Chave pública que assina esses JWTs |

O caminho da função aceita `modulo:funcao` (canônico), `modulo/funcao` e `modulo.funcao`.

As chamadas que executam uma função (`query`, `mutation`, `action` e `run`) respondem com o
resultado dentro de `data`:

```json
{ "data": <o que a função devolve> }
```

Os outros endpoints devolvem o objeto direto na raiz, sem `data`:

| Endpoint | Resposta de sucesso |
| --- | --- |
| `GET /api/v1/me` | `{ user: { id, name, email, username, roles }, agent_token: { id, name, token_prefix, permission, expires_at } }` |
| `GET /api/v1/functions` | `{ count, total, modules, filters, agent_token, user, functions: [...] }` |
| `POST /api/v1/auth/token` | `{ token, token_type, expires_in, expires_at, issuer, deployment_url, user, agent_token }` |

### Descobrir funções

`GET /api/v1/functions` devolve cada função com tipo, requisito de acesso, se este token pode
chamá-la (`allowedForToken`) e os argumentos com seus tipos. Filtros: `module` (ex.:
`medicoes`), `type` (`query`, `mutation`, `action`), `search` (trecho do caminho) e
`allowed=true` (só o que este token pode chamar).

```bash
API=https://<deployment>.convex.site/api/v1
curl "$API/functions?module=medicoes&allowed=true" -H "Authorization: Bearer rlp_…"
curl "$API/functions?search=upsert" -H "Authorization: Bearer rlp_…"
```

Um caminho errado devolve `404` com os caminhos mais parecidos ou com o que o módulo exporta.

## Erros

```json
{ "error": { "code": "RULE_VIOLATION", "message": "…", "details": { } } }
```

| `code` | HTTP | Quando |
| --- | --- | --- |
| `UNAUTHENTICATED` | 401 | Token ausente, inválido, expirado ou revogado |
| `UNAUTHORIZED` | 403 | Token `read_only` tentando gravar |
| `FORBIDDEN` | 403 | O dono do token não tem a permissão que a função exige |
| `NOT_FOUND` | 404 | Função ou registro inexistente |
| `ALREADY_EXISTS` | 409 | Já existe um registro igual (inclusive com a mesma referência externa) |
| `CONFLICT` | 409 | Escrita concorrente; repita a chamada |
| `RULE_VIOLATION` | 422 | A regra de negócio recusou (mensagem em português, pronta para mostrar) |
| `VALIDATION_ERROR` | 400 | Argumentos fora do validador; `details` aponta o campo |
| `RATE_LIMITED` | 429 | Muitas chamadas em pouco tempo; espere e repita |
| `NOT_CONFIGURED` | 503 | O deployment não tem a chave de assinatura |
| `FUNCTION_ERROR` | 400 | A função falhou por outro motivo |
| `INTERNAL_ERROR` | 500 | Falha do gateway |

## Convenções de dados

- **Datas**, na maioria dos campos, são números: milissegundos desde 1970 (UTC). Para uma data
  sem hora, use o meio-dia UTC do dia (`Date.UTC(2026, 5, 10, 12)`), que cai no mesmo dia em
  qualquer fuso do Brasil. Algumas funções pedem a **data civil** como texto, o dia no horário
  de Brasília (`"2026-06-10"`): é o caso de `date` em `timeClock:getDay`. Siga o validador de
  cada função em `GET /functions` (`number` ou `string`): o tipo trocado volta
  `VALIDATION_ERROR`.
- **Dinheiro** é em centavos inteiros (`amountCents: 1234567` = R$ 12.345,67).
- **Ids** são os `_id` do Convex, como string. Um id de outra tabela é recusado com
  `VALIDATION_ERROR`.
- Em `update`, campo omitido fica como está; nos campos que aceitam, `null` limpa o valor.

## Referência externa: carregar sem duplicar

Uma automação que lê e-mails ou planilhas precisa poder repetir a carga. Para isso, contratos,
medições, propostas, fornecedores e documentos de obra guardam de onde vieram:

- `externalSource`: o tipo de documento de origem, em maiúsculas (`"CO"`, `"NF"`, `"PRC"`,
  `"COBRANCA_GERAL"`). Até 32 caracteres: letras, dígitos, `_`, `.` e `-`. Minúsculas são
  convertidas.
- `externalId`: o identificador naquele documento, como está escrito nele (`"26.37787"`,
  `"397/26"`). Até 120 caracteres; maiúsculas e minúsculas diferem.

Os dois vão sempre juntos, e o par é único dentro de cada tabela. A regra é a mesma nos cinco
recursos:

| Chamada | Com uma referência já usada |
| --- | --- |
| `create` | Recusa com `ALREADY_EXISTS` |
| `update` | Marca um registro existente com a referência (não dá para apagá-la) |
| `upsert` | Atualiza o registro dessa referência (documento de obra: devolve o existente, sem alterar); se não existe, cria |

Todo `upsert` exige a referência e devolve o id e `created` (`true` se criou, `false` se já
existia):

| Função | Devolve | Se já existe |
| --- | --- | --- |
| `contracts:upsert` | `{ contractId, created }` | Atualiza o contrato e seus itens de serviço |
| `medicoes:upsertMedicao` | `{ medicaoId, created }` | Rascunho: atualiza tudo. Fora do rascunho: só o faturamento; valor diferente é recusado |
| `quoteProposals:upsert` | `{ proposalId, priceEventIds, created }` | Atualiza o cabeçalho; as linhas não são regravadas |
| `suppliers:upsert` | `{ supplierId, created }` | Atualiza o cadastro |
| `projectDocuments:upsert` | `{ documentId, created }` | Não atualiza: descarta o PDF recém-enviado e devolve o documento existente como está. Nome, descrição e acesso mudam com `projectDocuments:update`; trocar o PDF é remover e cadastrar outro |

Registros criados antes desta referência existir podem ser marcados depois, com o `update` do
recurso (ou `medicoes:setBilling`), passando `externalSource` e `externalId`.

Ordens de compra são a exceção: o número da OC se repete entre obras (`25.35571CO` está na 1724
e na 1733), então a chave de `purchaseOrders:upsert` e `purchaseOrders:bulkUpsert` é o par
**número + obra**, e a referência externa (`"CO"` + número) é só informativa. Obras usam o
número legado: `projects:upsertByLegacyNumber` cria ou atualiza a obra daquele número.

| Função | Chave | Devolve |
| --- | --- | --- |
| `purchaseOrders:upsert` | `number` + obra (`projectId` ou `projectLegacyNumber`) | `{ purchaseOrderId, created, changed, warnings }` |
| `purchaseOrders:bulkUpsert` | a mesma, até 100 por chamada | um resultado por item: `created`, `updated`, `unchanged` ou `error` com `message` |
| `projects:upsertByLegacyNumber` | `legacyNumber` | `{ projectId, created }` |

A auditoria guarda a referência (`source`) e o token de agente que fez cada gravação.

## Receitas

Nos exemplos, `call` é:

```bash
call() { curl -sS "$API/$1" -H "Authorization: Bearer $RLP_TOKEN" \
  -H "Content-Type: application/json" -d "$2"; }
```

### Contrato de venda ao cliente

```bash
call mutation '{
  "path": "contracts:upsert",
  "args": {
    "externalSource": "PRC", "externalId": "1823-A",
    "title": "Climatização do 3º andar",
    "direction": "client_sale", "kind": "base",
    "projectId": "<id da obra>", "customerId": "<id do cliente>",
    "contractNumber": "397/26", "retentionPercent": 5,
    "materialsValueCents": 30000000, "laborValueCents": 18500000,
    "signedAt": 1781092800000,
    "serviceItems": [{ "description": "Instalação", "valueCents": 48500000 }]
  }
}'
```

`materialsValueCents` e `laborValueCents` repartem o valor como a proposta (PRC) faz; o de
material é o teto das compras da obra em `purchaseOrders:projectSummary`.

Um contrato precisa de pelo menos um item de serviço com valor maior que zero. Aditivo é
`"kind": "addendum"` com `parentContractId`. Contratação de empreiteiro é
`"direction": "contractor_hire"` com `contractorId`.

### Medição com nota fiscal

Medições existem para contratos de venda ao cliente ligados a uma obra.

```bash
call mutation '{
  "path": "medicoes:upsertMedicao",
  "args": {
    "externalSource": "NF", "externalId": "4521",
    "contractId": "<id do contrato>",
    "basis": "valor_fixo", "amountCents": 9700000,
    "referenceDate": 1781092800000,
    "description": "Medição 3",
    "invoiceNumber": "4521",
    "invoiceIssuedAt": 1781092800000, "dueDate": 1783684800000,
    "retentionCents": 485000, "directBillingCents": 0
  }
}'
```

`basis` é `percentual` (com `percent`), `valor_fixo` (com `amountCents`) ou
`progresso_equipamentos`. Quando o dinheiro entra, registre o recebimento. A
medição precisa estar aprovada; o recebimento a marca como `paga` e por isso exige a permissão de
aprovar medições. Numa já paga, basta a de editar medições. (Numa medição em rascunho, ou na criação, o recebimento é recusado):

```bash
call mutation '{
  "path": "medicoes:setBilling",
  "args": { "medicaoId": "<id>", "receivedAt": 1783684800000, "receivedCents": 9215000 }
}'
```

O status (`rascunho` → `aprovada` → `paga`) anda um passo por vez com
`medicoes:setMedicaoStatus`, que exige a permissão de aprovar medições. A data do pagamento
é a da chamada, ou a do recebimento (`receivedAt`) quando é ele que marca a medição como paga. Voltar de `paga` para `aprovada` apaga o
recebimento registrado.

### Ordem de compra (OC)

A OC tem tabela própria. Número no formato `AA.NNNNNCO`, com o ano da emissão no prefixo;
datas entre 2015 e um ano a partir de hoje; valor em centavos maior que zero; obra existente e
não arquivada. Sem `status`, vale o que os dados provam (NF → `invoiced`, entrega →
`delivered`, autorização → `authorized`, senão `awaiting_authorization`). Em `create` e `update` os
dados precisam provar também os passos do meio: uma NF só fatura a OC autorizada e entregue
(`authorizedAt`, `deliveredAt`). A carga (`upsert`, `bulkUpsert`) de OC emitida antes de 01/01/2027
não exige isso, e um `update` posterior só cobra os passos entre o status atual e o novo: uma OC carregada
como `authorized` sem `authorizedAt` pode ser faturada sem essa data. Informar `status` `authorized` ou `delivered` sem a data registra agora. São recusados um
`status` anterior ao que os dados provam e apagar (`null`) a data ou a NF de um passo já dado: volte
antes com `setStatus`. OC faturada não é cancelada: volte-a antes para entregue com `setStatus`.

```bash
call mutation '{
  "path": "purchaseOrders:upsert",
  "args": {
    "number": "26.37838CO", "projectLegacyNumber": 1779,
    "supplierNameRaw": "Dufrio", "discipline": "ac",
    "description": "Condensadoras e evaporadoras",
    "amountCents": 12500000, "billing": "direct", "deliveryLocation": "obra",
    "issuedAt": 1773154800000, "authorizedAt": 1773241200000, "authorizedBy": "Rodrigo",
    "expectedDeliveryAt": 1774450800000,
    "pdfSharePointUrl": "https://<tenant>.sharepoint.com/sites/Projetos/.../26.37838CO.pdf"
  }
}'
```

`discipline` é uma da lista: `ac`, `ac_infra`, `exhaust`, `pressurization`, `outside_air`,
`fire_detection`, `electrical` ou `general` (o nome em português ou o da aba do orçamento também
serve). A OC emitida a partir de 01/01/2027 só sai do rascunho com ela; a carga da planilha guarda o
texto que não estiver na lista.

`warnings` avisa sem impedir: o mesmo número em outra obra, entrega antes da emissão. A carga da
planilha vai em lotes de até 100 com `purchaseOrders:bulkUpsert` (`{ "items": [...] }`, os mesmos
campos), que só aceita OCs emitidas antes de 01/01/2027: dali em diante a OC nasce no app, e o
lote também não altera uma OC já lançada com emissão a partir dessa data. A reemissão
(`supersedesId`) fica na obra da OC original.
Se o número da obra estiver em mais de uma obra, a OC é recusada: informe `projectId`.

Recarregar uma OC que já existe nunca a faz voltar no fluxo: um `status` anterior ao atual é
ignorado (com um aviso em `warnings`), e os dados só a avançam quando trazem algo novo (a NF,
a data de entrega). Para voltar um passo, use `purchaseOrders:setStatus`. Voltar de faturada para
entregue apaga a NF da OC: corrija também a planilha, senão a próxima carga traz a NF de volta
(para a OC ela é um dado novo) e a OC volta a faturada.

Depois, o status anda com `purchaseOrders:setStatus` (`at` = data do evento, `by` = quem
autorizou ou recebeu, `invoiceNumber` ao faturar).

**Autorizar** pede, além de `compras.write`, a permissão `compras.autorizar` ("Autorizar ordens
de compra": por padrão só a diretoria; os demais, administração inclusive, por ajuste individual
em Configurações → Usuários; o acesso Compras emite, mas não autoriza). Sem ela, o dono do token recebe `FORBIDDEN` (403) com
`permission: "compras.autorizar"` quando a escrita autoriza a OC: `setStatus` para `authorized`
vindo de `draft` ou `awaiting_authorization`, e `create`, `update` ou `upsert` cujo resultado
está autorizado (status `authorized` ou adiante, informado ou inferido, ou `authorizedAt` /
`authorizedBy` preenchidos) numa OC que ainda não estava, ou que trocam a data ou o autor da
autorização, ou que mudam o valor, o fornecedor ou a obra de uma OC já autorizada (sem a
permissão, volte a OC para `awaiting_authorization`, edite e peça a autorização de novo), ou que
levam a emissão de uma OC autorizada para 01/01/2027 em diante. Voltar de `delivered` para `authorized` só desfaz a entrega e não pede a permissão.

Exceção da carga histórica: `upsert` e `bulkUpsert` de OCs emitidas antes de 01/01/2027 (antes e
depois da escrita) não pedem `compras.autorizar`. Essas OCs foram autorizadas fora do app, na
planilha, e a carga só registra o que já aconteceu; por isso o agente que importa a planilha
funciona com o token de alguém de compras. Em `bulkUpsert`, a recusa de um item sai como
`outcome: "error"` só nele. `create`, `update` e `setStatus` sempre pedem a permissão.

Para consultar: `purchaseOrders:list`
(`projectId`, `status`, `number`, `view`: `awaiting_authorization`, `deliveries_week`,
`without_invoice`, `overdue_delivery`; `deliveries_week` e `overdue_delivery` pedem `now`;
devolve `{ orders, complete }`, e `complete: false` quer dizer que a busca parou no limite de
leitura e pode haver outras OCs: busque pelo número), `purchaseOrders:get`,
`purchaseOrders:projectSummary` (contrato de material, comprado e saldo) e
`purchaseOrders:reconciliation` (conferência semanal: paradas, atrasadas, sem NF, sem PDF,
números em mais de uma obra).
Toda segunda às 08:00 a conferência sai também como aviso no app para quem tem `compras.write`, quando há algo a resolver.
`purchaseOrders:projectOptions` lista as obras abertas (id, número, nome, cliente) para escolher
a obra de uma OC nova com a permissão das OCs, sem `obras.read`.

O PDF da OC sobe em três passos, como o documento de obra (abaixo):
`purchaseOrders:generatePdfUploadUrl`, o `POST` do arquivo com `Content-Type: application/pdf`
e `purchaseOrders:setPdf` (`{ "purchaseOrderId", "storageId" }`; ou `sharePointUrl` com o link).
Se o `setPdf` falhar, apague o arquivo enviado com `purchaseOrders:discardPdfUpload`
(`{ "storageId" }`): ele recusa o arquivo que já é o PDF de uma OC e o enviado há mais de um dia.

### Preços pagos de uma OC

Quando a OC traz preço por material, as linhas podem entrar também como proposta com
`"source": "purchase"`, para alimentar o histórico de preços. Não lance a OC só como proposta:
uma linha "vb" com o total não é preço de material. O número da OC se repete entre obras, então
`externalId` e `reference` levam também o número da obra: com só o número da OC, a proposta da
segunda obra acharia a da primeira e a levaria para lá.

```bash
call mutation '{
  "path": "quoteProposals:upsert",
  "args": {
    "externalSource": "CO", "externalId": "1779/26.37787",
    "supplierId": "<id do fornecedor>", "projectId": "<id da obra>",
    "receivedAt": 1781092800000, "reference": "26.37787CO (obra 1779)",
    "source": "purchase", "paymentTerms": "28 ddl",
    "lines": [
      { "materialId": "<id do material>", "unitPriceCents": 12990, "unit": "m", "quantity": 120 },
      { "rawDescription": "Suporte para condensadora", "unitPriceCents": 8900, "quantity": 4 }
    ]
  }
}'
```

`quoteProposals:list` filtra por `projectId` e por `supplierId`.

### Documento de obra (PDF)

O jeito simples é `projectDocuments:attachPdf` (ver MCP, no fim): uma chamada com o PDF em
base64 ou uma URL https. Para arquivos maiores que 32 MiB, ou quando o cliente já tem o arquivo
em disco, o envio vai direto para o armazenamento, em três passos.

```bash
# 1. URL de envio (vale por uma hora)
UPLOAD_URL=$(call mutation '{"path":"projectDocuments:generateUploadUrl","args":{}}' | jq -r .data)

# 2. Envio do PDF; a resposta traz o storageId
STORAGE_ID=$(curl -sS -X POST "$UPLOAD_URL" -H "Content-Type: application/pdf" \
  --data-binary @pedido.pdf | jq -r .storageId)

# 3. Cadastro do documento na obra
call mutation '{
  "path": "projectDocuments:upsert",
  "args": {
    "externalSource": "CO", "externalId": "26.37787",
    "projectId": "<id da obra>", "storageId": "'"$STORAGE_ID"'",
    "name": "Pedido 26.37787CO", "technicianAccess": "none"
  }
}'
```

Só PDF é aceito. `technicianAccess` é `none`, `all` ou `selected` (com `allowedTechnicianIds`).
Se o cadastro falhar, apague o arquivo enviado com `projectDocuments:discardUpload`.

### Startup de equipamento

```bash
call mutation '{
  "path": "projectEquipment:setStartup",
  "args": {
    "itemId": "<id do equipamento planejado>",
    "serialNumber": "4T8K112233", "startupDate": 1781092800000,
    "startupTicketNumber": "CH-88213", "responsibleId": "<id do usuário>"
  }
}'
```

Os ids dos equipamentos planejados vêm de `projects:getHierarchy`. O startup não muda o status
do equipamento.

### Observações e responsável da obra

```bash
call mutation '{
  "path": "projects:update",
  "args": { "projectId": "<id da obra>", "notes": "Acesso só após as 18h.", "responsibleId": "<id do usuário>" }
}'
```

## Cliente Convex direto

`POST /api/v1/auth/token` devolve `{ token, expires_in, deployment_url, … }`. Esse JWT serve em
qualquer cliente Convex (`ConvexHttpClient`, `ConvexClient` com subscriptions) contra
`deployment_url`, com as mesmas regras do token de agente. Ele dura pouco: peça outro quando
expirar.

## MCP

Para um agente de IA, o caminho recomendado é o servidor MCP do app web (`/mcp`), com o mesmo
token `rlp_…`: as ferramentas são curadas, descritas e validadas, e ids de storage e URLs de
upload nunca aparecem. As funções desta página têm ferramentas próprias lá: `upsert_contract`,
`upsert_measurement`, `set_measurement_billing`, `upsert_quote_proposal`, `upsert_supplier`,
`set_equipment_startup`, `upsert_purchase_order` e `attach_project_document_pdf`. Com
`/mcp?areas=obras,compras` o agente carrega só as ferramentas dessas áreas.

`attach_project_document_pdf` (`projectDocuments:attachPdf`) cadastra o documento de obra numa
chamada só: recebe o PDF em `contentBase64` (até 3,5 MiB) ou por `sourceUrl` https (até 32 MiB,
em geral o `downloadUrl` de `read_sharepoint_file`). Com `externalSource` e `externalId`, repetir
a chamada devolve o documento existente (`created: false`) sem baixar o arquivo de novo. A mesma
função serve à API (`POST /api/v1/action`), no lugar dos três passos da receita acima.

O levantamento de uma planta inteira também sai pela API (`POST /api/v1/action`, token
`full_access`): `takeoffWorkspaces:create` (mutation), `takeoffWorkspaces:attachPdf`,
`takeoffWorkspaces:submitQuantities`, `takeoffWorkspaces:getBudget` e
`takeoffWorkspaces:exportXlsx`. Um corpo mínimo de envio, com uma linha de 5 m em 1:50:

```json
{
  "path": "takeoffWorkspaces:submitQuantities",
  "args": {
    "workspaceId": "…",
    "scales": [{ "drawing": "tipo.pdf", "page": 1, "ratio": 50 }],
    "lines": [
      {
        "name": "Tubo de cobre 1/4\"",
        "unit": "m",
        "discipline": "Infra AC",
        "marks": [
          { "drawing": "tipo.pdf", "page": 1, "room": "Pavimento tipo", "repeat": 12, "points": [[100, 100], [383.5, 100]] }
        ]
      }
    ],
    "questions": [{ "text": "A cobertura entra no escopo?", "assumption": "não entra." }]
  }
}
```

Pontos são `[x, y]` em pontos do PDF (72 por polegada), do canto superior esquerdo da página como
ela aparece; páginas contam de 1.

Configuração e lista de ferramentas: [`README.md`](../README.md) (MCP).
