import test from "node:test";
import assert from "node:assert/strict";
import "./harness";

const { passValid, passwordMatches, passwordSet, passwordTries, sealPass } = await import("../adminpass");
const { decodeSession } = await import("../session");
const NOW = Date.UTC(2026, 11, 22, 10);

function withPassword(pw: string | undefined, fn: () => void) {
  const prev = process.env.ADMIN_PASSWORD;
  if (pw === undefined) delete process.env.ADMIN_PASSWORD;
  else process.env.ADMIN_PASSWORD = pw;
  try {
    fn();
  } finally {
    if (prev === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = prev;
  }
}

test("no password set: nothing matches and no pass opens", () => {
  let pass = "";
  withPassword("a test password", () => (pass = sealPass(NOW)));
  for (const pw of [undefined, "", "  "])
    withPassword(pw, () => {
      assert.equal(passwordSet(), false);
      for (const g of ["", "  ", undefined, null, "undefined"]) assert.equal(passwordMatches(g), false);
      assert.equal(passValid(pass, NOW), false);
      assert.throws(() => sealPass(NOW));
    });
});

test("only the exact password matches", () => {
  withPassword("a test password", () => {
    assert.equal(passwordMatches("a test password"), true);
    for (const g of ["a test passwor", "a test password1", "A test password", "", null, 5, ["a test password"], "x".repeat(300)]) assert.equal(passwordMatches(g), false);
  });
});

test("a pass lasts 12 hours, can't be edited, and dies with its password", () => {
  let pass = "";
  withPassword("a test password", () => {
    pass = sealPass(NOW);
    assert.equal(passValid(pass, NOW), true);
    assert.equal(passValid(pass, NOW + 12 * 3_600_000 - 1000), true);
    assert.equal(passValid(pass, NOW + 12 * 3_600_000), false, "expired");
    const [v, exp, mac] = pass.split(".");
    assert.equal(passValid(`${v}.${Number(exp) + 9999}.${mac}`, NOW), false, "made to last longer");
    assert.equal(passValid(`${v}.${exp}.${"A".repeat(43)}`, NOW), false);
    for (const t of [undefined, null, "", "v1.."]) assert.equal(passValid(t, NOW), false);
    assert.equal(decodeSession(pass), null, "never a wallet session");
  });
  withPassword("another password", () => assert.equal(passValid(pass, NOW), false, "password changed"));
});

test("a password of 16 characters or more leaves room for many tries, a shorter one works with few and is named in the log once", () => {
  const said: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => void said.push(m);
  try {
    withPassword("sixteen letters.", () => assert.equal(passwordTries(), 400));
    assert.equal(said.length, 0);
    withPassword("fifteen letters", () => {
      assert.equal(passwordTries(), 40);
      assert.equal(passwordTries(), 40);
      assert.equal(passwordMatches("fifteen letters"), true);
    });
    withPassword("   fifteen letters   ", () => assert.equal(passwordTries(), 40));
  } finally {
    console.warn = warn;
  }
  assert.equal(said.length, 1);
  assert.match(said[0], /ADMIN_PASSWORD is shorter than 16/);
  assert.doesNotMatch(said[0], /fifteen/);
});
