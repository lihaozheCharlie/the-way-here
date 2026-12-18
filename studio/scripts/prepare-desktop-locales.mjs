import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

// The web catalogs remain the only source; production ships data-only copies.
// 英文按外观分两份表（默认外观、手记外观），和 apps/desktop/src/locale.mjs 里登记的文件名一致。
export async function prepareDesktopLocales(studio, destination = path.join(studio, 'apps/desktop/dist/locales')) {
  await mkdir(destination, { recursive:true });
  for (const [file, name] of [['en-messages', 'enMessages'], ['book-en-messages', 'bookEnMessages']]) {
    const source = await readFile(path.join(studio, `apps/web/src/shared/i18n/${file}.ts`), 'utf8');
    const expression = source.replace(new RegExp(`export const ${name}:\\s*Record<string,\\s*string>\\s*=\\s*`), 'return ').replace(/;\s*$/, '');
    const messages = new Function(expression)();
    if (!messages || Array.isArray(messages) || typeof messages !== 'object' || !Object.values(messages).every(value => typeof value === 'string')) throw new Error(`Invalid English catalog: ${file}`);
    await writeFile(path.join(destination, `${file}.json`), JSON.stringify(messages));
  }
}
