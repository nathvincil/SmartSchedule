import { useEffect } from "react";
import { watchCloudUser } from "../lib/cloudSync";
import { startShareListeners } from "../lib/shareSync";

/** Starts Firestore listeners for shared events when the user is signed in. */
export default function ShareSyncController({ sharingEnabled }: { sharingEnabled: boolean }) {
  useEffect(() => {
    if (!sharingEnabled) return;
    let stopListeners: (() => void) | null = null;
    const unsub = watchCloudUser((user) => {
      stopListeners?.();
      stopListeners = null;
      if (user?.uid) stopListeners = startShareListeners(user.uid);
    });
    return () => {
      unsub();
      stopListeners?.();
    };
  }, [sharingEnabled]);
  return null;
}
