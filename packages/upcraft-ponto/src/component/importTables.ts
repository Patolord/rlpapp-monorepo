/** Tabelas importadas, na ordem em que o app deve mandar (referências primeiro). */
export const IMPORT_TABLES = [
  "clockSettings",
  "timeClockCounters",
  "clockPersonCpfs",
  "clockPersonDetails",
  "clockWorkSchedules",
  "clockWorkScheduleVersions",
  "clockScheduleChanges",
  "clockPunches",
  "clockRepEvents",
  "clockPunchRequests",
  "clockPunchAdjustments",
  "clockDays",
  "clockServerTimeChecks",
] as const;
export type ImportTable = (typeof IMPORT_TABLES)[number];
