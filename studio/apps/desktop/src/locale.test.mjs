import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setAppearance, setLocale, t } from './locale.mjs';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
// Every string main.mjs hands to t() with a params object, plus the names that object provides.
const parametrized = [...main.matchAll(/\bt\((['"])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*\{([^{}]*)\}/g)].map(([, quote, literal, params]) => ({ template: new Function(`return ${quote}${literal}${quote}`)(), names: [...new Set(params.match(/[A-Za-z_$][\w$]*/g))] }));

test('dialogs that take values show the values in both locales and appearances, and never a placeholder', () => {
  try {
    assert.ok(parametrized.length >= 3, 'no t() call with params was found in main.mjs');
    // 英文按外观分两份表；同一句话不管当时是哪种外观，都不该掉回中文。
    for (const locale of ['zh', 'en']) for (const appearance of ['default', 'book']) {
      setLocale(locale); setAppearance(appearance);
      for (const { template, names } of parametrized) {
        const values = Object.fromEntries(names.map(name => [name, `<${name}>`]));
        const filled = t(template, values);
        assert.doesNotMatch(filled, /\$\{[^}]+\}|(?<!\$)\{[^}]+\}/, `${locale}/${appearance}: ${filled}`);
        // An English dialog that shows its Chinese template has no English entry.
        if (locale === 'en') assert.doesNotMatch(filled, /[\u3400-\u9fff]/, `English fell back to Chinese (${appearance}): ${filled}`);
        for (const name of names) if (template.includes(`\${${name}}`)) assert.ok(filled.includes(`<${name}>`), `${locale}/${appearance}: ${name} is missing from ${filled}`);
      }
    }
  } finally { setLocale('zh'); setAppearance('default'); }
});
