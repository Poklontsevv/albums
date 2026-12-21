// Редактор альбома: медиа, главы, обложка, видимость (включая «друзьям кроме…»).
import { sb, currentUser, isAuthed, isGuest } from './sb.js?v=ink261221b';
import { signInPanel } from './first-album.js?v=ink261221b';
import { CATEGORIES } from './config.js?v=ink261221b';
import { el, $, clear, mountShell, toast, icon, emptyState, avatarImg, t, modal, thumbEl } from './ui.js?v=ink261221b';
import { uploadMedia, kindOf, backfillPoster } from './upload.js?v=ink261221b';
import { createStoryEditor, storySettingsBox } from './storyeditor.js?v=ink261221b';

// Колонки album_media: media — сам файл, voice — голосовая заметка кадра.
// Сами поля строки — звёздочкой: так приходит и mod_hold (058: кадр ждёт
// модератора), а до применения миграции запрос не падает на неизвестной колонке.
const AM_COLS = '*,media:media_id(*),voice:voice_media_id(storage_path,duration_seconds)';

const app = $('#app');
let albumId = new URLSearchParams(location.search).get('id');
let album = null;          // строка albums
let items = [];            // album_media + вложенный media
let texts = [];            // album_texts — текстовые блоки истории
let galleries = [];        // album_galleries — галереи (могут нести голосовую)
let chapters = [];         // album_chapters
let friends = [];          // для «кроме»
let excluded = new Set();  // username'ы исключённых
let saving = false;
let busy = 0;              // файлов в обработке/загрузке прямо сейчас
let sharedAllowed = true;
let collaborators = [];    // соавторы альбома
let collabSlots = null;    // {used, max, left, plan} — сколько мест осталось (RPC 047)
let isOwner = true;        // владелец или соавтор (у соавтора прав меньше)
let storyEd = null;        // блочный редактор истории (storyeditor.js)
let storyBox = null;       // блок «История»: сводка и переключатель источника

// Контекст, который storyeditor.js получает от этого модуля.
const storyCtx = () => ({
  ensureAlbum,
  getState: () => ({ items, texts, galleries, chapters, album }),
  busyInc: () => { busy++; refreshBusy(); },
  busyDec: () => { busy--; refreshBusy(); },
  storyRefresh: () => storyBox?.refresh(),
  onDraw: renderStrip,
  onCover: (mid) => { if (album) album.cover_media_id = mid; },
});

let creating = null;
let settingsReady = true;
let storedExclusions = new Map();
let pendingUploads = Promise.resolve();
let touched = false;
let actor = null;

(async function main() {
  await mountShell('editor', { compact: true });
  document.title = (albumId ? t('edit_album') : t('free_action')) + ' · Albums.ink';
  if (!isAuthed() || isGuest()) {
    app.append(signInPanel(true));
    return;
  }
  actor = currentUser().id;
  const mf = await sb.rpc('my_friends');
  friends = mf.data?.friends || [];
  if (albumId) {
    const [a, ch, im, tx, gl, co] = await Promise.all([
      sb.from('albums').select('*').eq('id', albumId).single(),
      sb.from('album_chapters').select('*').eq('album_id', albumId).order('position'),
      sb.from('album_media').select(AM_COLS).eq('album_id', albumId).order('position'),
      sb.from('album_texts').select('*').eq('album_id', albumId).order('position'),
      sb.from('album_galleries').select('id,voice_media_id,voice:voice_media_id(storage_path,duration_seconds)').eq('album_id', albumId),
      sb.from('album_collaborators').select('user_id,role,profiles:user_id(username,display_name,avatar_url,plan)').eq('album_id', albumId),
    ]);
    if (a.error || !a.data) { app.append(emptyState(t('album_not_found'), t('album_not_found_text'))); return; }
    if ([ch, im, tx, gl, co].some(r => r.error)) return retry();
    album = a.data; chapters = ch.data || []; items = im.data || [];
    texts = tx.data || []; galleries = gl.data || [];
    isOwner = album.author_id === actor;
    sharedAllowed = !album.is_event && !album.event_source_id && !album.published_at &&
      (co.data || []).every(r => r.role === 'editor' && !!r.profiles?.username);
    if (!isOwner && ((!album.is_event && album.visibility === 'private') ||
        !co.data?.some(r => r.user_id === actor && r.role === 'editor'))) {
      app.append(emptyState(t('album_not_found'), t('album_not_found_text')));
      return;
    }
    collaborators = (co.data || []).map(r => r.profiles).filter(Boolean);
    if (isOwner) {
      const ex = await sb.from('album_exceptions').select('user_id').eq('album_id', albumId);
      if (ex.error || (mf.error && album.visibility === 'friends')) return retry();
      if (ex.data?.length) {
        const ids = ex.data.map(r => r.user_id);
        const p = await sb.from('profiles').select('id,username').in('id', ids);
        if (p.error || p.data?.length !== ids.length) return retry();
        storedExclusions = new Map(p.data.map(r => [r.username, r.id]));
        excluded = new Set(storedExclusions.keys());
      }
    }
  }
  render();
  if (location.hash === '#audience') {
    $('#audience')?.scrollIntoView({ block: 'center' });
    $('#audience input:checked')?.focus({ preventScroll: true });
  }
  addEventListener('beforeunload', e => {
    if (busy || touched || saving) {
      e.preventDefault();
      e.returnValue = '';
    }
  });
})().catch(retry);

function retry() {
  settingsReady = false;
  app.replaceChildren(emptyState(t('editor_retry'), '',
    el('button', { class: 'btn btn-ghost', onclick: () => location.reload() }, t('net_error_retry'))));
}

// Parallel uploads and the optional date/story tools share a single insert.
// The first insert is always private, even if the author selected public
// before choosing the files. The final save applies the chosen audience.
async function ensureAlbum() {
  if (!settingsReady || !actor || actor !== currentUser()?.id || isGuest()) throw new Error(t('editor_retry'));
  if (albumId) return albumId;
  if (creating) return creating;
  creating = createAlbum();
  try { return await creating; }
  finally { creating = null; }
}

async function createAlbum() {
  const { data, error } = await sb.from('albums').insert({
    author_id: actor,
    title: ($('#f-title')?.value || '').trim() || t('draft_untitled'),
    visibility: 'private',
  }).select().single();
  if (error || !data?.id) throw error || new Error(t('save_error'));
  album = data;
  albumId = data.id;
  const url = new URL('/editor.html', location.origin);
  url.searchParams.set('id', albumId);
  history.replaceState(null, '', url.href);
  refreshStatus();
  return albumId;
}

function currentVisibility() {
  const v = document.querySelector('input[name=vis]:checked')?.value || album?.visibility || 'private';
  // can_view_album (028) allows invited editors on unpublished drafts
  // when visibility is not 'private'. Everyone else requires published_at.
  // Never use this option for previously published content or guest events.
  if (v === 'shared' && sharedAllowed) return { base: 'friends', shared: true };
  if (v === 'friends_except') return { base: 'friends', except: true };
  return { base: v, except: false };
}

/* ---------------------------------------------------------------- render */
function stepTitle(n, key) {
  return el('h2', { class: 'step-heading' }, el('span', { 'aria-hidden': 'true' }, String(n)), t(key));
}

// A large batch must not push the audience and save controls down by one
// entire editor per photo. Keep the full block editor behind the preview.
function renderStrip(urls) {
  const details = $('#media-settings');
  if (!details) return;
  const total = items.length + texts.length;
  if (total && app.classList.contains('upload-start')) {
    app.classList.remove('upload-start');
    $('#upload-welcome')?.remove();
    $('#editor-text').textContent = t('text_add');
    $('#choose-files .upload-invite')?.remove();
  }
  details.hidden = total === 0;
  const voice = $('#voice-tools');
  if (voice) voice.hidden = !isOwner || !items.some(i => ['photo', 'video'].includes(i.media?.kind));
  $('#editor-text').hidden = total > 0;
  $('#choose-files').classList.toggle('filled', total > 0);
  $('#preview-count').textContent = t('media_section') + ' · ' + total;
  const strip = clear($('#quick-preview'));
  for (const item of [...items].sort((a, b) => a.position - b.position).slice(0, 4)) {
    const media = item.media || {};
    const path = media.thumb_path || media.storage_path;
    const cell = el('span', { class: 'quick-thumb' });
    if (path && urls[path] && (media.kind === 'photo' || media.thumb_path)) {
      const img = thumbEl(path, urls[path], 'photo', '');
      if (img) cell.append(img);
    } else cell.append(icon(media.kind === 'audio' ? 'mic' : 'grid', 22));
    if (item.is_private || item.mod_hold) cell.append(el('span', { class: 'thumb-privacy' }, icon('lock', 14)));
    strip.append(cell);
  }
  if (!items.length && texts.length) {
    strip.append(el('span', { class: 'text-sample', text: texts[0].body || t('text_block') }));
  }
  if (total > 4) strip.append(el('span', { class: 'quick-thumb' }, '+' + (total - 4)));
}

function render() {
  clear(app);
  const existing = !!album?.published_at;
  const starting = !albumId;
  if (starting) {
    app.classList.add('upload-start');
    const first = new URLSearchParams(location.search).get('first') === '1';
    app.append(el('div', { id:'upload-welcome' },
      el('h1', { text:t(first ? 'upload_first' : 'new_album_title') }),
      el('p', { text:t('upload_lead') })));
  }
  const titleKey = existing || !isOwner ? 'edit_album' : albumId ? 'draft_resume' : 'new_album_title';
  if (existing) app.append(el('a', { class: 'back', href: '/album.html?id=' + encodeURIComponent(albumId) },
    icon('back', 16, { sw: 2 }), t('back_to_album')));
  app.append(el('h1', { text: t(titleKey) }));
  if (isOwner && !existing) app.append(el('p', { class: 'editor-intro' },
    t(albumId ? 'resume_help' : 'private_start')));

  const cols = el('div', { class: 'editor-cols' });
  const left = el('div', { class: 'editor-main' });
  const right = el('div', { class: 'editor-side' });
  cols.append(left, right);
  app.append(cols);

  const fileInput = el('input', {
    type: 'file', multiple: 'multiple', hidden: true, 'aria-label': t('step_photos'),
    accept: 'image/*,.heic,.heif,video/*,audio/*',
    onchange: e => { addFiles([...e.currentTarget.files]); e.currentTarget.value = ''; },
  });
  const drop = el('button', {
    type: 'button', class: 'drop', id: 'choose-files',
    onclick: () => fileInput.click(),
    ondragover: e => { e.preventDefault(); drop.classList.add('over'); },
    ondragleave: () => drop.classList.remove('over'),
    ondrop: e => { e.preventDefault(); drop.classList.remove('over'); addFiles([...e.dataTransfer.files]); },
  }, el('span', { class: 'drop-plus' }, icon('plus', 24)),
     el('strong', { class: 'choose-wide', text: t('drop_hint') }),
     el('strong', { class: 'choose-small', text: t('choose_files') }),
     el('small', { text: t('drop_formats') }));
  if (starting) {
    drop.append(el('span', { class:'upload-invite' },
      el('span', { class:'upload-prints', 'aria-hidden':'true' }, el('i'), el('i'), el('i')),
      el('span', { id:'upload-label' }, icon('plus',23), t('upload_button')),
      el('span', { class:'upload-drag', text:t('upload_drop') }),
      el('span', { id:'draft-safety' }, icon('lock',15),t('upload_private'))));
  }
  const progress = el('div', { id: 'upload-progress', role: 'status', 'aria-live': 'polite' });
  const problem = el('div', { id: 'upload-error', role: 'alert', hidden: true });
  left.append(stepTitle(1, 'step_photos'), fileInput, drop, progress, problem);

  const title = el('input', { class: 'input', id: 'f-title', maxlength: '120',
    placeholder: t('f_title_ph'), value: !existing && ['Untitled album', t('draft_untitled')].includes(album?.title) ? '' : album?.title || '',
    oninput: () => { touched = true; title.removeAttribute('aria-invalid'); },
  });
  const titleHead = stepTitle(2, 'step_name');
  titleHead.id = 'name-prompt';
  title.setAttribute('aria-labelledby', titleHead.id);


  const mlist = el('div', { class: 'mlist', id: 'mlist' });
  const strip = el('details', { id: 'media-settings', hidden: true },
    el('summary', {}, el('span', { id: 'quick-preview', 'aria-hidden': 'true' }),
      el('span', { class: 'review-link' }, el('span', { id: 'preview-count' }), t('edit'))),
    mlist);
  const addText = el('button', {
    class: 'text-album', id: 'editor-text', type: 'button', onclick: () => storyEd.addText(),
  }, t(starting ? 'upload_text' : 'text_add'));
  const voice = el('div', { id:'voice-tools', hidden:true },
    el('button', { type:'button', onclick:openStory }, icon('mic',19), t('album_add_voice')),
    el('span', { text:t('voice_next') }));
  left.append(strip, addText, voice, titleHead, title);
  storyEd = createStoryEditor(mlist, storyCtx());
  storyEd.draw();
  fillMissingPosters();

  const extras = el('details', { class: 'extras', open: existing && !!(chapters.length || album?.description) },
    el('summary', {}, t('more_options')));
  extras.append(el('div', { class: 'form-row' },
    el('label', { class: 'label', for: 'f-desc', text: t('f_desc') }),
    el('textarea', { class: 'textarea', id: 'f-desc', maxlength: '2000', placeholder: t('f_desc_ph'),
      oninput: () => { touched = true; } }, album?.description || '')));

  const catSel = el('select', { class: 'select', id: 'f-cat', onchange: () => { touched = true; } },
    el('option', { value: '' }, '—'),
    ...CATEGORIES.map(c => el('option', { value: c, selected: album?.category === c ? 'selected' : null }, t('cat_' + c))));
  extras.append(el('div', { class: 'form-row' }, el('label', { class: 'label', for: 'f-cat', text: t('f_category') }), catSel));
  if (isOwner) extras.append(datesBox());
  left.append(extras);

  /* ---- история: голосовые, источник, редактор меток рассказа ---- */
  async function openStory() {
    await ensureAlbum();
    const media = items.map(it => ({
      am_id: it.id, id: it.media?.id, kind: it.media?.kind,
      path: it.media?.storage_path, thumb: it.media?.thumb_path, caption: it.caption,
    }));
    const { openNarrationEditor } = await import('./narration.js?v=ink261221b');
    openNarrationEditor(albumId, media);
  }
  storyBox = storySettingsBox(storyCtx(), openStory);
  extras.append(storyBox.node);

  /* ---- главы ---- */
  const chapHead = el('div', { class: 'section-head', style: 'margin:40px 0 16px' },
    el('h2', { text: t('chapters') }),
    el('div', { class: 'rowx' },
      el('button', { class: 'btn btn-ghost btn-sm', onclick: autoChapters }, t('auto_chapters')),
      el('button', { class: 'btn btn-ghost btn-sm', onclick: addChapter }, t('add_chapter'))));
  extras.append(chapHead);
  const clist = el('div', { id: 'clist' });
  extras.append(clist);
  drawChapters(clist);

  if (isOwner) right.append(stepTitle(3, 'step_share'), visibilityBox());
  else right.append(el('div', { class: 'side-card' },
    el('div', { class: 'label', text: t('collab_note_title') }),
    el('div', { class: 'muted', text: t('collab_note_text') })));
  right.append(actionsBox());
  const sharing = el('details', { class: 'extras collaborators', open: collaborators.length > 0 },
    el('summary', {}, t('collaborators')), collaboratorsBox());
  right.append(sharing);
  if (isOwner && album?.is_event) right.append(eventBox());
  refreshStatus();
}

/* ---------------------------------------------------------------- ссылка на дозагрузку */
/**
 * Гостевая ссылка живёт не здесь: она входит в платный «общий альбом события»
 * и настраивается на event.html вместе с постоянным QR. Раньше её мог выпустить
 * владелец любого альбома прямо отсюда — то есть платная возможность
 * раздавалась даром. Здесь остался только указатель на неё.
 */
function eventBox() {
  const isEvent = !!album?.is_event;
  const box = el('div', { class: 'side-card', style: 'margin-top:18px' },
    el('div', { class: 'label', text: t('invite_title') }),
    el('div', { class: 'muted', style: 'font-size:14px;line-height:1.5;margin-top:6px',
      text: isEvent ? t('ev_editor_is_event') : t('ev_editor_hint') }));

  box.appendChild(el('a', {
    class: 'btn btn-ghost btn-sm', style: 'width:100%;margin-top:12px',
    href: isEvent && albumId ? `event.html?id=${albumId}` : '/',
  }, icon('link', 16, { sw: 2 }), isEvent ? t('ev_editor_open') : t('ev_editor_learn')));
  return box;
}

/* ---------------------------------------------------------------- соавторы */

/**
 * Сколько мест осталось. Считает база (миграция 047), а не клиент: правило
 * про потолок тарифа и неучастие гостей события живёт в одном месте, иначе
 * вторая копия разойдётся с первой при первой же смене тарифов.
 */
async function loadCollabSlots() {
  const { data } = await sb.rpc('album_collab_slots', { p_album: albumId || null });
  collabSlots = data || null;
}

function collaboratorsBox() {
  const box = el('div', { class: 'side-card', style: 'margin-top:18px' },
    el('div', { class: 'label', text: t('collaborators') }));
  const list = el('div', { class: 'stack', style: 'margin-top:10px' });

  const draw = () => {
    clear(list);
    if (!collaborators.length) {
      list.appendChild(el('div', { class: 'muted', style: 'font-size:14px',
        text: t('collab_empty') }));
    }
    collaborators.forEach(c => {
      const row = el('div', { style: 'display:flex;gap:10px;align-items:center' },
        avatarImg(c.avatar_url, c.display_name, 32, c.plan === 'pro'),
        el('div', { style: 'flex:1;min-width:0;font-size:15px', text: c.display_name || c.username }));
      if (isOwner) {
        row.appendChild(el('button', {
          class: 'mini danger', onclick: async e => {
            const remove = e.currentTarget;
            if (saving || busy || remove.disabled) return;
            remove.disabled = true;
            busy++;
            refreshBusy();
            try {
              const r = await sb.rpc('album_collaborator_remove', { p_album: albumId, p_username: c.username });
              if (r.error) throw r.error;
              collaborators = collaborators.filter(x => x.username !== c.username);
              draw();
              await drawFoot();
            } catch {
              toast(t('save_error'));
            } finally {
              busy--;
              remove.disabled = false;
              refreshBusy();
              refreshStatus();
            }
          },
        }, t('remove')));
      }
      list.appendChild(row);
    });
  };
  draw();
  box.appendChild(list);

  if (isOwner) {
    // Счётчик мест и подсказка под ним перерисовываются после каждого
    // добавления и удаления, поэтому живут в отдельном узле.
    const foot = el('div', { style: 'margin-top:12px' });
    box.appendChild(foot);

    // Список строится заново при каждой перерисовке: снятый соавтор должен
    // вернуться в выбор, а добавленный — из него пропасть.
    const makePicker = () => {
      const pick = el('select', { id: 'friend-invite', 'aria-label': t('add_friend_opt'), class: 'select', style: 'height:40px;font-size:14.5px' },
        el('option', { value: '' }, t('add_friend_opt')));
      friends.forEach(f => {
        if (collaborators.some(c => c.username === f.username)) return;
        pick.appendChild(el('option', { value: f.username }, f.name || f.username));
      });
      pick.onchange = async (e) => {
        const u = e.currentTarget.value;
        e.currentTarget.value = '';
        if (!u || saving || pick.disabled) return;
        pick.disabled = true;
        busy++;
        refreshBusy();
        try {
          await ensureAlbum();
          const r = await sb.rpc('album_collaborator_add', { p_album: albumId, p_username: u });
          if (r.error) throw r.error;
          const f = friends.find(x => x.username === u);
          collaborators.push({ username: u, display_name: f?.name || u, avatar_url: f?.avatar });
          draw();
          await drawFoot();
          toast(t('collab_added'));
        } catch (err) {
          // Потолок тарифа приходит с hint 'collab_limit:<план>' (миграция 045):
          // по нему показываем локализованный текст, остальное — как раньше.
          const lim = /^collab_limit:(free|pro)$/.exec(err.hint || '');
          toast(lim ? t(lim[1] === 'pro' ? 'collab_limit_pro' : 'collab_limit_free')
                    : (err.message || t('collab_add_error')));
          await drawFoot();
        } finally {
          busy--;
          refreshBusy();
          refreshStatus();
        }
      };
      return pick;
    };

    /**
     * Мест не осталось — выпадающий список убираем совсем: предлагать выбор,
     * который заведомо кончится ошибкой, хуже, чем не предлагать его вовсе.
     * На бесплатном тарифе вместо него ссылка на тарифы.
     */
    var drawFoot = async () => {
      await loadCollabSlots();
      clear(foot);
      const s = collabSlots;
      if (s) {
        foot.appendChild(el('div', {
          class: 'muted', style: 'font-size:13px;margin-bottom:8px',
          text: t('collab_slots', { left: s.left, max: s.max }),
        }));
      }
      if (s && s.left <= 0) {
        foot.appendChild(el('div', {
          style: 'font-size:13.5px;line-height:1.45',
          text: t(s.plan === 'pro' ? 'collab_limit_pro' : 'collab_limit_free'),
        }));
        if (s.plan !== 'pro') {
          foot.appendChild(el('a', {
            class: 'btn btn-ghost btn-sm', style: 'margin-top:10px', href: 'pricing.html',
          }, t('ev_see_pricing')));
        }
        return;
      }
      foot.append(friends.length ? makePicker() : el('a', {
        class: 'create-link', href: '/friends.html', target: '_blank', rel: 'noopener noreferrer',
      }, t('add_friend'), ' ↗'), el('p', { id: 'private-collab-note', class: 'muted', text: t('editor_collab') }), el('div', {
        class: 'muted', style: 'font-size:13px;margin-top:8px;line-height:1.4',
        text: friends.length ? t('collab_only_friend')
                             : t('collab_need_friends'),
      }));
      refreshStatus();
    };
    drawFoot();
  }
  return box;
}

/* ---------------------------------------------------------------- медиа */
const STAGE_TEXT = {
  get converting() { return t('stage_heic'); },
  get transcoding() { return t('stage_video'); },
  get processing() { return t('stage_processing'); },
  get uploading() { return t('stage_uploading'); },
};

function addFiles(files) {
  if (!files.length || saving) return;
  const issue = $('#upload-error');
  $('#save-error').hidden = true;
  if (!busy) { issue.hidden = true; issue.textContent = ''; }
  busy += files.length;
  refreshBusy();
  // Serialize batches so two quick selections can't reuse a position or
  // race the cover image. A failed file does not cancel subsequent uploads.
  for (const file of files) {
    pendingUploads = pendingUploads.then(() => addOne(file)).catch(err => {
      issue.textContent = err instanceof Error && !(err instanceof DOMException) && err.message
        ? err.message : t('upload_retry');
      issue.hidden = false;
    }).finally(() => {
      busy--;
      refreshBusy();
      if (!busy) {
        $('#upload-progress').textContent = issue.hidden ? t('upload_done') : '';
        fillMissingPosters();
      }
    });
  }
}

async function addOne(file) {
  const status = $('#upload-progress');
  status.textContent = file.name + ' · ' + t('queued');
  if (!kindOf(file) || !file.size || file.type === 'image/svg+xml') {
    throw new Error(t('err_unsupported', { name: file.name }));
  }
  const media = await uploadMedia(file, (stage, p) => {
    const pct = stage === 'transcoding' && p ? ' ' + Math.round(p * 100) + '%' : '';
    status.textContent = file.name + ' · ' + (STAGE_TEXT[stage] || t('stage_processing')) + pct;
  }, { event: !!album?.is_event, beforeUpload: ensureAlbum });
  const pos = Math.max(-1, ...items.map(i => i.position), ...texts.map(x => x.position)) + 1;
  const { data, error } = await sb.from('album_media')
    .insert({ album_id: albumId, media_id: media.id, position: pos }).select('*').single();
  if (error || !data) throw new Error(t('editor_error'));
  items.push({ ...data, media, voice: null });
  if (!album.cover_media_id && media.kind === 'photo') {
    const cover = await sb.from('albums').update({ cover_media_id: media.id }).eq('id', albumId);
    if (!cover.error) album.cover_media_id = media.id;
  }
  await storyEd?.draw();
}

/** Пока что-то конвертируется/грузится — альбом остаётся черновиком, публикация заблокирована. */
function refreshBusy() {
  $('#choose-files')?.setAttribute('aria-busy', String(busy > 0));
  const note = $('#busy-note');
  document.querySelectorAll('[data-needs-ready]').forEach(b => { b.disabled = busy > 0 || saving; });
  if (!note) return;
  note.textContent = busy > 0 ? t('busy_note', { n: busy }) : '';
  note.classList.toggle('hide', busy === 0);
}

/** Разово досоздаём отсутствующие постеры видео — по одному, чтобы не грузить сеть. */
let posterQueueRunning = false;
async function fillMissingPosters() {
  if (posterQueueRunning) return;
  const pending = items.filter(i => i.media?.kind === 'video' && !i.media.thumb_path);
  if (!pending.length) return;
  posterQueueRunning = true;
  for (const it of pending) {
    try {
      if (await backfillPoster(it.media)) storyEd?.draw();
    } catch (_) { /* не критично: превью останется кадром из <video> */ }
  }
  posterQueueRunning = false;
}

/* ---------------------------------------------------------------- даты альбома */
/**
 * Альбом можно приурочить к дню, диапазону, месяцу или году. Точность выбирается
 * явно — «1–7 мая» и «май 2025» и «2025 год» хранятся по-разному и по-разному
 * показываются. Есть подсказка по датам съёмки загруженных файлов.
 */
function datesBox() {
  const box = el('div', { class: 'side-card' }, el('div', { class: 'label', text: t('album_dates') }));

  const prec = el('select', { 'aria-label': t('album_dates'), class: 'select', style: 'height:40px;font-size:14.5px;margin-top:10px' },
    el('option', { value: '' }, t('date_none')),
    el('option', { value: 'day' }, t('date_day')),
    el('option', { value: 'range' }, t('date_range')),
    el('option', { value: 'month' }, t('date_month')),
    el('option', { value: 'year' }, t('date_year')));
  prec.value = album?.date_precision || '';

  const from = el('input', { id: 'date-from', class: 'input', type: 'date', style: 'height:40px;font-size:14px', value: album?.date_from || '' });
  const to = el('input', { id: 'date-to', class: 'input', type: 'date', style: 'height:40px;font-size:14px', value: album?.date_to || '' });
  const toRow = el('div', { class: 'form-row', style: 'margin:10px 0 0' },
    el('label', { class: 'label', for: 'date-to', text: t('date_to') }), to);
  const fromRow = el('div', { class: 'form-row', style: 'margin:10px 0 0' },
    el('label', { class: 'label', for: 'date-from', text: t('date_from') }), from);

  // Смена type у input молча очищает значение несовместимого формата,
  // поэтому конвертируем его сами: YYYY-MM-DD ↔ YYYY-MM ↔ YYYY.
  const fit = (v, type) => {
    if (!v) return '';
    const [y, m, d] = v.split('-');
    if (type === 'number') return y;
    if (type === 'month') return `${y}-${m || '01'}`;
    return `${y}-${m || '01'}-${d || '01'}`;
  };
  const sync = () => {
    const p = prec.value;
    fromRow.classList.toggle('hide', !p);
    toRow.classList.toggle('hide', p !== 'range');
    const type = p === 'year' ? 'number' : (p === 'month' ? 'month' : 'date');
    if (from.type !== type) {
      const v = from.value;
      from.type = type;
      from.value = fit(v, type);
    }
    if (type === 'number') { from.placeholder = '2025'; from.min = '1900'; from.max = '2100'; }
  };
  prec.onchange = () => { sync(); save(); };

  const hint = el('div', { class: 'muted', style: 'font-size:13px;margin-top:10px;line-height:1.4' });
  loadHint();

  async function loadHint() {
    if (!albumId) return;
    const { data } = await sb.rpc('album_date_hint', { p_album: albumId });
    if (!data || !data.min) return;
    hint.textContent = t('date_hint', { from: data.min, to: data.max });
    hint.style.cursor = 'pointer';
    hint.onclick = () => {
      prec.value = data.min === data.max ? 'day' : 'range';
      sync();                                   // сначала тип date, потом полные значения
      from.value = data.min; to.value = data.max;
      save();
    };
  }

  async function save() {
    await ensureAlbum();
    const p = prec.value || null;
    let df = null, dt = null;
    if (p === 'year' && from.value) df = `${from.value}-01-01`;
    else if (p === 'month' && from.value) df = `${from.value}-01`;
    else if (from.value) df = from.value;
    if (p === 'range' && to.value) dt = to.value;
    const patch = { date_precision: p, date_from: df, date_to: dt };
    const { error } = await sb.from('albums').update(patch).eq('id', albumId);
    if (error) { toast(error.message); return; }
    Object.assign(album, patch);
  }

  from.onchange = save;
  to.onchange = save;

  box.append(prec, fromRow, toRow, hint);
  sync();
  return box;
}

/* ---------------------------------------------------------------- главы */

/** Авто-главы: показываем предпросмотр разбивки по дням и спрашиваем согласие. */
async function autoChapters() {
  await ensureAlbum();
  const { data: preview, error } = await sb.rpc('album_autochapter_preview', { p_album: albumId, p_gap_hours: 10 });
  if (error) { toast(error.message); return; }
  if (!preview || !preview.length) { toast(t('auto_none')); return; }

  modal((box, close) => {
    box.append(
      el('h2', { text: t('auto_chapters') }),
      el('p', { text: t('auto_preview', { count: preview.length }) }));
    const list = el('div', { class: 'stack', style: 'max-height:300px;overflow:auto;margin-bottom:16px' });
    preview.forEach((g, i) => list.appendChild(el('div', {
      style: 'display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px solid var(--line)',
    },
      el('b', { text: g.from === g.to ? fmtDate(g.from) : `${fmtDate(g.from)} – ${fmtDate(g.to)}` }),
      el('span', { class: 'muted', text: t('n_files', { count: g.media_ids.length }) }))));
    const apply = el('button', { class: 'btn btn-primary', style: 'width:100%' }, t('auto_apply'));
    apply.onclick = async () => {
      apply.disabled = true;
      clear(apply).appendChild(el('span', { class: 'spinner' }));
      const r = await sb.rpc('album_autochapter_apply', { p_album: albumId, p_gap_hours: 10 });
      if (r.error) { toast(r.error.message); apply.disabled = false; clear(apply).appendChild(document.createTextNode(t('auto_apply'))); return; }
      close();
      toast(t('auto_done', { count: r.data?.created || 0 }));
      // перезагружаем главы и медиа
      const [ch, im] = await Promise.all([
        sb.from('album_chapters').select('*').eq('album_id', albumId).order('position'),
        sb.from('album_media').select(AM_COLS).eq('album_id', albumId).order('position'),
      ]);
      chapters = ch.data || []; items = im.data || [];
      drawChapters($('#clist')); storyEd?.draw();
    };
    box.append(list, apply,
      el('button', { class: 'btn btn-ghost', style: 'width:100%;margin-top:10px', onclick: close }, t('cancel')));
  });
}

function fmtDate(iso) {
  try { return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }); }
  catch (_) { return iso; }
}

async function addChapter() {
  await ensureAlbum();
  const pos = chapters.length ? Math.max(...chapters.map(c => c.position)) + 1 : 0;
  const { data, error } = await sb.from('album_chapters')
    .insert({ album_id: albumId, position: pos, label: `DAY ${pos + 1}`, title: '' })
    .select().single();
  if (error) { toast(error.message); return; }
  chapters.push(data);
  drawChapters($('#clist'));
  storyEd?.draw();
}

function drawChapters(host) {
  clear(host);
  if (!chapters.length) {
    host.appendChild(el('div', { class: 'muted', style: 'padding:4px 2px', text: t('no_chapters') }));
    return;
  }
  chapters.sort((a, b) => a.position - b.position);
  chapters.forEach(c => {
    const save = async (patch) => { Object.assign(c, patch); await sb.from('album_chapters').update(patch).eq('id', c.id); };
    host.appendChild(el('div', { class: 'chapter-edit' },
      el('div', { class: 'row', style: 'display:flex;gap:10px;margin-bottom:10px' },
        el('input', {
          class: 'input', style: 'height:40px;max-width:180px;font-size:14px', placeholder: t('chapter_label_ph'),
          maxlength: '40', value: c.label || '', onchange: (e) => save({ label: e.currentTarget.value }),
        }),
        el('input', {
          class: 'input', style: 'height:40px;font-size:15px', placeholder: t('chapter_title_ph'), maxlength: '120',
          value: c.title || '', onchange: (e) => save({ title: e.currentTarget.value }),
        }),
        el('button', {
          class: 'mini danger', onclick: async () => {
            await sb.from('album_chapters').delete().eq('id', c.id);
            chapters = chapters.filter(x => x.id !== c.id);
            items.forEach(i => { if (i.chapter_id === c.id) i.chapter_id = null; });
            texts.forEach(x => { if (x.chapter_id === c.id) x.chapter_id = null; });
            drawChapters(host); storyEd?.draw();
          },
        }, t('delete'))),
      el('textarea', {
        class: 'textarea', style: 'min-height:70px;font-size:15px', placeholder: t('chapter_body_ph'),
        maxlength: '4000', onchange: (e) => save({ body: e.currentTarget.value }),
      }, c.body || '')));
  });
}

/* ---------------------------------------------------------------- видимость */
function visibilityBox() {
  const box = el('div', { id: 'audience', class: 'audience', role: 'radiogroup', 'aria-label': t('who_can_see') });
  const initial = sharedAllowed && album?.visibility === 'friends' && collaborators.length ? 'shared' : album
    ? (album.visibility === 'friends' && excluded.size ? 'friends_except' : album.visibility)
    : 'private';

  const exceptBox = el('div', {
    style: 'margin-top:10px;padding-left:6px;max-height:220px;overflow:auto',
    class: initial === 'friends_except' ? '' : 'hide',
  });
  const drawExcept = () => {
    clear(exceptBox);
    if (!friends.length) {
      exceptBox.appendChild(el('div', { class: 'muted', style: 'font-size:14px', text: t('no_friends_yet') }));
      return;
    }
    exceptBox.appendChild(el('div', { class: 'muted', style: 'font-size:13.5px;margin-bottom:8px', text: t('except_hint') }));
    friends.forEach(f => {
      const cb = el('input', {
        type: 'checkbox', checked: excluded.has(f.username) ? 'checked' : null,
        onchange: (e) => { touched = true; e.currentTarget.checked ? excluded.add(f.username) : excluded.delete(f.username); },
      });
      exceptBox.appendChild(el('label', { style: 'display:flex;gap:10px;align-items:center;padding:5px 0;font-size:15px' },
        cb, f.name || f.username));
    });
  };
  drawExcept();

  const opts = [
    ['private', t(album?.is_event ? 'ev_vis_private' : 'vis_private'), t(album?.is_event ? 'ev_vis_private_d' : 'vis_private_d')],
    ...(sharedAllowed ? [['shared', t('shared_draft'), t('shared_access')]] : []),
    ['friends', t('vis_friends'), t('vis_friends_d')],
    ...(friends.length || excluded.size ? [['friends_except', t('vis_except'), t('vis_except_d')]] : []),
    ['public', t('vis_public'), t('vis_public_d')],
  ];
  const wrap = el('div', { class: 'vis-opts', style: 'margin-top:10px' });
  opts.forEach(([val, title, sub]) => {
    const input = el('input', {
      type: 'radio', name: 'vis', value: val, checked: initial === val ? 'checked' : null,
      onchange: () => {
        wrap.querySelectorAll('.vis-opt').forEach(n => n.classList.toggle('on', n.contains(input) && input.checked));
        exceptBox.classList.toggle('hide', val !== 'friends_except');
        touched = true;
        $('#save-error').hidden = true;
        refreshStatus();
      },
    });
    wrap.appendChild(el('label', { class: 'vis-opt' + (initial === val ? ' on' : '') },
      input, el('div', {}, el('b', { text: title }), el('span', { text: sub }))));
  });

  box.append(wrap, exceptBox);
  return box;
}

/* ---------------------------------------------------------------- действия */
function actionsBox() {
  const box = el('div', { class: 'editor-actions' });
  const status = el('p', { class: 'muted', id: 'album-status', role: 'status' });
  const ready = { type: 'button', 'data-needs-ready': '1' };
  const publishBtn = el('button', { ...ready, class: 'btn btn-primary', id: 'finish-album' });
  const draftBtn = el('button', { ...ready, class: 'btn btn-ghost', id: 'save-draft' }, t('draft_label'));
  const busyNote = el('div', { id: 'busy-note', class: 'muted hide', role: 'status' });
  const alert = el('p', { id: 'save-error', role: 'alert', hidden: true });
  publishBtn.onclick = () => save(isOwner, publishBtn);
  draftBtn.onclick = () => save(false, draftBtn);

  box.append(status, publishBtn);
  if (isOwner && !album?.published_at) box.append(draftBtn);
  box.append(busyNote, alert);
  if (albumId && isOwner) {
    const tools = el('details', { class: 'album-tools' }, el('summary', {}, t('essential_only')));
    if (album.published_at) {
      tools.append(el('button', {
        ...ready, class: 'mini',
        onclick: async () => {
          if (touched && !confirm(t('editor_leave'))) return;
          const { error } = await sb.from('albums').update({ published_at: null }).eq('id', albumId)
            .eq('author_id', actor).select('id').single();
          if (error) { toast(t('save_error')); return; }
          touched = false;
          location.reload();
        },
      }, t('unpublish')));
    }
    tools.append(el('button', {
      ...ready, class: 'mini danger',
      onclick: async () => {
        if (!confirm(t('delete_album_confirm'))) return;
        const { error } = await sb.from('albums').delete().eq('id', albumId).eq('author_id', actor).select('id').single();
        if (error) { toast(t('save_error')); return; }
        touched = false;
        location.assign('/start.html');
      },
    }, t('delete_album')));
    box.append(tools);
  }
  return box;
}

function refreshStatus() {
  const status = $('#album-status');
  if (!status) return;
  const { base: visibility, shared } = currentVisibility();
  const collab = $('.extras.collaborators');
  const actions = $('.editor-actions');
  const reviewEditors = isOwner && !album?.is_event && visibility === 'private' && collaborators.length > 0;
  if (collab && (shared || reviewEditors)) {
    if (collab.nextSibling !== actions) actions.before(collab);
    collab.open = true;
  } else if (collab && actions.nextSibling !== collab) {
    actions.after(collab);
    if (!collaborators.length) collab.open = false;
  }
  const later = $('#save-draft');
  if (later) later.hidden = !!shared;
  const key = shared ? collaborators.length ? 'shared_access' : 'choose_editor'
    : visibility === 'private' ? album?.is_event ? 'ev_vis_private_d' : 'editor_private'
    : visibility === 'friends' ? 'editor_friends' : 'vis_public_d';
  status.textContent = t(isOwner ? key : 'collab_note_text');
  const action = !isOwner || album?.published_at ? 'save_changes' : shared ? 'save_shared'
    : visibility === 'private' ? album?.is_event ? 'publish' : 'finish_private'
    : visibility === 'friends' ? 'publish_friends' : 'publish_public';
  if (collab && reviewEditors) {
    const list = collab.querySelector('.stack');
    let hint = collab.querySelector('.revoke-note');
    if (list && !hint) {
      hint = el('p', { class:'muted revoke-note', text:t('editor_revoke') });
      list.before(hint);
    }
  } else collab?.querySelector('.revoke-note')?.remove();
  if (!saving) $('#finish-album').textContent = t(action);
  const invite = $('#friend-invite');
  if (invite) invite.disabled = visibility === 'private' && !album?.is_event;
  const note = $('#private-collab-note');
  if (note) note.hidden = visibility !== 'private' || !!album?.is_event;
}

function confirmAudience(title, friendsOnly = false) {
  return new Promise(resolve => {
    const dialog = el('dialog', { class: 'review-dialog', 'aria-labelledby': 'review-name', 'aria-describedby': 'review-description' },
      el('h2', { id: 'review-name', text: title }),
      el('p', { id: 'review-description', text: t(friendsOnly ? 'friends_warning' : 'editor_confirm') }),
      el('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dialog.close() }, t('editor_back')),
      el('button', { class: 'btn btn-primary', type: 'button', onclick: () => dialog.close('publish') }, t(friendsOnly ? 'publish_friends' : 'publish_public')));
    dialog.addEventListener('close', () => { dialog.remove(); resolve(dialog.returnValue === 'publish'); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
}

// Apply new exclusions before widening visibility. Only remove known,
// deliberately deselected users after the album write has succeeded.
async function prepareExclusions(vis) {
  const desired = vis.except ? [...excluded] : [];
  const missing = desired.filter(name => !storedExclusions.has(name));
  if (missing.length) {
    const profiles = await sb.from('profiles').select('id,username').in('username', missing);
    if (profiles.error || !missing.every(name => profiles.data?.some(p => p.username === name))) throw new Error('profiles');
    const rows = profiles.data.map(p => ({ album_id: albumId, user_id: p.id }));
    const added = await sb.from('album_exceptions').insert(rows).select('user_id');
    if (added.error || added.data?.length !== rows.length) throw new Error('audience');
    profiles.data.forEach(p => storedExclusions.set(p.username, p.id));
  }
  return [...storedExclusions].filter(([name]) => !desired.includes(name));
}

async function save(publish, btn) {
  if (saving || !settingsReady) return;
  const problem = $('#save-error');
  const fail = (key, field) => {
    problem.textContent = t(key);
    problem.hidden = false;
    if (field) { field.setAttribute('aria-describedby', 'save-error'); field.focus(); }
  };
  problem.hidden = true;
  if (busy > 0) return fail('wait_processing');
  const title = $('#f-title').value.trim();
  if (publish && !items.length && !texts.length && !album?.published_at) {
    return fail('editor_empty', $('#choose-files'));
  }
  if (!title && (publish || !isOwner || !items.length && !texts.length)) {
    $('#f-title').setAttribute('aria-invalid', 'true');
    return fail('need_title', $('#f-title'));
  }

  const vis = currentVisibility();
  if (vis.shared && !collaborators.length) {
    $('.extras.collaborators').open = true;
    return fail('choose_editor', $('#friend-invite') || $('.extras.collaborators a'));
  }
  if (isOwner && vis.except && !excluded.size) return fail('except_hint');
  if (publish && vis.base === 'public' && (!album?.published_at || album.visibility !== 'public')) {
    if (!await confirmAudience(title)) return;
  }
  if (publish && !vis.shared && vis.base === 'friends' && (!album?.published_at || album.visibility === 'private')) {
    if (!await confirmAudience(title, true)) return;
  }
  if (busy || saving) return;
  const patch = {
    title: title || t('draft_untitled'),
    description: $('#f-desc').value.trim() || null,
    category: $('#f-cat').value || null,
  };
  saving = true;
  refreshBusy();
  btn.setAttribute('aria-busy', 'true');
  app.inert = true;
  try {
    await ensureAlbum();
    if (isOwner) {
      if (vis.shared) {
        if (album.published_at || album.is_event || album.event_source_id) throw new Error('audience');
        // Fail closed if another tab changed the people who have access.
        const co = await sb.from('album_collaborators').select('role,profiles:user_id(username)').eq('album_id',albumId);
        const wanted = new Set(collaborators.map(c => c.username));
        if (co.error || !co.data?.length || co.data.length !== wanted.size ||
            co.data.some(c => c.role !== 'editor' || !wanted.has(c.profiles?.username))) throw new Error('audience');
      }
      patch.visibility = vis.base;
      if (publish && !vis.shared && !album.published_at) patch.published_at = new Date().toISOString();
    }
    const remove = isOwner && !vis.shared ? await prepareExclusions(vis) : [];
    let request = sb.from('albums').update(patch).eq('id', albumId);
    if (isOwner) {
      request = request.eq('author_id', actor);
      if (!album.published_at) request = request.is('published_at', null);
    }
    const updated = await request.select('id').maybeSingle();
    if (updated.error || !updated.data) throw new Error('save');
    Object.assign(album, patch);
    if (remove.length) {
      const removed = await sb.from('album_exceptions').delete().eq('album_id', albumId)
        .in('user_id', remove.map(([, id]) => id)).select('user_id');
      if (removed.error || removed.data?.length !== remove.length) throw new Error('audience');
      remove.forEach(([name]) => storedExclusions.delete(name));
    }
    touched = false;
    if (!isOwner) { toast(t('changes_saved')); return; }
    saving = false;
    if (!publish) { location.assign('/start.html'); return; }
    toast(t(vis.shared ? 'draft_saved' : vis.base === 'private' && !album.is_event ? 'privacy_saved' : 'album_published'));
    location.assign('/album.html?id=' + encodeURIComponent(albumId));
  } catch (error) {
    fail(error?.message === 'audience' || error?.message === 'profiles' ? 'editor_retry' : 'save_error');
  } finally {
    saving = false;
    app.inert = false;
    btn.removeAttribute('aria-busy');
    refreshBusy();
    refreshStatus();
  }
}
