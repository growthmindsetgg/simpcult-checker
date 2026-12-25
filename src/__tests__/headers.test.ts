import test from "node:test";
import assert from "node:assert/strict";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match.js";

/** The content rules of next.config.ts, matched the way Next matches them: of two for one address the later one counts. */
const env = process.env.NODE_ENV;
Object.assign(process.env, { NODE_ENV: "production" });
const { default: config } = await import("../../next.config");
Object.assign(process.env, { NODE_ENV: env });
const rules = await config.headers!();

function rule(path: string, name = "Content-Security-Policy") {
  let value = "";
  for (const r of rules)
    if (getPathMatch(r.source, { strict: true, removeUnnamedParams: true, sensitive: false })(path)) value = r.headers.find((h) => h.key === name)?.value ?? value;
  return value;
}
const scripts = (path: string) => /script-src ([^;]*)/.exec(rule(path))?.[1];

test("pages keep their rule; an inline script needs the number from src/proxy.ts", () => {
  for (const p of ["/", "/arena", "/treasury/setup", "/nft/1"]) assert.equal(scripts(p), "'self'", p);
  const page = rule("/");
  assert.match(page, /img-src 'self' data: blob: https:/);
  assert.match(page, /font-src 'self' data:/);
  assert.match(page, /frame-src [^;]*https:\/\/open\.spotify\.com https:\/\/www\.youtube-nocookie\.com/);
  assert.doesNotMatch(page, /127\.0\.0\.1|unsafe-eval/, "the chain on this computer is for development only");
});

test("files run no script, and the build's own files only the build's", () => {
  for (const p of ["/nope.txt", "/casino/hero-poster-wide.webp", "/a/b.svg", "/NOPE.TXT", "/icon.svg", "/apple-icon", "/_next/image"]) assert.equal(scripts(p), "'none'", p);
  assert.equal(scripts("/_next/static/chunks/worker.js"), "'self'");
  assert.match(rule("/_next/static/chunks/worker.js"), /connect-src 'self' https:\/\/\*\.monad\.xyz/);
});

test("answers of the API load nothing", () => {
  for (const p of ["/api/points/season", "/api/news", "/api/admin/backup"]) assert.match(rule(p), /^default-src 'none';.*frame-ancestors 'none'$/, p);
  for (const p of ["/api/face", "/api/tour/img"]) assert.match(rule(p), /^default-src 'none';.*; sandbox$/, p);
});

test("the other headers stay on every answer", () => {
  for (const p of ["/", "/api/news", "/nope.txt", "/_next/static/a.js"]) {
    assert.equal(rule(p, "X-Content-Type-Options"), "nosniff", p);
    assert.equal(rule(p, "X-Frame-Options"), "DENY", p);
  }
  assert.equal(rule("/nft/v1/1.json", "Access-Control-Allow-Origin"), "*");
});
