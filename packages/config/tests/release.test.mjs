import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";

import { deploymentState, nextTag, productionState } from "../../../.github/scripts/release.mjs";
import { ROOT } from "./repo.mjs";

const ignoreBuild = (env, ref, cwd = ROOT) =>
  spawnSync("bash", [path.join(ROOT, "scripts/vercel-ignore-build.sh"), "web"], {
    cwd,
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

test("produção só vale com deploy feito; pulado é falha", () => {
  assert.equal(productionState([{ state: "inactive" }, { state: "success" }]), "live");
  assert.equal(productionState([{ state: "inactive" }]), "failed");
  assert.equal(productionState([]), "pending");
});

test("em produção só o commit de release builda", (t) => {
  const repo = mkdtempSync(path.join(tmpdir(), "release-"));
  t.after(() => rmSync(repo, { recursive: true, force: true }));
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: repo });
  const commit = (file, text) => {
    writeFileSync(path.join(repo, file), text);
    git("add", file);
    git("commit", "-qm", file);
  };
  git("init", "-q");
  commit("release.json", "1");
  assert.equal(ignoreBuild("production", "master", repo), 0, "sem o commit anterior, não publica");
  commit("app.ts", "1");
  assert.equal(ignoreBuild("production", "master", repo), 0);
  commit("release.json", "2");
  mkdirSync(path.join(repo, "apps/web"), { recursive: true });
  assert.equal(ignoreBuild("production", "master", path.join(repo, "apps/web")), 1);
  commit("app.ts", "2");
  assert.equal(ignoreBuild("production", "master", repo), 0);
  assert.equal(ignoreBuild("preview", "staging", repo), 1);
});
