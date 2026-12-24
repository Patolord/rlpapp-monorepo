import { recallLastUserId, rememberLastUserId } from "@/lib/last-user";

export type AuthSnapshot = {
  userId: string | null;
  /**
   * `true` quando o Clerk não pôde ser consultado (erro transitório). Nesse
   * caso `userId: null` NÃO significa "saiu da conta" e a última sessão
   * conhecida não deve ser descartada.
   */
  unavailable: boolean;
};

/** O que é lido do Clerk já carregado no navegador (`window.Clerk`). */
export type LoadedClerk = {
  loaded?: boolean;
  status?: string;
  user?: { id: string } | null;
  session?: { status?: string } | null;
};

/**
 * Sessão conhecida pelo Clerk do navegador, ou null quando ele ainda não pode
 * responder: carregando, degradado (sem falar com o servidor dele) ou no meio de
 * uma troca de sessão, quando `user`/`session` ficam `undefined`.
 */
export function readClerkSession(clerk: LoadedClerk | undefined): AuthSnapshot | null {
  if (!clerk?.loaded) return null;
  if (clerk.status !== undefined && clerk.status !== "ready") return null;
  if (clerk.user === undefined || clerk.session === undefined) return null;
  // Sessão pendente conta como "fora da conta", igual ao auth() do servidor.
  const active = clerk.session !== null && clerk.session.status !== "pending";
  return { userId: active ? (clerk.user?.id ?? null) : null, unavailable: false };
}

let lastKnownAuth: AuthSnapshot | null = null;
/** Quantas vezes a sessão já foi lida do Clerk do navegador. */
let clerkReads = 0;

/**
 * Guarda a última sessão conhecida para a navegação continuar funcionando
 * sem rede (PWA de campo): só o id do usuário é persistido — nunca o token.
 * Sair da conta (online) limpa o registro; uma falha transitória do Clerk não.
 */
function rememberAuth(auth: AuthSnapshot) {
  if (auth.unavailable) return;
  lastKnownAuth = auth;
  rememberLastUserId(auth.userId);
}

function recallAuth(): AuthSnapshot {
  if (lastKnownAuth) return lastKnownAuth;
  return { userId: recallLastUserId(), unavailable: true };
}

/**
 * Sessão usada numa navegação do navegador. O Clerk carregado responde sem ida
 * ao servidor; o servidor só é consultado enquanto ele não pode responder. Sem
 * rede, ou com o Clerk indisponível no servidor, vale a última sessão conhecida:
 * o acesso aos dados continua protegido pelo Convex/Clerk e a cache local é
 * separada por conta.
 */
export async function resolveClientAuth(
  clerk: LoadedClerk | undefined,
  fetchAuth: () => Promise<AuthSnapshot>
): Promise<AuthSnapshot> {
  let auth = readClerkSession(clerk);
  if (auth) {
    clerkReads += 1;
  } else {
    const readsBefore = clerkReads;
    try {
      auth = await fetchAuth();
    } catch {
      return recallAuth();
    }
    // O Clerk do navegador respondeu enquanto o servidor pensava: a conta dele é
    // a mais nova, e esta resposta não pode passar por cima dela.
    if (clerkReads !== readsBefore) return recallAuth();
  }
  rememberAuth(auth);
  return auth.unavailable ? recallAuth() : auth;
}
