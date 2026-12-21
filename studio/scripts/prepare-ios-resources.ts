// Generate native localization. Every Chinese string literal in the sources is an interface
// string and needs an English entry in apps/ios/Resources/NativeTranslations.json. A missing
// one fails this step, so an English interface never falls back to Chinese unnoticed.
import { writeFile, readFile, mkdir, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const native = JSON.parse(await readFile(new URL("../apps/ios/Resources/NativeTranslations.json", import.meta.url), "utf8")) as Record<string, string>;
/** Literals that are data rather than interface text: folder names the Mac also uses, markers
 * inside file names, the name of the page that lists the letters, Markdown a button inserts, a
 * regular expression, and the words an error message is sorted by. Translating any of them would
 * change what is read from or written to disk. */
const dataLiterals = new Set([
  "随手记", "日记", "想法", "（恢复）.md", "的副本", "**文字**", "总览",
  "^原文 \\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01]) iPhone-[0-9a-f]{8}\\.md$",
  "网络", "联网", "连接", "下载", "解析", "格式", "编码", "授权", "权限",
]);

/** String literals of a Swift source: comments left out, escapes resolved. An interpolated
 * literal keeps its `\(` so callers can tell it cannot be a lookup key. */
function literals(source: string): string[] {
  const escapes: Record<string, string> = { n: "\n", t: "\t", '"': '"', "\\": "\\" };
  const found: string[] = [];
  for (let index = 0; index < source.length; index++) {
    if (source.startsWith("//", index)) { index = source.indexOf("\n", index); if (index < 0) break; continue; }
    if (source.startsWith("/*", index)) { index = source.indexOf("*/", index + 2); if (index < 0) break; continue; }
    if (source[index] !== '"') continue;
    let value = "";
    while (++index < source.length && source[index] !== '"') {
      if (source[index] !== "\\") { value += source[index]; continue; }
      const escaped = source[++index];
      value += escapes[escaped] ?? `\\${escaped}`;
    }
    found.push(value);
  }
  return found;
}

const keys = new Set<string>();
async function scan(directory: URL): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const target = new URL(entry.name + (entry.isDirectory() ? "/" : ""), directory);
    if (entry.isDirectory()) { await scan(target); continue; }
    if (!entry.name.endsWith(".swift") || entry.name === "UITestFixtures.swift") continue; // Anonymous fixture records are not product UI.
    for (const literal of literals(await readFile(target, "utf8"))) {
      if (literal && !literal.includes("\\(") && /[\u3400-\u9fff]/.test(literal) && !dataLiterals.has(literal)) keys.add(literal);
    }
  }
}
await scan(new URL("../apps/ios/App/", import.meta.url));
await scan(new URL("../apps/ios/Extensions/", import.meta.url));
await scan(new URL("../apps/ios/Sources/TWHCore/", import.meta.url));
const sorted = [...keys].sort();
for (const language of ["zh-Hans", "en"]) {
  const directory = new URL(`../apps/ios/Resources/${language}.lproj/`, import.meta.url);
  await mkdir(directory, { recursive: true });
  await writeFile(new URL("Localizable.strings", directory), sorted.map(key => `${JSON.stringify(key)} = ${JSON.stringify(language === "en" ? native[key] : key)};`).join("\n") + "\n");
}
const gaps = sorted.filter(key => !native[key]);
if (gaps.length) {
  console.error(`${gaps.length} interface strings have no English entry in apps/ios/Resources/NativeTranslations.json:`);
  for (const key of gaps) console.error(`  ${JSON.stringify(key)}`);
}
const stale = Object.keys(native).filter(key => !keys.has(key));
if (stale.length) console.log(`${stale.length} entries in NativeTranslations.json match no string in the sources: ${stale.map(key => JSON.stringify(key)).join(", ")}`);
console.log(`Prepared native localization: ${sorted.length} interface strings, ${gaps.length} without English.`);
if (gaps.length) process.exit(1);
const permissionStrings: Record<string, { zh: string; en: string }> = {
  NSMicrophoneUsageDescription: { zh: "仅在你主动说一段时录音，声音只用于本机识别，不会被保存。", en: "Record only when you choose to speak. Audio is used for on-device recognition and is not kept." },
  NSSpeechRecognitionUsageDescription: { zh: "在这台 iPhone 上把你说的话转成可编辑文字，不使用服务器识别。", en: "Turn your speech into editable text on this iPhone, without server-based recognition." },
  NSFaceIDUsageDescription: { zh: "在打开 App 时保护你的私人记录。", en: "Protect your private records when you open the app." },
};
for (const language of ["zh-Hans", "en"]) {
  const target = new URL(`../apps/ios/Resources/${language}.lproj/InfoPlist.strings`, import.meta.url);
  await writeFile(target, Object.entries(permissionStrings).map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(language === "en" ? value.en : value.zh)};`).join("\n") + "\n");
}
// App Intents invocation phrases use a dedicated table and named placeholders.
// Apple: developer.apple.com/videos/play/tech-talks/10168/
const shortcutPhrases: Record<string, string> = {
  "在 ${applicationName} 记一笔": "Record a note in ${applicationName}",
  "用 ${applicationName} 说一段": "Speak in ${applicationName}",
  "用 ${applicationName} 写一段": "Write in ${applicationName}",
};
for (const language of ["zh-Hans", "en"]) {
  await writeFile(new URL(`../apps/ios/Resources/${language}.lproj/AppShortcuts.strings`, import.meta.url), Object.entries(shortcutPhrases).map(([key, value]) => `${JSON.stringify(key)} = ${JSON.stringify(language === "en" ? value : key)};`).join("\n") + "\n");
}
const icons = new URL("../apps/ios/Resources/Assets.xcassets/AppIcon.appiconset/", import.meta.url);
await mkdir(icons, { recursive: true });
const sharp = createRequire(new URL("../apps/server/package.json", import.meta.url))("sharp");
const logo = await readFile(new URL("../apps/desktop/assets/app-icon.svg", import.meta.url));
await sharp(logo).resize(1024, 1024).flatten({ background: "#ffffff" }).png().toFile(fileURLToPath(new URL("AppIcon.png", icons)));
await writeFile(new URL("Contents.json", icons), JSON.stringify({ images: [{ filename: "AppIcon.png", idiom: "universal", platform: "ios", size: "1024x1024" }], info: { author: "The Way Here", version: 1 } }, null, 2));
await writeFile(new URL("../Contents.json", icons), JSON.stringify({ info: { author: "The Way Here", version: 1 } }));
