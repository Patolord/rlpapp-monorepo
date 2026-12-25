import { expect, test } from "vitest";

import { quietLabel } from "./quiet-time";

test("conta dias completos sem resposta", () => {
  const now = Date.UTC(2026, 11, 25, 12);
  expect(quietLabel(now - 3_600_000, now)).toBe("Sem resposta hoje");
  expect(quietLabel(now - 86_400_000, now)).toBe("Sem resposta há 1 dia");
  expect(quietLabel(now - 5.9 * 86_400_000, now)).toBe("Sem resposta há 5 dias");
});
