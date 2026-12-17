import { v } from "convex/values";
import { timeClockWorkSchedule } from "../validators";

/** Validadores dos arquivos fiscais (`files.ts`). */

export const nullableString = v.union(v.string(), v.null());

export const repIdentityFields = {
  employerDocument: nullableString,
  employerName: nullableString,
  cnoOrCaepf: nullableString,
  serviceLocation: nullableString,
  inpiNumber: nullableString,
  developerDocument: nullableString,
  developerName: nullableString,
  developerEmail: nullableString,
};

export const missingCpfValidator = v.array(v.object({ userId: v.string(), personName: v.string() }));

export const afdPageValidator = v.object({
  records: v.array(v.string()),
  lastNsr: v.number(),
  done: v.boolean(),
  withoutCpf: missingCpfValidator,
});

export const aejDataValidator = v.object({
  from: v.string(),
  to: v.string(),
  schedules: v.array(v.object({ code: v.string(), schedule: timeClockWorkSchedule })),
  people: v.array(
    v.object({
      userId: v.string(),
      name: v.string(),
      cpf: nullableString,
      marks: v.array(
        v.object({
          at: v.number(),
          kind: v.union(v.literal("E"), v.literal("S"), v.literal("D")),
          seq: v.number(),
          informed: v.boolean(),
          scheduleCode: nullableString,
          reason: nullableString,
        })
      ),
    })
  ),
  missingCpf: missingCpfValidator,
});
