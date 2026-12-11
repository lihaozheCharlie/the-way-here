import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setLocale, t } from './locale.mjs';

const main = readFileSync(new URL('./main.mjs', import.meta.url), 'utf8');
// Every string main.mjs hands to t() with a params object, plus the names that object provides.
const parametrized = [...main.matchAll(/\bt\((['"])((?:\\.|(?!\1)[^\\])*)\1\s*,\s*\{([^{}]*)\}/g)].map(([, quote, literal, params]) => ({ template: new Function(`return ${quote}${literal}${quote}`)(), names: [...new Set(params.match(/[A-Za-z_$][\w$]*/g))] }));

test('dialogs that take values show the values in both locales and never a placeholder', () => {
  try {
    assert.ok(parametrized.length >= 3, 'no t() call with params was found in main.mjs');
    for (const locale of ['zh', 'en']) {
      setLocale(locale);
      for (const { template, names } of parametrized) {
        const values = Object.fromEntries(names.map(name => [name, `<${name}>`]));
        const filled = t(template, values);
        assert.doesNotMatch(filled, /\$\{[^}]+\}|(?<!\$)\{[^}]+\}/, `${locale}: ${filled}`);
        // An English dialog that shows its Chinese template has no English entry.
        if (locale === 'en') assert.doesNotMatch(filled, /[\u3400-\u9fff]/, `English fell back to Chinese: ${filled}`);
        for (const name of names) if (template.includes(`\${${name}}`)) assert.ok(filled.includes(`<${name}>`), `${locale}: ${name} is missing from ${filled}`);
      }
    }
  } finally { setLocale('zh'); }
});
