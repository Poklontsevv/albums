import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pickLastmod, todayUTC } from '../sitemap-lastmod.mjs';

test('sitemap dates follow edited guide translations and stay stable after commit', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'albums-sitemap-'));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const git = (...args) => execFileSync('git', [
    '-c','user.name=Albums test','-c','user.email=test@example.invalid',
    '-c','commit.gpgsign=false','-c','core.hooksPath=/dev/null', ...args,
  ], {cwd:dir,env:{PATH:process.env.PATH, HOME:dir, GIT_COMMITTER_DATE:'2024-01-01T00:00:00Z'}});
  git('init','-q');
  const pt = join('i18n-guides','example','pt-BR.json');
  const en = join('i18n-guides','example','en.json');
  await mkdir(join(dir,'i18n-guides','example'), {recursive:true});
  for (const file of [pt,en]) await writeFile(join(dir,file),'{}');
  git('add','.');
  git('commit','-qm','Old texts');
  const prior = new Map([['pt','2024-02-03'],['en','2024-02-03']]);
  assert.equal(pickLastmod(dir,pt,prior,'pt'),'2024-02-03');
  await writeFile(join(dir,pt),'{"title":"Álbum"}');
  assert.equal(pickLastmod(dir,pt,prior,'pt'),todayUTC());
  git('add',pt);
  assert.equal(pickLastmod(dir,pt,prior,'pt'),todayUTC());
  assert.equal(pickLastmod(dir,en,prior,'en'),'2024-02-03');
  git('commit','-qm','Translation');
  prior.set('pt','2024-04-25');
  assert.equal(pickLastmod(dir,pt,prior,'pt'),'2024-04-25');
});
