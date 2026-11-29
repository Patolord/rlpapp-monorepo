import { afterEach, describe, expect, it, vi } from "vitest";
import { hasTextSelection, selectableContainer } from "./hotkeys";

describe("hotkeys text-selection guards", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("detects a non-collapsed non-empty DOM text selection", () => {
    vi.stubGlobal("window", {
      getSelection: () => ({ isCollapsed: false, toString: () => "Unidade FINAL 2" }),
    });
    expect(hasTextSelection()).toBe(true);
  });

  it("ignores collapsed or empty selections", () => {
    vi.stubGlobal("window", {
      getSelection: () => ({ isCollapsed: true, toString: () => "" }),
    });
    expect(hasTextSelection()).toBe(false);

    vi.stubGlobal("window", {
      getSelection: () => ({ isCollapsed: false, toString: () => "" }),
    });
    expect(hasTextSelection()).toBe(false);
  });

  it("finds the nearest .select-text container from an element or text node", () => {
    const container = {} as HTMLElement;
    class FakeElement {
      closest(selector: string) {
        return selector === ".select-text" ? container : null;
      }
    }
    vi.stubGlobal("Element", FakeElement);

    const el = new FakeElement() as unknown as HTMLElement;
    expect(selectableContainer(el)).toBe(container);

    const textNode = { parentElement: el } as unknown as Node;
    expect(selectableContainer(textNode)).toBe(container);

    expect(selectableContainer(null)).toBeNull();
  });
});
