// Озвучка альбома: голосовой рассказ на весь альбом + метки «на секунде N
// показываем это медиа».
//
// Редактор (для автора) и плеер (для зрителя) в одном модуле, потому что делят
// логику расстановки и чтения меток. Запись с микрофона — основной сценарий,
// поэтому рассчитано в первую очередь на телефон.
import { sb } from './sb.js?v=ink261221a';
import { el, clear, icon, toast, t, signUrls, thumbEl, dur, modal, playTriangle } from './ui.js?v=ink261221a';
import { uploadMedia } from './upload.js?v=ink261221a';

/* ================================================================ РЕДАКТОР */

// The database accepts up to 500 cues. With no manual marks, spread a
// representative set of visible frames over the length of the recording.
function automaticCues(items, duration) {
  const seconds = Number(duration) || 0;
  const count = Math.min(items.length, 500, Math.max(1, Math.ceil(seconds / 1.5)));
  return Array.from({length:count}, (_,i) => ({
    album_media_id:items[count === 1 ? 0 : Math.round(i * (items.length-1)/(count-1))].am_id,
    at: Math.floor(seconds * 100 * i/count) / 100,
  }));
}

export function openNarrationEditor(albumId, mediaItems) {
  const visual = mediaItems.filter(m => m.kind !== 'audio' && m.am_id);
  let mediaId = null, duration = 0, cues = [];
  let pending = null, url = null, recorder = null, stream = null, player;
  let loading = true, saving = false, waiting = false, disposed = false, timer;
  let generation = 0;
  const stopTracks = () => {
    stream?.getTracks().forEach(track => track.stop());
    stream = null;
  };
  function release() {
    disposed = true;
    ++generation;
    clearTimeout(timer);
    if (recorder?.state === 'recording') recorder.stop();
    stopTracks();
    player?.pause();
    if (url) URL.revokeObjectURL(url);
    document.removeEventListener('visibilitychange', pause);
    window.removeEventListener('pagehide', release);
  }
  function pause() {
    if (!document.hidden) return;
    player?.pause();
    if (recorder?.state === 'recording') recorder.stop();
    stopTracks();
  }

  modal((box, close) => {
    box.style.maxWidth = '640px';
    box.classList.add('narr-editor');
    box.append(el('h2', {}, t('narr_title')), el('p', {}, t('narr_hint')));

    const audioEl = player = el('audio', { controls:true, style:'width:100%;margin:8px 0' });
    const recRow = el('div', { class:'rowx', style:'margin-bottom:12px' });
    const cueHost = el('div', {});
    const status = el('div', { class:'muted', role:'status', style:'font-size:14px;margin:8px 0' });
    const canRecord = typeof MediaRecorder !== 'undefined' && navigator.mediaDevices?.getUserMedia;
    const recBtn = el('button', { class:'btn btn-ghost btn-sm', onclick:toggleRec });
    const fileInput = el('input', { type:'file', accept:'audio/*,.weba', class:'hide',
      onchange:e=>{
        const f = e.currentTarget.files[0];
        e.currentTarget.value = '';
        if (f && !recorder && !waiting && !saving) selectFile(f);
      } });
    const upBtn = el('button', { class:'btn btn-ghost btn-sm', onclick:()=>fileInput.click() }, t('narr_upload'));
    if (canRecord) recRow.append(recBtn);
    recRow.append(upBtn, fileInput);

    function update() {
      const busy = loading || waiting || saving;
      const recording = !!recorder;
      const hasAudio = !!(mediaId || pending);
      recBtn.disabled = busy;
      recBtn.classList.toggle('rec-on', recording);
      recBtn.replaceChildren(icon(recording?'stop':'mic',16), t(recording?'narr_stop':'narr_record'));
      upBtn.disabled = busy || recording;
      save.disabled = busy || recording || !hasAudio || !visual.length;
      del.hidden = !mediaId || !!pending;
      del.disabled = busy || recording;
      cancel.disabled = saving;
      audioEl.hidden = !hasAudio || recording;
      cueHost.hidden = !hasAudio || recording;
      cueHost.inert = busy;
    }

    async function toggleRec() {
      if (recorder) {
        if (recorder.state === 'recording') recorder.stop();
        stopTracks();
        return;
      }
      if (waiting || saving || loading) return;
      const token = ++generation;
      waiting = true;
      status.textContent = t('voice_permission');
      audioEl.pause();
      update();
      timer = setTimeout(() => {
        ++generation;
        waiting = false;
        status.textContent = t('narr_mic_error');
        update();
      },30000);
      try {
        const input = await navigator.mediaDevices.getUserMedia({audio:true});
        if (token !== generation || document.hidden || disposed) {
          input.getTracks().forEach(track=>track.stop());
          return;
        }
        stream = input;
        const rec = recorder = new MediaRecorder(input);
        const chunks = [], start = performance.now();
        rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
        rec.onerror = () => {
          if (token !== generation) return;
          ++generation;
          stopTracks();
          recorder = null;
          status.textContent = t('narr_mic_error');
          update();
        };
        rec.onstop = () => {
          if (token !== generation) return;
          stopTracks();
          recorder = null;
          const elapsed = (performance.now() - start) / 1000;
          if (!chunks.length || elapsed < .45) {
            status.textContent = t('voice_short');
            update();
            return;
          }
          const type = rec.mimeType || chunks[0].type || 'audio/webm';
          const ext = type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'weba';
          selectFile(new File(chunks, 'narration.'+ext, {type}), elapsed);
        };
        rec.start();
        status.textContent = t('voice_recording');
      } catch {
        if (token !== generation) return;
        stopTracks();
        recorder = null;
        status.textContent = t('narr_mic_error');
      } finally {
        if (token === generation) {
          clearTimeout(timer);
          waiting = false;
          update();
        }
      }
    }

    // Review locally. Neither a cancelled recording nor a file selected by
    // mistake should replace an existing narration or enter the media bucket.
    function selectFile(file, seconds = 0) {
      if (!file.size || (!file.type.startsWith('audio/') && !/\.weba$/i.test(file.name))) {
        status.textContent = t('err_audio');
        update();
        return;
      }
      pending = file.type.startsWith('audio/') ? file : new File([file],file.name,{type:'audio/webm'});
      if (url) URL.revokeObjectURL(url);
      url = URL.createObjectURL(pending);
      audioEl.src = url;
      duration = seconds;
      cues = [];
      status.textContent = t('narr_ready');
      drawCues();
      update();
    }
    /* ---- метки ---- */
    // «Поставить метку»: текущая секунда дорожки привязывается к выбранному медиа.
    function drawCues() {
      clear(cueHost);
      if (!mediaId && !pending) {
        cueHost.appendChild(el('div', { class: 'muted', style: 'padding:8px 0', text: t('narr_need_audio') }));
        return;
      }
      cueHost.appendChild(el('div', { class: 'label', style: 'margin:12px 0 8px', text: t('narr_cues') }));
      const grid = el('div', { class: 'narr-grid' });
      visual.forEach(m => {
        const cue = cues.find(c => c.album_media_id === m.am_id);
        const cell = el('div', { class: 'narr-cell' + (cue ? ' has-cue' : '') });
        const node = thumbEl(m.thumb || m.path, m._url, m.thumb ? null : m.kind);
        if (node) cell.appendChild(node);
        cell.appendChild(el('button', {
          class: 'narr-mark',
          onclick: () => {
            const at = Math.max(0, audioEl.currentTime || 0);
            cues = cues.filter(c => c.album_media_id !== m.am_id);
            cues.push({ album_media_id: m.am_id, at: Math.round(at * 10) / 10 });
            drawCues();
          },
        }, cue ? `${dur(cue.at)} ✎` : t('narr_set_here')));
        if (cue) {
          cell.appendChild(el('button', {
            class: 'narr-clear', 'aria-label': t('remove'),
            onclick: () => { cues = cues.filter(c => c.album_media_id !== m.am_id); drawCues(); },
          }, '×'));
        }
        grid.appendChild(cell);
      });
      cueHost.appendChild(grid);
    }

    const save = el('button', { class:'btn btn-primary', style:'width:100%;margin-top:16px' }, t('save'));
    save.onclick = async () => {
      if (save.disabled) return;
      saving = true;
      audioEl.pause();
      update();
      try {
        if (pending) {
          status.textContent = t('narr_uploading');
          const media = await uploadMedia(pending);
          if (disposed) return;
          duration = Number(media.duration_seconds) || duration || (Number.isFinite(audioEl.duration) ? audioEl.duration : 0);
          const result = await sb.rpc('narration_set', {
            p_album:albumId, p_media:media.id, p_duration:duration,
          });
          if (result.error) throw result.error;
          mediaId = media.id;
          pending = null;
        }
        const marks = cues.length ? cues : automaticCues(visual, duration);
        const result = await sb.rpc('narration_cues_set', {
          p_album:albumId,
          p_cues:marks.map(c=>({album_media_id:c.album_media_id, at_seconds:c.at})),
        });
        if (result.error) throw result.error;
        if (!disposed) {
          saving = false;
          close();
          toast(t('narr_saved'));
        }
      } catch {
        status.textContent = t('save_error');
      } finally {
        saving = false;
        if (!disposed) update();
      }
    };
    const del = el('button', { class:'btn btn-ghost btn-sm', style:'width:100%;margin-top:10px',
      onclick: async () => {
        if (!confirm(t('narr_delete_confirm'))) return;
        saving = true;
        update();
        try {
          const {error} = await sb.rpc('narration_clear', {p_album:albumId});
          if (error) throw error;
          saving = false;
          close();
          toast(t('narr_deleted'));
        } catch { status.textContent=t('save_error'); }
        finally { saving=false; if (!disposed) update(); }
      } }, t('narr_delete'));
    const cancel = el('button', { class:'btn btn-ghost', style:'width:100%;margin-top:10px', onclick:close }, t('cancel'));
    box.append(recRow, audioEl, status, cueHost, save, del, cancel);
    update();
    document.addEventListener('visibilitychange',pause);
    window.addEventListener('pagehide',release);

    (async () => {
      const paths = visual.map(m=>m.thumb || m.path);
      const [urls,{data,error}] = await Promise.all([
        signUrls(paths), sb.rpc('narration_get', {p_album:albumId}),
      ]);
      if (error) throw error;
      if (disposed) return;
      visual.forEach(m=>{ m._url = urls[m.thumb] || urls[m.path]; });
      if (data?.media_id) {
        mediaId = data.media_id;
        duration = Number(data.duration) || 0;
        cues = (data.cues || []).map(c=>({album_media_id:c.album_media_id, at:Number(c.at)}));
        const u = await signUrls([data.path]);
        if (disposed) return;
        if (u[data.path]) audioEl.src = u[data.path];
        status.textContent = t('narr_ready');
      }
      loading = false;
      update();
      drawCues();
    })().catch(()=>{ status.textContent = t('editor_retry'); });
  }, {wide:true, onClose:release, canClose:()=>!saving});
}
/* ================================================================ ПЛЕЕР */

/**
 * Плеер рассказа на странице альбома. Кнопка открывает полноэкранное
 * слайд-шоу; сам показ живёт в общем плеере историй (storyplayer.js) — тот же
 * оверлей играет и сборку из голосовых. Здесь остались только загрузка
 * narration_get и кнопка. API прежний.
 */
export function mountNarrationPlayer(host, albumId, mediaItems, urls) {
  (async () => {
    const { data } = await sb.rpc('narration_get', { p_album: albumId });
    if (!data?.path || !mediaItems.length || !host.isConnected) return;

    const u = await signUrls([data.path]);
    if (!u[data.path]) return;
    const visible = mediaItems.filter(m => urls[m.path] || urls[m.thumb]);
    const ids = new Set(visible.map(m => m.am_id));
    const marks = data.cues?.length ? data.cues : automaticCues(visible, data.duration);
    const cues = marks.filter(c => ids.has(c.album_media_id))
      .map(c => ({ id: c.album_media_id, at: Number(c.at) }))
      .sort((a, b) => a.at - b.at);
    if (!cues.length) return;

    clear(host).append(el('div', {
      class: 'narr-player', style: 'cursor:pointer',
      onclick: async () => {
        const { openNarrationShow } = await import('./storyplayer.js?v=ink261221a');
        openNarrationShow({
          albumId,
          audioUrl: u[data.path], audioPath: data.path,
          duration: Number(data.duration) || 0,
          cues, mediaItems, urls,
        });
      },
    },
      el('button', { class: 'narr-play', 'aria-label': t('narr_listen') }, playTriangle(16)),
      el('div', { class: 'narr-info' },
        el('div', { class: 'narr-label', text: t('narr_listen') }),
        el('div', { class: 'muted', style: 'font-size:13.5px', text: dur(data.duration || 0) }))));
  })();
}
