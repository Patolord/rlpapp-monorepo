import { describe, expect, test } from "vitest";

import { orderReportText, type ServiceOrderDetail } from "./service-order-report";

const at = (hour: number, minute = 0) => new Date(2026, 11, 22, hour, minute).getTime();

const order = (extra: Partial<ServiceOrderDetail>) =>
  ({
    number: 12,
    type: "preventive",
    customerName: "Padaria Real",
    address: "Rua Tupi, 45",
    technicianName: "Bruno Lima",
    checkIn: { at: at(8) },
    checkOut: { at: at(9, 10) },
    outcome: "done",
    pendingOpen: false,
    pendingNote: null,
    report: null,
    form: null,
    answers: [],
    equipmentChecks: [],
    problems: [],
    customerSignature: null,
    ...extra,
  }) as unknown as ServiceOrderDetail;

describe("orderReportText", () => {
  test("traz cliente, horário, tempo, respostas e a pendência aberta", () => {
    const text = orderReportText(
      order({
        outcome: "pending",
        pendingOpen: true,
        pendingNote: "Falta o capacitor",
        form: {
          name: "Preventiva mensal",
          questions: [
            { id: "q1", label: "Limpeza dos filtros", kind: "yes_no", required: true },
            { id: "q2", label: "Fotos", kind: "photo", required: false },
          ],
        } as unknown as ServiceOrderDetail["form"],
        answers: [{ questionId: "q1", text: "yes" }, { questionId: "q2" }],
      })
    );
    expect(text).toContain("Padaria Real\nRua Tupi, 45\n22/12, 08:00 às 09:10 (1h 10min)");
    expect(text).toContain("*Preventiva mensal*\n- Limpeza dos filtros: Sim");
    expect(text).not.toContain("Fotos");
    expect(text).toContain("Pendência: Falta o capacitor");
  });

  test("problema encontrado vai com a máquina", () => {
    const text = orderReportText(
      order({
        problems: [{ equipment: "AC-03", description: "Compressor travado", stopped: true, photos: [] }],
      })
    );
    expect(text).toContain("*Problemas encontrados*\n- AC-03: Compressor travado");
  });

  test("equipamento mostra o que não foi feito; pendência resolvida não vai", () => {
    const text = orderReportText(
      order({
        pendingNote: "Já resolvida",
        equipmentChecks: [
          {
            equipmentLabel: "EV-01 · Evaporadora",
            environment: "Recepção",
            results: [
              { activityId: "a", label: "Limpar filtros", result: "yes" },
              { activityId: "b", label: "Medir corrente", result: "no" },
            ],
            note: "Sem acesso",
          },
        ] as unknown as ServiceOrderDetail["equipmentChecks"],
      })
    );
    expect(text).toContain("- EV-01 · Evaporadora (Recepção): não feito: Medir corrente. Sem acesso");
    expect(text).not.toContain("Já resolvida");
  });
});
