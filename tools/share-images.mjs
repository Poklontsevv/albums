// Render social previews of our pages from the actual localized headings,
// printable cards and product assets. No requests leave the local fixture.
// Run after tools/static-version.mjs when any of the preview copy changes.
import { chromium } from 'playwright';
import { existsSync } from 'node:fs';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGS, publicPath } from '../js/i18n.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root,'img/og/products');
const origin = 'https://preview.test';
const assets = new Map();
const read = async path => {
  if (!assets.has(path)) assets.set(path,await readFile(join(root,path)));
  return assets.get(path);
};
const mime = {woff2:'font/woff2',css:'text/css',webp:'image/webp',svg:'image/svg+xml',js:'text/javascript'};
const style = `
  body { position:relative; overflow:hidden; width:1200px; height:630px; margin:0; color:#19271f; background:#fff8ec; font:650 30px/1.18 Manrope,sans-serif; --accent:#b23014 }
  body.personal,body.cards { background:#e8f2e9; --accent:#155044 }
  header { display:flex; align-items:center; gap:10px; font-size:38px; font-weight:800; letter-spacing:-.06em }
  header img { width:54px; height:54px }
  main { position:absolute; top:58px; bottom:58px; left:68px; width:580px; display:flex; flex-direction:column }
  .message { flex:1; display:flex; flex-direction:column; justify-content:center; gap:28px; min-height:0 }
  h1 { margin:0; color:#1f2721; font:800 72px/1.1 Manrope,sans-serif; letter-spacing:-.052em; text-wrap:balance; overflow-wrap:normal }
  body:lang(ko) h1 { word-break:keep-all }
  h1:lang(ko),h1:lang(ja),h1:lang(zh-CN) { line-height:1.27; letter-spacing:-.025em }
  .tag { font-weight:750; font-size:31px; line-height:1.26; letter-spacing:-.025em; color:var(--accent) }
  .tag:empty { display:none }
  .print,.paper { position:absolute; padding:15px 15px 42px; background:white; border-radius:9px; box-shadow:1px 14px 40px #28201026,0 1px 7px #28201018; transform:rotate(6deg); right:70px; top:62px; width:413px; height:492px }
  .image { width:100%; height:100%; background:url('/img/demo/guest-photos.webp') 5% top/auto 205% no-repeat }
  .coast .image { background-image:url('/img/demo/coast.webp'); background-position:6% 0 }
  .home .print { width:309px; height:357px; right:205px; top:52px; transform:rotate(-8deg) }
  .home .coast { right:49px; top:211px; transform:rotate(10deg) }
  .home h1 { font-size:64px }
  .audio { display:flex; align-items:center; gap:5px; padding:17px 26px; position:absolute; bottom:76px; right:328px; height:81px; border-radius:58px; color:#125145; background:#fff; box-shadow:0 7px 22px #192f2430 }
  .audio svg { width:40px; height:40px; margin-right:8px }
  .audio i { display:block; width:4px; background:currentColor; border-radius:9px }
  .paper { padding:0; height:auto; min-height:430px; right:85px; top:50%; width:406px; transform:translateY(-50%) rotate(5deg); border-radius:0 }
  .paper + .paper { transform:translateY(-50%) rotate(-5deg) }
  .print-card { padding:33px 28px; border:0!important; min-height:444px }
  .print-card h2 { font-size:37px }
  .print-card li { font-size:18px; gap:12px }
  .print-card .courtesy { font-size:14px }
  .print-card ul { gap:15px }
  .demo { position:absolute; bottom:60px; right:350px; padding:8px 8px 14px; border-radius:15px; background:white; box-shadow:0 6px 25px #1c1c1d2b; display:grid; justify-items:center; font-size:18px; width:191px; text-align:center; line-height:1.2; color:#232821 }
`;

await mkdir(out,{recursive:true});
const executablePath = process.env.CHROMIUM || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
const browser = await chromium.launch({executablePath,headless:true});
try {
  const p = await browser.newPage({viewport:{width:1200,height:630},deviceScaleFactor:1});
  const failures=[];
  await p.route('**/*',async r=>{
    const u = new URL(r.request().url()), path=u.pathname;
    if (u.origin!==origin) return r.abort();
    if (path==='/') return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/assets/fonts/type.css"><link rel="stylesheet" href="/css/challenge.css"><body></body>'});
    if (!/^\/(?:assets\/fonts\/[\w.-]+|img\/demo\/[\w.-]+|js\/(?:vendor\/)?qr(?:code)?\.js|css\/challenge\.css|icon\.svg)$/.test(path)) return r.abort();
    return r.fulfill({contentType:mime[path.split('.').at(-1)],body:await read(path)});
  });
  p.on('requestfailed',r=>failures.push(r.url()));
  await p.goto(origin);
  await p.addStyleTag({content:style});
  const mic=(await read('index.html')).toString().match(/class="path-audio">(<svg.*?<\/svg>)/)[1];
  for (const lang of Object.keys(LANGS)) {
    const copy=(await import('../js/i18n/'+lang+'.js')).default;
    const file=publicPath('/wedding-photo-challenge/',lang)+'index.html';
    const cards=[...(await read(file)).toString().matchAll(/<article class="print-card">[\s\S]*?<\/article>/g)].map(m=>m[0]);
    for (const [kind,label,tag] of [
      ['home',copy.meta_hub,''],['personal',copy.voice_title,copy.path_personal_title],
      ['qr',copy.home_title,copy.path_event_title],['cards',copy.hunt_title,copy.hunt_link],
    ]) {
      const fit = await p.evaluate(async ({lang,kind,label,tag,cards,mic,demo,example})=>{
        document.documentElement.lang=lang;
        document.body.className=kind;
        document.body.innerHTML='<main><header><img src="/icon.svg" alt="">albums.ink</header><div class="message"><h1></h1><div class="tag"></div></div></main>';
        document.querySelector('h1').textContent=label;
        document.querySelector('.tag').textContent=tag;
        const add=markup=>document.body.insertAdjacentHTML('beforeend',markup);
        if (kind==='cards') {
          for (const c of [cards[2],cards[0]]) add('<div class="paper">'+c+'</div>');
        } else {
          if (kind!=='personal') add('<div class="print"><div class="image"></div></div>');
          if (kind!=='qr') add('<div class="print coast"><div class="image"></div></div>');
          if (kind==='personal') {
            const wave = [10,14,27,22,39,32,8,22,15,31,47,29,44,15,30,7,12,32,24,18,10].map(h=>'<i style="height:'+h+'px"></i>').join('');
            add('<div class="audio">'+mic+wave+'</div>');
          }
          if (kind==='qr') {
            const {qrSvg}=await import('/js/qr.js');
            add('<div class="demo"></div>');
            document.querySelector('.demo').append(qrSvg(demo,171),example);
          }
        }
        const h=document.querySelector('h1'),m=h.parentElement;
        await Promise.all([...document.images].map(i=>i.decode()));
        await document.fonts.ready;
        for (const el of document.querySelectorAll('.image')) {
          const im=new Image(); im.src=getComputedStyle(el).backgroundImage.slice(5,-2); await im.decode();
          if (im.naturalHeight*(2.02*el.clientWidth/im.naturalWidth)<el.clientHeight) throw Error('Short image');
        }
        let size=parseInt(getComputedStyle(h).fontSize);
        while ((m.scrollHeight>m.clientHeight || h.scrollWidth>h.clientWidth || h.offsetHeight>339) && size>40) {
          h.style.fontSize=(--size)+'px';
        }
        const inside=[...document.querySelectorAll('h1,.tag,.paper,.demo')].every(n=>{
          const r=n.getBoundingClientRect();return r.top>=0 && r.bottom<=630 && r.left>=0 && r.right<=1200;
        });
        return size>40 && inside && m.scrollWidth<=m.clientWidth && m.scrollHeight<=m.clientHeight;
      },{lang,kind,label,tag,cards,mic,demo:'https://albums.ink'+publicPath('/qr/#demo',lang),example:copy.try_demo});
      if (!fit || failures.length) throw Error('Preview '+lang+' '+kind+' '+failures.join(' '));
      await p.screenshot({type:'jpeg',quality:87,path:join(out,kind+'-'+lang+'.jpg')});
    }
    console.log('Previews',lang);
  }
} finally { await browser.close(); }
