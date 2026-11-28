/**
 * Adapts the shared `AGENT_TOOLS` registry (used by the local MCP server) into
 * Vercel AI SDK v7 `tool()` definitions so every tool added to `AGENT_TOOLS`
 * works identically in both the built-in agent and external MCP clients.
 */

import { errorMessage } from "@rlpapp/shared/errors";
import { type JSONSchema7, jsonSchema, type ToolSet, tool } from "ai";
import type { AgentContext } from "../context";
import { AGENT_TOOLS } from "../tools";
import { type AgentTool, ToolError, type ToolResult } from "../toolTypes";

export interface ToolActivityHooks {
  onToolStart?: (event: { toolName: string; label: string; args: Record<string, unknown> }) => void;
  onToolFinish?: (event: {
    toolName: string;
    label: string;
    isError: boolean;
    summary: string;
  }) => void;
}

/** Friendly Portuguese one-liner shown in the chat panel while a tool runs. */
export function formatToolStartLabel(toolName: string, args: Record<string, unknown>): string {
  const page = typeof args.page === "number" ? args.page : null;
  const name = typeof args.name === "string" ? args.name.trim() : "";
  const query = typeof args.query === "string" ? args.query.trim() : "";

  switch (toolName) {
    case "get_memory":
      return "Lendo a memória da empresa…";
    case "propose_memory":
      return "Propondo uma lição na memória…";
    case "get_takeoff":
      return "Lendo o estado do takeoff…";
    case "list_markings":
      return page ? `Listando marcações da página ${page}…` : "Listando marcações…";
    case "view_page":
      return page ? `Visualizando a página ${page}…` : "Visualizando a planta…";
    case "read_text":
      return page ? `Lendo textos da página ${page}…` : "Lendo textos da planta…";
    case "detect_room":
      return "Detectando contorno do ambiente…";
    case "find_similar":
      return "Procurando símbolos semelhantes…";
    case "measure":
      return "Medindo distância na planta…";
    case "search_catalog":
      return query ? `Buscando "${query}" no catálogo…` : "Buscando no catálogo…";
    case "list_kits":
      return "Consultando kits da empresa…";
    case "set_scale":
      return page ? `Definindo escala da página ${page}…` : "Definindo escala…";
    case "create_item":
      return name ? `Criando item "${name}"…` : "Criando item no orçamento…";
    case "create_location":
      return name ? `Criando ambiente "${name}"…` : "Criando ambiente…";
    case "add_markings":
      return "Adicionando marcações sugeridas…";
    case "add_kit_run":
      return "Aplicando kit na planta…";
    case "remove_suggestions":
      return "Removendo sugestões anteriores…";
    case "delete_items":
      return "Apagando itens do orçamento…";
    case "delete_locations":
      return "Apagando ambientes…";
    case "delete_markings":
      return "Apagando marcações…";
    case "get_duct_summary":
      return "Consultando redes de dutos…";
    case "create_duct_network":
      return name ? `Criando rede de dutos "${name}"…` : "Criando rede de dutos…";
    case "add_duct_runs":
      return "Marcando dutos retangulares…";
    case "update_duct_runs":
      return "Atualizando trechos de dutos…";
    case "set_duct_settings":
      return "Configurando parâmetros de dutos…";
    case "get_vrf_summary":
      return "Consultando sistemas e regras VRF…";
    case "create_vrf_system":
      return name ? `Criando sistema VRF "${name}"…` : "Criando sistema VRF…";
    case "update_vrf_system":
      return "Atualizando sistema VRF…";
    case "add_vrf_runs":
      return "Marcando trechos de tubulação VRF…";
    case "update_vrf_runs":
      return "Atualizando trechos VRF…";
    case "set_vrf_settings":
      return "Configurando parâmetros de VRF…";
    case "review_takeoff":
      return "Revisando cobertura e inventário…";
    default:
      return `Executando ${toolName}…`;
  }
}

function parseToolJson(result: ToolResult): Record<string, unknown> | null {
  const part = result.content.find((c): c is { type: "text"; text: string } => c.type === "text");
  if (!part) return null;
  try {
    const parsed = JSON.parse(part.text);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Short Portuguese summary after a tool finishes (never embeds base64 images). */
export function formatToolFinishSummary(
  toolName: string,
  args: Record<string, unknown>,
  result: ToolResult,
): string {
  if (result.isError) {
    const errText = result.content
      .filter((c): c is { type: "text"; text: string } => c.type === "text")
      .map((c) => c.text)
      .join(" ")
      .trim();
    return errText ? `Aviso: ${errText.slice(0, 140)}` : `Falha em ${toolName}`;
  }
  const page = typeof args.page === "number" ? args.page : null;
  const name = typeof args.name === "string" ? args.name.trim() : "";
  const data = parseToolJson(result);
  switch (toolName) {
    case "get_memory":
      return "Memória carregada";
    case "propose_memory":
      return "Lição proposta na memória";
    case "get_takeoff":
      return "Resumo do takeoff lido";
    case "view_page":
      return page ? `Página ${page} analisada` : "Planta analisada";
    case "read_text":
      return page ? `Textos da página ${page} lidos` : "Textos lidos";
    case "set_scale":
      return page ? `Escala da página ${page} definida` : "Escala definida";
    case "create_location":
      return name ? `Ambiente "${name}" sugerido` : "Ambiente sugerido";
    case "create_item":
      return name ? `Item "${name}" pronto` : "Item criado";
    case "add_markings": {
      const shapes = Array.isArray(args.shapes) ? args.shapes.length : null;
      return shapes
        ? `${shapes} ${shapes === 1 ? "marcação sugerida" : "marcações sugeridas"}`
        : "Marcações sugeridas";
    }
    case "add_kit_run":
      return "Trecho de kit sugerido";
    case "remove_suggestions": {
      const n = Array.isArray(data?.removed) ? data.removed.length : null;
      return n === null
        ? "Sugestões removidas"
        : n === 0
          ? "Nenhuma sugestão removida"
          : `${n} ${n === 1 ? "sugestão removida" : "sugestões removidas"}`;
    }
    case "delete_items": {
      const n = Array.isArray(data?.removed)
        ? data.removed.length
        : Array.isArray(args.item_ids)
          ? args.item_ids.length
          : null;
      return n === null
        ? "Itens apagados"
        : n === 0
          ? "Nenhum item encontrado"
          : `${n} ${n === 1 ? "item apagado" : "itens apagados"}`;
    }
    case "delete_locations": {
      const locs = Array.isArray(data?.removed_locations) ? data.removed_locations.length : null;
      const regs = Array.isArray(data?.removed_regions) ? data.removed_regions.length : null;
      if (locs !== null && locs > 0) {
        return `${locs} ${locs === 1 ? "ambiente apagado" : "ambientes apagados"}`;
      }
      if (regs !== null && regs > 0) {
        return `${regs} ${regs === 1 ? "região de ambiente apagada" : "regiões de ambiente apagadas"}`;
      }
      if (locs === 0 && regs === 0) return "Nenhum ambiente encontrado";
      const fallback = Array.isArray(args.ids) ? args.ids.length : null;
      return fallback
        ? `${fallback} ${fallback === 1 ? "ambiente apagado" : "ambientes apagados"}`
        : "Ambientes apagados";
    }
    case "delete_markings": {
      const n = Array.isArray(data?.removed)
        ? data.removed.length
        : Array.isArray(args.ids)
          ? args.ids.length
          : null;
      return n === null
        ? "Marcações apagadas"
        : n === 0
          ? "Nenhuma marcação encontrada"
          : `${n} ${n === 1 ? "marcação apagada" : "marcações apagadas"}`;
    }
    case "get_duct_summary":
      return "Resumo de dutos consultado";
    case "create_duct_network":
      return name ? `Rede de dutos "${name}" pronta` : "Rede de dutos pronta";
    case "add_duct_runs": {
      const n =
        typeof data?.created === "number"
          ? data.created
          : Array.isArray(args.runs)
            ? args.runs.length
            : null;
      return n
        ? `${n} ${n === 1 ? "trecho de duto sugerido" : "trechos de duto sugeridos"}`
        : "Dutos sugeridos";
    }
    case "update_duct_runs": {
      const n = Array.isArray(data?.updated) ? data.updated.length : null;
      return n !== null
        ? `${n} ${n === 1 ? "duto atualizado" : "dutos atualizados"}`
        : "Dutos atualizados";
    }
    case "set_duct_settings":
      return "Parâmetros de dutos atualizados";
    case "get_vrf_summary":
      return "Sistemas e marcas VRF consultados";
    case "create_vrf_system":
      return name ? `Sistema VRF "${name}" pronto` : "Sistema VRF pronto";
    case "update_vrf_system":
      return "Sistema VRF atualizado";
    case "add_vrf_runs": {
      const n =
        typeof data?.created === "number"
          ? data.created
          : Array.isArray(args.runs)
            ? args.runs.length
            : null;
      return n
        ? `${n} ${n === 1 ? "trecho VRF sugerido" : "trechos VRF sugeridos"}`
        : "Trechos VRF sugeridos";
    }
    case "update_vrf_runs": {
      const n = Array.isArray(data?.updated) ? data.updated.length : null;
      return n !== null
        ? `${n} ${n === 1 ? "trecho VRF atualizado" : "trechos VRF atualizados"}`
        : "Trechos VRF atualizados";
    }
    case "set_vrf_settings":
      return "Parâmetros de VRF atualizados";
    case "find_similar":
      return "Símbolos semelhantes buscados";
    case "search_catalog":
      return "Catálogo consultado";
    case "list_kits":
      return "Kits consultados";
    case "review_takeoff":
      return "Revisão concluída";
    default:
      return `${toolName} concluído`;
  }
}

/**
 * Converts a `ToolResult` from `AgentTool.run()` into an AI SDK v7
 * `LanguageModelV4ToolResultOutput`. Images stay base64 strings (never
 * `Uint8Array` / `Buffer`, which is absent in browser/webview runtimes).
 */
export function toolResultToModelOutput(result: ToolResult) {
  const texts = result.content
    .filter((c): c is { type: "text"; text: string } => c.type === "text")
    .map((c) => c.text);

  if (result.isError) {
    return {
      type: "error-text" as const,
      value: texts.join("\n") || "Tool execution failed.",
    };
  }

  const hasImages = result.content.some((c) => c.type === "image");
  if (!hasImages) {
    return {
      type: "text" as const,
      value: texts.join("\n"),
    };
  }

  return {
    type: "content" as const,
    value: result.content.map((part) => {
      if (part.type === "text") {
        return { type: "text" as const, text: part.text };
      }
      return {
        type: "file" as const,
        mediaType: part.mimeType,
        data: {
          type: "data" as const,
          data: part.data,
        },
      };
    }),
  };
}

function adaptSingleTool(agentTool: AgentTool, ctx: AgentContext, hooks?: ToolActivityHooks) {
  return tool({
    description: agentTool.description,
    inputSchema: jsonSchema<Record<string, unknown>>(
      agentTool.inputSchema as unknown as JSONSchema7,
    ),
    execute: async (args): Promise<ToolResult> => {
      const safeArgs = args && typeof args === "object" ? args : {};
      const label = formatToolStartLabel(agentTool.name, safeArgs);
      hooks?.onToolStart?.({ toolName: agentTool.name, label, args: safeArgs });
      let result: ToolResult;
      try {
        result = await agentTool.run(safeArgs, ctx);
      } catch (err) {
        if (err instanceof ToolError) {
          result = { content: [{ type: "text", text: err.message }], isError: true };
        } else {
          const message = errorMessage(err, String(err));
          result = { content: [{ type: "text", text: message }], isError: true };
        }
      }
      hooks?.onToolFinish?.({
        toolName: agentTool.name,
        label,
        isError: Boolean(result.isError),
        summary: formatToolFinishSummary(agentTool.name, safeArgs, result),
      });
      return result;
    },
    toModelOutput: ({ output }) => toolResultToModelOutput(output),
  });
}

/** Build the complete AI SDK `ToolSet` from `AGENT_TOOLS` (or a custom list in tests). */
export function buildAiSdkTools(
  ctx: AgentContext,
  hooks?: ToolActivityHooks,
  tools: readonly AgentTool[] = AGENT_TOOLS,
): ToolSet {
  const out: ToolSet = {};
  for (const agentTool of tools) {
    out[agentTool.name] = adaptSingleTool(agentTool, ctx, hooks);
  }
  return out;
}
