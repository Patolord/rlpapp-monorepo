import { convexTest } from "convex-test";
import schema from "../../src/component/schema";

export const modules = import.meta.glob(["../../src/component/**/*.ts", "!../../src/component/**/*.d.ts"]);

/** O componente como app raiz do convex-test (as funções dele, sem o app). */
export function setupComponent() {
  return convexTest(schema, modules);
}

export const RH = { userId: "rh-1", name: "Rita RH" };
export const WORKER = { userId: "worker-1", name: "Wagner Silva" };
export const WORKER_CPF = "52998224725";

export type ComponentTest = ReturnType<typeof setupComponent>;
