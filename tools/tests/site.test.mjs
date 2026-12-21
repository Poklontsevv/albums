import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { LANGS } from '../../js/i18n.js';
import { articlePage } from '../guide-pages.mjs';
import en from '../../js/i18n/en.js';

const root = new URL('../../', import.meta.url);
const read = file => readFile(new URL(file, root), 'utf8');
const dirs = Object.keys(LANGS);
const pathFor = lang => lang === 'en' ? 'guides/' : lang + '/guides/';
const links = (await read('sitemap.xml')).match(/(?<=<loc>)[^<]+/g);
const sitemap = new Set(links);
const placeholder = v => String(v).match(/\{\w+\}/g)?.sort() || [];

test('site map has unique canonical addresses and all supported locales', async () => {
  assert.equal(sitemap.size, links.length);
  assert.deepEqual((await readdir(new URL('js/i18n/', root))).filter(f => f.endsWith('.js')).sort(),
    dirs.map(l => l + '.js').sort());
  for (const lang of dirs) assert(sitemap.has('https://albums.ink/' + pathFor(lang)));
});

const keys = new Set((await read('js/i18n/en.js')).split('/* Guest demo and first album */')[1]
  .split('/* End first album */')[0].match(/(?<=^  )[\w]+(?=:)/gm));
for (const file of ['index.html','qr/index.html','personal/index.html','wedding-photo-challenge/index.html','pricing.html','event-thanks.html','pro-thanks.html']) {
  const html = await read(file);
  for (const match of html.matchAll(/data-i18n(?:-aria|-n)?="([^"]+)"/g)) keys.add(match[1]);
}

for (const lang of dirs) {
  const dict = (await import('../../js/i18n/' + lang + '.js')).default;
  test(lang + ' has all product text and the same placeholders', () => {
    assert.ok(keys.size > 100);
    for (const k of keys) {
      assert.ok(Object.hasOwn(dict, k) && String(dict[k]).trim(), k);
      assert.deepEqual(placeholder(dict[k]), placeholder(en[k]), k);
    }
  });
  test(lang + ' static guide links, translations and schema', async () => {
    const dir = pathFor(lang);
    const index = await read(dir + 'index.html');
    const slugs = (await readdir(new URL(dir, root), {withFileTypes:true})).filter(e => e.isDirectory()).map(e => e.name);
    assert.ok(slugs.length >= 104);
    assert.equal(index.match(/class="directory-card"/g).length, slugs.length);
    for (const slug of ['', ...slugs]) {
      const path = dir + (slug ? slug + '/' : '');
      const canonical = 'https://albums.ink/' + path;
      const html = slug ? await read(path + 'index.html') : index;
      assert.ok(sitemap.has(canonical), path);
      assert.ok(html.includes('<html lang="' + lang + '"'), path);
      assert.ok(html.includes('rel="canonical" href="' + canonical + '"'), path);
      assert.ok(html.match(/property="og:image" content="([^"]+)"/)?.[1].endsWith('-'+lang+'.jpg'), path);
      // Independently written local topics deliberately only refer to themselves.
      for (const {1: language, 2: href} of html.matchAll(/hreflang="([^"]+)" href="([^"]+)"/g)) {
        assert(sitemap.has(href), 'broken alternate ' + path + ' → ' + language);
      }
      for (const [,href] of html.matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)) {
        const target = new URL(href,canonical);
        if (target.origin === 'https://albums.ink' && target.pathname.includes('/guides/')) {
          assert.ok(sitemap.has(target.origin+target.pathname),'broken guide link ' + path + ' → ' + href);
        }
      }
      const required = !slug || slug === 'qr-code-for-photo-sharing' ? dirs : [lang];
      for (const l of required) {
        assert.ok(html.includes('hreflang="' + l + '" href="https://albums.ink/' + pathFor(l) + (slug ? slug + '/' : '') + '"'), path + ' → ' + l);
      }
      if (!slug) continue;
      assert.ok(index.includes('href="/' + path + '"'), path);
      for (const match of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) JSON.parse(match[1]);
      assert.equal(html.match(/<aside class="guide-next">/g)?.length, 1, path);
      assert.ok(articlePage(html, lang, dict).html === html, 'rebuild changed ' + path);
      const buttons = [...html.matchAll(/<a class="btn[^"]*" href="([^"]+)">/g)].map(m => m[1]);
      assert.ok(buttons.length, path);
      const prefix = lang === 'en' ? '' : '/' + lang;
      const demo = prefix + '/qr/#demo', buy = prefix + '/qr/#buy';
      const direct = ['online-photo-album-free','private-photo-sharing-for-couples'].includes(slug);
      const challenge = slug === 'wedding-photo-scavenger-hunt';
      const destination = buttons[0]===demo ? demo : prefix+'/personal/';
      const next = direct ? '/editor.html?lang='+lang : challenge ? prefix+'/wedding-photo-challenge/' : destination;
      if (direct || challenge) assert.ok(html.includes('class="guide-secondary" href="'+destination+'"'),path);
      const mixed = ['shared-photo-album-iphone-android','graduation-party-photo-display-ideas'].includes(slug);
      assert.equal((html.match(/class="guide-secondary"/g) || []).length, Number(direct || challenge || mixed), path);
      if (mixed) {
        assert.equal(next,demo,path);
        assert.ok(html.includes('class="guide-secondary" href="'+prefix+'/personal/"'),path);
      }
      if (slug === 'shared-photo-album-iphone-android') {
        const faq = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)]
          .map(m=>JSON.parse(m[1])).find(d=>d['@type']==='FAQPage');
        const answer = faq.mainEntity.at(-1).acceptedAnswer.text;
        assert.ok(html.includes('<p>'+answer+'</p>'),path);
        assert.match(answer.replace(/[ ,.\u00a0]/g,''),/2048.*3840/,path);
      }
      assert.ok(html.includes('<aside class="guide-next"><a href="' + next + '">'),path);
      assert.ok(html.includes('/css/navigation.css?v='),path);
      for (const link of buttons) {
        assert.ok([demo, buy, '/editor.html?lang=' + lang].includes(link), path + ' : ' + link);
      }
      if (['collect-wedding-photos-from-guests','wedding-qr-code-table-signs'].includes(slug)) {
        assert.equal(html.match(/<aside class="guide-tool">/g)?.length,1);
        assert(html.includes('href="' + prefix + '/wedding-photo-challenge/"'));
      }
      if (slug === 'qr-code-for-photo-sharing') assert.deepEqual(buttons, [demo, buy]);
      if (slug === 'private-social-network-for-family') assert.equal(buttons[0], '/editor.html?lang=' + lang);
    }
  });
}

test('sensitive pages avoid remote dependencies, code eval, framing via meta and referrer disclosures', async () => {
  for (const page of ['index','qr/index','personal/index','social/index', 'event-thanks', 'pro-thanks', 'pricing', 'editor', 'join', 'start', 'album', 'event']) {
    const html = await read(page + '.html');
    assert.match(html, /Content-Security-Policy/i, page);
    assert.doesNotMatch(html, /cdn\.jsdelivr|unpkg\.com|['"]unsafe-eval['"]|frame-ancestors|cdn\.paddle\.com/, page);
    assert.match(html, /base-uri 'none'/, page);
    if (page === 'join' || page.endsWith('thanks')) assert.match(html, /name="referrer" content="no-referrer"/, page);
  }
});

test('published FAQ matches visible answers and guest upload policy', async () => {
  for (const page of ['qr/index.html','events/index.html']) {
    const html = await read(page);
    const schema = [...html.matchAll(/<script type="application\/ld\+json">([^<]*)<\/script>/g)]
      .map(m => JSON.parse(m[1])).find(row => row['@type'] === 'FAQPage');
    const visible = html.split('</head>')[1];
    assert.equal(schema.mainEntity.length, 13);
    for (const q of schema.mainEntity) {
      assert.ok(visible.includes(q.name),q.name);
      assert.ok(visible.includes(q.acceptedAnswer.text),q.name);
    }
    assert.ok(visible.includes(en.hi_faq_a4) && visible.includes(en.hi_faq_a5));
    assert.ok(visible.includes(en.ea_a5) && visible.includes(en.ea_a7));
    assert.ok(visible.indexOf('data-i18n="ea_tf4"') < visible.indexOf('id="cta-small"'));
    assert.match(en.ea_a5,/30 MB.*50 MB/);
    assert.match(en.hi_faq_a4,/3,840/);
  }
});
