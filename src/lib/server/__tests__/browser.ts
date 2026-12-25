/**
 * One browser's cookies, for tests that call route handlers (not a test itself). Import it before
 * the routes: from then on `cookies()` of next/headers reads and writes `jar`.
 */
type Options = { path?: string; maxAge?: number };
type Named = { name: string } & Options;

export const jar = {
  held: new Map<string, string>(),
  /** the options each cookie was last set or deleted with */
  options: new Map<string, Options>(),
  get: (name: string) => (jar.held.has(name) ? { name, value: jar.held.get(name)! } : undefined),
  set(name: string, value: string, options: Options = {}) {
    if (options.maxAge === 0) jar.held.delete(name);
    else jar.held.set(name, value);
    jar.options.set(name, options);
  },
  delete({ name, ...options }: Named) {
    jar.held.delete(name);
    jar.options.set(name, options);
  },
  clear() {
    jar.held.clear();
    jar.options.clear();
  },
};
Object.assign(globalThis, { __testJar: jar });

const headers = `data:text/javascript,${encodeURIComponent("export const cookies = async () => globalThis.__testJar;")}`;
type Resolve = (specifier: string, context: unknown, next: (specifier: string, context: unknown) => unknown) => unknown;
// the installed types are those of Node 20, which had no registerHooks
const { registerHooks } = (await import("node:module")) as unknown as { registerHooks(hooks: { resolve: Resolve }): void };
registerHooks({ resolve: (specifier, context, next) => (specifier === "next/headers" ? { url: headers, shortCircuit: true } : next(specifier, context)) });

const HOME = "https://simpcult.com";
/** a request the way a page of the site sends it */
export const send = (path: string, body?: unknown, ip = "192.0.2.1") =>
  new Request(`${HOME}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { origin: HOME, host: "simpcult.com", "content-type": "application/json", "sec-fetch-site": "same-origin", "x-real-ip": ip, "x-forwarded-for": ip },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
