import { currentLocale, tr } from "../i18n";

export const LEATHERS = ["var(--book-leather)", "var(--book-cover-2)", "var(--book-cover-3)", "var(--book-cover-4)", "var(--book-cover-5)", "var(--book-cover-6)"];
const NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export function leatherFor(index: number): string {
  return LEATHERS[Math.max(0, index) % LEATHERS.length] ?? LEATHERS[0]!;
}

export function volumeLabel(index: number): string {
  // 英文没有「一二三」，直接写数字。
  const numeral = currentLocale() === "en" || index >= NUMERALS.length ? index + 1 : NUMERALS[index] ?? index + 1;
  return index < NUMERALS.length ? tr("第${n}册", { n: numeral }) : tr("第 ${n} 册", { n: numeral });
}
