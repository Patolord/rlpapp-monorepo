import { afterEach, describe, expect, test, vi } from "vitest";
import { fitWithin, makeThumb, outputTypeFor, pickSmaller } from "@/lib/compress-photo";
import { uploadPhotos } from "@/lib/upload-photos";

vi.mock("@/lib/compress-photo", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/compress-photo")>()),
  makeThumb: vi.fn(),
}));

const blob = (size: number, type = "image/jpeg") => new Blob(["x".repeat(size)], { type });

/** Storage falso: devolve f1, f2... e anota o tamanho e o tipo de cada envio. */
function fakeStorage() {
  const sent: { size: number; type: string }[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: { body: Blob; headers: Record<string, string> }) => {
    sent.push({ size: init.body.size, type: init.headers["Content-Type"] });
    return Response.json({ storageId: `f${sent.length}` });
  });
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("redução da foto", () => {
  test("limita o maior lado e nunca amplia", () => {
    expect(fitWithin(4032, 3024, 1920)).toEqual({ width: 1920, height: 1440 });
    expect(fitWithin(3024, 4032, 1920)).toEqual({ width: 1440, height: 1920 });
    expect(fitWithin(800, 600, 1920)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(9000, 1, 1920)).toEqual({ width: 1920, height: 1 });
  });

  test("só foto é recomprimida; PDF, SVG e GIF sobem como vieram", () => {
    expect(outputTypeFor("image/jpeg")).toBe("image/jpeg");
    expect(outputTypeFor("image/png")).toBe("image/webp");
    for (const type of ["application/pdf", "image/svg+xml", "image/gif", ""]) {
      expect(outputTypeFor(type)).toBeNull();
    }
  });

  test("fica com a original se a nova não for bem menor ou vier em outro formato", () => {
    const original = blob(1000);
    const smaller = blob(300);
    expect(pickSmaller(original, smaller, "image/jpeg")).toBe(smaller);
    expect(pickSmaller(original, blob(950), "image/jpeg")).toBe(original);
    expect(pickSmaller(original, blob(1200), "image/jpeg")).toBe(original);
    expect(pickSmaller(original, blob(300, "image/png"), "image/webp")).toBe(original);
    expect(pickSmaller(original, null, "image/jpeg")).toBe(original);
  });
});

describe("uploadPhotos", () => {
  test("liga a miniatura à foto e devolve só os ids das fotos", async () => {
    const sent = fakeStorage();
    vi.mocked(makeThumb).mockResolvedValue(blob(5));
    const registerThumb = vi.fn().mockResolvedValue(null);
    const ids = await uploadPhotos(async () => "https://exemplo.test", [blob(50), blob(60)], registerThumb);
    expect(ids).toEqual(["f1", "f3"]);
    expect(sent.map((file) => file.size)).toEqual([50, 5, 60, 5]);
    expect(registerThumb.mock.calls).toEqual([
      [{ photoId: "f1", thumbId: "f2" }],
      [{ photoId: "f3", thumbId: "f4" }],
    ]);
  });

  test("miniatura que falha não derruba o envio da foto", async () => {
    fakeStorage();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(makeThumb).mockResolvedValue(blob(5));
    const registerThumb = vi.fn().mockRejectedValue(new Error("função ainda não publicada"));
    await expect(
      uploadPhotos(async () => "https://exemplo.test", [blob(50)], registerThumb)
    ).resolves.toEqual(["f1"]);
  });
});
