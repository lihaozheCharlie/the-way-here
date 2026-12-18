import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { bookEnMessages } from "./book-en-messages";
import { enMessages } from "./en-messages";

// 英文有两份表，按外观各用一份（见 locale.tsx 的 englishCatalog）。一句话只会出现在一种外观里时，
// 另一份表里没有不要紧；两份都没有才是缺译。
const english: Record<string, string> = { ...enMessages, ...bookEnMessages };

// 英文表以中文字符串为键。源码里写给 t()/tr()/translate() 的中文字面量如果不在表里，英文界面就原样显示中文，
// 而运行期只在开发包里打一行警告，没人盯着。这里把「写了的都要有」变成测试。
const source = fileURLToPath(new URL("../..", import.meta.url));
const CJK = /[\u3400-\u9fff]/;
const call = /(?<![\w$.])(?:t|tr|translate)\(\s*(?:(?:"zh"|"en"|locale)\s*,\s*)?(["'`])((?:\\.|(?!\1)[\s\S])*?)\1/g;

function sources(directory: string): string[] {
  return readdirSync(directory).flatMap(name => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) return name === "i18n" ? [] : sources(file);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.|\/test\//.test(file) ? [file] : [];
  });
}

const fragments = (text: string) => text.split(/\$\{[^}]*\}/);

function checked() {
  const missing: string[] = [];
  const dynamic: string[] = [];
  let literals = 0;
  for (const file of sources(source)) {
    // 注释里举例写的调用不算。
    const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
    for (const found of text.matchAll(call)) {
      const raw = found[2]!;
      if (!CJK.test(raw)) continue;
      const where = `${path.relative(source, file)}:${text.slice(0, found.index).split("\n").length}`;
      if (found[1] === "`" && raw.includes("${")) { dynamic.push(`${where}  ${raw}`); continue; }
      literals++;
      const key = found[1] === "'" ? raw.replace(/\\'/g, "'") : found[1] === "`" ? raw : JSON.parse(`"${raw}"`);
      if (!Object.prototype.hasOwnProperty.call(english, key)) missing.push(`${where}  ${key}`);
    }
  }
  return { literals, missing, dynamic };
}

describe("English catalog coverage", () => {
  it("has English for every Chinese string literal the interface passes to t(), tr() or translate()", () => {
    const { literals, missing } = checked();
    // 数量兜底：调用写法变了（比如换了别的封装），这个检查不能悄悄变成什么都查不到。
    expect(literals).toBeGreaterThan(2000);
    expect(missing, "these strings have no English").toEqual([]);
  });

  it("can translate the fixed parts of every template-literal call", () => {
    const templates = Object.keys(english).filter(key => key.includes("${")).map(fragments);
    const { dynamic } = checked();
    const uncovered = dynamic.filter(line => {
      const parts = fragments(line.slice(line.indexOf("  ") + 2));
      const fixed = parts.filter(part => CJK.test(part));
      // 每一段固定的中文要么自己是一个键，要么和表里某条模板的固定部分一致（拼出来的整句靠它匹配）。
      const alone = fixed.every(part => Object.prototype.hasOwnProperty.call(english, part));
      const shaped = templates.some(shape => shape.length === parts.length && shape.every((part, index) => part === parts[index]));
      return !alone && !shaped;
    });
    expect(uncovered, "template calls whose fixed Chinese has no English").toEqual([]);
  });
});
