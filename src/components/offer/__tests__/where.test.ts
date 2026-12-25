import test from "node:test";
import assert from "node:assert/strict";
import { hasStrip, stripClosed } from "../where";

test("the games, the tour, the ATM and the team's pages go without the bar, everything else has it", () => {
  for (const path of ["/games/slots", "/tour", "/atm", "/lab", "/portal/admin", "/dao/setup", "/shop/setup", "/treasury/setup", "/treasury/key", "/treasury/nfts"]) assert.ok(!hasStrip(path), path);
  for (const path of ["/", "/games", "/portal", "/dao", "/treasury", "/join", "/treasury/nftsale"]) assert.ok(hasStrip(path), path);
});

test("only the visitor's own no keeps the bar closed", () => {
  assert.ok(stripClosed("wagmi.store=x; simp_offer=closed"));
  for (const cookies of ["", "simp_offer=open", "not_simp_offer=closed"]) assert.ok(!stripClosed(cookies), cookies);
});
