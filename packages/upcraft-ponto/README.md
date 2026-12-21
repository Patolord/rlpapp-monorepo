# Upcraft Time REP-P (`@upcraft/ponto`)

Núcleo de ponto eletrônico da UpCraftCrew, versão 1.0.0: o REP-P (Portaria MTP nº 671/2021) como
componente Convex, a lógica pura do ponto e a biblioteca de assinatura ICP-Brasil. Hoje só a RLP
o usa, montado no backend do monorepo.

Este pacote **não** é um REP-P certificado nem declara conformidade com a Portaria 671. Veja
"Lacunas conhecidas" no fim.

## Identificadores

- Nome e versão do produto: `src/logic/product.ts` (`PRODUCT_NAME`, `PRODUCT_VERSION`). É o que sai
  no registro "08" do AEJ, no rodapé do espelho e nos metadados dos PDFs. Um teste confere a versão
  com a do `package.json`.
- O pacote continua `@upcraft/ponto` e o componente continua `defineComponent("ponto")`: trocar o
  nome do componente mudaria o caminho das tabelas e exigiria migrar os dados já gravados.
- Titularidade: arquivo `NOTICE` deste pacote.

## Partes

| Export | O que é |
| --- | --- |
| `./convex.config` | o componente, para `app.use(...)` |
| `./client` | `Ponto`, o cliente que o app usa para chamar o componente e receber os efeitos |
| `./signing` | assinatura CMS/PAdES do comprovante, AFD, AEJ e espelho (precisa de `node:crypto`) |
| `./afd`, `./pontoDay`, `./timeSheet`, ... | lógica pura, sem Convex |
| `./product` | nome e versão do produto |
| `./test` | `register` e `runInPonto` para o `convex-test` do app |

## Contrato com o app que instala (hospedeiro)

O componente tem tabelas próprias e não lê nada do app. Cabe ao hospedeiro:

1. **Montar** o componente em `convex/convex.config.ts`: `app.use(ponto)`.
2. **Autenticar e autorizar.** O componente não conhece usuários nem permissões. O app confere as
   permissões dele e chama o componente informando quem fez a operação (`actor`).
3. **Informar as pessoas** (`people.sync`): id externo (o usuário do app), nome, login e situação.
   O CPF entra por `files.setPersonCpf`.
4. **Informar os locais de trabalho** como dados, a cada marcação (`worksites`). Os campos
   `projectId` e `projectName` das marcações e dos dias são o local de trabalho do hospedeiro
   (na RLP, a obra).
5. **Aplicar os efeitos.** As mutations devolvem `{ value, effects }`. `Ponto.mutate` entrega os
   efeitos aos ganchos do app (`onAudit`: a linha de auditoria, que é do app; os dias recalculados)
   e devolve `value`.
6. **Assinar fora do componente.** Componentes Convex não têm `node:crypto`. A assinatura usa
   `@upcraft/ponto/signing` numa action Node do app, com o certificado que o app guarda.
7. **Guardar a foto da marcação**, se houver: ela fica no armazenamento do app, não no componente.

Na RLP, essa ligação está em `packages/backend/convex/model/hr/ponto.ts`.

## Instâncias

Cada instância montada (`app.use(ponto, { name })`) tem tabelas próprias e, por isso, a sua
sequência de NSR e a sua cadeia de hashes. `tests/component/instances.test.ts` verifica isso com
duas instâncias. **Ainda não está decidido** se cada estabelecimento do empregador deve ser uma
instância. A RLP monta uma instância só, com o nome `ponto`.

## Importação das tabelas antigas

`src/component/migration.ts`, `importTables.ts` (`IMPORT_TABLES`, na ordem em que o app manda) e os
campos `legacyId` existem para a virada da RLP: levar as tabelas de ponto que o app tinha antes
para dentro do componente. Durante a importação o
componente recusa marcações (o app guarda no aparelho e reenvia). Retirar esse código depois da
virada em produção é decisão em aberto.

## Testes

```bash
pnpm -F @upcraft/ponto check-types
pnpm -F @upcraft/ponto test
```

Os testes do componente rodam no `convex-test` (edge-runtime). Os do app hospedeiro registram o
componente com `@upcraft/ponto/test`.

## Lacunas conhecidas

- Coletor fixo "01".
- Eventos sensíveis só lançados manualmente.
- Espelho sem hora noturna reduzida e sem horários pré-assinalados.
- Certificado carregado sem conferir a cadeia ICP-Brasil nem o CNPJ do titular.
