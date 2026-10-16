import { createJSONStorage, type PersistStorage, type StateStorage, type StorageValue } from "zustand/middleware";

/** Skip identical immutable projections before JSON serialization. Durable changes
 * are still written immediately; failed writes and hydration invalidate the cache. */
export function referenceDeduplicatedStorage<S extends object>(getStorage: () => StateStorage = () => window.localStorage): PersistStorage<S> | undefined {
  let backing: StateStorage | undefined;
  const serialized = new Map<string, string>();
  const jsonStorage = createJSONStorage<S>(() => {
    const source = getStorage();
    backing = source;
    return {
      getItem: (name) => source.getItem(name),
      removeItem: (name) => source.removeItem(name),
      setItem(name, value) { serialized.set(name, value); return source.setItem(name, value); },
    };
  });
  if (!jsonStorage) return undefined;
  const confirmed = new Map<string, StorageValue<S>>();
  const generations = new Map<string, number>();
  const invalidate = (name: string) => {
    confirmed.delete(name);
    const generation = (generations.get(name) || 0) + 1;
    generations.set(name, generation);
    return generation;
  };
  return {
    getItem(name) { invalidate(name); return jsonStorage.getItem(name); },
    removeItem(name) { invalidate(name); serialized.delete(name); return jsonStorage.removeItem(name); },
    setItem(name, value) {
      const previous = confirmed.get(name);
      if (previous?.version === value.version && previous && Object.keys(previous.state).length === Object.keys(value.state).length
        && Object.keys(value.state).every((key) => Object.prototype.hasOwnProperty.call(previous.state, key)
          && Object.is(previous.state[key as keyof S], value.state[key as keyof S]))) {
        // Cloud apply/rollback also writes this key directly. Only skip while
        // storage still contains our confirmed JSON; preserve repair on the next update.
        try {
          const current = backing!.getItem(name);
          if (typeof current === "string" && current === serialized.get(name)) return;
          if (current instanceof Promise) void current.catch(() => {});
        } catch { /* A failed read must not prevent an immediate write attempt. */ }
      }
      const generation = invalidate(name);
      const remember = () => { if (generations.get(name) === generation) confirmed.set(name, value); };
      const result = jsonStorage.setItem(name, value);
      if (result instanceof Promise) return result.then(remember);
      remember();
    },
  };
}
