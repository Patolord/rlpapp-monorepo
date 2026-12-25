/**
 * Manifesto de ferramentas curadas, orientadas a tarefa.
 *
 * Cada entrada liga uma ferramenta MCP a uma função pública do Convex. O schema
 * de entrada vem do validador da função (via catálogo, ver convex-schema.ts);
 * tudo o que o agente precisa para *escolher* a ferramenta (nome, descrição,
 * anotações) é escrito à mão aqui, nos arquivos de `manifest/` (um por domínio).
 *
 * Regras:
 * - Nome pela intenção (`create_customer`), não pela implementação.
 * - Diga quando usar, o que devolve e as unidades (epoch ms, centavos).
 * - Marque como `destructive` o que apaga/arquiva/revoga.
 * - Use `serverArgs` para argumentos que o agente nunca deveria informar (`now`).
 * - Use `omitArgs` para argumentos que o agente também não informa e o servidor
 *   não preenche (ex.: `projectStorageId`).
 * - Use `mapResult` para tirar da resposta o que o agente não deve ver (ids de
 *   storage, URLs de upload).
 * - Nunca inclua funções que devolvam tokens de QR code, ids de storage ou
 *   URLs de upload: as 6 ferramentas de engenharia já existentes (tools.ts)
 *   removem esses campos de propósito. `generateUploadUrl` e `registerPdf`
 *   ficam de fora; anexar PDF do Takeoff Web é `attachPdf` (base64 ou URL).
 */

import type { ToolArea } from "./areas";
import { ARQUIVOS_TOOLS } from "./manifest/arquivos";
import { ATENDIMENTOS_TOOLS } from "./manifest/atendimentos";
import { CLIENTES_TOOLS } from "./manifest/clientes";
import { COMPRAS_EXTRA_TOOLS, COMPRAS_TOOLS } from "./manifest/compras";
import { CONTRATOS_TOOLS } from "./manifest/contratos";
import { AGENT_TOKEN_TOOLS, EQUIPE_TOOLS } from "./manifest/equipe";
import { ESTOQUE_EXTRA_TOOLS, ESTOQUE_TOOLS } from "./manifest/estoque";
import { MANUTENCAO_TOOLS } from "./manifest/manutencao";
import { OBRAS_EXTRA_TOOLS, OBRAS_TOOLS } from "./manifest/obras";
import { ORCAMENTOS_TOOLS } from "./manifest/orcamentos";
import { ORDENS_DE_COMPRA_TOOLS } from "./manifest/ordens-de-compra";
import { PAINEL_TOOLS } from "./manifest/painel";
import { RH_TOOLS } from "./manifest/rh";
import { TAKEOFF_WEB_TOOLS } from "./manifest/takeoff-web";

export interface ToolSpec {
  /** Nome MCP: `^[a-zA-Z0-9_-]{1,64}$`. */
  name: string;
  /** Função pública do Convex, `modulo:funcao`. */
  function: string;
  title: string;
  description: string;
  /** Mutations que removem ou alteram dados de forma irreversível. */
  destructive?: boolean;
  /** Repetir a chamada com a mesma entrada não tem efeito adicional. */
  idempotent?: boolean;
  /**
   * Action que só lê (fala com um serviço externo sem gravar nada): vale como
   * query nas anotações e aparece também em conexões somente-leitura.
   */
  readOnly?: boolean;
  /** Descrições por argumento que sobrepõem as dicas compartilhadas. */
  fieldDescriptions?: Record<string, string>;
  /** Argumentos preenchidos pelo servidor; saem do schema de entrada. */
  serverArgs?: () => Record<string, unknown>;
  /**
   * Argumentos que o agente não informa e o servidor não preenche; saem do
   * schema de entrada (ex.: `projectStorageId`).
   */
  omitArgs?: readonly string[];
  /** Transforma a resposta da função antes de devolver ao agente. */
  mapResult?: (data: unknown) => unknown;
}

/**
 * Ferramentas por área do app. Um agente pode carregar só as que usa
 * (`/mcp?areas=obras,compras`): cada definição ocupa contexto do modelo em toda
 * conversa. É economia, não controle de acesso; quem limita é o dono do token.
 */
export const TOOL_AREAS: Record<ToolArea, readonly ToolSpec[]> = {
  obras: [...OBRAS_TOOLS, ...OBRAS_EXTRA_TOOLS],
  manutencao: MANUTENCAO_TOOLS,
  clientes: CLIENTES_TOOLS,
  contratos: CONTRATOS_TOOLS,
  orcamentos: ORCAMENTOS_TOOLS,
  takeoff: TAKEOFF_WEB_TOOLS,
  compras: [...COMPRAS_TOOLS, ...COMPRAS_EXTRA_TOOLS, ...ORDENS_DE_COMPRA_TOOLS],
  estoque: [...ESTOQUE_TOOLS, ...ESTOQUE_EXTRA_TOOLS],
  rh: RH_TOOLS,
  painel: PAINEL_TOOLS,
  equipe: [...EQUIPE_TOOLS, ...AGENT_TOKEN_TOOLS],
  arquivos: ARQUIVOS_TOOLS,
  atendimentos: ATENDIMENTOS_TOOLS,
};

/** Todas as ferramentas, na ordem em que aparecem no MCP. */
export const TOOLS: readonly ToolSpec[] = Object.values(TOOL_AREAS).flat();

/**
 * Áreas pedidas em `?areas=`. `null` = todas (parâmetro ausente ou vazio);
 * nome desconhecido volta em `unknown`, para o cliente corrigir a URL.
 */
export function parseToolAreas(
  url: string
): { areas: ToolArea[] | null } | { unknown: string[] } {
  const names = new URL(url).searchParams
    .getAll("areas")
    .flatMap((value) => value.split(","))
    .map((name) => name.trim().toLowerCase())
    .filter(Boolean);
  const known = (name: string): name is ToolArea => Object.hasOwn(TOOL_AREAS, name);
  const unknown = names.filter((name) => !known(name));
  if (unknown.length > 0) return { unknown };
  return { areas: names.length > 0 ? [...new Set(names.filter(known))] : null };
}

/** Queries, e actions marcadas `readOnly` no manifesto. */
export function isReadTool(spec: ToolSpec, type: "query" | "mutation" | "action"): boolean {
  return type === "query" || (type === "action" && spec.readOnly === true);
}

export function isDestructive(spec: ToolSpec): boolean {
  return spec.destructive ?? /^(delete|remove|archive|revoke)_/.test(spec.name);
}
