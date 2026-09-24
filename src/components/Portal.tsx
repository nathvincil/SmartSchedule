import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/** Keep full-screen prompts and dialogs above app chrome and page stacking contexts. */
export default function Portal({ children }: { children: ReactNode }) {
  return typeof document === "undefined" ? <>{children}</> : createPortal(children, document.body);
}
