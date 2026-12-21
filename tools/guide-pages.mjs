// Run after article translation, or directly to refresh just the paths,
// navigation and local directories. Never rewrite canonical or FAQ content.
import { stampHtml } from './static-version.mjs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = 'https://albums.ink';
const langRoot = lang => lang === 'en' ? '' : '/' + lang;
const hub = lang => langRoot(lang) + '/guides/';
const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const clean = s => String(s || '').replace(/<[^>]*>/g, '').replace(/&(?:amp|lt|gt|quot|apos|#39|#x27|nbsp);/gi,
  m => ({ '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&#39;': "'", '&#x27;': "'", '&nbsp;': ' ' }[m] || m)).trim();

// Only actual guide buttons can change intent. In-article references to
// the social feed, alternate links, article URLs and breadcrumbs are separate.
export function articlePage(html, lang, copy) {
  let first, count = 0;
  const event = langRoot(lang) + '/qr/';
  const editor = '/editor.html?lang=' + lang;
  html = html.replace(/\n?<aside class="guide-next">[\s\S]*?<\/aside>/g, '');
  html = html.replace(/<aside class="guide-tool">[\s\S]*?<\/aside>\n?/g, '');
  const slug = html.match(/<link rel="canonical" href="[^"]*\/guides\/([a-z0-9-]+)\/">/)?.[1];
  const directStart = ['online-photo-album-free','private-photo-sharing-for-couples'].includes(slug);
  const challenge = slug === 'wedding-photo-scavenger-hunt';
  const cards = ['wedding-qr-code-table-signs','collect-wedding-photos-from-guests'].includes(slug);
  // These guides also cover families who already have all their photos.
  const personalOption = ['shared-photo-album-iphone-android','graduation-party-photo-display-ideas'].includes(slug);
  if (cards) {
    const tool = '<aside class="guide-tool"><a href="' + langRoot(lang)
      + '/wedding-photo-challenge/">' + escape(copy.hunt_link) + ' →</a><span>' + escape(copy.hunt_intro) + '</span></aside>';
    html = html.replace(/<div class="cta(?: cta-big)?">/, action => tool + '\n' + action);
  }
  html = html.replace(/(<a class="btn[^"]*" href=")([^"]+)(">)([^<]*)(<\/a>)/g,
    (match, open, href, end, label, close) => {
      const url = new URL(href, site);
      const path = url.pathname === event ? '/qr/' : url.pathname;
      if (url.origin !== site || !['/', '/events/', '/qr/', '/social/', '/editor.html'].includes(path)) return match;
      const isEvent = ['/', '/qr/', '/events/'].includes(path);
      if (!first) first = isEvent ? 'event' : 'personal';
      if (!isEvent) return open + editor + end + label + close;
      const demo = count++ === 0;
      return open + event + (demo ? '#demo' : '#buy') + end + escape(demo ? copy.try_demo : copy.see_prices) + ' →' + close;
    });
  if (!first) throw new Error('No product link in ' + html.match(/<title>(.*?)<\/title>/)?.[1]);
  const qr = first === 'event';
  const personal = langRoot(lang) + '/personal/';
  const kind = challenge ? 'cards' : qr ? 'qr' : 'personal';
  const imageURL = site + '/img/og/products/' + kind + '-' + lang + '.jpg';
  const alt = escape(challenge ? copy.hunt_title : qr ? copy.home_title : copy.voice_title);
  html = html.replace(/(<meta (?:property="og:image(?::secure_url)?"|name="twitter:image") content=")[^"]*/g,
      (_,before) => before + imageURL)
    .replace(/(<meta (?:property="og|name="twitter):image:alt" content=")[^"]*/g,(_,before)=>before+alt)
    .replace(/(<meta property="og:locale" content=")[^"]*/g,(_,before)=>before + new Intl.Locale(lang).language + '_' + new Intl.Locale(lang).maximize().region);
  // Deliberately outside the guide translator's <p>, <b> and .btn segments.
  const primary = qr ? event+'#demo' : personal;
  const label = qr ? copy.guide_event : copy.voice_try;
  const action = directStart ? editor : challenge ? langRoot(lang)+'/wedding-photo-challenge/' : primary;
  const actionLabel = directStart ? copy.free_action : challenge ? copy.hunt_link : label;
  const explanation = directStart ? copy.private_start : challenge ? copy.hunt_intro : qr ? copy.demo_note : copy.path_personal_text;
  const alternative = personalOption ? personal : directStart || challenge ? primary : '';
  const secondary = alternative ? '<a class="guide-secondary" href="'+alternative+'">'
    + escape(personalOption ? copy.path_personal_title : label) + ' →</a>' : '';
  const next = '<aside class="guide-next"><a href="' + action
    + '">' + escape(actionLabel) + ' →</a><span>' + escape(explanation) + '</span>' + secondary + '</aside>';
  html = html.replace(/<p class="lead">[\s\S]*?<\/p>/, p => p + '\n' + next)
    .replace(/(<nav class="crumbs">[\s\S]*?<\/nav>)/g,
      nav => nav.replace(/href="\/(?:[a-z]{2}(?:-[A-Z]{2})?\/)?"/g, 'href="' + langRoot(lang) + '/"')
        .replace(/href="(?:\/[a-z]{2}(?:-[A-Z]{2})?)?\/guides\/"/g, 'href="' + hub(lang) + '"'))
    .replace(/<link [^>]*href="https:\/\/fonts\.[^>]*>\n/g, '')
    .replace('/css/shell.css', '/css/base.css')
    .replace('font-src https://fonts.gstatic.com', "font-src 'self'")
    .replace(" https://fonts.googleapis.com", '')
    .replace(" https://cdn.jsdelivr.net", '')
    .replace(/; frame-ancestors 'none'/g, '')
    .replace(/<link [^>]*href="\/css\/guides\.css(?:\?v=[\w.-]+)?"[^>]*>\n/g, '')
    .replace('</head>', '<link rel="stylesheet" href="/css/guides.css">\n</head>');
  return { html: stampHtml(html), type: first };
}

function directory(lang, langs, copy, articles) {
  const title = escape(copy.guides_title) + ' · Albums.ink', description = escape(copy.guides_intro);
  const head = [
    '<!DOCTYPE html>', '<html lang="' + lang + '" data-lang="' + lang + '">', '<head>', '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">', '<!-- seo -->',
    '<title>' + title + '</title>', '<meta name="description" content="' + description + '">',
    '<link rel="canonical" href="' + site + hub(lang) + '">',
    '<meta property="og:type" content="website">', '<meta property="og:site_name" content="Albums.ink">',
    '<meta property="og:url" content="' + site + hub(lang) + '">',
    '<meta property="og:title" content="' + title + '">',
    '<meta property="og:description" content="' + description + '">',
    '<meta property="og:image" content="' + site + '/img/og/products/home-' + lang + '.jpg">',
    '<meta property="og:image:alt" content="' + escape(copy.meta_hub) + '">',
    '<meta name="twitter:image" content="' + site + '/img/og/products/home-' + lang + '.jpg">',
    '<meta name="twitter:card" content="summary_large_image">', '<!-- /seo -->',
    ...langs.map(l => '<link rel="alternate" hreflang="' + l + '" href="' + site + hub(l) + '">'),
    '<link rel="alternate" hreflang="x-default" href="' + site + '/guides/">',
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self' https://telegram.org https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data: https://t.me https://*.telesco.pe https://rizveurkjpcwrmbtoawj.supabase.co https://lh3.googleusercontent.com https://avatars.yandex.net; connect-src 'self' https://rizveurkjpcwrmbtoawj.supabase.co https://cloudflareinsights.com; base-uri 'none'; frame-src https://oauth.telegram.org; form-action 'self'; object-src 'none'">`,
    '<link rel="icon" href="/icon.svg" type="image/svg+xml">',
    '<link rel="stylesheet" href="/css/base.css">',
    '<link rel="stylesheet" href="/css/guides.css">',
    '</head>',
  ];
  const filters = [['', copy.all], ['event', copy.event_name], ['personal', copy.personal_name]]
    .map(([key, label]) => '<button type="button" data-kind="' + key + '" aria-pressed="' + !key + '">' + escape(label) + '</button>').join('');
  const cards = articles.map(a =>
    `<a class="directory-card" data-type="${a.type}" href="${a.path}"><span>${escape(a.type === 'event' ? copy.event_name : copy.personal_name)}</span><h2>${escape(a.title)}</h2><p>${escape(a.description)}</p></a>`);
  return head.join('\n') + `
<body class="directory">
<div class="wrap">
  <div id="shell"></div>
  <main id="guides">
    <h1>${escape(copy.guides_title)}</h1>
    <p class="lead">${description}</p>
    <div class="guide-actions">
      <a href="${langRoot(lang)}/qr/#demo">${escape(copy.guide_event)} →</a>
      <a href="${langRoot(lang)}/personal/">${escape(copy.path_free)} →</a>
    </div>
    <div class="directory-filter" hidden>
      <div>${filters}</div>
      <input type="search" aria-label="${escape(copy.guides_search)}" placeholder="${escape(copy.guides_search)}">
    </div>
    <p id="no-articles" role="status" hidden>${escape(copy.guides_empty)}</p>
    <div class="directory-list">
      ${cards.join('\n      ')}
    </div>
  </main>
</div>
<script type="module" src="/js/guide.js"></script>
</body>
</html>
`;
}

const priority = ['collect-wedding-photos-from-guests', 'private-photo-sharing-for-family', 'qr-code-for-photos-at-party',
  'how-to-make-a-photo-story', 'wedding-qr-code-table-signs', 'add-voice-to-photos'];
const rank = s => priority.includes(s) ? priority.indexOf(s) : priority.length;

export async function buildDirectories() {
  const langs = (await readdir(join(root, 'js/i18n'))).filter(s => /^[a-z]{2}(-[A-Z]{2})?\.js$/.test(s)).map(f => f.slice(0,-3)).sort();
  let count = 0;
  for (const lang of langs) {
    const copy = (await import('../js/i18n/' + lang + '.js')).default;
    const dir = join(root, hub(lang));
    const slugs = (await readdir(dir, { withFileTypes: true })).filter(e => e.isDirectory()).map(e => e.name).sort();
    slugs.sort((a, b) => rank(a) - rank(b));
    const articles = [];
    for (const slug of slugs) {
      if (!/^[a-z0-9-]+$/.test(slug)) throw new Error('Unexpected directory ' + slug);
      const file = join(dir, slug, 'index.html');
      const before = await readFile(file, 'utf8');
      const { html, type } = articlePage(before, lang, copy);
      if (before !== html) await writeFile(file, html);
      const title = clean(html.match(/<h1>([\s\S]+?)<\/h1>/)?.[1]);
      const description = clean(html.match(/<meta name="description" content="([^"]*)"/)?.[1]);
      if (!title || !description || !html.includes('class="guide-next"')) throw new Error('Incomplete guide ' + file);
      articles.push({ type, title, description, path: hub(lang) + slug + '/' });
    }
    count += articles.length;
    await writeFile(join(dir, 'index.html'), stampHtml(directory(lang, langs, copy, articles)));
  }
  const file = join(root, 'sitemap.xml');
  const map = (await readFile(file, 'utf8')).replace(/\n?  <!-- guide-directories -->[\s\S]*?<!-- \/guide-directories -->\n?/g, '\n');
  const block = ['  <!-- guide-directories -->', ...langs.filter(l => l !== 'en').map(l =>
    '  <url><loc>' + site + hub(l) + '</loc><changefreq>monthly</changefreq><priority>0.7</priority></url>'),
    '  <!-- /guide-directories -->', ''].join('\n');
  await writeFile(file, map.replace('</urlset>', block + '</urlset>'));
  console.log(count, 'articles,', langs.length, 'directories');
  const { buildPublicPages } = await import('./public-pages.mjs');
  await buildPublicPages();
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await buildDirectories();
