import { AsyncLocalStorage } from "node:async_hooks";
import { localEnvironment } from "./runtime-local.mjs";
const shared = (globalThis[Symbol.for("blueking.env")] ??=
  new AsyncLocalStorage());
export const runWithEnvironment = (env, fn) => shared.run(env, fn);
export function resolveEnvironment(request) {
  const bound = shared.getStore();
  return { env: bound || localEnvironment(), request };
}
