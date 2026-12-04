import { describe, expect, it } from "vitest";
import {
  addDocuments,
  chunkLines,
  type DocumentText,
  documentFormat,
  documentsKickoff,
  guessDocumentKind,
  removeDocument,
  searchDocument,
  sliceDocument,
  updateDocument,
} from "./projectDocuments";
import { emptyProject } from "./types";

const text = (...pages: string[]): DocumentText => ({
  pages: pages.map((t, i) => ({ label: `página ${i + 1}`, text: t })),
});

describe("project documents", () => {
  it("tells the formats it reads by name or media type", () => {
    expect(documentFormat("Memorial.PDF")).toBe("pdf");
    expect(documentFormat("lista.xlsx")).toBe("xlsx");
    expect(documentFormat("lista.csv")).toBe("csv");
    expect(documentFormat("notas.txt")).toBe("text");
    expect(documentFormat("sem-extensao", "application/pdf")).toBe("pdf");
    expect(documentFormat("memorial.docx")).toBeNull();
    expect(documentFormat("foto.jpg", "image/jpeg")).toBeNull();
  });

  it("guesses what a document is from its name", () => {
    expect(guessDocumentKind("MEMORIAL DESCRITIVO - HVAC.pdf")).toBe("memorial");
    expect(guessDocumentKind("Especificação técnica.pdf")).toBe("especificacao");
    expect(guessDocumentKind("Lista de equipamentos.xlsx")).toBe("equipamentos");
    expect(guessDocumentKind("Pedido de cotação.pdf")).toBe("escopo");
    expect(guessDocumentKind("ata.pdf")).toBe("outro");
  });

  it("files, changes and removes documents on the takeoff", () => {
    const added = addDocuments(
      emptyProject(),
      [{ name: "Memorial.pdf", path: "cloud://a", contentType: "application/pdf" }],
      5,
    );
    const [id] = added.ids;
    expect(added.project.documents).toEqual([
      {
        id,
        name: "Memorial.pdf",
        path: "cloud://a",
        kind: "memorial",
        contentType: "application/pdf",
        addedAt: 5,
      },
    ]);

    const noted = updateDocument(added.project, id, { kind: "escopo", note: "  só bloco B " });
    expect(noted.documents?.[0]).toMatchObject({ kind: "escopo", note: "só bloco B" });
    expect(updateDocument(noted, id, { note: " " }).documents?.[0].note).toBeUndefined();
    expect(updateDocument(noted, "nope", { note: "x" })).toBe(noted);

    const removed = removeDocument(noted, id);
    expect(removed.documents).toBeUndefined();
    expect(removeDocument(removed, id)).toBe(removed);
  });

  it("names the documents to every phase, with the user's note", () => {
    expect(documentsKickoff(emptyProject())).toBe("");
    const { project, ids } = addDocuments(emptyProject(), [{ name: "Escopo.pdf", path: "p" }], 1);
    const kickoff = documentsKickoff(updateDocument(project, ids[0], { note: "dreno fora" }));
    expect(kickoff).toContain(`${ids[0]}: "Escopo.pdf" (Escopo / pedido de cotação)`);
    expect(kickoff).toContain("Nota do usuário: dreno fora");
    expect(kickoff).toContain("read_document");
  });

  it("cuts long texts into pages of lines", () => {
    expect(chunkLines(["", "a", "b", ""], 80, "")).toEqual([{ label: "texto", text: "a\nb" }]);
    const rows = Array.from({ length: 5 }, (_, i) => `r${i + 1}`);
    expect(chunkLines(rows, 2, "Planilha Eq")).toEqual([
      { label: "Planilha Eq, linhas 1–2", text: "r1\nr2" },
      { label: "Planilha Eq, linhas 3–4", text: "r3\nr4" },
      { label: "Planilha Eq, linhas 5–5", text: "r5" },
    ]);
    expect(chunkLines([" ", ""], 10, "x")).toEqual([]);
  });

  it("reads a range of pages within the limit and says where to go on", () => {
    const doc = text("a".repeat(40), "", "b".repeat(40), "c".repeat(40));
    const first = sliceDocument(doc, 1, 4, 100);
    expect(first.pages.map((p) => p.page)).toEqual([1, 3]);
    expect(first.pages_without_text).toEqual([2]);
    expect(first.next_page).toBe(4);
    const rest = sliceDocument(doc, 4, 99, 100);
    expect(rest.pages.map((p) => p.page)).toEqual([4]);
    expect(rest.next_page).toBeUndefined();
    // one page longer than a call: its start
    const long = sliceDocument(text("x".repeat(300), "y"), 1, 2, 100);
    expect(long.pages[0].text).toHaveLength(101);
    expect(long.next_page).toBe(2);
  });

  it("finds words without accents or case, the lines holding the most first", () => {
    const doc = text(
      "Introdução\nO escopo inclui a exaustão dos banheiros.\nfim",
      "Ar-condicionado\nDreno e exaustão fora do escopo da RLP\nnada",
    );
    const found = searchDocument(doc, "ESCOPO dreno");
    expect(found.total_hits).toBe(2);
    expect(found.hits[0]).toMatchObject({ page: 2, matched: 2 });
    expect(found.hits[0].excerpt).toBe(
      "Ar-condicionado\nDreno e exaustão fora do escopo da RLP\nnada",
    );
    expect(found.hits[1]).toMatchObject({ page: 1, matched: 1 });
    expect(searchDocument(doc, "exaust").total_hits).toBe(2);
    expect(searchDocument(doc, "a").total_hits).toBe(0);
  });

  it("keeps neighbouring matching lines in one excerpt", () => {
    const found = searchDocument(text("x\ngrelha 1\ngrelha 2\ny\nz\nw\ngrelha 3"), "grelha");
    expect(found.total_hits).toBe(2);
    expect(found.hits[0].excerpt).toBe("x\ngrelha 1\ngrelha 2\ny");
    expect(found.hits[1].excerpt).toBe("w\ngrelha 3");
  });
});
