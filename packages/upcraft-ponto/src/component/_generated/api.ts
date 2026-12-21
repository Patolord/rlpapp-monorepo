/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as files from "../files.js";
import type * as horaLegal from "../horaLegal.js";
import type * as importTables from "../importTables.js";
import type * as lib_effects from "../lib/effects.js";
import type * as lib_errors from "../lib/errors.js";
import type * as lib_format from "../lib/format.js";
import type * as lib_functions from "../lib/functions.js";
import type * as lib_text from "../lib/text.js";
import type * as migration from "../migration.js";
import type * as model_timeClock from "../model/timeClock.js";
import type * as model_timeClockAfd from "../model/timeClockAfd.js";
import type * as model_timeClockArp from "../model/timeClockArp.js";
import type * as model_timeClockDay from "../model/timeClockDay.js";
import type * as model_timeClockDb from "../model/timeClockDb.js";
import type * as model_timeClockDeviceClock from "../model/timeClockDeviceClock.js";
import type * as model_timeClockFileValidators from "../model/timeClockFileValidators.js";
import type * as model_timeClockHoraLegal from "../model/timeClockHoraLegal.js";
import type * as model_timeClockIds from "../model/timeClockIds.js";
import type * as model_timeClockIntegrity from "../model/timeClockIntegrity.js";
import type * as model_timeClockMigration from "../model/timeClockMigration.js";
import type * as model_timeClockPeople from "../model/timeClockPeople.js";
import type * as model_timeClockPresence from "../model/timeClockPresence.js";
import type * as model_timeClockPunchValidators from "../model/timeClockPunchValidators.js";
import type * as model_timeClockReceipt from "../model/timeClockReceipt.js";
import type * as model_timeClockRegister from "../model/timeClockRegister.js";
import type * as model_timeClockReminders from "../model/timeClockReminders.js";
import type * as model_timeClockRepFiles from "../model/timeClockRepFiles.js";
import type * as model_timeClockReview from "../model/timeClockReview.js";
import type * as model_timeClockScheduleHistory from "../model/timeClockScheduleHistory.js";
import type * as model_timeClockSchedules from "../model/timeClockSchedules.js";
import type * as model_timeClockSettings from "../model/timeClockSettings.js";
import type * as model_timeClockSheet from "../model/timeClockSheet.js";
import type * as model_timeClockValidators from "../model/timeClockValidators.js";
import type * as people from "../people.js";
import type * as presence from "../presence.js";
import type * as punches from "../punches.js";
import type * as reminders from "../reminders.js";
import type * as returns from "../returns.js";
import type * as review from "../review.js";
import type * as schedules from "../schedules.js";
import type * as sheet from "../sheet.js";
import type * as validators from "../validators.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";
import { anyApi, componentsGeneric } from "convex/server";

const fullApi: ApiFromModules<{
  files: typeof files;
  horaLegal: typeof horaLegal;
  importTables: typeof importTables;
  "lib/effects": typeof lib_effects;
  "lib/errors": typeof lib_errors;
  "lib/format": typeof lib_format;
  "lib/functions": typeof lib_functions;
  "lib/text": typeof lib_text;
  migration: typeof migration;
  "model/timeClock": typeof model_timeClock;
  "model/timeClockAfd": typeof model_timeClockAfd;
  "model/timeClockArp": typeof model_timeClockArp;
  "model/timeClockDay": typeof model_timeClockDay;
  "model/timeClockDb": typeof model_timeClockDb;
  "model/timeClockDeviceClock": typeof model_timeClockDeviceClock;
  "model/timeClockFileValidators": typeof model_timeClockFileValidators;
  "model/timeClockHoraLegal": typeof model_timeClockHoraLegal;
  "model/timeClockIds": typeof model_timeClockIds;
  "model/timeClockIntegrity": typeof model_timeClockIntegrity;
  "model/timeClockMigration": typeof model_timeClockMigration;
  "model/timeClockPeople": typeof model_timeClockPeople;
  "model/timeClockPresence": typeof model_timeClockPresence;
  "model/timeClockPunchValidators": typeof model_timeClockPunchValidators;
  "model/timeClockReceipt": typeof model_timeClockReceipt;
  "model/timeClockRegister": typeof model_timeClockRegister;
  "model/timeClockReminders": typeof model_timeClockReminders;
  "model/timeClockRepFiles": typeof model_timeClockRepFiles;
  "model/timeClockReview": typeof model_timeClockReview;
  "model/timeClockScheduleHistory": typeof model_timeClockScheduleHistory;
  "model/timeClockSchedules": typeof model_timeClockSchedules;
  "model/timeClockSettings": typeof model_timeClockSettings;
  "model/timeClockSheet": typeof model_timeClockSheet;
  "model/timeClockValidators": typeof model_timeClockValidators;
  people: typeof people;
  presence: typeof presence;
  punches: typeof punches;
  reminders: typeof reminders;
  returns: typeof returns;
  review: typeof review;
  schedules: typeof schedules;
  sheet: typeof sheet;
  validators: typeof validators;
}> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
> = anyApi as any;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
> = anyApi as any;

export const components = componentsGeneric() as unknown as {};
