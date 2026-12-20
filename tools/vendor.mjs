// Rebuild local browser dependencies from the integrity-pinned npm lockfile.
// Run npm ci --ignore-scripts and npm run vendor from tools/.
import { readFile, writeFile, mkdir, copyFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const deps = join(root, 'tools/node_modules');
const fonts = join(root, 'assets/fonts');
await mkdir(fonts, { recursive: true });
let css = '';
for (const family of ['manrope', 'caveat']) {
  const source = join(deps, '@fontsource-variable', family);
  const styles = await readFile(join(source, 'index.css'), 'utf8');
  const pattern = /url\(\.\/files\/([\w.-]+\.woff2)\)/g;
  for (const [, font] of styles.matchAll(pattern)) {
    await copyFile(join(source, 'files', font), join(fonts, font));
  }
  css += styles.replace(pattern, "url('./$1')").replaceAll(' Variable\'', '\'') + '\n';
  await copyFile(join(source, 'LICENSE'), join(fonts, family + '-LICENSE.txt'));
}
await writeFile(join(fonts, 'type.css'), css.trimEnd() + '\n');

// The official distribution is a UMD bundle. Keep it scoped to the module.
const sdk = join(deps, '@supabase/supabase-js');
const { version } = JSON.parse(await readFile(join(sdk, 'package.json'), 'utf8'));
const dist = await readFile(join(sdk, 'dist/umd/supabase.js'), 'utf8');
if (!dist.startsWith('var supabase=')) throw new Error('Check the upstream bundle format');
const vendor = join(root, 'js/vendor');
await writeFile(join(vendor, 'supabase.js'),
  '// @supabase/supabase-js ' + version + ' · see supabase-licenses.txt and tools/vendor.mjs\n' +
  dist + '\nexport const createClient = supabase.createClient;\n');
let licenses = '';
for (const name of (await readdir(join(deps,'@supabase'))).sort()) {
  const dir = join(deps, '@supabase', name);
  const license = (await readdir(dir)).find(f => /^LICENSE(\.md)?$/i.test(f));
  if (!license) throw new Error('Missing license: ' + name);
  licenses += '@supabase/' + name + '\n' + await readFile(join(dir, license), 'utf8') + '\n';
}
await writeFile(join(vendor, 'supabase-licenses.txt'), licenses.trimEnd() + '\n');

// No runtime dependency on a CDN when processing a guest's media.
// Keep optional libraries out of the critical path.
const { build } = await import('esbuild');
const media = ['mp4box', 'mp4-muxer'];
let mediaLicenses = '';
for (const pkg of media) {
  const dir = join(deps, pkg);
  const file = (await readdir(dir)).find(f => /^LICENSE(\.md)?$/i.test(f));
  if (!file) throw new Error('No license for ' + pkg);
  const { version } = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
  const header = pkg + ' ' + version;
  mediaLicenses += header + '\n' + (await readFile(join(dir, file), 'utf8')).replace(/\r/g, '').trim() + '\n\n';
  await build({
    absWorkingDir: join(root, 'tools'),
    entryPoints: [pkg],
    bundle: true, format: 'esm', platform: 'browser', target: 'es2020',
    minify: true, legalComments: 'inline',
    banner: { js: '// ' + header + ' · see media-licenses.txt and tools/vendor.mjs' },
    outfile: join(vendor, pkg + '.js'),
  });
}
await writeFile(join(vendor, 'media-licenses.txt'), mediaLicenses.trimEnd() + '\n');

// Separate, unmodified LGPL module. Import only for HEIC on browsers without
// a native decoder. The /csp build does not require eval().
const heic = join(deps, 'heic-to');
const { version: heicVersion } = JSON.parse(await readFile(join(heic, 'package.json'), 'utf8'));
await copyFile(join(heic, 'dist/csp/heic-to.js'), join(vendor, 'heic-to.js'));
await writeFile(join(vendor, 'heic-license.txt'),
  'heic-to ' + heicVersion + ', unmodified CSP edition, LGPL-3.0\n' +
  'Corresponding source (including build script): https://registry.npmjs.org/heic-to/-/heic-to-' + heicVersion + '.tgz\n' +
  'https://github.com/hoppergee/heic-to\n' +
  'libheif sources and build instructions: https://github.com/strukturag/libheif\n' +
  'This library can be replaced independently of the application. See also GPL-3.0.txt.\n\n' +
  (await readFile(join(heic, 'LICENSE'), 'utf8')).replace(/\r/g, '').trimEnd() + '\n');
