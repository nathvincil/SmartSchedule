/**
 * Lets a chat acknowledge an unread item without waiting for the next polling
 * interval or a Firestore delivery before the People badge is recalculated.
 */
export const PEOPLE_ACTIVITY_REFRESH_EVENT = "fasti:people-activity-refresh";

export function requestPeopleActivityRefresh(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(PEOPLE_ACTIVITY_REFRESH_EVENT));
}
