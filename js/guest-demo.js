// Local, ephemeral preview. No account, object storage or network requests.
import { el, t } from './ui.js?v=ink261220b';

const limits = { 'image/jpeg': [255, 216, 255], 'image/png': [137, 80, 78, 71, 13, 10, 26, 10], 'image/webp': [82, 73, 70, 70] };

async function preview(file) {
  const sig = limits[file.type];
  if (!sig || !file.size || file.size > 12 * 1024 * 1024) throw new Error('type');
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  if (!sig.every((b, i) => b === bytes[i]) ||
      (file.type === 'image/webp' && String.fromCharCode(...bytes.slice(8)) !== 'WEBP')) throw new Error('file');
  const url = URL.createObjectURL(file);
  try {
    const probe = new Image();
    probe.src = url;
    await probe.decode();
    if (!probe.naturalWidth || probe.naturalWidth * probe.naturalHeight > 64000000) throw new Error('resolution');
    return url;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export function wireDemo() {
  const root = el('dialog', { class: 'demo', 'aria-labelledby': 'demo-title' });
  document.body.append(root);
  const items = el('div', { class: 'demo-grid' });
  const status = el('p', { class: 'demo-status', role: 'status', 'aria-live': 'polite' });
  const hide = new Set();
  let host = false, added = false, image = null, generation = 0;

  const file = el('input', { type: 'file', accept: Object.keys(limits).join(','), hidden: true, 'aria-label': t('demo_choice') });
  const add = el('button', { class: 'action main-action', type: 'button', onclick: () => file.click() });
  const sample = el('button', { class: 'action alt-action', type: 'button', onclick: () => insert(null) }, t('sample_photo'));
  const controls = el('div', { class: 'demo-add' }, file, add, sample);
  const guestBtn = el('button', { type: 'button', onclick: () => switchView(false) }, t('guest_view'));
  const hostBtn = el('button', { type: 'button', onclick: () => switchView(true) }, t('host_view'));
  const reset = el('button', { type: 'button', class: 'demo-reset', onclick: () => { clear(); switchView(false); guestBtn.focus(); } }, t('demo_reset'));
  const close = el('button', { type: 'button', class: 'demo-x', 'aria-label': t('req_close'), onclick: () => root.close() }, '×');

  root.append(
    el('div', { class: 'demo-head' },
      el('h2', { id: 'demo-title' }, t('demo_album')),
      reset, close),
    el('div', { class: 'demo-views', role: 'group', 'aria-label': t('demo_album') }, guestBtn, hostBtn),
    status, controls, items,
    el('p', { class: 'demo-disclaimer' }, t('demo_notice')),
    el('a', { class: 'action demo-own', href: '#buy', onclick: () => root.close() }, t('demo_new'), ' →')
  );

  function clear() {
    generation++;
    if (image) URL.revokeObjectURL(image);
    image = null;
    hide.clear();
    added = false;
    items.replaceChildren();
    file.value = '';
    add.disabled = false;
  }

  function paint() {
    items.replaceChildren();
    for (const i of (added ? [3, 0, 1, 2] : [0, 1, 2])) {
      if (!host && hide.has(i)) continue;
      const label = t('file_number', { n: i + 1 });
      const thumb = i === 3 && image
        ? el('img', { src: image, alt: label, class: 'demo-upload' })
        : el('span', { class: 'moment photo-' + i, role: 'img', 'aria-label': label });
      const cell = el('div', { class: 'demo-cell' }, thumb);
      if (host) {
        const toggle = el('button', { type: 'button' });
        function sync() {
          const off = hide.has(i);
          cell.classList.toggle('masked', off);
          toggle.textContent = t(off ? 'demo_show' : 'demo_hide');
          toggle.setAttribute('aria-label', toggle.textContent + ' · ' + label);
        }
        toggle.onclick = () => {
          if (hide.has(i)) hide.delete(i); else hide.add(i);
          sync();
          status.textContent = hide.has(i) ? t('demo_hidden') : t('demo_manage');
        };
        sync();
        cell.append(toggle);
      }
      items.append(cell);
    }
    if (!items.children.length) items.append(el('p', { class: 'demo-empty' }, t('demo_empty')));
  }

  function switchView(asHost) {
    host = asHost;
    hostBtn.setAttribute('aria-pressed', String(host));
    guestBtn.setAttribute('aria-pressed', String(!host));
    controls.hidden = host;
    add.textContent = '+ ' + t(added ? 'demo_replace' : 'photo_add');
    status.textContent = t(host ? 'demo_manage' : !added ? 'demo_choose' : hide.has(3) ? 'demo_hidden' : 'demo_success');
    paint();
  }

  function insert(url) {
    generation++;
    if (image) URL.revokeObjectURL(image);
    image = url;
    added = true;
    hide.delete(3);
    add.disabled = false;
    switchView(host);
  }

  file.onchange = async () => {
    const chosen = file.files?.[0];
    if (!chosen) return;
    file.value = '';
    const id = ++generation;
    add.disabled = true;
    try {
      const url = await preview(chosen);
      if (!root.open || id !== generation) URL.revokeObjectURL(url);
      else insert(url);
    } catch {
      if (id === generation) status.textContent = t('demo_error');
    } finally {
      if (id === generation) add.disabled = false;
    }
  };
  root.addEventListener('click', e => {
    if (e.target !== root) return;
    const rect = root.getBoundingClientRect();
    if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) root.close();
  });
  root.addEventListener('close', () => {
    if (root.open) return;
    clear();
    if (location.hash === '#demo') history.replaceState(null, '', location.pathname + location.search);
  });
  function syncHash() {
    if (location.hash === '#demo') {
      if (!root.open) {
        switchView(false);
        root.showModal();
        guestBtn.focus({ preventScroll: true });
        root.scrollTop = 0;
      }
    } else if (root.open) root.close();
  }
  addEventListener('hashchange', syncHash);
  addEventListener('pagehide', () => { clear(); if (root.open) root.close(); });
  addEventListener('pageshow', syncHash);
  syncHash();
}
