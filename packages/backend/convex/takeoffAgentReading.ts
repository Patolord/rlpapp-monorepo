import { sendEvent, type WorkflowId } from "@convex-dev/workflow";
import { v } from "convex/values";
import { components } from "./_generated/api";
import { internalAction, internalMutation } from "./_generated/server";
import { takeoffAgentMutation, takeoffAgentQuery } from "./lib/rbac";
import {
  acceptReadingPages,
  getTakeoffAgentReadingResult,
  readingPagesEvent,
  registerPageArgsValidator,
  registerPageResultValidator,
  registerTakeoffAgentPassPage,
  skipTakeoffAgentReading,
  takeoffAgentReadingResultValidator,
  takeoffAgentReadingUploadUrls,
} from "./model/procurement/takeoffAgentReading";
import {
  releaseTakeoffAgentReading,
  sweepTakeoffAgentPassPictures,
} from "./model/procurement/takeoffAgentReadingPictures";
import {
  authorizeTakeoffAgentReadingCall,
  beginTakeoffAgentReading,
  failTakeoffAgentReadingPage,
  finishTakeoffAgentReading,
  readingCallAuthorizationValidator,
  readingOutcomeValidator,
  readTakeoffAgentPage,
  recordReadingCallArgsValidator,
  recordTakeoffAgentReadingCall,
} from "./model/procurement/takeoffAgentReadingCalls";

/**
 * The reading phase of the AI agent's pass run on the server: the editor
 * uploads readable pictures of every page, the pass's workflow reads the
 * pages in parallel with one model call each, and the editor applies the
 * merged result (`takeoffAgentPass.ts` runs the sequence before its loop).
 * Off unless the company turns it on (App Takeoff → IA); the reading in the
 * browser stays the default and what every failure here falls back to.
 */

/** Upload URLs for the pictures of one page of a pass that waits for its pages. */
export const uploadUrls = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses"), count: v.number() },
  returns: v.array(v.string()),
  handler: async (ctx, { passId, count }) =>
    await takeoffAgentReadingUploadUrls(ctx, ctx.user, passId, count),
});

/** Register one uploaded page (its pictures and text) with the pass. */
export const registerPage = takeoffAgentMutation({
  args: registerPageArgsValidator.fields,
  returns: registerPageResultValidator,
  handler: async (ctx, args) => await registerTakeoffAgentPassPage(ctx, ctx.user, args),
});

/** Every page is registered: the workflow reads them. */
export const reportPages = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: v.null(),
  handler: async (ctx, { passId }) => {
    // refuses a repeated or untimely report before it reaches the workflow's queue
    const workflowId = await acceptReadingPages(ctx, ctx.user, passId);
    await sendEvent(ctx, components.workflow, {
      ...readingPagesEvent,
      workflowId: workflowId as WorkflowId,
      value: { skipped: false },
    });
    return null;
  },
});

/** The editor will not send the pages: the pass reads in the browser. */
export const skip = takeoffAgentMutation({
  args: { passId: v.id("takeoffAgentPasses"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, { passId, reason }) => {
    const workflowId = await skipTakeoffAgentReading(ctx, ctx.user, passId, reason);
    await sendEvent(ctx, components.workflow, {
      ...readingPagesEvent,
      workflowId: workflowId as WorkflowId,
      value: { skipped: true },
    });
    return null;
  },
});

/** What the server read, merged into inventory entries and a note, for the pass's owner. */
export const result = takeoffAgentQuery({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: takeoffAgentReadingResultValidator,
  handler: async (ctx, { passId }) => await getTakeoffAgentReadingResult(ctx, ctx.user, passId),
});

/** Workflow step: check the kill switch and the budgets, start the run, list the pages. */
export const begin = internalMutation({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: v.array(v.id("takeoffAgentPassPages")),
  handler: async (ctx, { passId }) => await beginTakeoffAgentReading(ctx, passId),
});

/** Workflow step: one call to the model for one page. */
export const readPage = internalAction({
  args: { pageId: v.id("takeoffAgentPassPages") },
  returns: readingOutcomeValidator,
  handler: async (ctx, { pageId }) => await readTakeoffAgentPage(ctx, pageId),
});

/** Used by `readPage`: leave for one call, with the page to send. */
export const authorizeCall = internalMutation({
  args: { pageId: v.id("takeoffAgentPassPages") },
  returns: readingCallAuthorizationValidator,
  handler: async (ctx, { pageId }) => await authorizeTakeoffAgentReadingCall(ctx, pageId),
});

/** Used by `readPage`: the ledger row of a call and what it means for the page. */
export const recordCall = internalMutation({
  args: recordReadingCallArgsValidator.fields,
  returns: readingOutcomeValidator,
  handler: async (ctx, args) => await recordTakeoffAgentReadingCall(ctx, args),
});

/** Used by `readPage`: a page that cannot be called for at all. */
export const failPage = internalMutation({
  args: { pageId: v.id("takeoffAgentPassPages"), error: v.string(), fatal: v.boolean() },
  returns: v.null(),
  handler: async (ctx, { pageId, error, fatal }) => {
    await failTakeoffAgentReadingPage(ctx, pageId, error, fatal);
    return null;
  },
});

/** Workflow step: every page was read or given up on. */
export const finish = internalMutation({
  args: { passId: v.id("takeoffAgentPasses") },
  returns: v.null(),
  handler: async (ctx, { passId }) => {
    await finishTakeoffAgentReading(ctx, passId);
    return null;
  },
});

/**
 * Delete the pictures of a pass's pages. Scheduled when the reading ends,
 * when the pass's workflow completes and by the sweep.
 */
export const release = internalMutation({
  args: { passId: v.id("takeoffAgentPasses"), force: v.optional(v.boolean()) },
  returns: v.null(),
  handler: async (ctx, { passId, force }) => {
    await releaseTakeoffAgentReading(ctx, passId, force === true);
    return null;
  },
});

/** Cron: pictures left behind by a pass that ended or was abandoned. */
export const sweep = internalMutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => await sweepTakeoffAgentPassPictures(ctx),
});
