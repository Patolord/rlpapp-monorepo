// Token dos links que o cliente abre sem entrar no app: quem tem o endereço vê.

const TOKEN = /^[0-9a-f]{64}$/;

export function isPublicToken(token: string): boolean {
  return TOKEN.test(token);
}

export function newPublicToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
