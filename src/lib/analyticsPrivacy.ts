/** Calendar invite URLs are bearer credentials, not analytics dimensions.
 * Marketing attribution is collected separately from an explicit allowlist. */
export function analyticsSafeUrl(value: string): string {
  return value.split(/[?#]/, 1)[0].replace(/(\/(?:s|claim)\/)[^/]+/gi, "$1[redacted]");
}
