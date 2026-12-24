import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { pollTag, startPolling } from "./polling";

const page = Object.assign(new EventTarget(), { visibilityState: "visible" });

function show(state: "visible" | "hidden") {
  page.visibilityState = state;
  page.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  page.visibilityState = "visible";
  vi.stubGlobal("window", globalThis);
  vi.stubGlobal("document", page);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test("à vista, pede a cada intervalo, sem espaçar com o tempo", () => {
  const load = vi.fn();
  const stop = startPolling(load, 5000);
  vi.advanceTimersByTime(60 * 60_000);
  expect(load).toHaveBeenCalledTimes(720);
  stop();
  vi.advanceTimersByTime(60_000);
  show("visible");
  expect(load).toHaveBeenCalledTimes(720);
});

test("escondida não pede nada; ao voltar atualiza na hora e recomeça o intervalo", () => {
  const load = vi.fn();
  const stop = startPolling(load, 8000);
  show("hidden");
  vi.advanceTimersByTime(60 * 60_000 + 7000);
  expect(load).not.toHaveBeenCalled();
  show("visible");
  expect(load).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(7999);
  expect(load).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(1);
  expect(load).toHaveBeenCalledTimes(2);
  stop();
});

test("a tag só vale para o que veio com ela", () => {
  const tag = pollTag();
  expect(tag.for("abc")).toBeUndefined();
  tag.keep("abc", '"v1"');
  expect(tag.for("abc")).toBe('"v1"');
  expect(tag.for("abd")).toBeUndefined();
  tag.keep("abc", null);
  expect(tag.for("abc")).toBeUndefined();
});
