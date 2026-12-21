import assert from 'node:assert/strict';
import { runSuite } from './browser-env.mjs';
import jsQR from 'jsqr';
import { LANGS, publicPath } from '../../js/i18n.js';

const langs = Object.keys(LANGS);
async function checkHeader(p,lang) {
  const picker = p.locator('#language select');
  await picker.waitFor({state:'attached'});
  assert.equal(await picker.inputValue(),lang);
  assert.equal(await p.getAttribute('html','lang'),lang);
  assert.equal(await p.getAttribute('.ink-brand','href'),publicPath('/',lang));
  assert.equal(await p.getAttribute('.ink-links .ink-feed','href'),'/social/');
  await p.evaluate(()=>document.fonts.ready);
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth > innerWidth+1),false);
  assert.doesNotMatch(await p.title(),/\{\w+\}/);
}
async function switchTo(p,lang,path) {
  await Promise.all([
    p.waitForURL(u=>u.pathname+u.search+u.hash===publicPath(path,lang)),
    p.locator('#language select').selectOption(lang),
  ]);
  await checkHeader(p,lang);
}

await runSuite(async check => {
  for (const [i,lang] of langs.entries()) {
    const other = langs[(i+1)%langs.length];
    const width = [320,390,1080,1440,360,768][i%6];
    const here = path=>publicPath(path,lang);
    const copy = (await import('../../js/i18n/'+lang+'.js')).default;
    await check(lang+' localized entry, commerce and policies',{locale:lang==='en'?lang:other,width}, async ({p,go,requests})=>{
      await go(here('/'));
      await checkHeader(p,lang);
      assert.equal(await p.getAttribute('#path-free','href'),here('/personal/'));
      assert.equal(await p.getAttribute('#path-qr','href'),here('/qr/'));
      await p.click('#path-free');
      await checkHeader(p,lang);
      assert.equal(await p.textContent('h1'),copy.voice_title);
      await p.locator('.voice-cta').first().click();
      await p.waitForSelector('.create-fine');
      assert.equal(await p.getAttribute('.create-fine a','href'),here('/privacy'));
      await p.locator('.create-fine a').first().click();
      await p.waitForSelector('.policy-nav');
      await checkHeader(p,lang);
      assert.equal(await p.getAttribute('.policy-nav [aria-current]','href'),here('/privacy'));
      await p.click('.policy-nav a:last-child');
      await checkHeader(p,lang);
      assert.match(await p.innerText('main'),/PayPal/);
      if (lang!=='en') {
        await p.click('.doc-english');
        await checkHeader(p,'en');
        await switchTo(p,lang,'/refunds');
      }
      await p.locator('.policy-footer a').first().click();
      await checkHeader(p,lang);
      assert.equal(await p.textContent('h1'),copy.foot_pricing);
      await go(here('/qr/#buy'));
      await checkHeader(p,lang);
      await switchTo(p,other,'/qr/#buy');
      await p.waitForSelector('#cta-small:enabled');
      assert.equal(requests('/create-order').length,0);
      assert.equal(requests('/create-subscription').length,0);
    });
    await check(lang+' personal guides open the localized private editor directly',{locale:other,width},async({p,go})=>{
      for(const slug of ['online-photo-album-free','private-photo-sharing-for-couples']) {
        await go(here('/guides/')+slug+'/');
        await p.waitForSelector('#language select',{state:'attached'});
        assert.equal(await p.getAttribute('.guide-secondary','href'),here('/personal/'));
        await p.locator('.guide-next a').first().click();
        await p.waitForSelector('.create-google');
        assert.equal(new URL(p.url()).pathname,'/editor.html');
        assert.equal(await p.getAttribute('html','lang'),lang);
        assert.equal(await p.textContent('h1'),copy.free_action);
      }
    });
    await check(lang+' guides about family photos and graduation offer both paths',{locale:other,width},async({p,go,requests})=>{
      for(const slug of ['shared-photo-album-iphone-android','graduation-party-photo-display-ideas']) {
        await go(here('/guides/')+slug+'/');
        await p.waitForSelector('#language select',{state:'attached'});
        assert.equal(await p.getAttribute('.guide-next a:first-child','href'),here('/qr/#demo'));
        const link=p.locator('.guide-next .guide-secondary');
        assert.equal(await link.innerText(),copy.path_personal_title+' →');
        assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
        await link.click();
        await checkHeader(p,lang);
        assert.equal(await p.textContent('h1'),copy.voice_title);
      }
      await go(here('/guides/')+'christmas-party-photo-booth-ideas/');
      await p.locator('.guide-next a').click();
      await p.waitForSelector('#demo-title');
      assert.equal(await p.innerText('#demo-title'),copy.demo_album);
      assert.equal(requests('/create-order').length,0);
    });
    await check(lang+' wedding guide to editable local cards and guest demo',{locale:other,width:320},async({p,go,all})=>{
      await go(here('/guides/')+'wedding-photo-scavenger-hunt/?utm_source=threads&utm_medium=social');
      await p.waitForSelector('#language select',{state:'attached'});
      await p.locator('.guide-next a').first().click();
      await p.waitForSelector('#print-cards');
      await checkHeader(p,lang);
      assert.equal(await p.textContent('h1'),copy.hunt_title);
      assert.equal(await p.getAttribute('.follow a','href'),here('/qr/#demo'));
      const text = ()=>p.locator('.print-card li span').allTextContents();
      const original = await text();
      assert.equal(new Set(original).size,12);
      const before=all.length;
      const unsafe = '<img src=x onerror=foo()> ABC';
      await p.fill('#dedicate',unsafe);
      await p.click('#edit');
      await p.locator('.print-card input').first().fill(unsafe);
      await p.locator('.print-card input').first().press('Enter');
      assert.equal(await p.locator('.print-card input').nth(1).evaluate(n=>n===document.activeElement),true);
      await p.locator('.print-card input').nth(1).press('Escape');
      assert.equal(await p.locator('.print-card img').count(),0);
      assert.deepEqual(await p.locator('.dedication').allTextContents(),Array(4).fill(unsafe));
      await p.click('#shuffle');
      const mixed=await text();
      for(const [i,value] of mixed.entries()) assert(!original.slice(3*Math.floor(i/3),3*Math.floor(i/3)+3).includes(value));
      assert.deepEqual([...mixed].sort(),[unsafe,...original.slice(1)].sort());
      assert.equal(await p.evaluate(()=>JSON.stringify(localStorage).includes('onerror=foo')),false);
      await p.evaluate(()=>{window.print=()=>{document.title='Printed';};});
      await p.click('#print-cards');
      assert.equal(await p.title(),'Printed');
      await p.emulateMedia({media:'print'});
      await p.setViewportSize({width:706,height:940});
      assert.equal(await p.locator('#shell').isVisible(),false);
      assert.equal(await p.locator('.follow').isVisible(),false);
      assert.equal(await p.locator('.print-card:visible').count(),4);
      assert.equal(await p.locator('.print-card li span:visible').count(),12);
      assert(await p.locator('#cards').evaluate(e=>e.scrollHeight<=e.clientHeight+1));
      assert.equal(all.length,before,'Editing must not make API calls');
      await p.emulateMedia({media:'screen'});
      await p.click('.follow a');
      await p.waitForSelector('.demo[open]');
      assert.equal(await p.innerText('#demo-title'),copy.demo_album);
      const attribution=await p.evaluate(()=>JSON.parse(localStorage.getItem('albums_first_touch')));
      assert.equal(attribution.utm.utm_source,'threads');
      assert.equal(attribution.landing,here('/guides/')+'wedding-photo-scavenger-hunt/');
    });
  }
  await check('social previews link to the guest demo in their own language',{},async ({p,go})=>{
    await go('/');
    for (const lang of langs) {
      const pixels = await p.evaluate(async locale=>{
        const img = new Image();
        img.src='/img/og/products/qr-'+locale+'.jpg';
        await img.decode();
        if (img.width!==1200 || img.height!==630) return null;
        const c=document.createElement('canvas');
        c.width=220; c.height=260;
        const context=c.getContext('2d');
        context.drawImage(img,-640,-320);
        return Array.from(context.getImageData(0,0,c.width,c.height).data);
      },lang);
      assert.ok(pixels);
      const data=jsQR(Uint8ClampedArray.from(pixels),220,260)?.data;
      assert.equal(data,'https://albums.ink'+publicPath('/qr/#demo',lang),lang);
    }
  });
  await check('untrusted query parameters do not cross language switches',{locale:'fr',width:320},async({p,go})=>{
    await go('/ru/qr/?token=fixture&next=https://example.test&lang=fr#buy');
    await checkHeader(p,'ru');
    await switchTo(p,'de','/qr/#buy');
    await go('/fr/personal/#voice');
    await switchTo(p,'en','/personal/#voice');
    await go('/pt-BR/wedding-photo-challenge/?utm_source=threads&utm_medium=social');
    await switchTo(p,'ru','/wedding-photo-challenge/');
  });
});
