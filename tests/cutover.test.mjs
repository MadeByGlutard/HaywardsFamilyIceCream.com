import assert from "node:assert/strict";
import test from "node:test";
import { resetIsCurrent, sessionIsCurrent } from "../src/auth/password/current.ts";

test("a password change ends sessions that began under the old password", () => {
  assert.equal(sessionIsCurrent({ id: "u", since: "A" }, "A"), true);
  assert.equal(sessionIsCurrent({ id: "u", since: "A" }, "B"), false);

  assert.equal(
    sessionIsCurrent({ id: "u" }, "A"),
    false,
    "sessions from before this check sign in again",
  );

  assert.equal(
    sessionIsCurrent({ id: "u", since: "A" }, undefined),
    true,
    "no password on record: nothing to compare",
  );

  assert.equal(sessionIsCurrent(undefined, "A"), true);
});

test("only the newest reset link works, once, before the password changes", () => {
  const now = 1_000_000;
  const link = { userId: "u", expiresAt: now + 10, issuedAt: 5, credentialAt: "A" };
  assert.equal(resetIsCurrent(link, "A", 5, now), true);
  assert.equal(resetIsCurrent(link, "A", 6, now), false, "a newer link replaced it");
  assert.equal(resetIsCurrent(link, "B", 5, now), false, "the password changed since");
  assert.equal(resetIsCurrent({ ...link, expiresAt: now - 1 }, "A", 5, now), false, "expired");

  assert.equal(
    resetIsCurrent({ userId: "u", expiresAt: now + 10 }, "A", undefined, now),
    false,
    "links from before this check",
  );

  assert.equal(
    resetIsCurrent({ ...link, credentialAt: null }, undefined, 5, now),
    true,
    "no password yet",
  );
});
