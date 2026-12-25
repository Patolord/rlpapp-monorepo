import { expect, test } from "vitest";
import { heaviestOutflows, parseBalanceCents, parsePercent, type CashMovement } from "./cash";

test("o saldo aceita negativo e recusa o que não é dinheiro", () => {
  expect(parseBalanceCents("1.234,56")).toBe(123456);
  expect(parseBalanceCents("-1.234,56")).toBe(-123456);
  expect(parseBalanceCents("0")).toBe(0);
  expect(parseBalanceCents("")).toBeNull();
  expect(parseBalanceCents("12-3")).toBeNull();
});

test("percentual vazio é não informado, diferente de zero", () => {
  expect(parsePercent("")).toBeNull();
  expect(parsePercent("0")).toBe(0);
  expect(parsePercent("8,5%")).toBe(8.5);
  expect(parsePercent("oito")).toBe("invalid");
});

test("o que pesa na semana são as maiores saídas até o pior dia", () => {
  const out = (label: string, day: string, amountCents: number, direction = "out") =>
    ({ label, day, amountCents, direction }) as CashMovement;
  const heavy = heaviestOutflows(
    [
      out("antes", "2027-01-03", 900),
      out("aluguel", "2027-01-04", 100),
      out("folha", "2027-01-05", 500),
      out("medição", "2027-01-05", 800, "in"),
      out("depois", "2027-01-08", 700),
    ],
    { start: "2027-01-04", lowDay: "2027-01-05" }
  );
  expect(heavy.map((movement) => movement.label)).toEqual(["folha", "aluguel"]);
});
