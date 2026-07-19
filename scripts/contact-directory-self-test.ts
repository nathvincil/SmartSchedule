import assert from "node:assert/strict";
import {
  CONTACT_DIRECTORY_INITIAL_LIMIT,
  CONTACT_DIRECTORY_PAGE_SIZE,
  contactMatchesSearch,
  nextContactLimit,
} from "../src/lib/contactDirectory";
import type { DeviceContact } from "../src/lib/contactMatch";

const contact = (overrides: Partial<DeviceContact> = {}): DeviceContact => ({
  id: "contact-1",
  displayName: "Élodie Martin",
  emails: ["elodie@example.com"],
  phones: ["+1 (438) 555-0123"],
  ...overrides,
});

assert.equal(contactMatchesSearch(contact(), ""), true);
assert.equal(contactMatchesSearch(contact(), "elodie"), true, "search should ignore accents");
assert.equal(contactMatchesSearch(contact(), "5550123"), true, "search should ignore phone formatting");
assert.equal(contactMatchesSearch(contact(), "EXAMPLE.COM"), true, "email search should be case-insensitive");
assert.equal(contactMatchesSearch(contact(), "not present"), false);
assert.equal(contactMatchesSearch(contact(), "nathvincil", ["Nathanael", "@nathvincil"]), true, "Fasti profile fields should be searchable");
assert.equal(contactMatchesSearch(contact({ displayName: "💙Sarah🖤" }), "sarah"), true, "decorated contact names should remain searchable");

assert.equal(nextContactLimit(CONTACT_DIRECTORY_INITIAL_LIMIT, 1000), CONTACT_DIRECTORY_INITIAL_LIMIT + CONTACT_DIRECTORY_PAGE_SIZE);
assert.equal(nextContactLimit(996, 1000), 1000, "pagination must stop at the result count");
assert.equal(nextContactLimit(6, 6), 6, "small lists must remain stable");

const largeDirectory = Array.from({ length: 1000 }, (_, index) => contact({
  id: `contact-${index}`,
  displayName: `Student ${index}`,
  emails: [`student${index}@example.com`],
  phones: [`+1 438 555 ${String(index).padStart(4, "0")}`],
}));
assert.equal(largeDirectory.filter((entry) => contactMatchesSearch(entry, "Student 777")).length, 1);
assert.equal(largeDirectory.filter((entry) => contactMatchesSearch(entry, "student")).length, 1000);

console.log("Contact directory self-test passed (search, pagination, 1,000-contact directory).");
