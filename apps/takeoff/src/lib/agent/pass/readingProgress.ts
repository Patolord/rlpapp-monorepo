/**
 * What the agent panel shows of the reading on the server while the pass waits on it: the pages
 * being sent, the server reading them, and afterwards one line saying how it went (or why it
 * was not used). It lives outside the app's store because nothing else depends on it and it
 * changes with every page sent; the panel follows it with `useSyncExternalStore`.
 */
import type { ReadingProgress } from "./serverReading";

export type ReadingNotice =
  | ReadingProgress
  /** How the server's reading ended, kept while the pass runs. */
  | { stage: "ended"; text: string; warning: boolean };

let current: ReadingNotice | null = null;
const listeners = new Set<() => void>();

export function setReadingNotice(next: ReadingNotice | null): void {
  if (next === current) return;
  current = next;
  for (const listener of [...listeners]) listener();
}

export const readingNotice = (): ReadingNotice | null => current;

export function subscribeReadingNotice(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The line the panel shows (pt-BR). */
export function readingNoticeText(notice: ReadingNotice): string {
  if (notice.stage === "uploading") {
    return `Enviando as plantas para leitura: ${notice.done} de ${notice.total}`;
  }
  if (notice.stage === "reading") {
    return `Lendo ${notice.total} página(s) no servidor. Isso pode levar alguns minutos.`;
  }
  return notice.text;
}
