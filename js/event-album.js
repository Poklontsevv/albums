import { formatUsd } from './money.js?v=ink261220b';
import { initI18n, currentLang, t } from './i18n.js?v=ink261220b';
import { sb, ready, currentUser, isGuest } from './sb.js?v=ink261220b';
import { wireCheckout, TIERS } from './checkout.js?v=ink261220b';
import { langPicker } from './ui.js?v=ink261220b';
import { qrSvg } from './qr.js?v=ink261220b';
import { trackLandingVisit, wireBuyClickTracking } from './landing-funnel.js?v=ink261220b';
import { wireDemo } from './guest-demo.js?v=ink261220b';

async function main() {
  // Old bookmarks used the homepage as the social search page.
  if (['/', '/index.html'].includes(location.pathname) && new URLSearchParams(location.search).has('q')) {
    location.replace('/social/' + location.search + location.hash);
    return;
  }
  const lang = await initI18n();
  document.title = t('ea_title');
  document.querySelectorAll('[data-i18n]').forEach(n => { n.textContent = t(n.dataset.i18n, { price: formatUsd(TIERS.small, lang) }); });
  document.querySelectorAll('[data-i18n-aria]').forEach(n => { n.setAttribute('aria-label', t(n.dataset.i18nAria)); });
  document.querySelectorAll('[data-i18n-n]').forEach(n => { n.textContent = t(n.dataset.i18nN, { n: n.dataset.n }); });
  const guides = document.querySelector('a[href="/guides/"]');
  if (guides && lang !== 'en') guides.href = '/' + lang + '/guides/';
  document.querySelector('#language-code').textContent = currentLang().split('-')[0].toUpperCase();
  document.querySelector('#language').append(langPicker());
  document.querySelector('#qr-demo').append(qrSvg('https://albums.ink/?lang=' + lang + '#demo', 240));
  wireDemo();
  for (const tier of Object.keys(TIERS)) {
    document.querySelector('#tier-' + tier + ' .amount').textContent = formatUsd(TIERS[tier], lang);
    document.getElementById('cta-' + tier).textContent = t('buy_plan', { plan: t('ea_tier_' + tier) });
  }
  wireBuyClickTracking(document);
  trackLandingVisit();
  wireCheckout(Object.keys(TIERS).map(k => 'cta-' + k), 'create-order');
  await ready();
  if (!currentUser() || isGuest()) return;
  document.querySelector('#account').textContent = t('my_albums');
  const [{ data: credits }, { data: mine }] = await Promise.all([
    sb.rpc('my_event_credits'),
    sb.rpc('my_event_albums'),
  ]);
  document.querySelector('#owned').hidden = !(Number(credits) || mine?.length);
}

main().catch(e => console.error('Event page', e?.name));
