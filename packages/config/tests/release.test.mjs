import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { test } from "node:test";

import { deploymentState, nextTag } from "../../../.github/scripts/release.mjs";
import { ROOT } from "./repo.mjs";

const ignoreBuild = (env, ref) =>
  spawnSync("bash", [path.join(ROOT, "scripts/vercel-ignore-build.sh"), "web"], {
    env: { ...process.env, VERCEL_ENV: env, VERCEL_GIT_COMMIT_REF: ref, VERCEL_GIT_PREVIOUS_SHA: "" },
  }).status;

test("a tag usa a data de Brasília e numera a segunda release do dia", () => {
  const lateEvening = new Date("2026-12-25T01:00:00Z");
  assert.equal(nextTag([], lateEvening), "app-v2026.12.24");
  assert.equal(
    nextTag(["app-v2026.12.24", "app-v2026.12.24.2"], lateEvening),
    "app-v2026.12.24.3"
  );
});

test("vale o último status; deployment pulado conta como publicado", () => {
  assert.equal(deploymentState([{ state: "success" }, { state: "failure" }]), "live");
  assert.equal(deploymentState([{ state: "inactive" }]), "live");
  assert.equal(deploymentState([{ state: "error" }]), "failed");
  assert.equal(deploymentState([]), "pending");
});

test("master e production não geram preview; release e staging sempre buildam", () => {
  assert.equal(ignoreBuild("preview", "master"), 0);
  assert.equal(ignoreBuild("preview", "production"), 0);
  assert.equal(ignoreBuild("production", "production"), 1);
  assert.equal(ignoreBuild("preview", "staging"), 1);
});
