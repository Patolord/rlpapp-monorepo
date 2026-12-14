"use node";

import dns from "node:dns";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { ConvexError } from "convex/values";
import ipaddr from "ipaddr.js";
import { PDFDocument } from "pdf-lib";
import { ruleViolation } from "../../lib/domainErrors";

export const MAX_MCP_PDF_SOURCE_BYTES = 32 * 1024 * 1024;
const MAX_INLINE_BYTES = 3.5 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 60_000;
const PRIVATE_ADDRESS = "sourceUrl não pode apontar para um endereço local ou privado.";
const TOO_LARGE = "O PDF excede o limite de 32 MiB.";

function isPublicAddress(address: string) {
  return ipaddr.process(address).range() === "unicast";
}

export function assertSafePdfSourceUrl(raw: string, base?: URL): URL {
  let url: URL;
  try {
    url = new URL(raw.trim(), base);
  } catch {
    throw ruleViolation("sourceUrl não é uma URL válida.");
  }
  if (url.protocol !== "https:") throw ruleViolation("sourceUrl precisa ser https.");
  const host = url.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    url.username || url.password || host.includes(":") ||
    host === "localhost" || /\.(localhost|internal|local)$/.test(host) ||
    (isIP(host) && !isPublicAddress(host))
  ) {
    throw ruleViolation(PRIVATE_ADDRESS);
  }
  return url;
}

// Validate the actual addresses passed to the socket. A separate DNS preflight
// would leave a second, unchecked resolution between validation and connection.
export const lookupPdfHost: LookupFunction = (host, options, callback) => {
  dns.lookup(host, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, "");
    const first = addresses[0];
    if (!first || addresses.some(({ address }) => !isPublicAddress(address))) {
      return callback(ruleViolation(PRIVATE_ADDRESS), "");
    }
    if (options.all) return callback(null, addresses);
    callback(null, first.address, first.family);
  });
};

async function downloadPdf(raw: string, signal: AbortSignal): Promise<Uint8Array<ArrayBuffer>> {
  let url = assertSafePdfSourceUrl(raw);
  for (let hop = 0; hop <= 5; hop++) {
    const response = await new Promise<IncomingMessage>((resolve, reject) => {
      // Como texto: o app mobile também compila este arquivo (pela API gerada), e
      // lá o `URL` global é o do React Native, que o `https.get` do Node não aceita.
      https
        .get(url.href, { signal, agent: false, lookup: lookupPdfHost }, resolve)
        .on("error", reject);
    });
    try {
      const { statusCode = 0, headers } = response;
      if ([301, 302, 303, 307, 308].includes(statusCode) && headers.location) {
        url = assertSafePdfSourceUrl(headers.location, url);
        continue;
      }
      if (statusCode !== 200) {
        throw ruleViolation(`Não foi possível baixar o PDF (HTTP ${statusCode}).`);
      }
      if (Number(headers["content-length"]) > MAX_MCP_PDF_SOURCE_BYTES) throw ruleViolation(TOO_LARGE);
      const chunks: Uint8Array[] = [];
      let total = 0;
      for await (const chunk of response) {
        total += chunk.byteLength;
        if (total > MAX_MCP_PDF_SOURCE_BYTES) throw ruleViolation(TOO_LARGE);
        chunks.push(chunk);
      }
      return Buffer.concat(chunks, total);
    } finally {
      response.destroy();
    }
  }
  throw ruleViolation("O download do PDF excedeu o limite de redirecionamentos.");
}

async function loadPdfBytes(args: { contentBase64?: string; sourceUrl?: string }) {
  const base64 = args.contentBase64?.replace(/\s+/g, "");
  const url = args.sourceUrl?.trim();
  if (Boolean(base64) === Boolean(url)) {
    throw ruleViolation("Informe somente uma fonte do PDF, contentBase64 (até 3,5 MiB) ou sourceUrl (https, até 32 MiB).");
  }
  if (base64) {
    if (base64.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(base64)) {
      throw ruleViolation("contentBase64 não é base64 válido.");
    }
    if (Buffer.byteLength(base64, "base64") > MAX_INLINE_BYTES) {
      throw ruleViolation("PDF em contentBase64 excede 3,5 MiB. Use sourceUrl (até 32 MiB).");
    }
    return Buffer.from(base64, "base64");
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    return await downloadPdf(url!, controller.signal);
  } catch (error) {
    if (error instanceof ConvexError) throw error;
    throw ruleViolation("Não foi possível baixar o PDF. Verifique a URL e tente novamente.");
  } finally {
    clearTimeout(timer);
  }
}

export async function loadWorkspacePdf(args: { contentBase64?: string; sourceUrl?: string }) {
  const bytes = await loadPdfBytes(args);
  let pageCount = 0;
  if (new TextDecoder().decode(bytes.subarray(0, 5)) === "%PDF-") {
    try {
      const pdf = await PDFDocument.load(bytes, { updateMetadata: false });
      pageCount = pdf.getPageCount();
    } catch {
      // Malformed and encrypted PDFs cannot be opened as drawings.
    }
  }
  if (!pageCount) throw ruleViolation("Envie um PDF válido, sem senha e com pelo menos uma página.");
  return { blob: new Blob([bytes], { type: "application/pdf" }), pageCount };
}
