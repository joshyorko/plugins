// In-memory T3 scheduler for local replays. It cannot issue native receipts.
async function drive(iterator: Generator): Promise<any> {
  let next = iterator.next();
  while (!next.done) next = iterator.next(await next.value);
  return next.value;
}

let sequence = 0;

export async function replayV3(reply: (name: string, args: any) => unknown, usage?: { tokens: number; costUsd: number }) {
  const store = new Map<string, any>();
  const journal = new Map<string, any>();
  const calls: string[] = [];
  const metadata = new Map<string, any>();
  const registrations = new Map<string, any>();
  const effects = {
    fn: (f: Function) => f, gen: (f: Function) => f(),
    tryPromise: ({ try: op }: any) => (function* () { return yield op(); })(),
    all: (items: Generator[]) => (function* () { return yield Promise.all(items.map(drive)); })(),
    fail: (error: Error) => { throw error; },
  };
  function* step(name: string, _: unknown, body: Generator) {
    if (journal.has(name)) return journal.get(name);
    calls.push(name);
    const result = yield drive(body);
    journal.set(name, result);
    return result;
  }
  step.try = function* (name: string, _: unknown, body: Generator) {
    if (journal.has(name)) return journal.get(name);
    calls.push(name);
    const result = yield drive(body).then(value => ({ outcome: "done", value }), error => ({ outcome: "failed", reason: error.message }));
    journal.set(name, result);
    return result;
  };
  const agent = { *try(name: string, args: any) {
    if (journal.has(name)) return journal.get(name);
    calls.push(name);
    metadata.set(name, args);
    const value = yield reply(name, args);
    const result = value === null ? { outcome: "failed", reason: "timeout" }
      : { outcome: "done", value, usage };
    journal.set(name, result);
    return result;
  } };
  const schema: any = new Proxy(() => schema, { get: () => schema });
  const runtime = {
    step, agent, title: function* () {},
    workflow(name: string, options: any, body: any) { registrations.set(name + "/" + options.version, body); },
    store: { transaction: (body: Generator) => body, entry(key: string) {
      const get = () => store.has(key) ? { value: store.get(key) } : undefined;
      return {
        get: (function* () { return get(); })(),
        *set(value: any) { store.set(key, value); },
        *update(f: Function) { store.set(key, f(get())); return get(); },
      };
    } },
  };
  Object.assign(globalThis, {
    T3: runtime, Schema: schema, Effect: effects,
    Option: { isSome: Boolean, getOrElse: (o: any, f: Function) => o ? o.value : f() },
  });
  await import("../workflows/luna-factory-v2.ts?fixture=" + ++sequence);
  if (!registrations.has("luna-factory/2")) throw Error("V2 registration missing.");
  const run = (input: unknown, strategy: unknown, runId: string) => drive(registrations.get("luna-factory-v3/3")({ input, strategy }, { id: runId }));
  return { run, store, journal, calls, metadata };
}
