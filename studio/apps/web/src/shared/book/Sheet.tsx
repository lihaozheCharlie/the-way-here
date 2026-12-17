import type { ReactNode } from "react";

/**
 * 一页纸的抬头：一行小注（日期、依据、类别），下面是手写的标题。固定在正文上面，不跟着分栏走。
 * 标题长的折一行，最多两行。
 */
export function SheetHead({ meta, title }: { meta?: ReactNode; title: ReactNode }) {
  return <>
    {meta ? <div className="en-d">{meta}</div> : null}
    <h1 className="en-t">{title}</h1>
  </>;
}
