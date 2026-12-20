import { formatUsd } from './money.js?v=ink261220b';
import { sb, currentUser, currentProfile, isGuest } from './sb.js?v=ink261220b';
import { $, el, icon, mountShell, t, currentLang } from './ui.js?v=ink261220b';
import { signInPanel } from './first-album.js?v=ink261220b';

function row(album, draft) {
  const href = (draft ? '/editor.html?id=' : '/album.html?id=') + encodeURIComponent(album.id);
  const title = !album.title || (draft && album.title === 'Untitled album') ? t('draft_untitled') : album.title;
  return el('a', { class: 'album-link', href },
    icon(draft ? 'grid' : album.visibility === 'private' ? 'lock' : 'grid', 21),
    el('span', {}, title),
    el('b', {}, t(draft ? 'edit' : 'open_album'), ' →'));
}

function choices(hasEvent) {
  return el('div', { class: 'start-options' },
    el('a', { class: 'start-option', href: '/editor.html' },
      el('div', { class: 'option-glyph' }, icon('plus', 24)),
      el('h2', {}, t('personal_name')),
      el('p', {}, t('personal_reason')),
      el('strong', {}, t('start_new'), ' →')),
    el('a', { class: 'start-option', href: hasEvent ? '/event.html' : '/#demo' },
      el('div', { class: 'option-glyph' }, icon('qr', 24)),
      el('h2', {}, t('event_name')),
      el('p', {}, hasEvent ? t('ea_owned_d') : t('event_reason') + ' ' + t('price_hint', { price: formatUsd('39.99', currentLang()) })),
      el('strong', {}, t(hasEvent ? 'ea_owned_use' : 'create_event'), ' →')));
}

async function workspace() {
  await mountShell('workspace', { compact: true });
  document.title = t('my_albums') + ' · Albums.ink';
  const app = $('#app');
  if (!currentUser() || isGuest()) {
    app.append(signInPanel(false));
    return;
  }
  const owner = currentUser().id;
  const mine = () => sb.from('albums').select('id,title,visibility,created_at')
    .eq('author_id', owner).eq('is_event', false).is('event_source_id', null);
  const drafts = el('section', { class: 'workspace-list', hidden: true });
  const published = el('section', { class: 'workspace-list', hidden: true });
  const h1 = el('h1', {}, t('my_albums'));
  const picker = choices(false);
  app.append(h1, drafts, picker, published);
  const [pending, albums, credits, events, shared] = await Promise.all([
    mine().is('published_at', null).order('created_at', { ascending: false }).limit(5),
    mine().not('published_at', 'is', null).order('published_at', { ascending: false }).limit(5),
    sb.rpc('my_event_credits'), sb.rpc('my_event_albums'), sb.rpc('my_shared_albums'),
  ]);
  if (currentUser()?.id !== owner) return location.reload();
  const paid = Number(credits.data) > 0 || events.data?.length;
  if (paid) picker.replaceWith(choices(true));
  if (pending.data?.length) {
    drafts.append(el('h2', {}, t('draft_resume')), ...pending.data.map(a => row(a, true)));
    drafts.hidden = false;
  }
  if (albums.data?.length) {
    published.append(el('h2', {}, t('nav_albums')), ...albums.data.map(a => row(a, false)));
    published.hidden = false;
  }
  const invited = (shared.data || []).filter(a => a.role === 'editor' && a.visibility !== 'private').slice(0,5);
  if (invited.length) {
    app.append(el('section', {class:'workspace-list'}, el('h2', {}, t('shared_albums')),
      ...invited.map(a => row(a, !a.published_at))));
  }
  if (pending.error || albums.error || events.error || credits.error || shared.error) {
    app.append(el('p', { class: 'load-issue', role: 'alert' },
      t('net_error_text'), ' ', el('button', { class: 'btn btn-ghost', onclick: () => location.reload() }, t('net_error_retry'))));
  } else if (!paid && !invited.length && !pending.data?.length && !albums.data?.length) h1.textContent = t('new_welcome');
  const me = currentProfile();
  app.append(el('nav', { class: 'workspace-nav' },
    me && el('a', { class: 'create-link', href: '/profile.html?u=' + encodeURIComponent(me.username) }, t('nav_profile'), ' →'),
    el('a', { class: 'create-link', href: '/friends.html' }, t('nav_friends'), ' →'),
    el('a', { class: 'create-link', href: '/social/' }, t('nav_social'), ' →')));
}

workspace();
