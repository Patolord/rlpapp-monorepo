import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

// Nomes de cron só aceitam ASCII imprimível (sem acento): um nome inválido faz
// o Convex recusar o deploy inteiro.

// 04:00 UTC = 01:00 America/Sao_Paulo: apaga o registro de chamadas MCP mais
// antigo que AGENT_TOKEN_CALL_RETENTION_DAYS (model/identity/agentTokenCalls.ts).
crons.cron(
  "agent tokens: expurgar chamadas antigas",
  "0 4 * * *",
  internal.agentTokens.purgeCalls,
  {},
);

// 10:30 UTC = 07:30 America/Sao_Paulo: resumos de prazos vencidos, fila de
// revisão de preços e estoque baixo (avisos N10, N11 e N13). Só avisa quando
// há algo a dizer. O nome do cron só aceita ASCII (o deploy recusa acentos).
crons.cron(
  "avisos: resumo diario",
  "30 10 * * *",
  internal.notificationDigest.daily,
  {},
);

// Segunda 11:00 UTC = 08:00 America/Sao_Paulo: conferência semanal das OCs
// (aviso N23 para quem tem compras.write): paradas aguardando autorização,
// entregas atrasadas, sem NF, sem PDF e números em mais de uma obra. Só avisa
// quando há algo a resolver.
crons.cron(
  "compras: conferencia semanal das OCs",
  "0 11 * * 1",
  internal.purchaseOrders.weeklyCheck,
  {},
);

// Lembretes do ponto (N18 e N19) nos horários das Configurações do ponto.
// Alinhado em múltiplos de 5 min: o lembrete sai até 5 min depois do horário.
crons.cron(
  "ponto: lembretes",
  "*/5 * * * *",
  internal.timeClockReminders.run,
  {},
);

// Relógio do REP-P × Hora Legal Brasileira (Portaria 671, Anexo IX, item 2):
// grava a diferença do relógio do servidor para a hora do Observatório
// Nacional; o painel do ponto avisa o RH acima de 30 s ou com falhas seguidas.
crons.interval(
  "ponto: conferir hora legal",
  { minutes: 60 },
  internal.timeClockHoraLegal.check,
  {},
);

// Recibos do Expo: desliga o token de aparelho que desinstalou o app.
crons.interval(
  "avisos: recibos de push",
  { minutes: 15 },
  internal.push.checkReceipts,
  {},
);

// 04:30 UTC = 01:30 America/Sao_Paulo: avisos com mais de 60 dias saem do sino.
crons.cron(
  "avisos: expurgar antigos",
  "30 4 * * *",
  internal.push.purgeOld,
  {},
);

// Leitura no servidor do agente do Takeoff: apaga as imagens de páginas que
// sobraram de uma passada encerrada ou abandonada (takeoffAgentReading.ts). A
// limpeza normal acontece no fim da leitura e da passada; isto é a rede de baixo.
crons.interval(
  "takeoff agent: imagens de paginas esquecidas",
  { hours: 1 },
  internal.takeoffAgentReading.sweep,
  {},
);

// Mapa: põe na fila de busca as obras com endereço que estão sem posição (as
// nunca buscadas e as que o serviço deixou sem resposta). O mapa também pede
// isso ao abrir; o cron garante que ninguém precise abrir nada.
crons.interval(
  "mapa: buscar enderecos das obras",
  { minutes: 30 },
  internal.projectGeocoding.requestMissing,
  {},
);

// 08:00 UTC = 05:00 America/Sao_Paulo: agenda as visitas deste mês e do
// próximo para os planos de PMOC e as rotinas de preventiva em vigor.
crons.cron(
  "pmoc: agendar visitas",
  "0 8 * * *",
  internal.maintenancePlans.ensureVisits,
  {},
);

// 08:30 UTC = 05:30 America/Sao_Paulo, depois de agendar: acha no mapa os
// endereços das visitas da semana, para a rota do dia. OS aberta pelo escritório
// busca o endereço na hora.
crons.cron(
  "manutencao: buscar enderecos das visitas",
  "30 8 * * *",
  internal.visitRoutes.requestMissing,
  {},
);

// Segunda 11:15 UTC = 08:15 America/Sao_Paulo: conferência semanal da
// manutenção (aviso N27 para quem tem ordens.write): visitas atrasadas, sem
// técnico e contratos a renovar. Só avisa quando há algo a resolver.
crons.cron(
  "manutencao: conferencia semanal",
  "15 11 * * 1",
  internal.maintenanceRoutines.weeklyCheck,
  {},
);

// Segunda 11:30 UTC = 08:30 America/Sao_Paulo: conferência semanal do caixa
// (aviso N28 para quem tem caixa.read): a primeira semana apertada dos próximos
// 90 dias ou o saldo desatualizado. Só avisa quando há algo a dizer.
crons.cron(
  "caixa: conferencia semanal",
  "30 11 * * 1",
  internal.cashflow.weeklyCheck,
  {},
);

// Atendimentos com protocolo: avisa o responsável quando o prazo vence.
crons.interval(
  "atendimentos: prazos vencidos",
  { minutes: 15 },
  internal.whatsappCases.notifyOverdue,
  {},
);

export default crons;
