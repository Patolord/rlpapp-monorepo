/**
 * Obra em que o técnico está: a última que ele abriu, se ainda está na lista
 * dele, ou a única que ele tem. `null` quando ele precisa escolher.
 */
export function pickCurrentObra<T extends { _id: string }>(obras: readonly T[], lastId: string | null): T | null {
  const last = obras.find((obra) => obra._id === lastId);
  if (last) return last;
  return obras.length === 1 ? obras[0] : null;
}
