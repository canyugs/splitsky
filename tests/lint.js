// Lightweight lint: syntax-check the inline game script and basic HTML sanity checks.
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const file = path.resolve(__dirname, '..', 'index.html');
const html = fs.readFileSync(file, 'utf8');
const errors = [];

const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)].map(m => m[1]);
if (!scripts.length) errors.push('no inline <script> found');
scripts.forEach((code, i) => {
  try { new vm.Script(code, { filename: `index.html#script${i}` }); }
  catch (e) { errors.push(`script ${i}: ${e.message}`); }
  if (/\bdebugger\b/.test(code)) errors.push(`script ${i}: contains "debugger"`);
});

if (!/<!doctype html>/i.test(html)) errors.push('missing <!doctype html>');
if (!/<meta[^>]+name="viewport"[^>]+user-scalable=no/i.test(html)) errors.push('viewport meta must disable user scaling');
if (!/<html[^>]+lang=/i.test(html)) errors.push('missing <html lang>');
if (/<script[^>]+src=["']https?:/i.test(html)) errors.push('external scripts are not allowed (single-file game)');

const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]);
const dup = ids.filter((id, i) => ids.indexOf(id) !== i);
if (dup.length) errors.push('duplicate ids: ' + [...new Set(dup)].join(', '));

for (const f of fs.readdirSync(__dirname).filter(f => f.endsWith('.js'))) {
  try { new vm.Script(fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/^#!.*/, ''), { filename: f }); }
  catch (e) { errors.push(`${f}: ${e.message}`); }
}

if (errors.length) { console.error('lint failed:\n - ' + errors.join('\n - ')); process.exit(1); }
console.log(`lint ok (${scripts.length} inline script(s), ${ids.length} ids, ${(html.length / 1024).toFixed(1)} KB)`);
