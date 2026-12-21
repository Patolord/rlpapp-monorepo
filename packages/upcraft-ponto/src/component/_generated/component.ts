/* eslint-disable */
/**
 * Generated `ComponentApi` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { FunctionReference } from "convex/server";

/**
 * A utility for referencing a Convex component's exposed API.
 *
 * Useful when expecting a parameter like `components.myComponent`.
 * Usage:
 * ```ts
 * async function myFunction(ctx: QueryCtx, component: ComponentApi) {
 *   return ctx.runQuery(component.someFile.someQuery, { ...args });
 * }
 * ```
 */
export type ComponentApi<Name extends string | undefined = string | undefined> =
  {
    files: {
      getAejData: FunctionReference<
        "query",
        "internal",
        { from: string; to: string },
        {
          from: string;
          missingCpf: Array<{ personName: string; userId: string }>;
          people: Array<{
            cpf: string | null;
            marks: Array<{
              at: number;
              informed: boolean;
              kind: "E" | "S" | "D";
              reason: string | null;
              scheduleCode: string | null;
              seq: number;
            }>;
            name: string;
            userId: string;
          }>;
          schedules: Array<{
            code: string;
            schedule: {
              endMinute: number;
              lunchMinutes: number;
              lunchWindowEndMinute: number;
              lunchWindowStartMinute: number;
              startMinute: number;
            };
          }>;
          to: string;
        },
        Name
      >;
      getAfdPage: FunctionReference<
        "query",
        "internal",
        { afterNsr: number; from: string; limit?: number; to: string },
        {
          done: boolean;
          lastNsr: number;
          records: Array<string>;
          withoutCpf: Array<{ personName: string; userId: string }>;
        },
        Name
      >;
      getRepIdentity: FunctionReference<
        "query",
        "internal",
        {},
        {
          cnoOrCaepf: string | null;
          developerDocument: string | null;
          developerEmail: string | null;
          developerName: string | null;
          employerDocument: string | null;
          employerName: string | null;
          inpiNumber: string | null;
          serviceLocation: string | null;
        },
        Name
      >;
      listRepEvents: FunctionReference<
        "query",
        "internal",
        { limit?: number },
        Array<{
          actorName: string | null;
          label: string;
          note: string | null;
          nsr: number;
          recordType: "2" | "5" | "6";
          recordedAt: number;
          subject: string | null;
        }>,
        Name
      >;
      recordSensitiveEvent: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          eventCode: "02" | "07" | "08";
          note?: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: string;
        },
        Name
      >;
      saveRepIdentity: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          cnoOrCaepf: string | null;
          developerDocument: string | null;
          developerEmail: string | null;
          developerName: string | null;
          employerDocument: string | null;
          employerName: string | null;
          inpiNumber: string | null;
          serviceLocation: string | null;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      setPersonCpf: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          cpf: string | null;
          expectedCpf?: string | null;
          userId: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
    };
    horaLegal: {
      check: FunctionReference<"action", "internal", {}, null, Name>;
      status: FunctionReference<
        "query",
        "internal",
        {},
        {
          alert: "never" | "over_tolerance" | "failing" | null;
          consecutiveFailures: number;
          intervalMinutes: number;
          last: {
            checkedAt: number;
            error: string | null;
            serverOffsetMs: number | null;
            source: "on_disho" | "ntp_br" | null;
            status: "ok" | "over_tolerance" | "failed";
            uncertaintyMs: number | null;
          } | null;
          lastMeasured: {
            checkedAt: number;
            error: string | null;
            serverOffsetMs: number | null;
            source: "on_disho" | "ntp_br" | null;
            status: "ok" | "over_tolerance" | "failed";
            uncertaintyMs: number | null;
          } | null;
          overToleranceCount: number;
          recent: Array<{
            checkedAt: number;
            error: string | null;
            serverOffsetMs: number | null;
            source: "on_disho" | "ntp_br" | null;
            status: "ok" | "over_tolerance" | "failed";
            uncertaintyMs: number | null;
          }>;
          toleranceMs: number;
          windowCount: number;
          worst: {
            checkedAt: number;
            error: string | null;
            serverOffsetMs: number | null;
            source: "on_disho" | "ntp_br" | null;
            status: "ok" | "over_tolerance" | "failed";
            uncertaintyMs: number | null;
          } | null;
        },
        Name
      >;
    };
    migration: {
      backfillAfdHashes: FunctionReference<
        "mutation",
        "internal",
        { afterNsr: number },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: { filled: number; nextAfterNsr: number | null };
        },
        Name
      >;
      clearBatch: FunctionReference<
        "mutation",
        "internal",
        {
          table:
            | "clockSettings"
            | "timeClockCounters"
            | "clockPersonCpfs"
            | "clockPersonDetails"
            | "clockWorkSchedules"
            | "clockWorkScheduleVersions"
            | "clockScheduleChanges"
            | "clockPunches"
            | "clockRepEvents"
            | "clockPunchRequests"
            | "clockPunchAdjustments"
            | "clockDays"
            | "clockServerTimeChecks"
            | "clockPeople";
        },
        { deleted: number; done: boolean },
        Name
      >;
      countPage: FunctionReference<
        "query",
        "internal",
        {
          cursor: string | null;
          numItems: number;
          table:
            | "clockSettings"
            | "timeClockCounters"
            | "clockPersonCpfs"
            | "clockPersonDetails"
            | "clockWorkSchedules"
            | "clockWorkScheduleVersions"
            | "clockScheduleChanges"
            | "clockPunches"
            | "clockRepEvents"
            | "clockPunchRequests"
            | "clockPunchAdjustments"
            | "clockDays"
            | "clockServerTimeChecks"
            | "clockPeople";
        },
        { count: number; cursor: string; done: boolean },
        Name
      >;
      goLive: FunctionReference<"mutation", "internal", {}, null, Name>;
      importBatch: FunctionReference<
        "mutation",
        "internal",
        {
          cursor: string | null;
          docs: Array<any>;
          done: boolean;
          nextCursor: string;
          table:
            | "clockSettings"
            | "timeClockCounters"
            | "clockPersonCpfs"
            | "clockPersonDetails"
            | "clockWorkSchedules"
            | "clockWorkScheduleVersions"
            | "clockScheduleChanges"
            | "clockPunches"
            | "clockRepEvents"
            | "clockPunchRequests"
            | "clockPunchAdjustments"
            | "clockDays"
            | "clockServerTimeChecks";
        },
        number,
        Name
      >;
      importPeople: FunctionReference<
        "mutation",
        "internal",
        {
          people: Array<{
            active: boolean;
            login: string | null;
            name: string;
            permitted: boolean;
            userId: string;
          }>;
        },
        null,
        Name
      >;
      markVerified: FunctionReference<"mutation", "internal", {}, null, Name>;
      migrateWorkSchedules: FunctionReference<
        "mutation",
        "internal",
        {},
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: {
            companyMigrated: boolean;
            created: number;
            peopleMigrated: number;
          };
        },
        Name
      >;
      recordInitialArp: FunctionReference<
        "mutation",
        "internal",
        {},
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: { employer: boolean; people: number };
        },
        Name
      >;
      resetImport: FunctionReference<"mutation", "internal", {}, null, Name>;
      start: FunctionReference<
        "mutation",
        "internal",
        { chainEmployerId: string },
        null,
        Name
      >;
      status: FunctionReference<
        "query",
        "internal",
        {},
        {
          counts: Record<string, number>;
          liveAt: number | null;
          next: {
            cursor: string | null;
            table:
              | "clockSettings"
              | "timeClockCounters"
              | "clockPersonCpfs"
              | "clockPersonDetails"
              | "clockWorkSchedules"
              | "clockWorkScheduleVersions"
              | "clockScheduleChanges"
              | "clockPunches"
              | "clockRepEvents"
              | "clockPunchRequests"
              | "clockPunchAdjustments"
              | "clockDays"
              | "clockServerTimeChecks";
          } | null;
          nsr: number | null;
          startedAt: number | null;
          status: "none" | "importing" | "live";
          verifiedAt: number | null;
        },
        Name
      >;
    };
    people: {
      clockInfo: FunctionReference<
        "query",
        "internal",
        { userIds: Array<string> },
        Array<{
          cpf: string | null;
          legacySchedule: {
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          } | null;
          userId: string;
          workScheduleId: string | null;
          workScheduleName: string | null;
        }>,
        Name
      >;
      getSettings: FunctionReference<
        "query",
        "internal",
        {},
        {
          duplicateWindowMinutes: number;
          entryReminderTime: string | null;
          exitReminderTime: string | null;
          locationRequired: boolean;
          manDayCostCents: number;
          missedRequestMaxAgeDays: number;
          photoRequired: boolean;
          reminderWeekdays: Array<number>;
        },
        Name
      >;
      hasClockRecords: FunctionReference<
        "query",
        "internal",
        { userId: string },
        boolean,
        Name
      >;
      refresh: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string } | null;
          person: {
            active: boolean;
            login: string | null;
            name: string;
            permitted: boolean;
            userId: string;
          };
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      sync: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string } | null;
          person:
            | {
                active: boolean;
                login: string | null;
                name: string;
                permitted: boolean;
                userId: string;
              }
            | { removed: true; userId: string };
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      updateSettings: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          duplicateWindowMinutes?: number;
          entryReminderTime?: string | null;
          exitReminderTime?: string | null;
          locationRequired?: boolean;
          manDayCostCents?: number;
          missedRequestMaxAgeDays?: number;
          photoRequired?: boolean;
          reminderWeekdays?: Array<number>;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
    };
    presence: {
      getDay: FunctionReference<
        "query",
        "internal",
        {
          date: string;
          today?: string;
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        {
          date: string;
          people: Array<{
            firstPunchAt: number | null;
            issueCount: number;
            lastKind:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada"
              | null;
            lastPunchAt: number | null;
            login: string | null;
            name: string;
            photoPunchId: string | null;
            present: boolean;
            projectId: string | null;
            projectName: string | null;
            punchCount: number;
            status: "on_site" | "lunch" | "away" | "left" | "absent";
            userId: string;
          }>;
          punches: Array<{
            _id: string;
            flags: Array<
              | "no_location"
              | "no_photo"
              | "photo_stale"
              | "device_clock"
              | "offline_late"
              | "repeated"
            >;
            geofenceStatus: "not_controlled" | "inside" | "outside";
            hasPhoto: boolean;
            kind:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada";
            latitude: number | null;
            longitude: number | null;
            offline: boolean;
            personName: string;
            projectId: string | null;
            projectName: string | null;
            punchedAt: number;
            sequence: number;
            timeLabel: string;
            userId: string;
          }>;
          summary: {
            absent: number;
            byKind: {
              almoco_retorno: number;
              almoco_saida: number;
              entrada: number;
              saida: number;
            };
            issues: number;
            present: number;
            punches: number;
            total: number;
          };
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            peopleCount: number;
            projectId: string;
            punchCount: number;
            radiusMeters: number;
          }>;
        },
        Name
      >;
      getLiveStatus: FunctionReference<
        "query",
        "internal",
        {
          date: string;
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        {
          date: string;
          people: Array<{
            lastKind:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada"
              | null;
            lastTimeLabel: string | null;
            latitude: number | null;
            locationExact: boolean;
            login: string | null;
            longitude: number | null;
            name: string;
            photoPunchId: string | null;
            projectId: string | null;
            projectName: string | null;
            punches: Array<{
              kind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada";
              projectName: string | null;
              timeLabel: string;
            }>;
            since: number | null;
            status: "on_site" | "lunch" | "away" | "left" | "absent";
            userId: string;
          }>;
          summary: {
            absent: number;
            away: number;
            left: number;
            lunch: number;
            onSite: number;
            outsideFence: number;
            total: number;
          };
          worksites: Array<{
            away: number;
            latitude: number;
            left: number;
            longitude: number;
            lunch: number;
            name: string;
            onSite: number;
            people: Array<{
              locationExact: boolean;
              name: string;
              since: number | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        Name
      >;
      getMonthIntegrity: FunctionReference<
        "query",
        "internal",
        { month: number; year: number },
        {
          chainHead: { hash: string; nsr: number; punchedAt: number } | null;
          flaggedCount: number;
          from: string;
          informedCount: number;
          offlineClock: {
            changed: number;
            ok: number;
            skewed: number;
            total: number;
            unverified: number;
          };
          people: Array<{
            clockUnverified: number;
            flags: Array<{
              count: number;
              flag:
                | "no_location"
                | "no_photo"
                | "photo_stale"
                | "device_clock"
                | "offline_late"
                | "repeated";
            }>;
            informed: number;
            informedShare: number;
            personName: string;
            punches: number;
            userId: string;
          }>;
          punchCount: number;
          signals: Array<{
            count: number;
            dates: Array<string>;
            kind: "informed_share" | "same_time_person" | "same_time_bulk";
            personNames: Array<string>;
            role:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | null;
            share: number | null;
            timeLabel: string | null;
            userIds: Array<string>;
          }>;
          to: string;
        },
        Name
      >;
      getMonthStats: FunctionReference<
        "query",
        "internal",
        {
          month: number;
          projectNames: Array<{ name: string; projectId: string }>;
          year: number;
        },
        {
          byDate: Array<{ date: string; presentCount: number }>;
          byPerson: Array<{
            personName: string;
            totalDays: number;
            userId: string;
            worksites: Array<{
              days: number;
              projectId: string | null;
              projectName: string | null;
            }>;
          }>;
          byWorksite: Array<{
            people: Array<{ days: number; personName: string; userId: string }>;
            projectId: string | null;
            projectName: string | null;
            totalManDays: number;
            uniquePeople: number;
          }>;
          from: string;
          manDayCostCents: number;
          to: string;
          totalManDays: number;
          uniquePeople: number;
          uniqueWorksites: number;
        },
        Name
      >;
      personNow: FunctionReference<
        "query",
        "internal",
        { date: string; userId: string },
        {
          lastMinute: number | null;
          status: "absent" | "on_site" | "lunch" | "away" | "left";
        },
        Name
      >;
      punchPhoto: FunctionReference<
        "query",
        "internal",
        { punchId: string },
        string | null,
        Name
      >;
      verifyPunchChain: FunctionReference<
        "query",
        "internal",
        { fromNsr: number; limit?: number },
        {
          afdPending: number;
          checked: number;
          events: number;
          issues: Array<{
            date: string | null;
            kind:
              | "gap"
              | "hash_mismatch"
              | "afd_hash_mismatch"
              | "time_mismatch"
              | "broken_link"
              | "duplicate_nsr";
            nsr: number;
            personName: string | null;
            timeLabel: string | null;
            toNsr: number | null;
          }>;
          lastHash: string | null;
          lastNsr: number | null;
          legacy: number;
          nextNsr: number | null;
        },
        Name
      >;
    };
    punches: {
      cancelRequest: FunctionReference<
        "mutation",
        "internal",
        { requestId: string; user: { name: string; userId: string } },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      getContext: FunctionReference<
        "query",
        "internal",
        {
          allowed: boolean;
          date: string;
          user: { name: string; userId: string };
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        {
          allowed: boolean;
          date: string;
          dayOff: boolean;
          personName: string;
          punches: Array<{
            _id: string;
            basis: "auto" | "employee" | "rh" | "pending" | "approved";
            date: string;
            flags: Array<
              | "no_location"
              | "no_photo"
              | "photo_stale"
              | "device_clock"
              | "offline_late"
              | "repeated"
            >;
            geofenceStatus: "not_controlled" | "inside" | "outside";
            hash: string | null;
            kind:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada";
            latitude: number | null;
            longitude: number | null;
            missedNotSent: number;
            nsr: number;
            offline: boolean;
            photoStorageId: string | null;
            punchedAt: number;
            sequence: number;
            timeLabel: string;
            worksiteName: string | null;
          }>;
          requests: Array<{
            _id: string;
            minute: number;
            role:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada";
            status: "pending" | "approved" | "rejected" | "canceled";
          }>;
          rules: {
            duplicateWindowMinutes: number;
            locationRequired: boolean;
            photoRequired: boolean;
          };
          schedule: {
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          };
          scheduleName: string | null;
          week: Array<{
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          } | null>;
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        Name
      >;
      myDays: FunctionReference<
        "query",
        "internal",
        {
          from: string;
          to: string;
          today: string;
          user: { name: string; userId: string };
        },
        {
          days: Array<{
            date: string;
            dayOff: boolean;
            issues: Array<{
              code:
                | "missing"
                | "no_lunch"
                | "extra"
                | "pending_request"
                | "short_lunch";
              itemId: string | null;
              message: string;
              severity: "action" | "info";
              slot:
                "entrada" | "almoco_saida" | "almoco_retorno" | "saida" | null;
            }>;
            items: Array<{
              basis: "auto" | "employee" | "rh" | "pending" | "approved";
              clockCheck: {
                deviceSkewMs: number | null;
                estimatedTimeLabel: string | null;
                reason:
                  | "no_evidence"
                  | "no_reference"
                  | "clock_changed"
                  | "ambiguous"
                  | "out_of_bounds"
                  | null;
                status: "ok" | "skewed" | "changed" | "unverified";
              } | null;
              flags: Array<
                | "no_location"
                | "no_photo"
                | "photo_stale"
                | "device_clock"
                | "offline_late"
                | "repeated"
              >;
              geofenceStatus: "not_controlled" | "inside" | "outside" | null;
              hasPhoto: boolean;
              id: string;
              minute: number;
              offline: boolean;
              punchId: string | null;
              requestId: string | null;
              role:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada";
              source: "punch" | "request";
              timeLabel: string;
              worksiteName: string | null;
            }>;
            missedNotSent: number;
            open: boolean;
            schedule: {
              endMinute: number;
              lunchMinutes: number;
              lunchWindowEndMinute: number;
              lunchWindowStartMinute: number;
              startMinute: number;
            };
            scheduleName: string | null;
            status: "on_site" | "lunch" | "away" | "left" | "absent";
          }>;
          missedRequestMaxAgeDays: number;
          schedule: {
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          };
        },
        Name
      >;
      myPunches: FunctionReference<
        "query",
        "internal",
        {
          from: string;
          to: string;
          today?: string;
          user: { name: string; userId: string };
        },
        Array<{
          _id: string;
          basis: "auto" | "employee" | "rh" | "pending" | "approved";
          date: string;
          flags: Array<
            | "no_location"
            | "no_photo"
            | "photo_stale"
            | "device_clock"
            | "offline_late"
            | "repeated"
          >;
          geofenceStatus: "not_controlled" | "inside" | "outside";
          hash: string | null;
          kind:
            | "entrada"
            | "almoco_saida"
            | "almoco_retorno"
            | "saida"
            | "entrada_extra"
            | "saida_extra"
            | "repetida"
            | "desconsiderada";
          latitude: number | null;
          longitude: number | null;
          missedNotSent: number;
          nsr: number;
          offline: boolean;
          photoStorageId: string | null;
          punchedAt: number;
          sequence: number;
          timeLabel: string;
          worksiteName: string | null;
        }>,
        Name
      >;
      myReceipt: FunctionReference<
        "query",
        "internal",
        { punchId: string; userId: string },
        {
          employeeCpf: string | null;
          employeeName: string;
          employerCnoOrCaepf: string | null;
          employerDocument: string | null;
          employerName: string | null;
          hash: string | null;
          inpiNumber: string | null;
          nsr: number;
          punchedAt: number;
          serviceLocation: string | null;
        },
        Name
      >;
      receiptForPdf: FunctionReference<
        "query",
        "internal",
        { canReadAll: boolean; punchId: string; userId: string },
        {
          developer: { document: string | null; name: string } | null;
          receipt: {
            employeeCpf: string | null;
            employeeName: string;
            employerCnoOrCaepf: string | null;
            employerDocument: string | null;
            employerName: string | null;
            hash: string | null;
            inpiNumber: string | null;
            nsr: number;
            punchedAt: number;
            serviceLocation: string | null;
          };
        },
        Name
      >;
      register: FunctionReference<
        "mutation",
        "internal",
        {
          accuracyMeters?: number;
          appVersion?: string;
          capturedAt: number;
          clientPunchId: string;
          clockEvidence?: {
            capturedElapsedMs: number;
            runtimeId: string;
            sample?: {
              elapsedMs: number;
              offsetMs: number;
              runtimeId: string;
              serverAt: number;
              uncertaintyMs: number;
            };
            sentAt: number;
            sentElapsedMs: number;
            sentRuntimeId: string;
          };
          declaredRole?:
            | "entrada"
            | "almoco_saida"
            | "almoco_retorno"
            | "saida"
            | "entrada_extra"
            | "saida_extra";
          deviceModel?: string;
          latitude?: number;
          longitude?: number;
          missed?: Array<{
            minute: number;
            role: "entrada" | "almoco_saida" | "almoco_retorno" | "saida";
          }>;
          missedReason?: string;
          offline?: boolean;
          photo?: { storageId: string; uploadedAt: number };
          photoCapturedAt?: number;
          user: { name: string; userId: string };
          worksites: Array<{
            latitude: number;
            longitude: number;
            name: string;
            projectId: string;
            radiusMeters: number;
          }>;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: {
            comprovante: {
              employeeCpf: string | null;
              employeeName: string;
              employerCnoOrCaepf: string | null;
              employerDocument: string | null;
              employerName: string | null;
              hash: string | null;
              inpiNumber: string | null;
              nsr: number;
              punchedAt: number;
              serviceLocation: string | null;
            };
            date: string;
            duplicate: boolean;
            flags: Array<
              | "no_location"
              | "no_photo"
              | "photo_stale"
              | "device_clock"
              | "offline_late"
              | "repeated"
            >;
            geofenceStatus: "not_controlled" | "inside" | "outside";
            hash: string | null;
            kind:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | "repetida"
              | "desconsiderada";
            missedNotSent: number;
            nsr: number;
            personName: string;
            punchId: string;
            punchedAt: number;
            sequence: number;
            timeLabel: string;
            worksiteName: string | null;
          };
        },
        Name
      >;
      requestMissed: FunctionReference<
        "mutation",
        "internal",
        {
          date: string;
          minute: number;
          reason: string;
          role: "entrada" | "almoco_saida" | "almoco_retorno" | "saida";
          user: { name: string; userId: string };
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: string;
        },
        Name
      >;
    };
    reminders: {
      takeDue: FunctionReference<
        "mutation",
        "internal",
        { now: number },
        Array<
          | { kind: "entrada"; userIds: Array<string> }
          | {
              kind: "saida";
              people: Array<{
                lastKind:
                  | "entrada"
                  | "almoco_saida"
                  | "almoco_retorno"
                  | "saida"
                  | "entrada_extra"
                  | "saida_extra"
                  | "repetida"
                  | "desconsiderada";
                lastPunchAt: number;
                userId: string;
              }>;
            }
        >,
        Name
      >;
    };
    review: {
      adjustPunch: FunctionReference<
        "mutation",
        "internal",
        {
          action: "set_role" | "set_aside" | "clear";
          actor: { name: string; userId: string };
          punchId: string;
          reason: string;
          role?:
            | "entrada"
            | "almoco_saida"
            | "almoco_retorno"
            | "saida"
            | "entrada_extra"
            | "saida_extra";
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      getMonthMissedCounts: FunctionReference<
        "query",
        "internal",
        { month: number; year: number },
        {
          from: string;
          people: Array<{
            days: number;
            includedByRh: number;
            informed: number;
            pending: number;
            personName: string;
            rejected: number;
            total: number;
            userId: string;
          }>;
          to: string;
        },
        Name
      >;
      getPersonDay: FunctionReference<
        "query",
        "internal",
        { date: string; today?: string; userId: string },
        {
          adjustments: Array<{
            _id: string;
            action: "set_role" | "set_aside" | "clear";
            at: number;
            byName: string;
            punchId: string;
            punchTimeLabel: string;
            reason: string;
            role:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra"
              | null;
          }>;
          day: {
            date: string;
            dayOff: boolean;
            issues: Array<{
              code:
                | "missing"
                | "no_lunch"
                | "extra"
                | "pending_request"
                | "short_lunch";
              itemId: string | null;
              message: string;
              severity: "action" | "info";
              slot:
                "entrada" | "almoco_saida" | "almoco_retorno" | "saida" | null;
            }>;
            items: Array<{
              basis: "auto" | "employee" | "rh" | "pending" | "approved";
              clockCheck: {
                deviceSkewMs: number | null;
                estimatedTimeLabel: string | null;
                reason:
                  | "no_evidence"
                  | "no_reference"
                  | "clock_changed"
                  | "ambiguous"
                  | "out_of_bounds"
                  | null;
                status: "ok" | "skewed" | "changed" | "unverified";
              } | null;
              flags: Array<
                | "no_location"
                | "no_photo"
                | "photo_stale"
                | "device_clock"
                | "offline_late"
                | "repeated"
              >;
              geofenceStatus: "not_controlled" | "inside" | "outside" | null;
              hasPhoto: boolean;
              id: string;
              minute: number;
              offline: boolean;
              punchId: string | null;
              requestId: string | null;
              role:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada";
              source: "punch" | "request";
              timeLabel: string;
              worksiteName: string | null;
            }>;
            missedNotSent: number;
            open: boolean;
            schedule: {
              endMinute: number;
              lunchMinutes: number;
              lunchWindowEndMinute: number;
              lunchWindowStartMinute: number;
              startMinute: number;
            };
            scheduleName: string | null;
            status: "on_site" | "lunch" | "away" | "left" | "absent";
          };
          personName: string;
          requests: Array<{
            _id: string;
            createdAt: number;
            minute: number;
            note: string | null;
            origin: "app_prompt" | "app_manual" | "rh";
            reviewNote: string | null;
            revision: number;
            role:
              | "entrada"
              | "almoco_saida"
              | "almoco_retorno"
              | "saida"
              | "entrada_extra"
              | "saida_extra";
            status: "pending" | "approved" | "rejected" | "canceled";
            timeLabel: string;
          }>;
          schedule: {
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          };
        },
        Name
      >;
      includeMissed: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          date: string;
          minute: number;
          reason: string;
          role:
            | "entrada"
            | "almoco_saida"
            | "almoco_retorno"
            | "saida"
            | "entrada_extra"
            | "saida_extra";
          userId: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: string;
        },
        Name
      >;
      listPendingMissed: FunctionReference<
        "query",
        "internal",
        {},
        Array<{
          _id: string;
          createdAt: number;
          date: string;
          minute: number;
          monthMissedCount: number;
          note: string | null;
          origin: "app_prompt" | "app_manual" | "rh";
          personName: string;
          revision: number;
          role:
            | "entrada"
            | "almoco_saida"
            | "almoco_retorno"
            | "saida"
            | "entrada_extra"
            | "saida_extra";
          timeLabel: string;
          userId: string;
        }>,
        Name
      >;
      reviewMissed: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          approve: boolean;
          note?: string;
          requestId: string;
          revision: number;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
    };
    schedules: {
      assign: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          userId: string;
          workScheduleId: string | null;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      create: FunctionReference<
        "mutation",
        "internal",
        {
          active: boolean;
          actor: { name: string; userId: string };
          days: Array<{
            freeLunch: boolean;
            periods: Array<{ endMinute: number; startMinute: number }>;
          } | null>;
          name: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: string;
        },
        Name
      >;
      list: FunctionReference<
        "query",
        "internal",
        {},
        {
          defaultScheduleId: string | null;
          legacyCompanySchedule: {
            endMinute: number;
            lunchMinutes: number;
            lunchWindowEndMinute: number;
            lunchWindowStartMinute: number;
            startMinute: number;
          } | null;
          schedules: Array<{
            _id: string;
            active: boolean;
            days: Array<{
              freeLunch: boolean;
              periods: Array<{ endMinute: number; startMinute: number }>;
            } | null>;
            isDefault: boolean;
            kind: "weekly";
            name: string;
            peopleCount: number;
            updatedAt: number;
          }>;
        },
        Name
      >;
      remove: FunctionReference<
        "mutation",
        "internal",
        { actor: { name: string; userId: string }; workScheduleId: string },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      setDefault: FunctionReference<
        "mutation",
        "internal",
        { actor: { name: string; userId: string }; workScheduleId: string },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
      update: FunctionReference<
        "mutation",
        "internal",
        {
          active: boolean;
          actor: { name: string; userId: string };
          days: Array<{
            freeLunch: boolean;
            periods: Array<{ endMinute: number; startMinute: number }>;
          } | null>;
          name: string;
          workScheduleId: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
    };
    sheet: {
      get: FunctionReference<
        "query",
        "internal",
        { month: number; today: string; userId: string; year: number },
        {
          employer: {
            cnoOrCaepf: string | null;
            document: string;
            name: string;
          } | null;
          missing: Array<string>;
          scheduleNames: Array<string>;
          sheet: {
            days: Array<{
              contractual: {
                durationMinutes: number;
                periods: Array<{ endMinute: number; startMinute: number }>;
              } | null;
              date: string;
              dayOff: boolean;
              flags: Array<string>;
              marks: Array<{
                at: number;
                kind: "E" | "S" | "D";
                minute: number;
                nsr: number | null;
                origin: "original" | "included";
                reason: string | null;
                role:
                  | "entrada"
                  | "almoco_saida"
                  | "almoco_retorno"
                  | "saida"
                  | "entrada_extra"
                  | "saida_extra"
                  | "repetida"
                  | "desconsiderada";
                roleNote: string | null;
                seq: number;
              }>;
              original: Array<{ at: number; minute: number; nsr: number }>;
              status:
                "worked" | "pending" | "absent" | "day_off" | "open" | "future";
              weekday: number;
              workedMinutes: number;
            }>;
            from: string;
            month: number;
            to: string;
            totals: {
              absentDays: number;
              contractualMinutes: number;
              disregardedMarks: number;
              includedMarks: number;
              pendingDays: number;
              workedDays: number;
              workedMinutes: number;
            };
            weekly: Array<{ text: string; weekdays: Array<number> }>;
            year: number;
          };
          worker: {
            admissionDate: string | null;
            admissionFromPayroll: boolean;
            cpf: string | null;
            jobTitle: string | null;
            jobTitleFromPayroll: boolean;
            name: string;
            userId: string;
          };
        },
        Name
      >;
      setPersonDetails: FunctionReference<
        "mutation",
        "internal",
        {
          actor: { name: string; userId: string };
          admissionDate: string | null;
          jobTitle: string | null;
          userId: string;
        },
        {
          effects: {
            audit: Array<{
              action: "create" | "update" | "delete";
              actor: { name: string; userId: string } | null;
              details?: string;
              entityLabel?: string;
              recordId: string;
              snapshotAfter?: any;
              snapshotBefore?: any;
              tableName: string;
            }>;
            days: Array<{
              date: string;
              lastKind:
                | "entrada"
                | "almoco_saida"
                | "almoco_retorno"
                | "saida"
                | "entrada_extra"
                | "saida_extra"
                | "repetida"
                | "desconsiderada"
                | null;
              status: "on_site" | "lunch" | "away" | "left" | "absent";
              userId: string;
            }>;
          };
          value: null;
        },
        Name
      >;
    };
  };
