import { createContext, useContext } from "react";
import type { TurnDirection } from "./registry";

export type { TurnDirection };

/** 页内换到相邻的一条（下一栏、下一篇）时，先留住当前页的样子，再执行 update。 */
export type BookTurn = (direction: TurnDirection, update: () => void) => void;

export const BookTurnContext = createContext<BookTurn | null>(null);

/** 不在书里（单独的窗口）时为 null，调用方直接执行更新即可。 */
export function useBookTurn(): BookTurn | null {
  return useContext(BookTurnContext);
}
