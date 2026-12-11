/**
 * 设置栏：照片与音乐的添加、播放、删除、清空。
 *
 * 照片沿用原版的导入管线——只把素材清单塞回 #photos 输入框，让 app.bundle.js 自己解码、
 * 裁切、上球，避免和维护两套照片状态。清单存在 IndexedDB（不可用时退回内存），
 * 所以刷新后照片与音乐会自动恢复。
 */

import { BLESSING_KINDS, getBlessings, resetBlessings, setBlessings } from './blessings.js';
import { DEFAULT_CONFIG } from './config.js';
import { attachAudio, resumeAudio } from './spectrum.js';

const DB_NAME = 'shiguang-media-v1';
const DB_VERSION = 1;
const STORE = 'items';

const MAX_PHOTOS = 12;
const MAX_PHOTO_BYTES = 25 * 1024 * 1024;
const MAX_AUDIO_BYTES = 60 * 1024 * 1024;
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const VOLUME_KEY = 'shiguang-media-volume';
const SELECTED_KEY = 'shiguang-bgm-selected';
/**
 * 内置曲目：随站点一起发布，都不能删除，也不自动播放。
 * 第一首是默认曲目——用户没有主动选过别的，就播它。
 */
const BUILTIN_TRACKS = Object.freeze([
  Object.freeze({
    id: 'builtin-bgm',
    name: '铃儿响叮当 · 圣诞老人',
    builtin: true,
    url: new URL('../media/bgm-jingle-bells.mp3', import.meta.url).href,
  }),
  Object.freeze({
    id: 'builtin-christmas-star',
    name: '圣诞星 · 周杰伦',
    builtin: true,
    url: new URL('../media/bgm-christmas-star.mp3', import.meta.url).href,
  }),
  Object.freeze({
    id: 'builtin-love-fool',
    name: '爱情废柴 · 周杰伦',
    builtin: true,
    url: new URL('../media/bgm-love-fool.mp3', import.meta.url).href,
  }),
]);
const BUILTIN_TRACK = BUILTIN_TRACKS[0];

/* ------------------------------ 本地素材仓库 ------------------------------ */

let dbPromise = null;
const memory = { photo: [], audio: [] };
let memorySeed = 0;

function openDB() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('no indexedDB'));
        return;
      }
      const request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('kind', 'kind');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error || new Error('indexedDB error'));
    }).catch((error) => {
      console.warn('[拾光圣诞 · 设置] 本地存储不可用，本次改动只在内存中保留', error);
      return null;
    });
  }
  return dbPromise;
}

const byTime = (a, b) => (a.addedAt || 0) - (b.addedAt || 0);

async function readAll(kind) {
  const db = await openDB();
  if (!db) return memory[kind].slice().sort(byTime);
  return new Promise((resolve) => {
    try {
      const request = db.transaction(STORE, 'readonly').objectStore(STORE).index('kind').getAll(kind);
      request.onsuccess = () => resolve((request.result || []).slice().sort(byTime));
      request.onerror = () => resolve([]);
    } catch (error) {
      resolve([]);
    }
  });
}

async function writeOne(record) {
  const db = await openDB();
  if (!db) {
    memory[record.kind].push(record);
    return record;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(record);
      tx.oncomplete = () => resolve(record);
      tx.onerror = () => resolve(record);
    } catch (error) {
      resolve(record);
    }
  });
}

async function removeOne(id) {
  const db = await openDB();
  if (!db) {
    memory.photo = memory.photo.filter((item) => item.id !== id);
    memory.audio = memory.audio.filter((item) => item.id !== id);
    return;
  }
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = resolve;
      tx.onerror = resolve;
    } catch (error) {
      resolve();
    }
  });
}

async function clearKind(kind) {
  const list = await readAll(kind);
  memory[kind] = [];
  await Promise.all(list.map((item) => removeOne(item.id)));
}

function nextId(kind) {
  memorySeed += 1;
  return `${kind}-${Date.now().toString(36)}-${memorySeed}`;
}

/* ------------------------------ 设置面板 ------------------------------ */

export function createMediaPanel({ notify } = {}) {
  const drawer = document.getElementById('media-drawer');
  const scrim = document.getElementById('media-scrim');
  const toggle = document.getElementById('media-toggle');
  const closeButton = document.getElementById('media-close');
  const photoInput = document.getElementById('photos');
  const photoList = document.getElementById('media-photo-list');
  const photoCount = document.getElementById('media-photo-count');
  const photoClear = document.getElementById('media-photo-clear');
  const status = document.getElementById('photo-status');
  const audioInput = document.getElementById('media-audio');
  const audioAdd = document.getElementById('media-audio-add');
  const audioList = document.getElementById('media-audio-list');
  const audioVolume = document.getElementById('media-audio-volume');
  const audioProgress = document.getElementById('media-audio-progress');
  const musicButton = document.getElementById('music-toggle');
  const musicRestart = document.getElementById('music-restart');
  const audio = document.getElementById('media-audio-el');
  const blessingList = document.getElementById('media-blessing-list');
  const blessingReset = document.getElementById('media-blessing-reset');
  if (!drawer || !photoInput) return null;

  const say = (text) => notify?.(text);

  let photos = [];
  let tracks = [];
  let opened = false;
  let playingId = '';
  let isPlaying = false;
  let selectedId = BUILTIN_TRACK.id;
  let audioUrl = '';
  let clearArmed = 0;
  let selfDriven = false;
  let wantPlay = false;
  let seeking = false;
  let blessingTimer = 0;

  /* ---- 照片 ---- */

  function renderPhotos() {
    if (photoCount) photoCount.textContent = `${photos.length} / ${MAX_PHOTOS} 张`;
    if (photoClear) photoClear.disabled = photos.length === 0;
    if (!photoList) return;
    photoList.replaceChildren();
    photos.forEach((item, index) => {
      const row = document.createElement('div');
      row.className = 'media-row media-row--plain';
      const name = document.createElement('span');
      name.className = 'media-name';
      name.textContent = `${index + 1}. ${item.name || '照片'}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'media-remove';
      remove.textContent = '删除';
      remove.setAttribute('aria-label', `删除照片 ${item.name || index + 1}`);
      remove.addEventListener('click', () => deletePhoto(item));
      row.append(name, remove);
      photoList.append(row);
    });
  }

  /** 等原版处理完上一批照片，再塞新的清单 */
  async function waitForIdle() {
    for (let i = 0; i < 120 && photoInput.disabled; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    await new Promise((resolve) => setTimeout(resolve, 60));
  }

  /**
   * 把当前清单整体交给原版：原版会先清空再逐张导入，
   * 因此删除单张也是「全部重放一遍」。
   */
  async function syncPhotos() {
    if (!photos.length) {
      // 原版没有暴露「清空照片」，清空后重新载入即可回到示例照片的状态
      window.location.reload();
      return;
    }
    await waitForIdle();
    let transfer = null;
    try {
      transfer = new DataTransfer();
    } catch (error) {
      transfer = null;
    }
    if (!transfer) {
      say('当前浏览器不支持在设置里整理照片，请直接点「添加照片」重新选择');
      return;
    }
    for (const item of photos) {
      try {
        transfer.items.add(new File([item.blob], item.name || 'photo.jpg', { type: item.type || 'image/jpeg' }));
      } catch (error) {
        /* 单张失败就跳过，不影响其余照片 */
      }
    }
    try {
      selfDriven = true;
      photoInput.files = transfer.files;
      photoInput.dispatchEvent(new Event('change'));
    } catch (error) {
      selfDriven = false;
      say('替换照片失败，请点「添加照片」重新选择');
    }
  }

  /** 用户在「添加照片」里选的文件：原版已经先导入了这一批，这里并进清单后再整体重放一次 */
  async function adoptPicked(fileList) {
    const candidates = [...fileList].filter(
      (file) => PHOTO_TYPES.includes(file.type) && file.size <= MAX_PHOTO_BYTES,
    );
    if (!candidates.length) {
      say('请选择 JPG、PNG 或 WebP 照片，单张不超过 25 MB');
      return;
    }
    const room = MAX_PHOTOS - photos.length;
    if (room <= 0) {
      say(`最多放 ${MAX_PHOTOS} 张照片，先删掉一些再添加`);
      return;
    }
    const accepted = candidates.slice(0, room);
    const base = Date.now();
    for (const [index, file] of accepted.entries()) {
      photos.push(
        await writeOne({
          id: nextId('photo'),
          kind: 'photo',
          name: file.name,
          type: file.type,
          size: file.size,
          blob: file,
          addedAt: base + index,
        }),
      );
    }
    renderPhotos();
    if (candidates.length > accepted.length) {
      say(`最多放 ${MAX_PHOTOS} 张，多出的 ${candidates.length - accepted.length} 张没有导入`);
    }
    await syncPhotos();
  }

  async function deletePhoto(item) {
    await removeOne(item.id);
    photos = photos.filter((entry) => entry.id !== item.id);
    renderPhotos();
    await syncPhotos();
  }

  function armClear() {
    if (!photoClear || photos.length === 0) return;
    if (!clearArmed) {
      clearArmed = window.setTimeout(() => {
        clearArmed = 0;
        photoClear.textContent = '清空';
        photoClear.classList.remove('is-armed');
      }, 3600);
      photoClear.textContent = '再点一次清空';
      photoClear.classList.add('is-armed');
      return;
    }
    window.clearTimeout(clearArmed);
    clearArmed = 0;
    photoClear.textContent = '清空';
    photoClear.classList.remove('is-armed');
    photos = [];
    renderPhotos();
    clearKind('photo').then(() => window.location.reload());
  }

  /* ---- 音乐 ---- */

  function toggleMusic() {
    if (!audio) return;
    if (!audio.paused) {
      wantPlay = false;
      audio.pause();
      setIdle();
      return;
    }
    const track = allTracks().find((item) => item.id === (playingId || selectedId)) || BUILTIN_TRACK;
    toggleTrack(track);
  }

  /** 按「当前曲目 + 是否正在响」重画所有播放按钮 */
  function paintIcons() {
    const active = Boolean(playingId) && isPlaying;
    if (musicButton) {
      musicButton.textContent = active ? '❚❚' : '▶';
      musicButton.setAttribute('aria-pressed', String(active));
      musicButton.setAttribute('aria-label', active ? '暂停背景音乐' : '播放背景音乐');
      musicButton.classList.toggle('is-playing', active);
    }
    audioList?.querySelectorAll('.media-play').forEach((button) => {
      const on = active && button.dataset.id === playingId;
      button.textContent = on ? '❚❚' : '▶';
      button.setAttribute('aria-label', on ? '暂停' : '播放');
      button.classList.toggle('is-playing', on);
    });
  }

  /** 开始播放某首（保留当前曲目，暂停后可原处继续） */
  function setPlaying(id) {
    playingId = id;
    isPlaying = Boolean(id);
    paintIcons();
  }

  /** 暂停：曲目还留着，进度也留着，下次点播放接着放 */
  function setIdle() {
    isPlaying = false;
    paintIcons();
  }

  /** 列表里先是内置曲目（默认曲在第一），后面才是用户上传的 */
  function allTracks() {
    return [...BUILTIN_TRACKS, ...tracks];
  }

  function renderTracks() {
    syncProgressState();
    if (!audioList) return;
    audioList.replaceChildren();
    if (!allTracks().length) {
      const empty = document.createElement('p');
      empty.className = 'media-empty';
      empty.textContent = '还没有音乐';
      audioList.append(empty);
      return;
    }
    for (const track of allTracks()) {
      const row = document.createElement('div');
      row.className = 'media-row';
      const play = document.createElement('button');
      play.type = 'button';
      play.className = 'media-play';
      play.dataset.id = track.id;
      const active = track.id === playingId && isPlaying;
      play.textContent = active ? '❚❚' : '▶';
      play.setAttribute('aria-label', active ? '暂停' : '播放');
      play.classList.toggle('is-playing', active);
      play.addEventListener('click', () => toggleTrack(track));
      const name = document.createElement('span');
      name.className = 'media-name';
      name.title = '点击播放或暂停';
      const title = document.createElement('span');
      title.className = 'media-name-text';
      title.textContent = track.name || '未命名音乐';
      name.append(title);
      name.addEventListener('click', () => toggleTrack(track));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'media-remove';
      remove.textContent = '删除';
      remove.setAttribute('aria-label', `删除音乐 ${track.name || ''}`);
      remove.addEventListener('click', () => deleteTrack(track));
      if (track.builtin) {
        const badge = document.createElement('span');
        badge.className = 'media-badge';
        badge.textContent = track.id === BUILTIN_TRACK.id ? '默认' : '内置';
        row.append(play, name, badge);
      } else {
        row.append(play, name, remove);
      }
      audioList.append(row);
    }

  }

  /* ---- 播放进度 ---- */

  /** 有没有可播放的音轨；没有时进度滑杆保持禁用并归零 */
  function hasAudioSrc() {
    return Boolean(audio?.src);
  }

  function syncProgressState() {
    if (!audioProgress) return;
    const ready = hasAudioSrc();
    if (!ready) {
      seeking = false;
      audioProgress.value = '0';
    }
    audioProgress.disabled = !ready;
  }

  /** 播放位置变了就把 0–1000 的进度写回滑杆，用户正在拖动时不覆盖 */
  function paintProgress() {
    if (!audioProgress || seeking || !hasAudioSrc()) return;
    const total = audio.duration;
    if (!Number.isFinite(total) || total <= 0) return;
    const ratio = Math.min(1, Math.max(0, audio.currentTime / total));
    audioProgress.value = String(Math.round(ratio * 1000));
  }

  /** 拖动滑杆跳到对应时间；没有音轨就忽略 */
  function seekToProgress() {
    if (!audioProgress || !hasAudioSrc()) return;
    const total = audio.duration;
    if (!Number.isFinite(total) || total <= 0) return;
    const value = Number(audioProgress.value);
    if (!Number.isFinite(value)) return;
    try {
      audio.currentTime = (Math.min(1000, Math.max(0, value)) / 1000) * total;
    } catch (error) {
      /* 元数据还没到时个别浏览器会拒绝定位，忽略即可 */
    }
  }

  function endSeek() {
    if (!audioProgress) return;
    seeking = false;
    seekToProgress();
    paintProgress();
  }

  function stopAudio() {
    if (!audio) return;
    wantPlay = false;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    audioUrl = '';
    playingId = '';
    isPlaying = false;
    paintIcons();
    syncProgressState();
  }

  function toggleTrack(track) {
    if (!audio) return;
    if (playingId === track.id && !audio.paused) {
      wantPlay = false;
      audio.pause();
      setIdle();
      return;
    }
    if (playingId === track.id && audio.paused && audio.src) {
      wantPlay = true;
      attachAudio(audio);
      resumeAudio();
      setPlaying(track.id);
      audio.play().catch(() => {
        wantPlay = false;
        say('浏览器拦住了播放，请再点一次');
        setPlaying('');
      });
      return;
    }
    stopAudio();
    attachAudio(audio);
    resumeAudio();
    if (track.builtin) {
      audioUrl = '';
      audio.src = track.url;
    } else {
      try {
        audioUrl = URL.createObjectURL(track.blob);
      } catch (error) {
        say('这段音频读不出来，换一个格式试试');
        return;
      }
      audio.src = audioUrl;
    }
    selectedId = track.id;
    try {
      localStorage.setItem(SELECTED_KEY, track.id);
    } catch (error) {
      /* 忽略 */
    }
    audio.volume = currentVolume();
    // 新音轨就位，滑杆解除禁用并从 0 开始
    syncProgressState();
    wantPlay = true;
    setPlaying(track.id);
    audio.play().catch(() => {
      wantPlay = false;
      say('浏览器拦住了播放，请再点一次播放');
      setPlaying('');
    });
  }

  async function addAudio(fileList) {
    const files = [...fileList].filter(
      (entry) => (entry.type || '').startsWith('audio/') && entry.size <= MAX_AUDIO_BYTES,
    );
    if (!files.length) {
      say('请选择音频文件，单个不超过 60 MB');
      return;
    }
    const base = Date.now();
    for (const [index, file] of files.entries()) {
      const record = await writeOne({
        id: nextId('audio'),
        kind: 'audio',
        name: file.name,
        type: file.type,
        size: file.size,
        blob: file,
        addedAt: base + index,
      });
      tracks.push(record);
    }
    // 只加进列表，播不播交给用户点 ▶
    renderTracks();
  }

  async function deleteTrack(track) {
    if (!track || track.builtin) return; // 内置曲目不允许删除
    if (playingId === track.id) stopAudio();
    if (selectedId === track.id) selectedId = BUILTIN_TRACK.id;
    await removeOne(track.id);
    tracks = tracks.filter((entry) => entry.id !== track.id);
    renderTracks();
  }

  /* ---- 音量 ---- */

  function currentVolume() {
    const value = Number(audioVolume?.value ?? 60);
    return Math.min(1, Math.max(0, (Number.isFinite(value) ? value : 60) / 100));
  }

  function applyVolume() {
    if (audio) audio.volume = currentVolume();
    try {
      localStorage.setItem(VOLUME_KEY, String(audioVolume?.value ?? 60));
    } catch (error) {
      /* 隐私模式下写不进去，忽略 */
    }
  }

  /* ---- 祝福语 ---- */

  /** 按挂饰种类分组渲染输入框，每组条数跟随默认配置 */
  function renderBlessings() {
    if (!blessingList) return;
    const current = getBlessings(DEFAULT_CONFIG.blessings);
    blessingList.replaceChildren();
    for (const { id, label } of BLESSING_KINDS) {
      const texts = current[id] || [];
      const group = document.createElement('div');
      group.className = 'blessing-group';
      group.dataset.kind = id;
      const kind = document.createElement('span');
      kind.className = 'blessing-kind';
      kind.textContent = label;
      const row = document.createElement('div');
      row.className = 'blessing-row';
      texts.forEach((text, index) => {
        const input = document.createElement('input');
        input.className = 'blessing-input';
        input.type = 'text';
        input.maxLength = 40;
        input.value = text || '';
        input.placeholder = DEFAULT_CONFIG.blessings[id]?.[index] || '写一句祝福';
        input.setAttribute('aria-label', `${label}祝福 ${index + 1}`);
        input.addEventListener('input', scheduleBlessings);
        row.append(input);
      });
      group.append(kind, row);
      blessingList.append(group);
    }
  }

  /** 读出所有输入框，空的用默认文案补上，避免挂饰上出现空祝福 */
  function collectBlessings() {
    const out = {};
    for (const { id } of BLESSING_KINDS) {
      const fallback = DEFAULT_CONFIG.blessings[id] || [];
      const inputs = blessingList
        ? [...blessingList.querySelectorAll(`.blessing-group[data-kind="${id}"] .blessing-input`)]
        : [];
      out[id] = inputs.map((input, index) => input.value.trim() || fallback[index] || '');
    }
    return out;
  }

  /** 输入停顿 300ms 再落盘，避免每敲一个字都写一次 localStorage */
  function scheduleBlessings() {
    window.clearTimeout(blessingTimer);
    blessingTimer = window.setTimeout(() => {
      blessingTimer = 0;
      try {
        setBlessings(collectBlessings());
      } catch (error) {
        /* 存不进去也不影响当前页面，挂饰仍按本次改动显示 */
      }
    }, 300);
  }

  /** 把给定文案写回输入框（恢复默认时用） */
  function fillBlessings(values) {
    if (!blessingList) return;
    for (const { id } of BLESSING_KINDS) {
      const fallback = DEFAULT_CONFIG.blessings[id] || [];
      blessingList.querySelectorAll(`.blessing-group[data-kind="${id}"] .blessing-input`).forEach((input, index) => {
        input.value = values?.[id]?.[index] || fallback[index] || '';
      });
    }
  }

  function restoreBlessings() {
    window.clearTimeout(blessingTimer);
    blessingTimer = 0;
    const base = resetBlessings(DEFAULT_CONFIG.blessings);
    fillBlessings(base);
    say('祝福语已恢复默认');
  }

  /* ---- 开关 ---- */

  function open() {
    if (opened) return;
    opened = true;
    drawer.classList.add('is-open');
    drawer.setAttribute('aria-hidden', 'false');
    toggle?.setAttribute('aria-expanded', 'true');
    if (scrim) {
      scrim.hidden = false;
      requestAnimationFrame(() => scrim.classList.add('is-open'));
    }
    closeButton?.focus({ preventScroll: true });
  }

  function close() {
    if (!opened) return;
    opened = false;
    drawer.classList.remove('is-open');
    drawer.setAttribute('aria-hidden', 'true');
    toggle?.setAttribute('aria-expanded', 'false');
    if (scrim) {
      scrim.classList.remove('is-open');
      window.setTimeout(() => {
        if (!opened) scrim.hidden = true;
      }, 320);
    }
    toggle?.focus({ preventScroll: true });
  }

  /* ---- 绑定 ---- */

  toggle?.addEventListener('click', () => (opened ? close() : open()));
  closeButton?.addEventListener('click', close);
  scrim?.addEventListener('click', close);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || !opened) return;
      event.stopPropagation();
      close();
    },
    true,
  );

  photoInput.addEventListener('change', (event) => {
    // 自己重放清单时不再回头改清单
    if (selfDriven) {
      selfDriven = false;
      return;
    }
    const files = [...(event.target.files || [])];
    if (files.length) adoptPicked(files);
  });

  // 原版导入照片后会把数量写回状态行；补一句「刷新后会自动恢复」，避免和本地面板打架
  if (status && 'MutationObserver' in window) {
    const fix = () => {
      const text = status.textContent || '';
      if (text.includes('刷新后需重新选择照片')) {
        status.textContent = text.replace('刷新后需重新选择照片。', '刷新后会自动恢复。');
      }
    };
    new MutationObserver(fix).observe(status, { childList: true, characterData: true, subtree: true });
  }

  audioInput?.addEventListener('change', (event) => {
    const files = event.target.files;
    if (files && files.length) addAudio(files);
    audioInput.value = '';
  });
  audioAdd?.addEventListener('click', () => audioInput?.click());
  audioVolume?.addEventListener('input', applyVolume);
  musicButton?.addEventListener('click', toggleMusic);
  musicRestart?.addEventListener('click', () => {
    if (!audio) return;
    if (!audio.src) {
      toggleTrack(allTracks().find((item) => item.id === selectedId) || BUILTIN_TRACK);
      return;
    }
    try {
      audio.currentTime = 0;
    } catch (error) {
      /* 有些浏览器在未就绪时不允许 seek，忽略即可 */
    }
    attachAudio(audio);
    resumeAudio();
    wantPlay = true;
    setPlaying(playingId || selectedId);
    audio.play().catch(() => {
      wantPlay = false;
      setIdle();
      say('浏览器拦住了播放，请再点一次');
    });
  });
  photoClear?.addEventListener('click', armClear);
  blessingReset?.addEventListener('click', restoreBlessings);

  if (audio) {
    audio.addEventListener('play', () => {
      if (playingId) setPlaying(playingId);
    });
    audio.addEventListener('pause', () => {
      // 切歌时会先触发一次 pause，这里只在「确实要停」时清掉播放状态
      if (!wantPlay) setIdle();
    });
    audio.addEventListener('error', () => {
      if (!audioUrl) return;
      say('这段音频播放失败，换一个格式试试');
      stopAudio();
    });
    audio.addEventListener('timeupdate', () => {
      paintProgress();
        });
    audio.addEventListener('loadedmetadata', () => {
      // 元数据到位后才有 duration，这时确保滑杆可用
      syncProgressState();
      paintProgress();
    });
  }

  if (audioProgress) {
    // 拖动期间先别让 timeupdate 抢着改 value，否则手感会被拽回去
    const beginSeek = () => {
      seeking = true;
    };
    audioProgress.addEventListener('pointerdown', beginSeek);
    audioProgress.addEventListener('touchstart', beginSeek, { passive: true });
    audioProgress.addEventListener('pointerup', endSeek);
    audioProgress.addEventListener('pointercancel', endSeek);
    audioProgress.addEventListener('touchend', endSeek);
    audioProgress.addEventListener('touchcancel', endSeek);
    audioProgress.addEventListener('input', seekToProgress);
    audioProgress.addEventListener('change', endSeek);
  }

  try {
    const saved = localStorage.getItem(VOLUME_KEY);
    if (saved !== null && audioVolume) audioVolume.value = saved;
  } catch (error) {
    /* 忽略 */
  }
  applyVolume();
  // 还没有音轨，进度滑杆先禁用
  syncProgressState();

  /* ---- 启动：读回上次的素材 ---- */

  // 祝福语存在 localStorage，和 IndexedDB 无关，先渲染一次即可
  renderBlessings();

  async function load() {
    photos = await readAll('photo');
    tracks = await readAll('audio');
    try {
      const saved = localStorage.getItem(SELECTED_KEY);
      if (saved && allTracks().some((item) => item.id === saved)) selectedId = saved;
    } catch (error) {
      /* 忽略 */
    }
    renderPhotos();
    renderTracks();
  }

  /** 页面就绪后把上次导入的照片重新交给原版 */
  async function restorePhotos() {
    if (!photos.length) return;
    for (let i = 0; i < 100; i++) {
      const loading = document.getElementById('loading');
      if (loading?.hidden && !photoInput.disabled) break;
      await new Promise((resolve) => setTimeout(resolve, 300));
    }
    await syncPhotos();
  }

  load().then(restorePhotos);

  return { open, close, load };
}
