import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { takeToken } from "../src/lib/public-rate-limit";
import {
  RELAY_TICKET_TTL_MS,
  getSessionTokenSecret,
  parseCookieHeader,
  sessionCookieName,
  signRelayTicket,
  signSessionToken,
  validSessionIdsFromCookies,
  verifyRelayTicket,
  verifySessionToken,
} from "../src/lib/session-token";

const secret = Buffer.from("unit-test-secret-0123456789abcdefghijklmnop", "utf8");
const otherSecret = Buffer.from("another-secret-0123456789abcdefghijklmnop", "utf8");

describe("session tokens", () => {
  it("verifies only the session they were issued for", () => {
    const token = signSessionToken("11111111-aaaa", secret);
    assert.equal(verifySessionToken("11111111-aaaa", token, secret), true);
    assert.equal(verifySessionToken("22222222-bbbb", token, secret), false);
    assert.equal(verifySessionToken("11111111-aaaa", token, otherSecret), false);
    assert.equal(verifySessionToken("11111111-aaaa", "", secret), false);
    assert.equal(verifySessionToken("11111111-aaaa", undefined, secret), false);
  });

  it("rejects malformed session ids instead of building cookie names from them", () => {
    assert.throws(() => sessionCookieName("../etc"));
    assert.throws(() => sessionCookieName("a;b=c"));
    assert.equal(verifySessionToken("a;b", "x", secret), false);
  });

  it("extracts only validly signed sessions from a cookie jar", () => {
    const header = [
      `${sessionCookieName("good-1")}=${signSessionToken("good-1", secret)}`,
      `${sessionCookieName("forged")}=${signSessionToken("other", secret)}`,
      "sb-auth=whatever",
    ].join("; ");
    assert.deepEqual(validSessionIdsFromCookies(parseCookieHeader(header), secret), ["good-1"]);
  });
});

describe("relay tickets", () => {
  it("accepts a fresh ticket and returns its subject", () => {
    const now = 1_000_000;
    const ticket = signRelayTicket("s:session-1", now, secret);
    assert.deepEqual(verifyRelayTicket(ticket, now + 1000, secret), { subject: "s:session-1" });
  });

  it("rejects expired, tampered, foreign and non-string tickets", () => {
    const now = 1_000_000;
    const ticket = signRelayTicket("u:user-1", now, secret);
    assert.equal(verifyRelayTicket(ticket, now + RELAY_TICKET_TTL_MS + 1, secret), null);
    assert.equal(verifyRelayTicket(ticket, now, otherSecret), null);
    // Re-encoding the payload with a later expiry invalidates the signature.
    const [body, sig] = ticket.split(".");
    const payload = JSON.parse(Buffer.from(body!, "base64url").toString("utf8"));
    const forged = Buffer.from(JSON.stringify({ ...payload, exp: now + 10 ** 9 }), "utf8").toString("base64url");
    assert.equal(verifyRelayTicket(`${forged}.${sig}`, now, secret), null);
    assert.equal(verifyRelayTicket(undefined, now, secret), null);
    assert.equal(verifyRelayTicket({ ticket }, now, secret), null);
  });
});

describe("secret configuration", () => {
  it("requires a long explicit secret or a service-role key", () => {
    assert.throws(() => getSessionTokenSecret({ SESSION_TOKEN_SECRET: "short" } as unknown as NodeJS.ProcessEnv));
    assert.throws(() => getSessionTokenSecret({} as unknown as NodeJS.ProcessEnv));
    const derived = getSessionTokenSecret({ SUPABASE_SERVICE_ROLE_KEY: "service-key" } as unknown as NodeJS.ProcessEnv);
    assert.equal(derived.length, 32);
  });
});

describe("public rate limit", () => {
  it("allows up to the limit per window, then blocks until the window resets", () => {
    const key = `test:${Math.random()}`;
    const t0 = 5_000_000;
    for (let i = 0; i < 3; i++) assert.equal(takeToken(key, 3, 1000, t0), true);
    assert.equal(takeToken(key, 3, 1000, t0 + 10), false);
    assert.equal(takeToken(key, 3, 1000, t0 + 1001), true);
  });
});

describe("relay tickets with server-loaded context", () => {
  it("round-trips the signed interview context", () => {
    const ctx = { title: "DBMS viva", questions: [{ text: "What is 3NF?", order: 0 }] };
    const ticket = signRelayTicket("s:session-1", 1000, secret, ctx);
    assert.deepEqual(verifyRelayTicket(ticket, 2000, secret), { subject: "s:session-1", context: ctx });
  });
});
