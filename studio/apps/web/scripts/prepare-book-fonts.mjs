import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

// 「旅人手记」设计稿的三套字体：衬线正文、手写标题、打字机小注。
// fontsource 的样式表会同时列出 woff 回退，这里只保留 woff2，免得安装包多带一份字体。
const root = new URL('../', import.meta.url);
const families = ['@fontsource-variable/noto-serif-sc', '@fontsource/ma-shan-zheng', '@fontsource/special-elite'];
let css = '/* 由 scripts/prepare-book-fonts.mjs 生成，只引用 woff2；要调整请改脚本。 */\n';
for (const family of families) {
  const source = await readFile(new URL(`node_modules/${family}/index.css`, root), 'utf8');
  css += `\n/* ${family} */\n`;
  css += source
    .replace(/, url\([^)]*\.woff\) format\('woff'\)/g, '')
    .replace(/url\(\.\//g, `url(../../../node_modules/${family}/`);
}
// 英文界面里的弯引号（‘ ’ “ ”）不占一个汉字的位置：这四个字符单独从打字机字体的比例字形取，见 theme-tokens.css 的 --serif。
css += `
/* English curly quotes: proportional glyphs for U+2018-2019 and U+201C-201D only */
@font-face {
  font-family: 'Special Elite Quotes';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url(../../../node_modules/@fontsource/special-elite/files/special-elite-latin-400-normal.woff2) format('woff2');
  unicode-range: U+2018-2019,U+201C-201D;
}
`;
await writeFile(fileURLToPath(new URL('src/styles/book/fonts.css', root)), css);
