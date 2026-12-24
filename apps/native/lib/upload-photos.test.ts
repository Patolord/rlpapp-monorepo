import { requireOptionalNativeModule } from "expo";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { uploadPhotos } from "@/lib/upload-photos";

vi.mock("expo", () => ({ requireOptionalNativeModule: vi.fn() }));

const FILES: Record<string, number> = { "file:///foto.jpg": 1000, "file:///1920": 200, "file:///480": 20 };
let sent: number[] = [];

/** Módulo nativo falso para uma foto de 4032x3024: o arquivo salvo leva o nome da largura. */
function fakeManipulator(fail = false) {
  const release = vi.fn();
  const context = (width: number, height: number) => {
    const size = { width, height };
    return {
      release,
      resize: (to: { width?: number; height?: number }) => {
        const scale = to.width ? to.width / size.width : (to.height ?? 0) / size.height;
        size.width *= scale;
        size.height *= scale;
      },
      renderAsync: async () => {
        if (fail) throw new Error("sem memória");
        return { ...size, release, saveAsync: async () => ({ uri: `file:///${size.width}` }) };
      },
    };
  };
  return {
    release,
    manipulate: (source: string | { width: number; height: number }) =>
      typeof source === "string" ? context(4032, 3024) : context(source.width, source.height),
  };
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (url: string, init?: { body: Blob }) => {
    if (!init) return new Response("x".repeat(FILES[url]), { headers: { "Content-Type": "image/jpeg" } });
    sent.push(init.body.size);
    return Response.json({ storageId: `f${sent.length}` });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const send = (options?: Parameters<typeof uploadPhotos>[2]) =>
  uploadPhotos(async () => "https://exemplo.test", ["file:///foto.jpg"], options);

test("sem o módulo nativo no app instalado, sobe a original e nenhuma miniatura", async () => {
  vi.mocked(requireOptionalNativeModule).mockReturnValue(null);
  const registerThumb = vi.fn();
  await expect(send({ registerThumb })).resolves.toEqual(["f1"]);
  expect(sent).toEqual([1000]);
  expect(registerThumb).not.toHaveBeenCalled();
});

test("com o módulo, sobe a foto reduzida e liga a miniatura", async () => {
  const manipulator = fakeManipulator();
  vi.mocked(requireOptionalNativeModule).mockReturnValue(manipulator as never);
  const registerThumb = vi.fn().mockResolvedValue(null);
  await expect(send({ registerThumb })).resolves.toEqual(["f1"]);
  expect(sent).toEqual([200, 20]);
  expect(registerThumb).toHaveBeenCalledWith({ photoId: "f1", thumbId: "f2" });
  expect(manipulator.release).toHaveBeenCalledTimes(6);
});

test("a foto do ponto sobe byte a byte como foi tirada", async () => {
  vi.mocked(requireOptionalNativeModule).mockReturnValue(fakeManipulator() as never);
  await send({ original: true });
  expect(sent).toEqual([1000]);
});

test("falha ao reduzir envia a original", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.mocked(requireOptionalNativeModule).mockReturnValue(fakeManipulator(true) as never);
  await send();
  expect(sent).toEqual([1000]);
});
