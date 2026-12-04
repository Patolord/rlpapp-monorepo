/**
 * What a person decided about the agent's suggestions, kept on the takeoff as it happens. A
 * review leaves little behind by itself: an accepted suggestion becomes a normal marking, a
 * discarded one is deleted, a corrected one just changes, and the only trace is three counters
 * (lib/aiReview.ts). This log is what the agent learns from when the review ends
 * (reviewLessons.ts): which line, kit or run each decision was about, where, and for a
 * correction what was changed.
 *
 * It is written by comparing the takeoff before and after an edit (`recordReviewDecisions`, called
 * by the store's commit), so every way of deciding is seen, the review panel, the canvas and the
 * Delete key alike, and the decision rides on the undo step of the edit that made it: undoing a
 * discard takes its record back too. It holds names, not ids or geometry; identical decisions
 * are one entry with a count, and the entries are capped.
 */
import { locationIdOf, markingSheet, NO_LOCATION } from "../quantities";
import {
  type AiProposal,
  type AiReviewChange,
  type AiReviewDecision,
  type AiReviewDecisionKind,
  type AiReviewLog,
  type AiReviewSubject,
  drawingOf,
  type Item,
  locationOf,
  type Measurement,
  type Project,
  type Zone,
} from "../types";

/** Entries kept: past it the oldest leave, the ones already learned from first. */
export const MAX_REVIEW_DECISIONS = 120;
/** Pending suggestions remembered as changed by the person. */
const MAX_TOUCHED = 400;
const MAX_NAME = 80;

/** A decision before it is counted. */
type Found = Omit<AiReviewDecision, "count" | "learned">;

export interface ReviewRecordOptions {
  /**
   * The edit is the agent's own (a tool call), not the person's: an agent that updates its
   * unreviewed suggestion in place has not been corrected by anyone.
   */
  byAgent?: boolean;
  /** A kit's name in the catalog, by id: a kit run is named after its kit, not its lines. */
  kitName?(kitId: string): string | undefined;
}

const clip = (s: string | undefined): string | undefined => {
  const clean = s?.trim().slice(0, MAX_NAME);
  return clean || undefined;
};

/** The same decision about the same thing in the same place. */
const decisionKey = (d: Found): string =>
  [d.kind, d.subject, d.name, d.discipline, d.location, d.drawing, d.page, d.change, d.to]
    .map((part) => part ?? "")
    .join("\u0001");

/** A list of names cut to its first few, with how many more there are. */
const some = (list: readonly string[], max: number): string =>
  list.length <= max ? list.join(", ") : `${list.slice(0, max).join(", ")} (+${list.length - max})`;

/** A proposal to change or delete something that was already on the takeoff, in a few words. */
function proposalName(project: Project, proposal: AiProposal): string {
  const itemName = (id: string) => project.items.find((i) => i.id === id)?.name ?? "line";
  const ofMarkings = (ids: readonly string[]): string => {
    const want = new Set(ids);
    const items = new Set<string>();
    for (const m of project.measurements) if (want.has(m.id)) items.add(itemName(m.itemId));
    return items.size > 0 ? some([...items], 2) : "markings";
  };
  const fields = (patch: object): string => Object.keys(patch).join(", ") || "fields";
  switch (proposal.kind) {
    case "delete_markings":
      return `delete markings of ${ofMarkings(proposal.ids)}`;
    case "delete_locations":
      return `delete location ${some(
        proposal.locationIds.map((id) => locationOf(project, id)?.name ?? "location"),
        2,
      )}`.trim();
    case "delete_items":
      return `delete line ${some(proposal.itemIds.map(itemName), 2)}`;
    case "delete_system":
      return `delete discipline ${proposal.system}`;
    case "update_markings":
      return `change ${fields(proposal.patch)} of markings of ${ofMarkings(proposal.ids)}`;
    case "update_location":
      return `change ${fields(proposal.patch)} of location ${
        (proposal.locationId && locationOf(project, proposal.locationId)?.name) || "outline"
      }`;
    case "update_item":
      return `change ${fields(proposal.patch)} of line ${itemName(proposal.itemId)}`;
    case "update_system":
      return `rename discipline ${proposal.system} to ${proposal.newName}`;
  }
}

/** What the takeoff says about a marking: what it is, under which tab, where. */
function describeMarking(
  project: Project,
  items: ReadonlyMap<string, Item>,
  m: Measurement,
  options: ReviewRecordOptions,
): Omit<Found, "kind"> {
  const item = items.get(m.itemId);
  const locationId = item ? locationIdOf(project, m, item.kind) : NO_LOCATION;
  const place = {
    discipline: clip(item ? markingSheet(project, m, item) : undefined),
    location: clip(locationId === NO_LOCATION ? undefined : locationOf(project, locationId)?.name),
    drawing: clip(drawingOf(project, m.drawingId)?.name),
    page: m.page + 1,
  };
  const line = clip(item?.name) ?? "line";
  if (m.duct) return { subject: "duct", name: line, ...place };
  if (m.vrf) return { subject: "vrf", name: line, ...place };
  if (m.linkId) {
    const kit = clip((m.kitId && options.kitName?.(m.kitId)) || m.kitLabel) ?? "kit";
    return { subject: "kit", name: kit, ...place };
  }
  return { subject: "item", name: line, ...place };
}

/**
 * The decisions a person made between two states of the takeoff, and the pending suggestions
 * they changed without deciding.
 */
function decisionsBetween(
  before: Project,
  after: Project,
  options: ReviewRecordOptions,
): { found: Found[]; touched: string[] } {
  const found: Found[] = [];
  const touched: string[] = [];
  // the counters the review already keeps say who removed a suggestion: they only go up when a
  // person discards one or accepts a proposal, never when a drawing or the agent takes it away
  const discarding = (after.aiRejected ?? 0) > (before.aiRejected ?? 0);
  const acceptingProposals = (after.aiAccepted ?? 0) > (before.aiAccepted ?? 0);
  const alreadyTouched = new Set(before.aiReviewLog?.touched ?? []);

  // nearly every edit is a person drawing on a takeoff with nothing waiting: no map is built
  const waiting = (x: { ai?: string }) => x.ai === "suggested";
  if (before.measurements !== after.measurements && before.measurements.some(waiting)) {
    const now = new Map(after.measurements.map((m) => [m.id, m]));
    const items = new Map(before.items.map((i) => [i.id, i]));
    const itemsAfter = new Map(after.items.map((i) => [i.id, i]));
    // a kit run is several markings decided as one: counted once per decision
    const runsCounted = new Set<string>();
    const add = (
      m: Measurement,
      kind: AiReviewDecisionKind,
      change?: AiReviewChange,
      to?: string,
    ) => {
      if (m.linkId) {
        const run = `${m.linkId}:${kind}:${change ?? ""}`;
        if (runsCounted.has(run)) return;
        runsCounted.add(run);
      }
      found.push({
        kind,
        ...describeMarking(before, items, m, options),
        ...(change ? { change } : {}),
        ...(clip(to) ? { to: clip(to) } : {}),
      });
    };
    for (const m of before.measurements) {
      if (m.ai !== "suggested") continue;
      const next = now.get(m.id);
      if (next === m) continue;
      if (!next) {
        if (discarding) add(m, "discarded");
        continue;
      }
      if (next.ai === "accepted") {
        // accepted after the person changed it: the change was the decision
        if (!alreadyTouched.has(m.id)) add(m, "accepted");
        continue;
      }
      if (next.ai === "edited") {
        add(m, "edited", "geometry");
        continue;
      }
      if (next.ai !== "suggested") continue;
      // still waiting, but no longer as the agent made it
      let changed = false;
      if (next.itemId !== m.itemId) {
        add(m, "edited", "line", itemsAfter.get(next.itemId)?.name);
        changed = true;
      }
      if ((next.repeat ?? 1) !== (m.repeat ?? 1) || (next.vertical ?? 0) !== (m.vertical ?? 0)) {
        add(m, "edited", "quantity");
        changed = true;
      }
      // a location that left the takeoff takes the assignment of its markings with it (see
      // pruneLocations): nobody moved them
      const locationGone =
        !!m.locationId && next.locationId === undefined && !locationOf(after, m.locationId);
      if (next.locationId !== m.locationId && !locationGone) {
        const moved = next.locationId
          ? locationOf(after, next.locationId)?.name
          : next.locationId === NO_LOCATION
            ? "no location"
            : undefined;
        add(m, "edited", "location", moved);
        changed = true;
      }
      if ((next.system ?? "") !== (m.system ?? "")) {
        add(m, "edited", "discipline", next.system);
        changed = true;
      }
      if (changed) touched.push(m.id);
    }
  }

  if (before.zones !== after.zones && before.zones.some(waiting)) {
    const now = new Map(after.zones.map((z) => [z.id, z]));
    const outline = (z: Zone, kind: AiReviewDecisionKind, change?: AiReviewChange) =>
      found.push({
        kind,
        subject: "location",
        name: clip(locationOf(before, z.locationId)?.name) ?? "location",
        drawing: clip(drawingOf(before, z.drawingId)?.name),
        page: z.page + 1,
        ...(change ? { change } : {}),
      });
    for (const z of before.zones) {
      if (z.ai !== "suggested") continue;
      const next = now.get(z.id);
      if (next === z) continue;
      if (!next) {
        if (discarding) outline(z, "discarded");
      } else if (next.ai === "accepted") {
        if (!alreadyTouched.has(z.id)) outline(z, "accepted");
      } else if (next.ai === "edited") {
        outline(z, "edited", "geometry");
      } else if (next.ai === "suggested" && (next.repeat ?? 1) !== (z.repeat ?? 1)) {
        outline(z, "edited", "quantity");
        touched.push(z.id);
      }
    }
  }

  const proposals = before.aiProposals ?? [];
  if (proposals.length > 0 && before.aiProposals !== after.aiProposals) {
    const kind: AiReviewDecisionKind | null = acceptingProposals
      ? "accepted"
      : discarding
        ? "discarded"
        : null;
    const still = new Set((after.aiProposals ?? []).map((p) => p.id));
    for (const p of proposals) {
      if (kind && !still.has(p.id)) {
        found.push({
          kind,
          subject: "proposal",
          name: clip(proposalName(before, p)) ?? p.kind,
        });
      }
    }
  }
  return { found, touched };
}

/** The log with the decisions added: an identical one raises a count, a new one is appended. */
function withDecisions(log: AiReviewLog | undefined, found: readonly Found[]): AiReviewDecision[] {
  const decisions = [...(log?.decisions ?? [])];
  const at = new Map(decisions.map((d, i) => [decisionKey(d), i]));
  for (const f of found) {
    const key = decisionKey(f);
    const i = at.get(key);
    if (i === undefined) {
      at.set(key, decisions.length);
      decisions.push({ ...f, count: 1 });
    } else {
      decisions[i] = { ...decisions[i], count: decisions[i].count + 1 };
    }
  }
  return decisions;
}

/** Keep the log within its cap: what was learned from leaves first, then the oldest. */
function capped(decisions: AiReviewDecision[], dropped: number) {
  let left = decisions;
  let gone = dropped;
  while (left.length > MAX_REVIEW_DECISIONS) {
    // the first entry already learned from, else the oldest (index 0)
    const drop = Math.max(
      0,
      left.findIndex((d) => (d.learned ?? 0) >= d.count),
    );
    gone += left[drop].count;
    left = left.filter((_, i) => i !== drop);
  }
  return { decisions: left, dropped: gone };
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * The takeoff after an edit, with what the person decided in it added to its review log. The
 * same object when the edit decided nothing, which is nearly every edit.
 */
export function recordReviewDecisions(
  before: Project,
  after: Project,
  options: ReviewRecordOptions = {},
): Project {
  if (options.byAgent) return after;
  if (
    before.measurements === after.measurements &&
    before.zones === after.zones &&
    before.aiProposals === after.aiProposals
  ) {
    return after;
  }
  const log = after.aiReviewLog;
  const { found, touched: newlyTouched } = decisionsBetween(before, after, options);

  // only suggestions still waiting are remembered as changed
  const wasTouched = log?.touched ?? [];
  let touched = wasTouched;
  if (wasTouched.length > 0 || newlyTouched.length > 0) {
    const waiting = new Set<string>();
    for (const m of after.measurements) if (m.ai === "suggested") waiting.add(m.id);
    for (const z of after.zones) if (z.ai === "suggested") waiting.add(z.id);
    const next = [...new Set([...wasTouched, ...newlyTouched])]
      .filter((id) => waiting.has(id))
      .slice(-MAX_TOUCHED);
    if (!sameIds(next, wasTouched)) touched = next;
  }
  if (found.length === 0 && touched === wasTouched) return after;

  const { decisions, dropped } = capped(withDecisions(log, found), log?.dropped ?? 0);
  return {
    ...after,
    aiReviewLog: {
      decisions,
      ...(touched.length > 0 ? { touched } : {}),
      ...(dropped > 0 ? { dropped } : {}),
    },
  };
}

export interface UnlearnedReview {
  /** Decisions no lessons run has covered yet. */
  decisions: number;
  /** Those among them where the person changed or discarded what the agent drew. */
  corrections: number;
}

const unlearnedOf = (d: AiReviewDecision): number => Math.max(0, d.count - (d.learned ?? 0));

export function unlearnedReview(log: AiReviewLog | undefined): UnlearnedReview {
  let decisions = 0;
  let corrections = 0;
  for (const d of log?.decisions ?? []) {
    const n = unlearnedOf(d);
    decisions += n;
    if (d.kind !== "accepted") corrections += n;
  }
  return { decisions, corrections };
}

/** The same decisions with `learned` taken from `pick`; the same array when nothing changes. */
function withLearned(
  decisions: readonly AiReviewDecision[],
  pick: (d: AiReviewDecision) => number,
): readonly AiReviewDecision[] {
  let changed = false;
  const next = decisions.map((d) => {
    const learned = Math.min(d.count, Math.max(d.learned ?? 0, pick(d)));
    if (learned === (d.learned ?? 0)) return d;
    changed = true;
    return { ...d, learned };
  });
  return changed ? next : decisions;
}

const replaceDecisions = (project: Project, decisions: readonly AiReviewDecision[]): Project =>
  project.aiReviewLog && decisions !== project.aiReviewLog.decisions
    ? { ...project, aiReviewLog: { ...project.aiReviewLog, decisions: [...decisions] } }
    : project;

/**
 * The takeoff with the decisions `covered` held marked as learned: `covered` is the log as the
 * lessons run read it, so what the person decided while it ran still counts as new. The same
 * object when there was nothing to mark.
 */
export function markReviewLearned(project: Project, covered: AiReviewLog | undefined): Project {
  const log = project.aiReviewLog;
  if (!log || !covered) return project;
  const seen = new Map(covered.decisions.map((d) => [decisionKey(d), d.count]));
  return replaceDecisions(
    project,
    withLearned(log.decisions, (d) => seen.get(decisionKey(d)) ?? 0),
  );
}

/**
 * For undo and redo: `target` is the state being gone back (or forward) to, with the decisions
 * it had, and `current` is the one being left. What the agent already learned from stays
 * learned, or undoing one decision after a lessons run would offer the whole review again.
 */
export function keepReviewLearned(target: Project, current: Project): Project {
  const log = target.aiReviewLog;
  const now = current.aiReviewLog;
  if (!log || !now) return target;
  const learned = new Map(now.decisions.map((d) => [decisionKey(d), d.learned ?? 0]));
  return replaceDecisions(
    target,
    withLearned(log.decisions, (d) => learned.get(decisionKey(d)) ?? 0),
  );
}

// ---------------------------------------------------------------------------
// The digest the model reads
// ---------------------------------------------------------------------------

/** Lines per kind of decision: the most frequent ones; the rest is summed in one line. */
const DIGEST_LINES = 12;
/** Places named on a line. */
const DIGEST_PLACES = 3;

const KIND_HEADING: Record<AiReviewDecisionKind, string> = {
  discarded: "Discarded",
  edited: "Corrected before being kept",
  accepted: "Accepted as drawn",
};

const SUBJECT_WORD: Record<AiReviewSubject, string> = {
  item: "line",
  kit: "kit",
  duct: "duct network",
  vrf: "VRF system",
  location: "location outline",
  proposal: "proposal",
};

const CHANGE_WORDS: Record<AiReviewChange, (to?: string) => string> = {
  line: (to) => (to ? `line swapped for "${to}"` : "line swapped"),
  quantity: () => "quantity changed (repeat or vertical length)",
  geometry: () => "position or shape redrawn",
  location: (to) => (to ? `moved to location "${to}"` : "location changed"),
  discipline: (to) => (to ? `moved to discipline "${to}"` : "discipline changed"),
};

/**
 * The decisions the agent has not learned from, as the lessons run reads them: by kind of
 * decision, then by what they were about, each group with its count and where it happened, the
 * most frequent first. In English, short. Null when there is nothing new.
 */
export function reviewDigest(project: Project): string | null {
  const log = project.aiReviewLog;
  const pending = unlearnedReview(log);
  if (!log || pending.decisions === 0) return null;

  interface Group {
    kind: AiReviewDecisionKind;
    subject: AiReviewSubject;
    name: string;
    discipline?: string;
    change?: AiReviewChange;
    to?: string;
    count: number;
    locations: Set<string>;
    pages: Set<string>;
  }
  const groups = new Map<string, Group>();
  for (const d of log.decisions) {
    const n = unlearnedOf(d);
    if (n === 0) continue;
    // the place is where a pattern shows, not what tells one decision from another
    const key = decisionKey({ ...d, location: undefined, drawing: undefined, page: undefined });
    let group = groups.get(key);
    if (!group) {
      group = {
        kind: d.kind,
        subject: d.subject,
        name: d.name,
        discipline: d.discipline,
        change: d.change,
        to: d.to,
        count: 0,
        locations: new Set(),
        pages: new Set(),
      };
      groups.set(key, group);
    }
    group.count += n;
    if (d.location) group.locations.add(d.location);
    if (d.drawing && d.page) group.pages.add(`${d.drawing} p.${d.page}`);
  }

  const line = (g: Group): string => {
    const what = `${SUBJECT_WORD[g.subject]} "${g.name}"${g.discipline ? ` [${g.discipline}]` : ""}`;
    const change = g.change ? `: ${CHANGE_WORDS[g.change](g.to)}` : "";
    const where = [
      g.locations.size > 0 ? `in ${some([...g.locations], DIGEST_PLACES)}` : "",
      g.pages.size > 0 ? `on ${some([...g.pages], DIGEST_PLACES)}` : "",
    ]
      .filter(Boolean)
      .join(", ");
    return `- ${g.count}× ${what}${change}${where ? ` (${where})` : ""}`;
  };

  const sections: string[] = [];
  const totals: string[] = [];
  for (const kind of ["discarded", "edited", "accepted"] as const) {
    const ofKind = [...groups.values()]
      .filter((g) => g.kind === kind)
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    if (ofKind.length === 0) continue;
    const total = ofKind.reduce((sum, g) => sum + g.count, 0);
    totals.push(`${total} ${KIND_HEADING[kind].toLowerCase()}`);
    const shown = ofKind.slice(0, DIGEST_LINES);
    const rest = ofKind.slice(DIGEST_LINES);
    sections.push(
      [
        `${KIND_HEADING[kind]} (${total})`,
        ...shown.map(line),
        ...(rest.length > 0
          ? [
              `- ${rest.reduce((sum, g) => sum + g.count, 0)}× in ${rest.length} smaller groups not listed`,
            ]
          : []),
      ].join("\n"),
    );
  }

  const head = [
    `Review of the AI suggestions on the takeoff "${project.name}"${project.client ? ` (client: ${project.client})` : ""}.`,
    `Decisions of the estimator not learned from yet: ${pending.decisions} (${totals.join(", ")}).`,
    ...(log.dropped ? [`${log.dropped} older decisions are no longer on record.`] : []),
  ].join("\n");
  return [head, ...sections].join("\n\n");
}
