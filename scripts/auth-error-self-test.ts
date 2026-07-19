import assert from "node:assert/strict";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
};
(globalThis as any).window = globalThis;

const { authErrorMessage } = await import("../src/lib/cloudSync");
const configurationMessage = "Google sign-in is not available in this version yet. Update Fasti from Google Play, then try again.";
const servicesMessage = "Google services are not available on this device. Enable or update Google Play services, then try again.";

assert.equal(authErrorMessage(new Error("10: Developer error")), configurationMessage);
assert.equal(authErrorMessage(new Error("ApiException: 10")), configurationMessage);
assert.equal(authErrorMessage({ code: "10" }), configurationMessage);
assert.equal(authErrorMessage(new Error("17:")), servicesMessage);
assert.equal(authErrorMessage({ code: 18 }), servicesMessage);
assert.equal(authErrorMessage(new Error("7: Network error")), "Network connection failed during sign-in. Check your connection and try again.");
assert.equal(authErrorMessage(new Error("12501:")), "Sign-in was closed before it finished.");
assert.equal(
  authErrorMessage(
    new Error("The operation couldn’t be completed. (com.apple.AuthenticationServices.AuthorizationError error 1000.)"),
    "apple",
  ),
  "Apple sign-in is unavailable on this device right now. Check that you are signed in to iCloud with two-factor authentication, then try again.",
);
assert.equal(
  authErrorMessage(new Error("com.apple.AuthenticationServices.AuthorizationError error 1001"), "apple"),
  "Sign-in was closed before it finished.",
);
assert.equal(authErrorMessage(new Error("999: Future Google status"), "google"), "Google sign-in didn't complete. Please try again.");
assert.equal(authErrorMessage(new Error("999: Future Apple status"), "apple"), "Apple sign-in didn't complete. Please try again.");
assert.equal(authErrorMessage(new Error("999: Future native status")), "Sign-in didn't complete. Please try again.");
assert.equal(
  authErrorMessage(new Error("Attempt to invoke virtual method on a null object reference")),
  servicesMessage,
);
assert.equal(authErrorMessage({ code: "auth/network-request-failed" }), "Network connection failed during sign-in. Check your connection and try again.");
assert.equal(authErrorMessage(new Error("Something else")), "Something else");

console.log("auth-error-self-test: PASS");
