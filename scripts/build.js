// Makes the files that go online: node scripts/build.js [output folder, default _site]
// The version comes from package.json. Commit and time come from BUILD_COMMIT / BUILD_TIME, or from git and the clock.
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const MARK = 'const BUILD = null;';

function build(out, opt = {}) {
  const commit = opt.commit || process.env.BUILD_COMMIT || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
  const info = {
    version: opt.version || JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    commit: commit.slice(0, 7),
    time: opt.time || process.env.BUILD_TIME || new Date().toISOString().slice(0, 19) + 'Z',
  };
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  if (html.split(MARK).length !== 2) throw new Error(`index.html must contain "${MARK}" exactly once`);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'index.html'), html.replace(MARK, () => `const BUILD = ${JSON.stringify(info)};`));
  fs.writeFileSync(path.join(out, 'version.json'), JSON.stringify(info) + '\n');
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  return info;
}

module.exports = { build };
if (require.main === module) console.log(JSON.stringify(build(path.resolve(process.argv[2] || path.join(root, '_site')))));
