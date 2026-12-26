// Fails when index.html has changed since the version in package.json was last raised. Needs the full git history.
'use strict';
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const root = process.argv[2] || path.resolve(__dirname, '..');
const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8' }).trim();
const at = (rev, file) => { try { return JSON.parse(git('show', `${rev}:${file}`)).version; } catch (_) { return null; } };
const num = v => v.split('.').map(Number);
const newer = (a, b) => { const x = num(a), y = num(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
const fail = msg => { console.error('version check failed: ' + msg + '\nRaise it with: npm version minor|patch --no-git-tag-version'); process.exit(1); };

const now = at('HEAD', 'package.json');
if (!/^\d+\.\d+\.\d+$/.test(now || '')) fail(`"${now}" is not a version like 1.2.3`);
if (at('HEAD', 'package-lock.json') !== now) fail('package-lock.json has a different version');
let since = null, old = null;
for (const c of git('rev-list', '--first-parent', 'HEAD', '--', 'package.json').split('\n')) {
  old = at(c + '^', 'package.json');
  if (old !== now) { since = c; break; }
}
if (old && !newer(now, old)) fail(`${now} is not higher than ${old}`);
const diff = spawnSync('git', ['diff', '--quiet', since, '--', 'index.html'], { cwd: root }).status;
if (diff !== 0) fail(`index.html changed after ${now} was set in ${since.slice(0, 7)}`);
console.log(`version ok (${old || 'none'} -> ${now}, set in ${since.slice(0, 7)})`);
