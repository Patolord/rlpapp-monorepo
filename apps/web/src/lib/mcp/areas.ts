/**
 * Áreas em que as ferramentas do MCP se dividem (`/mcp?areas=obras,compras`),
 * com o nome que a página Agentes mostra. As ferramentas de cada uma estão em
 * manifest.ts, que não entra no navegador.
 */
export const TOOL_AREA_LABELS = {
  obras: "Obras",
  manutencao: "Manutenção",
  clientes: "Clientes",
  contratos: "Contratos e medições",
  orcamentos: "Orçamentos",
  takeoff: "Takeoff",
  compras: "Compras",
  estoque: "Estoque",
  rh: "RH e ponto",
  painel: "Painel e documentos",
  equipe: "Equipe",
  arquivos: "Arquivos do SharePoint",
  atendimentos: "WhatsApp",
} as const;

export type ToolArea = keyof typeof TOOL_AREA_LABELS;

export const TOOL_AREA_NAMES = Object.keys(TOOL_AREA_LABELS) as ToolArea[];
