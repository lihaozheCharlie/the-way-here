import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";
import { useAppearance } from "../../shared/appearance";
import { PagePreviewContextProvider } from "../../shared/page-preview";
import { ReadOnlyPageDialog } from "./ReadOnlyPageDialog";
import { BookPageReader } from "./BookPageReader";

export function PagePreviewProvider({ revision, children }: { revision: number; children: ReactNode }) {
  const [appearance] = useAppearance();
  const location = useLocation();
  const [session, setSession] = useState<{ id: string; serial: number } | null>(null);
  const serial = useRef(0);

  const open = useCallback((pageId: string) => {
    if (!pageId) return;
    window.dispatchEvent(new Event("suspend-floating-windows"));
    serial.current += 1;
    setSession({ id: pageId, serial: serial.current });
  }, []);
  const close = useCallback(() => setSession(null), []);

  useEffect(() => { setSession(null); }, [location.pathname]);

  return <PagePreviewContextProvider value={open}>
    {children}
    {session ? (appearance === "book"
      ? <BookOverlayTarget><BookPageReader key={session.serial} pageId={session.id} revision={revision} onClose={close} /></BookOverlayTarget>
      : <ReadOnlyPageDialog key={session.serial} pageId={session.id} revision={revision} onClose={close} />) : null}
  </PagePreviewContextProvider>;
}

function BookOverlayTarget({ children }: { children: ReactNode }) {
  const location = useLocation();
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const main = document.getElementById("main-content");
    const body = main?.querySelector<HTMLElement>(".wr") ?? main ?? document.querySelector<HTMLElement>(".book-stage");
    setTarget(body);
  }, [location.key, location.pathname, location.search]);
  const host = target ?? document.querySelector<HTMLElement>(".book-stage");
  return host ? createPortal(children, host) : children;
}
