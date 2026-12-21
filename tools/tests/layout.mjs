// Local, authenticated screens use fixture data. Also exercise native dialogs.
import { runSuite } from './browser-env.mjs';
import AxeBuilder from '@axe-core/playwright';
import assert from 'node:assert/strict';
import { event, owner } from './fixture.mjs';
import { LANGS } from '../../js/i18n.js';

const axe = async (page, name) => {
  const {violations} = await new AxeBuilder({page}).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
  for (const v of violations) {
    console.log('axe', name, v.id, v.nodes.length,
      v.nodes.slice(0,3).map(n => n.target.join(' ')).join(' / '), v.nodes[0].failureSummary.replace(/\s+/g,' ').slice(0,220));
  }
  return violations.length;
};

async function measure(p, lang, name) {
  const issues = [];
  for (const width of [320,390,768,1024,1440]) {
    await p.setViewportSize({width,height:width < 500 ? 760 : 900});
    // During a desktop-to-mobile resize Chromium can report the new
    // innerWidth while the flex layout still uses desktop padding/gaps.
    // Wait for the actual breakpoint, not a particular overflow result.
    await p.waitForFunction(w => {
      const row = document.querySelector('.ink-head .ink-row');
      if (innerWidth !== w || matchMedia('(max-width:720px)').matches !== (w <= 720)) return false;
      if (!row) return true;
      const gap = parseFloat(getComputedStyle(row).columnGap);
      return w <= 480 ? gap === 3 : w <= 720 ? gap === 5 : w <= 1140 ? gap === 9 : gap >= 16;
    }, width);
    const result = await p.evaluate(async () => {
      await document.fonts.ready;
      await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
      const doc = document.documentElement;
      const fails = [];
      if (doc.scrollWidth > window.innerWidth+1) fails.push('overflow ' + doc.scrollWidth);
      for (const el of document.querySelectorAll('dialog[open], header, .path-label, .voice-cta, .ink-row, .ink-login, .tier, .directory-filter, button, .compact-header a, .action, .price, .editor-actions, .start-option, .pay-primary')) {
        const rect = el.getBoundingClientRect();
        if (!rect.width || el.hidden) continue;
        if (el.scrollWidth > el.clientWidth + 4 && el.clientWidth > 8) {
          fails.push(el.tagName + '.' + el.className + ' (' + el.scrollWidth + '>' + el.clientWidth + ')');
        }
        if (el.closest('header, dialog[open]') && (rect.right > window.innerWidth + 1 || rect.left < -1)) fails.push('offscreen ' + el.className);
      }
      for (const el of document.querySelectorAll('[data-i18n]')) {
        if (el.textContent === el.dataset.i18n || /\{\w+\}/.test(el.textContent)) fails.push(el.dataset.i18n);
      }
      return {lang:doc.lang, fails};
    });
    if (result.lang !== lang) issues.push('lang ' + result.lang);
    if (result.fails.length) issues.push(width + ': ' + result.fails.slice(0,4).join(', '));
  }
  if (issues.length) console.log('layout',lang,name,issues.join(' / '));
  return issues.length;
}

await runSuite(async check => {
  for (const lang of Object.keys(LANGS)) {
    const prefix = lang === 'en' ? '' : '/' + lang;
    await check('layout ' + lang, {locale:lang,user:'owner',draft:true,paid:true,rpc:{
        get_album:{album:{id:event,title:'Mia & Leo',visibility:'private',is_event:true,author_id:owner},
          is_author:true,loose:[],chapters:[]},event_link:{token:'sample'},album_contributors:[],
      }}, async ({p,go}) => {
      let issues = 0;
      for (const [path,selector] of [
        ['/', '#path-qr'], ['/personal/', '.voice-rec:enabled'], ['/social/', '.feed-tabs'],
        ['/qr/', '#owned:visible'], ['/qr/#demo','.demo[open]'], ['/pricing.html','#pro-cta:enabled'],
        ['/event.html','#create-event'], ['/event.html#create','.event-create-form'],
        ['/start.html','.album-link'], ['/editor.html','#choose-files:enabled'], ['/join.html?t=test','.drop'],
        [prefix + '/wedding-photo-challenge/','#print-cards'],[prefix + (prefix?'/terms/':'/terms'),'.policy-nav'],
        [prefix + '/guides/','.compact-header'], [prefix + '/guides/qr-code-for-photo-sharing/','.compact-header'],
      ]) {
        await go(path);
        await p.waitForSelector(selector);
        issues += await measure(p,lang,path);
      }
      await go('/event.html?id=' + event);
      await p.click('.change-invite summary');
      issues += await measure(p,lang,'guest link');
      await p.click('[data-act=reset-link]');
      await p.waitForSelector('dialog.replace-link[open]');
      issues += await measure(p,lang,'replace guest link');
      assert.equal(issues,0);
    });
  }
  for (const [path,selector,user] of [
    ['/', '#path-qr'],['/personal/', '.voice-rec:enabled'],['/social/', '.feed-tabs'],
    ['/qr/', '#cta-small:enabled'],['/qr/#demo','dialog.demo[open]'],['/qr/#buy','#cta-small:enabled'],
    ['/start.html','.create-google'],['/start.html','.album-link','owner'],['/editor.html','.create-google'],
    ['/editor.html','#choose-files:enabled','owner'],['/join.html?t=abc','.guest-choice'],['/join.html?t=xyz','.drop','guest'],
    ['/wedding-photo-challenge/','#print-cards'],['/ru/terms/','.policy-nav'],['/privacy','.policy-nav'],
    ['/pt-BR/guides/private-photo-sharing-for-couples/','.guide-secondary'],['/ru/guides/wedding-photo-scavenger-hunt/','.guide-secondary'],
    ['/pricing.html','#pro-cta:enabled'],['/guides/','.compact-header'],['/guides/qr-code-for-photo-sharing/','.compact-header'],
    ['/event-thanks.html','[data-state=manual]:visible'],['/event.html','.side-card','owner'],['/event.html#create','.event-create-form','owner'],
  ]) {
    await check('accessibility ' + path + ' ' + (user || 'guest'), {user,draft:true,paid:true}, async ({p,go}) => {
      await go(path);
      await p.waitForSelector(selector);
      if (path === '/qr/#buy') { await p.click('#cta-small'); await p.waitForSelector('.pay-dialog'); }
      await p.evaluate(() => document.fonts.ready);
      assert.equal(await axe(p,path),0);
    });
  }
});
