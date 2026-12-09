import { tr } from "../i18n";

/** 封皮颜色按本子在书架上的次序轮换。 */
export const LEATHERS = ["var(--book-leather)", "var(--book-cover-2)", "var(--book-cover-3)", "var(--book-cover-4)", "var(--book-cover-5)", "var(--book-cover-6)"];
const NUMERALS = ["一", "二", "三", "四", "五", "六", "七", "八", "九", "十"];

export function leatherFor(index: number): string {
  return LEATHERS[Math.max(0, index) % LEATHERS.length] ?? LEATHERS[0]!;
}

/** 第几册：十以内用汉字，再多就用数字。 */
export function volumeLabel(index: number): string {
  return index < NUMERALS.length ? tr("第${n}册", { n: NUMERALS[index] ?? index + 1 }) : tr("第 ${n} 册", { n: index + 1 });
}
