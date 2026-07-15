import assert from "node:assert/strict";
import { normalizeDeviceContacts } from "../src/lib/contactMatch";
import { buildContactInviteText, buildSmsInviteUrl } from "../src/lib/contactInvite";

const contacts = normalizeDeviceContacts([
  {
    contactId: "alex",
    name: { display: "Alex Rivera", given: "Alex", middle: null, family: "Rivera", prefix: null, suffix: null },
    emails: [{ address: " ALEX@EXAMPLE.COM ", type: "home" as const }],
    phones: [{ number: "+1 (416) 555-0100", type: "mobile" as const }],
  },
  {
    contactId: "duplicate-alex",
    name: { display: "Alex Duplicate", given: "Alex", middle: null, family: "Duplicate", prefix: null, suffix: null },
    emails: [{ address: "alex@example.com", type: "home" as const }],
    phones: [{ number: "+1 416 555 0100", type: "mobile" as const }],
  },
  {
    contactId: "name-from-parts",
    name: { display: null, given: "Sam", middle: "T", family: "Lee", prefix: null, suffix: null },
    phones: [{ number: "(647) 555-0200", type: "mobile" as const }],
  },
  {
    contactId: "fallback",
    emails: [{ address: "no-name@example.com", type: "work" as const }],
  },
  {
    contactId: "not-invitable",
    name: { display: "No Details", given: "No", middle: null, family: "Details", prefix: null, suffix: null },
    phones: [{ number: "123", type: "mobile" as const }],
  },
] as any);

assert.equal(contacts.length, 3, "keeps only unique contacts with an email or usable phone number");
assert.deepEqual(contacts[0], {
  id: "alex",
  displayName: "Alex Rivera",
  emails: ["alex@example.com"],
  phones: ["+1 (416) 555-0100"],
}, "normalizes name, email, and phone before any matching");
assert.equal(contacts[1].displayName, "no-name@example.com", "falls back to a useful contact label when no name exists");
assert.equal(contacts[2].displayName, "Sam T Lee", "builds a readable name from contact components");
assert.equal(contacts[2].phones[0], "(647) 555-0200", "keeps a readable local phone number for the device invite");

const text = buildContactInviteText("Nate");
assert.match(text, /^Nate invited you to Fasti/, "invite text identifies the inviter");
assert.equal(buildSmsInviteUrl("+1 (416) 555-0100", "Hello there", "ios"), "sms:+14165550100&body=Hello%20there", "iOS opens a pre-addressed Messages composer");
assert.equal(buildSmsInviteUrl("+1 (416) 555-0100", "Hello there", "android"), "sms:+14165550100?body=Hello%20there", "Android opens the default SMS composer");
assert.equal(buildSmsInviteUrl("not a phone", "Hello", "ios"), "", "invalid recipients never create a message URL");

console.log("contact invite self-test passed");
