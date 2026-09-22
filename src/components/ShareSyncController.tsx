import { useEffect } from "react";
import { collection, onSnapshot, query, where, type Unsubscribe } from "firebase/firestore";
import { watchCloudUser } from "../lib/cloudSync";
import { authenticatedFirestoreSubscription, db } from "../lib/firebase";
import { setShareOfferChangeListener, startShareListeners } from "../lib/shareSync";
import { invalidatePeopleHubCache, refreshPeopleHubDataInBackground } from "../lib/peopleHub";
import { useStore } from "../lib/store";
import { startProposalListeners } from "../lib/proposals";

/** Watches social_connections for the current user (as either side of the pair), so a
 *  connection request accept/decline/block from the other party lands instantly instead
 *  of waiting for the next manual People-tab refresh. */
function startSocialConnectionListeners(uid: string): Unsubscribe {
  const firestore = db;
  if (!firestore || !uid) return () => {};
  refreshPeopleHubDataInBackground();
  return authenticatedFirestoreSubscription(uid, () => {
    const asA = query(collection(firestore, "social_connections"), where("a", "==", uid));
    const asB = query(collection(firestore, "social_connections"), where("b", "==", uid));
    const unsubA = onSnapshot(asA, () => refreshPeopleHubDataInBackground(), (err) => {
      console.warn("[shareSync] social_connections(a) listener error", err);
    });
    const unsubB = onSnapshot(asB, () => refreshPeopleHubDataInBackground(), (err) => {
      console.warn("[shareSync] social_connections(b) listener error", err);
    });
    return () => {
      unsubA();
      unsubB();
    };
  });
}

/** Starts Firestore listeners for shared events + connections when the user is signed in. */
export default function ShareSyncController({ sharingEnabled }: { sharingEnabled: boolean }) {
  useEffect(() => {
    if (!sharingEnabled) return;
    setShareOfferChangeListener(refreshPeopleHubDataInBackground);
    let stopListeners: (() => void) | null = null;
    let stopSocial: (() => void) | null = null;
    let stopProposals: (() => void) | null = null;
    const unsub = watchCloudUser((user) => {
      stopListeners?.();
      stopListeners = null;
      stopSocial?.();
      stopSocial = null;
      stopProposals?.();
      stopProposals = null;
      invalidatePeopleHubCache();
      useStore.setState({ peopleHubData: null });
      // This is a temporary listener reset. The authoritative inbox snapshot in
      // SharingNotifyController will reconcile the watermark once it arrives.
      useStore.getState().setPeopleActivityCount(0);
      if (user?.uid) {
        stopListeners = startShareListeners(user.uid);
        stopSocial = startSocialConnectionListeners(user.uid);
        stopProposals = startProposalListeners(user.uid);
      }
    });
    return () => {
      unsub();
      stopListeners?.();
      stopSocial?.();
      stopProposals?.();
      setShareOfferChangeListener(null);
    };
  }, [sharingEnabled]);
  return null;
}
