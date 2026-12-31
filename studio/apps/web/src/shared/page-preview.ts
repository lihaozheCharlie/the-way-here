import { createContext, useContext, type MouseEvent as ReactMouseEvent } from "react";

type OpenPagePreview = (pageId: string) => void;

const PagePreviewContext = createContext<OpenPagePreview | null>(null);

export const PagePreviewContextProvider = PagePreviewContext.Provider;

export function usePagePreviewContext(): OpenPagePreview | null {
  return useContext(PagePreviewContext);
}

export function isPlainPrimaryClick(event: Pick<ReactMouseEvent, "defaultPrevented" | "button" | "metaKey" | "ctrlKey" | "shiftKey" | "altKey">): boolean {
  return !event.defaultPrevented && event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}
