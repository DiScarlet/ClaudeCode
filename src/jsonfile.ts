import { rename } from "node:fs/promises";

const queues = new Map<string, Promise<unknown>>();

export function writeJson(path: string, data: unknown, pretty = false) {
  const run = async () => {
    const tmp = `${path}.${process.pid}.tmp`;
    await Bun.write(tmp, JSON.stringify(data, null, pretty ? 2 : undefined));
    await rename(tmp, path);
  };
  const next = (queues.get(path) ?? Promise.resolve()).then(run, run);
  queues.set(path, next);
  return next;
}
