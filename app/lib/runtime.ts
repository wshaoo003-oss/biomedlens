import { AsyncLocalStorage } from "node:async_hooks";
import type { SqlDatabase } from "./search-store";

type RuntimeEnvironment = { DB?: SqlDatabase };
const key = Symbol.for("biomedlens.request-environment");
const registry = globalThis as typeof globalThis & { [key]?: AsyncLocalStorage<RuntimeEnvironment> };
const storage = registry[key] ??= new AsyncLocalStorage<RuntimeEnvironment>();

export function withSearchEnvironment<T>(env: RuntimeEnvironment, action: () => T): T {
  return storage.run(env, action);
}

export function searchEnvironment(): RuntimeEnvironment {
  return storage.getStore() ?? {};
}
