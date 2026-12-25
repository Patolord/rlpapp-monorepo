/**
 * Local de manutenção: o prédio, a loja ou o andar que recebe as visitas. Quase
 * todo cliente tem um só, com o nome dele; aí o nome do local não acrescenta nada.
 */
type Visited = { customerName: string; siteName?: string | null };

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();

/** O nome do local quando ele diz algo além do nome do cliente. */
export function distinctSiteName({ customerName, siteName }: Visited): string | null {
  return siteName && plain(siteName) !== plain(customerName) ? siteName : null;
}

/** Quem recebe a visita, numa linha: "Rede Aurora · Loja 3". */
export function visitTitle(visited: Visited): string {
  return [visited.customerName, distinctSiteName(visited)].filter(Boolean).join(" · ");
}
