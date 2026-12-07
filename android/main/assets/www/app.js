/* LOADUCK Android — UI controller.
   The desktop build is the reference: same quality clamping, codec choice,
   format selector and queue semantics, adapted to one 9:16 screen. */
(function () {
  'use strict';

  var I18N = window.I18N || { ru: {} };
  var params = new URLSearchParams(location.search);
  var NATIVE = false;
  try { NATIVE = !!(window.Android && typeof window.Android.bootstrap === 'function'); } catch (e) {}
  var MOCK = !NATIVE || /(^|[?&])mock=1(&|$)/.test(location.search);

  var ACCENTS = [
    { name: 'Утка', a1: '#38BDF8', a2: '#8B5CF6' },
    { name: 'Закат', a1: '#FF8060', a2: '#FFC454' },
    { name: 'Неон', a1: '#22D3AA', a2: '#3B82F6' },
    { name: 'Сапфир', a1: '#4F8DFF', a2: '#966CFF' },
    { name: 'Маджента', a1: '#E85CFF', a2: '#6366F1' },
    { name: 'Изумруд', a1: '#22C55E', a2: '#14B8A6' }
  ];
  var ACCENT_LABELS = {
    ru: ['Утка', 'Закат', 'Неон', 'Сапфир', 'Маджента', 'Изумруд'],
    en: ['Duck', 'Sunset', 'Neon', 'Sapphire', 'Magenta', 'Emerald'],
    uk: ['Качка', 'Захід сонця', 'Неон', 'Сапфір', 'Маджента', 'Смарагд']
  };

  var QUALITY_OPTS = ['best', '2160', '1440', '1080', '720', '480', '360', 'audio'];
  var CONTAINER_OPTS = ['mp4', 'mkv', 'webm', 'auto'];
  var AUDIO_OPTS = ['mp3', 'm4a', 'opus', 'wav', 'flac'];
  var SHARE_OPTS = ['default', 'best', '2160', '1440', '1080', '720', '480', 'audio'];
  var DEMO_URL = 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';

  var S = {};
  var home = {
    url: '', info: null, probing: false, error: '', pendingAuto: false,
    quality: 'best', container: 'mp4', audioFormat: 'mp3', codec: 'auto',
    preferH264: true, audioOnly: false, exactFormat: '', exactLabel: '',
    advanced: false, rateLimit: 0
  };
  var channel = { input: '', loading: false, error: '', data: null, requested: {}, stats: {} };
  var jobs = [];
  var historyItems = [];
  var engine = { ready: false, error: '', version: '' };
  var appVersion = '1.6.1';
  var ytdlpVersion = '';
  var dataDir = '';
  var lang = 'ru';
  var screen = 'home';
  var jobFilter = 'all';
  var histQuery = '';
  var updating = false;
  var notifAllowed = true;
  var allFilesAllowed = true;
  var sdkInt = 30;
  var lastJobsSig = '';
  var sheetOpen = false;
  var closeModalFn = null;
  var uiReady = false;
  var queuedEvents = [];
  var onboard = { active: false, step: 0, mode: '', accent: '', lang: '', quality: '', timer: 0 };
  var whatsNew = { active: false, timer: 0 };
  var updates = {
    checking: false, update: false, latest: null, releases: null,
    releasesLoading: false, downloading: '', progress: 0, ready: null, error: '', manual: false
  };

  /* ── tiny helpers ───────────────────────────────────────────────────── */

  function $(id) { return document.getElementById(id); }
  function each(sel, fn, root) {
    var list = (root || document).querySelectorAll(sel);
    for (var i = 0; i < list.length; i++) fn(list[i], i);
  }
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      if (c === '&') return '&amp;';
      if (c === '<') return '&lt;';
      if (c === '>') return '&gt;';
      if (c === '"') return '&quot;';
      return '&#39;';
    });
  }
  function T(key, vars) {
    var pack = I18N[lang] || I18N.ru || {};
    var s = pack[key];
    if (s == null) s = (I18N.ru || {})[key];
    if (s == null) s = key;
    if (vars) {
      s = String(s).replace(/\{(\w+)\}/g, function (m, k) {
        return vars[k] == null ? m : String(vars[k]);
      });
    }
    return String(s);
  }
  function icon(name, cls) {
    return '<svg class="i' + (cls ? ' ' + cls : '') + '" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }
  function setText(id, text) { var el = $(id); if (el) el.textContent = text; }
  function up(s) { return String(s == null ? '' : s).toUpperCase(); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function px(v) { return String(v) + 'px'; }

  function fmtBytes(n) {
    n = Number(n) || 0;
    var units = lang === 'en' ? ['B', 'KB', 'MB', 'GB', 'TB'] : ['Б', 'КБ', 'МБ', 'ГБ', 'ТБ'];
    if (n <= 0) return '0 ' + units[0];
    var i = 0;
    var v = n;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    var txt;
    if (i === 0) txt = String(Math.round(v));
    else if (v < 10) txt = v.toFixed(2);
    else if (v < 100) txt = v.toFixed(1);
    else txt = v.toFixed(0);
    if (lang !== 'en') txt = txt.replace('.', ',');
    return txt + ' ' + units[i];
  }
  function filesLabel(n) {
    n = Math.abs(num(n));
    if (lang === 'ru') {
      var a = n % 10, b = n % 100;
      if (a === 1 && b !== 11) return 'файл в истории';
      if (a >= 2 && a <= 4 && (b < 12 || b > 14)) return 'файла в истории';
      return 'файлов в истории';
    }
    if (lang === 'uk') {
      var ua = n % 10, ub = n % 100;
      if (ua === 1 && ub !== 11) return 'файл в історії';
      if (ua >= 2 && ua <= 4 && (ub < 12 || ub > 14)) return 'файли в історії';
      return 'файлів в історії';
    }
    return n === 1 ? 'file in history' : 'files in history';
  }
  function fmtCount(n) {
    n = Number(n) || 0;
    if (n < 1000) return String(n);
    var v, suffix;
    if (lang === 'en') {
      if (n < 1e6) { v = n / 1e3; suffix = 'K'; }
      else if (n < 1e9) { v = n / 1e6; suffix = 'M'; }
      else { v = n / 1e9; suffix = 'B'; }
      return (v < 10 ? v.toFixed(1) : String(Math.round(v))) + suffix;
    }
    if (n < 1e6) { v = n / 1e3; suffix = ' тыс.'; }
    else if (n < 1e9) { v = n / 1e6; suffix = ' млн'; }
    else { v = n / 1e9; suffix = ' млрд'; }
    return (v < 10 ? v.toFixed(1).replace('.', ',') : String(Math.round(v))) + suffix;
  }
  function fmtTime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    function two(x) { return x < 10 ? '0' + x : String(x); }
    return h > 0 ? h + ':' + two(m) + ':' + two(s) : m + ':' + two(s);
  }
  function fmtEta(sec) {
    sec = Math.round(Number(sec) || 0);
    if (sec <= 0) return '';
    if (sec < 60) return sec + (lang === 'en' ? 's' : ' с');
    return fmtTime(sec);
  }
  function fmtSpeed(bps) {
    if (!bps || bps <= 0) return '';
    return fmtBytes(bps) + (lang === 'en' ? '/s' : '/с');
  }
  function fmtDate(epoch) {
    var d = new Date((Number(epoch) || 0) * 1000);
    if (!(d.getTime() > 0)) return '';
    function two(x) { return x < 10 ? '0' + x : String(x); }
    return two(d.getDate()) + '.' + two(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' +
      two(d.getHours()) + ':' + two(d.getMinutes());
  }
  function basename(path) {
    var s = String(path || '').replace(/\\/g, '/');
    var p = s.lastIndexOf('/');
    return p >= 0 ? s.slice(p + 1) : s;
  }
  function truncate(s, n) {
    s = String(s || '');
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }

  function accentByName(name) {
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].name === name) return ACCENTS[i];
    return ACCENTS[0];
  }
  function hexRgb(hex) {
    var m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || '');
    if (!m) return '56, 189, 248';
    return parseInt(m[1], 16) + ', ' + parseInt(m[2], 16) + ', ' + parseInt(m[3], 16);
  }
  function applyAccent(name) {
    var a = accentByName(name);
    var root = document.documentElement.style;
    root.setProperty('--a1', a.a1);
    root.setProperty('--a2', a.a2);
    root.setProperty('--a1-rgb', hexRgb(a.a1));
    root.setProperty('--a2-rgb', hexRgb(a.a2));
  }

  function setSettings(obj) {
    var k;
    for (k in S) if (Object.prototype.hasOwnProperty.call(S, k)) delete S[k];
    if (obj) for (k in obj) if (Object.prototype.hasOwnProperty.call(obj, k)) S[k] = obj[k];
  }
  function savePatch(patch) {
    var k;
    for (k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) S[k] = patch[k];
    try {
      var raw = nativeCall('saveSettings', JSON.stringify(patch));
      var res = raw ? JSON.parse(raw) : null;
      if (res && res.ok) {
        if (res.settings) setSettings(res.settings);
        if (res.downloadDir) S.downloadDir = res.downloadDir;
      }
    } catch (e) {}
    if (patch.accent != null) applyAccent(S.accent);
    if (patch.preferH264 != null) home.preferH264 = !!S.preferH264;
    if (patch.codec != null) home.codec = S.codec;
  }

  /* ── native bridge ──────────────────────────────────────────────────── */
  function nativeCall(name) {
    if (MOCK) {
      if (Mock && typeof Mock[name] === 'function') {
        return Mock[name].apply(Mock, Array.prototype.slice.call(arguments, 1));
      }
      return undefined;
    }
    try {
      return window.Android[name].apply(window.Android, Array.prototype.slice.call(arguments, 1));
    } catch (e) {
      return undefined;
    }
  }
  function parsePayload(payload) {
    if (payload && typeof payload === 'object') return payload;
    if (typeof payload === 'string') {
      try { return JSON.parse(payload); } catch (e) { return {}; }
    }
    return {};
  }
  function emitLocal(type, payload) {
    if (!uiReady) { queuedEvents.push([type, payload]); return; }
    handleEvent(type, payload);
  }

  window.LU = {
    event: function (type, payload) {
      var obj = parsePayload(payload);
      if (!uiReady) { queuedEvents.push([type, obj]); return; }
      handleEvent(type, obj);
    },
    intake: function (url) {
      if (!uiReady) { queuedEvents.push(['intake', { url: String(url || '') }]); return; }
      handleIntake(String(url || ''));
    },
    onBack: function () {
      if (onboard.active) { onboardBack(); return true; }
      if (whatsNew.active) { closeWhatsNew(); return true; }
      if (closeModalFn) { closeModalFn(); return true; }
      if (sheetOpen) { closeSheet(); return true; }
      if (screen !== 'home') { go('home'); return true; }
      if (home.probing) {
        nativeCall('cancelProbe');
        home.probing = false;
        home.pendingAuto = false;
        renderHome();
        return true;
      }
      if (home.info || home.error) {
        resetHomeForm(false);
        renderHome();
        return true;
      }
      return false;
    }
  };

  /* ── event router ───────────────────────────────────────────────────── */

  function handleEvent(type, ev) {
    ev = ev || {};
    if (type === 'toast') {
      toast(ev.text || '', ev.kind || 'info');
    } else if (type === 'probe') {
      onProbe(ev);
    } else if (type === 'channel') {
      onChannel(ev);
    } else if (type === 'vstats') {
      onVideoStats(ev);
    } else if (type === 'engine') {
      onEngine(ev);
    } else if (type === 'update') {
      onUpdate(ev);
    } else if (type === 'appUpdate') {
      onAppUpdate(ev);
    } else if (type === 'appReleases') {
      onAppReleases(ev);
    } else if (type === 'appUpdateProgress') {
      onAppUpdateProgress(ev);
    } else if (type === 'appUpdateReady') {
      onAppUpdateReady(ev);
    } else if (type === 'appInstall') {
      onAppInstall(ev);
    } else if (type === 'cookies') {
      onSettingsPayload(ev);
    } else if (type === 'folder') {
      onFolder(ev);
    } else if (type === 'intake') {
      handleIntake(ev.url || ev);
    } else if (type === 'resume') {
      pollJobs(false);
      refreshRuntime();
      if (screen === 'history') refreshHistory();
    }
  }

  function onEngine(ev) {
    var wasReady = engine.ready;
    engine.ready = !!ev.ready;
    engine.error = ev.error || '';
    if (ev.version) {
      engine.version = ev.version;
      if (!ytdlpVersion) ytdlpVersion = ev.version;
    }
    renderEngine();
    if (engine.error) toast(T('engineFailed'), 'error');
    else if (engine.ready && !ytdlpVersion && engine.version) ytdlpVersion = engine.version;
    if (screen === 'settings') renderSettings();
    if (engine.ready && !wasReady) {
      setTimeout(hideSplash, 250);
      if (S.onboarded) scheduleWhatsNew(1100);
      else scheduleOnboarding(950);
    } else if (engine.error && !wasReady) {
      setTimeout(hideSplash, 400);
      scheduleOnboarding(1100);
    }
  }

  function scheduleOnboarding(delay) {
    if (S.onboarded || onboard.active) return;
    if (onboard.timer) clearTimeout(onboard.timer);
    onboard.timer = setTimeout(showOnboarding, delay);
  }

  function onUpdate(ev) {
    updating = false;
    if (ev && ev.ok) {
      if (ev.version) { ytdlpVersion = ev.version; engine.version = ev.version; }
      if (ev.status === 'ALREADY_UP_TO_DATE') toast(T('upToDate'), 'info');
      else toast(T('updated'), 'success');
    } else {
      toast(T('updateFailed'), 'error');
    }
    renderEngine();
    if (screen === 'settings') renderSettings();
  }

  /* ── app updates (GitHub releases) ──────────────────────────────────── */

  function checkAppUpdate(manual) {
    if (updates.checking) return;
    updates.checking = true;
    updates.manual = !!manual;
    if (screen === 'settings') renderSettings();
    nativeCall('checkAppUpdate');
  }

  function onAppUpdate(ev) {
    updates.checking = false;
    updates.error = '';
    if (ev && ev.ok) {
      if (ev.current) appVersion = ev.current;
      updates.latest = ev.latest || null;
      updates.update = !!ev.update && !!updates.latest;
      if (updates.update) {
        toast(T('updateAvailable', { v: updates.latest.version || '' }), 'info', 4200);
        if (!onboard.active && !whatsNew.active) {
          setTimeout(function () { if (!onboard.active && !whatsNew.active) showUpdatePrompt(); }, 600);
        }
      } else if (updates.manual) {
        toast(T('appUpToDate'), 'success');
      }
    } else {
      updates.error = (ev && ev.error) || T('updateCheckFailed');
      if (updates.manual) toast(T('updateCheckFailed'), 'error');
    }
    updates.manual = false;
    if (screen === 'settings') renderSettings();
    if (screen === 'home') renderHome();
  }

  function showUpdatePrompt() {
    var rel = updates.latest;
    if (!rel || sheetOpen || closeModalFn) return;
    openSheet('<div class="handle"></div>' +
      '<div class="sheet-title-row"><h2>' + esc(T('updateAvailableTitle', { v: rel.version || '' })) + '</h2>' +
      '<button class="icon-btn" type="button" data-act="sheet-close" title="' + esc(T('close')) + '">' + icon('close') + '</button></div>' +
      '<div class="sheet-sub">' + esc(T('updateAvailableSub')) + '</div>' +
      (rel.notes ? '<div class="hint-box"><div class="pre">' + esc(rel.notes) + '</div></div>' : '') +
      '<div class="actions-row" style="margin-top:14px">' +
      '<button class="btn primary" type="button" data-act="rel-get" data-v="' + esc(rel.version || '') + '">' + icon('downloads') + esc(T('updateNow')) + '</button>' +
      '<button class="btn ghost" type="button" data-act="sheet-close">' + esc(T('later')) + '</button>' +
      '</div>');
  }

  function startAppUpdate(rel) {
    rel = rel || updates.latest;
    if (!rel || !rel.url) { toast(T('updateCheckFailed'), 'error'); return; }
    if (updates.downloading) return;
    closeSheet();
    updates.downloading = rel.version || '…';
    updates.progress = 0;
    updates.ready = null;
    updates.error = '';
    showUpdateProgress();
    nativeCall('downloadAppUpdate', rel.url, rel.file || '', rel.version || '');
  }

  function showUpdateProgress() {
    var wrap = $('modal');
    if (!wrap) return;
    wrap.innerHTML = '<div class="modal"><h3>' + esc(T('downloadingUpdate', { v: updates.downloading })) + '</h3>' +
      '<div class="bar" id="updBar"><i style="width:0%"></i></div>' +
      '<p class="sheet-sub" id="updPct" style="margin-top:8px">0%</p></div>';
    wrap.classList.add('show');
    closeModalFn = function () {};
  }

  function onAppUpdateProgress(ev) {
    if (!updates.downloading) return;
    updates.progress = clamp(num(ev && ev.pct), 0, 100);
    var bar = $('updBar');
    var fill = bar ? bar.querySelector('i') : null;
    if (fill) fill.style.width = updates.progress + '%';
    var pct = $('updPct');
    if (pct) pct.textContent = Math.round(updates.progress) + '%' +
      (ev && num(ev.downloaded) > 0 ? ' · ' + fmtBytes(ev.downloaded) : '');
  }

  function onAppUpdateReady(ev) {
    updates.downloading = '';
    if (!ev || !ev.ok) {
      closeModalFn = null;
      var w0 = $('modal');
      if (w0) { w0.classList.remove('show'); w0.innerHTML = ''; }
      toast((ev && ev.error) || T('updateCheckFailed'), 'error');
      return;
    }
    updates.ready = ev;
    var wrap = $('modal');
    if (!wrap) return;
    wrap.innerHTML = '<div class="modal"><h3>' + esc(T('updateReadyTitle', { v: ev.version || '' })) + '</h3>' +
      '<p>' + esc(T('updateReadySub')) + '</p>' +
      '<div class="acts"><button class="btn ghost" type="button" data-modal="0">' + esc(T('later')) + '</button>' +
      '<button class="btn primary" type="button" data-modal="1">' + esc(T('installUpdate')) + '</button></div></div>';
    wrap.classList.add('show');
    var done = false;
    function finish(v) {
      if (done) return;
      done = true;
      wrap.classList.remove('show');
      wrap.innerHTML = '';
      wrap.removeEventListener('click', onClick);
      closeModalFn = null;
      if (v) nativeCall('installAppUpdate', ev.path || '');
    }
    function onClick(e) {
      var b = e.target.closest ? e.target.closest('[data-modal]') : null;
      if (b) { finish(b.getAttribute('data-modal') === '1'); return; }
      if (e.target === wrap) finish(false);
    }
    wrap.addEventListener('click', onClick);
    closeModalFn = function () { finish(false); };
  }

  function onAppInstall(ev) {
    if (!ev || ev.ok) {
      updates.update = false;
      updates.latest = null;
      updates.ready = null;
      if (screen === 'home') renderHome();
      if (screen === 'settings') renderSettings();
      toast(T('installOpen'), 'success');
      return;
    }
    if (ev.status === 'permission') toast(T('installPerm'), 'warn', 5200);
    else toast(ev.error || T('updateCheckFailed'), 'error');
  }

  function openReleasesSheet() {
    updates.releasesLoading = true;
    openSheet('<div class="handle"></div>' +
      '<div class="sheet-title-row"><h2>' + esc(T('allVersions')) + '</h2>' +
      '<button class="icon-btn" type="button" data-act="sheet-close" title="' + esc(T('close')) + '">' + icon('close') + '</button></div>' +
      '<div class="sheet-sub">' + esc(T('versionsHint')) + '</div>' +
      '<div class="fmt-list"><div class="sheet-sub"><span class="spinner"></span> ' + esc(T('checking')) + '</div></div>');
    nativeCall('listAppReleases');
  }

  function onAppReleases(ev) {
    updates.releasesLoading = false;
    if (!ev || !ev.ok) {
      toast((ev && ev.error) || T('updateCheckFailed'), 'error');
      closeSheet();
      return;
    }
    if (ev.current) appVersion = ev.current;
    updates.releases = Array.isArray(ev.releases) ? ev.releases : [];
    if (sheetOpen) renderReleasesSheet();
  }

  function renderReleasesSheet() {
    var rels = updates.releases || [];
    var rows = '';
    for (var i = 0; i < rels.length; i++) {
      var r = rels[i];
      var tag = r.current ? T('currentTag') : (r.newer ? T('newerTag') : T('olderTag'));
      rows += '<div class="fmt-row' + (r.current ? ' on' : '') + '">' +
        '<span class="fmt-ico">' + icon('downloads') + '</span>' +
        '<span class="fmt-main"><b>v' + esc(r.version || '') + (r.prerelease ? ' · beta' : '') + '</b>' +
        '<small>' + esc(tag) + (r.date ? ' · ' + esc(String(r.date).slice(0, 10)) : '') + '</small></span>' +
        (r.url && !r.current
          ? '<button class="btn ghost sm" type="button" data-act="rel-get" data-v="' + esc(r.version || '') + '">' + esc(T('getVersion')) + '</button>'
          : '') +
        '</div>';
    }
    var s = $('sheet');
    if (!s) return;
    s.innerHTML = '<div class="handle"></div>' +
      '<div class="sheet-title-row"><h2>' + esc(T('allVersions')) + '</h2>' +
      '<button class="icon-btn" type="button" data-act="sheet-close" title="' + esc(T('close')) + '">' + icon('close') + '</button></div>' +
      '<div class="sheet-sub">' + esc(T('versionsHint')) + '</div>' +
      '<div class="fmt-list">' + (rows || '<div class="sheet-sub">' + esc(T('noReleases')) + '</div>') + '</div>';
  }

  function findRelease(version) {
    var rels = updates.releases || [];
    for (var i = 0; i < rels.length; i++) if (String(rels[i].version) === String(version)) return rels[i];
    return null;
  }

  function onSettingsPayload(ev) {
    if (ev && ev.downloadDir == null && ev.settings) ev = ev.settings;
    if (ev && (ev.fileTemplate != null || ev.downloadDir != null)) {
      setSettings(ev);
      applyAccent(S.accent);
      home.preferH264 = S.preferH264 !== false;
      renderHome();
      if (screen === 'settings') renderSettings();
    }
  }

  function onFolder(ev) {
    if (ev.settings) setSettings(ev.settings);
    if (ev.path) S.downloadDir = ev.path;
    if (ev.downloadDir) S.downloadDir = ev.downloadDir;
    renderHome();
    if (screen === 'settings') renderSettings();
    if (ev.ok === false && ev.error === 'no path') toast(T('folderNoPath'), 'error');
  }

  function refreshRuntime() {
    var info = null;
    try {
      var raw = nativeCall('appInfo');
      info = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (info) {
      if (typeof info.notif === 'boolean') notifAllowed = info.notif;
      if (typeof info.allFiles === 'boolean') allFilesAllowed = info.allFiles;
      if (info.ytdlp) ytdlpVersion = info.ytdlp;
      if (info.downloadDir) S.downloadDir = info.downloadDir;
      if (info.version) appVersion = info.version;
      if (info.engineReady) { engine.ready = true; engine.error = ''; }
      if (info.engineError) { engine.ready = false; engine.error = info.engineError; }
    }
    renderEngine();
    if (screen === 'settings') renderSettings();
  }

  /* ── toast / sheet / modal ──────────────────────────────────────────── */

  function toast(text, kind, ms) {
    text = String(text || '');
    if (!text) return;
    var wrap = $('toasts');
    if (!wrap) return;
    var k = kind || 'info';
    var ic = k === 'success' ? 'check' : (k === 'error' || k === 'warn') ? 'alert' : 'info';
    var el = document.createElement('div');
    el.className = 'toast ' + k;
    el.innerHTML = icon(ic) + '<div>' + esc(text) + '</div>';
    wrap.appendChild(el);
    while (wrap.children.length > 3) wrap.removeChild(wrap.firstElementChild);
    setTimeout(function () {
      el.classList.add('out');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 240);
    }, ms || 2800);
  }

  function openSheet(html) {
    var s = $('sheet');
    var scrim = $('scrim');
    if (!s || !scrim) return;
    s.innerHTML = html;
    scrim.classList.add('show');
    sheetOpen = true;
    requestAnimationFrame(function () { s.classList.add('open'); });
  }
  function closeSheet() {
    var s = $('sheet');
    var scrim = $('scrim');
    if (!s) return;
    s.classList.remove('open');
    if (scrim) scrim.classList.remove('show');
    sheetOpen = false;
    setTimeout(function () { if (!sheetOpen && s) s.innerHTML = ''; }, 320);
  }
  function confirmModal(title, message, okLabel, danger) {
    return new Promise(function (resolve) {
      var wrap = $('modal');
      if (!wrap) { resolve(false); return; }
      wrap.innerHTML = '<div class="modal"><h3>' + esc(title) + '</h3><p>' + esc(message) + '</p>' +
        '<div class="acts"><button class="btn ghost" type="button" data-modal="0">' + esc(T('cancelBtn')) + '</button>' +
        '<button class="btn ' + (danger ? 'danger' : 'primary') + '" type="button" data-modal="1">' + esc(okLabel) + '</button></div></div>';
      wrap.classList.add('show');
      var done = false;
      function finish(v) {
        if (done) return;
        done = true;
        wrap.classList.remove('show');
        wrap.innerHTML = '';
        wrap.removeEventListener('click', onClick);
        closeModalFn = null;
        resolve(v);
      }
      function onClick(e) {
        var b = e.target.closest ? e.target.closest('[data-modal]') : null;
        if (b) { finish(b.getAttribute('data-modal') === '1'); return; }
        if (e.target === wrap) finish(false);
      }
      wrap.addEventListener('click', onClick);
      closeModalFn = function () { finish(false); };
    });
  }
  function messageModal(title, message) {
    var wrap = $('modal');
    if (!wrap) return;
    wrap.innerHTML = '<div class="modal"><h3>' + esc(title) + '</h3><p class="pre">' + esc(message) + '</p>' +
      '<div class="acts"><button class="btn primary" type="button" data-modal="0">' + esc(T('close')) + '</button></div></div>';
    wrap.classList.add('show');
    function finish() {
      wrap.classList.remove('show');
      wrap.innerHTML = '';
      wrap.removeEventListener('click', onClick);
      closeModalFn = null;
    }
    function onClick(e) {
      var b = e.target.closest ? e.target.closest('[data-modal]') : null;
      if (b || e.target === wrap) finish();
    }
    wrap.addEventListener('click', onClick);
    closeModalFn = finish;
  }

  /* ── quality / codec / size (mirrors the desktop build) ─────────────── */

  function autoCodecName(q) {
    var codec = effectiveCodec(q);
    if (codec === 'h264') return 'H.264';
    if (codec === 'vp9') return 'VP9';
    if (codec === 'av1') return 'AV1';
    var info = home.info;
    if (!info) return '';
    var maxH = (!q || q === 'best') ? 99999 : (parseInt(q, 10) || 0);
    var f = pickVideoFormat(info, maxH, 'auto', fastMode());
    return f ? codecShort(f.vcodec) : '';
  }
  function qualityLabel(q) {
    var c = autoCodecName(q);
    var suffix = c ? ' · ' + c : '';
    if (q === 'audio') return T('audioOnly') + ' · ' + up(home.audioFormat);
    if (!q || q === 'best') return T('bestAvailable') + suffix;
    return q + 'p · ' + up(home.audioOnly ? home.audioFormat : home.container) + suffix;
  }
  function sizeOf(info, f) {
    if (!f) return 0;
    if (num(f.filesize) > 0) return num(f.filesize);
    if (num(f.tbr) > 0 && num(info.duration) > 0) return num(f.tbr) * 1000 / 8 * num(info.duration);
    return 0;
  }
  function protoRank(f) {
    var p = String(f.proto || '').toLowerCase();
    if (p.indexOf('m3u8') >= 0) return 2;
    if (p.indexOf('dash') >= 0) return 0;
    return 1;
  }
  function codecMatch(vcodec, codec) {
    var cf = String(codec || 'auto').toLowerCase();
    if (!cf || cf === 'auto') return true;
    var vc = String(vcodec || '').toLowerCase();
    if (cf === 'h264') return vc.indexOf('avc') === 0 || vc.indexOf('h264') === 0;
    if (cf === 'vp9') return vc.indexOf('vp9') === 0 || vc.indexOf('vp09') === 0;
    if (cf === 'av1') return vc.indexOf('av01') === 0 || vc.indexOf('av1') === 0;
    return true;
  }
  function scoreHigher(a, b) {
    for (var i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  }
  // Fast mode downloads HLS (m3u8) streams, which yt-dlp fetches as many small
  // fragments in parallel — the only way to get past per-connection throttling.
  function fastMode() { return S.fastMode !== false; }
  // Picks the exact stream yt-dlp will get, so the size shown on screen is the
  // size actually downloaded. Normal mode prefers DASH (same picture, sane size);
  // fast mode prefers HLS so --concurrent-fragments can ramp up the speed.
  function pickVideoFormat(info, maxH, codec, fast) {
    if (!info || !info.formats) return null;
    var best = null;
    var bestScore = null;
    for (var i = 0; i < info.formats.length; i++) {
      var f = info.formats[i];
      if (!f.hasVideo || !(f.height > 0) || f.height > maxH) continue;
      if (!codecMatch(f.vcodec, codec)) continue;
      var score = [f.height, f.hasAudio ? 0 : 1, fast ? protoRank(f) : -protoRank(f), num(f.fps), num(f.tbr)];
      if (!best || scoreHigher(score, bestScore)) { best = f; bestScore = score; }
    }
    return best;
  }
  function pickAudioFormat(info, container) {
    if (!info || !info.formats) return null;
    var want = String(container || '').toLowerCase() === 'webm' ? 'webm' : 'm4a';
    var best = null;
    for (var i = 0; i < info.formats.length; i++) {
      var f = info.formats[i];
      if (f.hasVideo || !f.hasAudio) continue;
      if (!best) { best = f; continue; }
      var fw = String(f.ext || '').toLowerCase() === want ? 1 : 0;
      var bw = String(best.ext || '').toLowerCase() === want ? 1 : 0;
      if (fw > bw || (fw === bw && num(f.tbr) > num(best.tbr))) best = f;
    }
    return best;
  }
  function pickFormats(info, q, audioOnly, codec, container) {
    if (!info || !info.formats) return null;
    if (audioOnly) return { video: null, audio: pickAudioFormat(info, container) };
    var maxH = (!q || q === 'best') ? 99999 : (parseInt(q, 10) || 0);
    var v = pickVideoFormat(info, maxH, codec, fastMode());
    if (!v) return null;
    return { video: v, audio: v.hasAudio ? null : pickAudioFormat(info, container) };
  }
  function effectiveCodec(q) {
    if (home.codec && home.codec !== 'auto') return home.codec;
    if (home.preferH264 && q && q !== 'best' && num(q) > 0 && num(q) <= 1080) {
      var hs = (home.info && home.info.heightsH264) || [];
      for (var i = 0; i < hs.length; i++) if (String(hs[i]) === String(q)) return 'h264';
      // No H.264 stream at this exact height: keep the chosen resolution and
      // take whatever codec exists instead of silently dropping to a lower one.
      return 'auto';
    }
    return 'auto';
  }
  function estimateSize(info, q, audioOnly, codec) {
    if (!info || !info.formats) return 0;
    if (audioOnly) {
      var a = pickAudioFormat(info, 'auto');
      return a ? sizeOf(info, a) : 0;
    }
    var maxH = q === 'best' ? 99999 : (parseInt(q, 10) || 0);
    var v = pickVideoFormat(info, maxH, codec, fastMode());
    var au = pickAudioFormat(info, 'auto');
    return (v ? sizeOf(info, v) : 0) + (v && v.hasAudio ? 0 : (au ? sizeOf(info, au) : 0));
  }
  function exactSelector(sel) {
    if (!sel) return '';
    if (!sel.video) return sel.audio ? sel.audio.id : '';
    if (sel.video.hasAudio) return sel.video.id;
    return sel.video.id + (sel.audio ? '+' + sel.audio.id : '');
  }
  function findFormat(info, id) {
    var fs = (info && info.formats) || [];
    for (var i = 0; i < fs.length; i++) if (fs[i].id === id) return fs[i];
    return null;
  }
  function formatSelector(quality, container, exactId, codec) {
    if (exactId) return exactId + '+bestaudio/best';
    var q = quality || 'best';
    var c = String(container || '').toLowerCase();
    if (q === 'audio') return 'bestaudio[ext=m4a]/bestaudio/best';
    var h = (q !== 'best' && q !== '') ? '[height<=' + q + ']' : '';
    var cf = '';
    if (codec === 'h264') cf = "[vcodec~='^(avc|h264)']";
    else if (codec === 'vp9') cf = "[vcodec~='^vp0?9']";
    else if (codec === 'av1') cf = "[vcodec~='^(av01|av1)']";
    var audio = 'bestaudio';
    if (c === 'mp4') audio = 'bestaudio[ext=m4a]';
    else if (c === 'webm') audio = 'bestaudio[ext=webm]';
    var v = 'bestvideo' + h + cf;
    return v + '+' + audio + '/' + v + '+bestaudio/best' + h;
  }
  function codecShort(codec) {
    var c = String(codec || '').toLowerCase();
    if (!c || c === 'none') return '';
    if (c.indexOf('avc') === 0) return 'H.264';
    if (c.indexOf('hev') === 0 || c.indexOf('hvc') === 0) return 'H.265';
    if (c.indexOf('vp9') === 0 || c.indexOf('vp09') === 0) return 'VP9';
    if (c.indexOf('vp8') === 0) return 'VP8';
    if (c.indexOf('av01') === 0 || c.indexOf('av1') === 0) return 'AV1';
    if (c.indexOf('mp4a') === 0) return 'AAC';
    if (c.indexOf('opus') === 0) return 'Opus';
    if (c.indexOf('vorbis') === 0) return 'Vorbis';
    if (c.indexOf('mp3') === 0) return 'MP3';
    return String(codec);
  }
  function formatRowLabel(f) {
    if (f.height > 0) return f.height + 'p';
    if (f.resolution) return f.resolution;
    return T('audio');
  }

  /* ── home state ─────────────────────────────────────────────────────── */

  function resetHomeForm(keepUrl) {
    home.info = null;
    home.probing = false;
    home.error = '';
    home.pendingAuto = false;
    home.exactFormat = '';
    home.exactLabel = '';
    home.quality = S.defaultQuality || 'best';
    home.container = S.defaultContainer || 'mp4';
    home.audioFormat = S.audioFormat || 'mp3';
    home.codec = S.codec || 'auto';
    home.preferH264 = S.preferH264 !== false;
    home.audioOnly = home.quality === 'audio';
    home.rateLimit = 0;
    home.advanced = false;
    if (!keepUrl) home.url = '';
  }

  function probe(input) {
    var value = String(input == null ? home.url : input || '').trim();
    if (!value) {
      tokenFocus('urlInput');
      toast(T('urlPh'), 'info');
      return;
    }
    if (/^@[^\s/]+$/.test(value)) {
      channel.input = value;
      go('channels');
      openChannel(value);
      return;
    }
    if (home.probing) {
      toast(T('waitAnalysis'), 'info');
      return;
    }
    home.url = value;
    home.probing = true;
    home.info = null;
    home.error = '';
    home.exactFormat = '';
    home.exactLabel = '';
    renderHome();
    nativeCall('probe', value);
  }

  function onProbe(ev) {
    if (ev.canceled) {
      home.probing = false;
      renderHome();
      return;
    }
    home.probing = false;
    if (!ev.ok) {
      home.info = null;
      home.error = ev.error || T('unknownError');
      home.pendingAuto = false;
      renderHome();
      toast(T('probeError'), 'error');
      return;
    }
    var info = ev.info || {};
    home.info = info;

    var auto = home.pendingAuto;
    home.pendingAuto = false;
    var shareQ = S.shareQuality || 'default';
    var q = (auto && shareQ !== 'default') ? shareQ : (S.defaultQuality || 'best');

    home.quality = q || 'best';
    home.container = S.defaultContainer || 'mp4';
    home.audioFormat = S.audioFormat || 'mp3';
    home.codec = S.codec || 'auto';
    home.preferH264 = S.preferH264 !== false;

    if (!info.hasH264) home.preferH264 = false;
    if (home.codec === 'h264' && !info.hasH264) home.codec = 'auto';
    if (home.codec === 'vp9' && !info.hasVP9) home.codec = 'auto';
    if (home.codec === 'av1' && !info.hasAV1) home.codec = 'auto';

    if (home.quality !== 'best' && home.quality !== 'audio') {
      var qh = parseInt(home.quality, 10) || 0;
      var any = (info.heights || []).indexOf(qh) >= 0;
      if (!any) {
        home.quality = 'best';
      } else if (home.preferH264 && qh > 1080) {
        home.preferH264 = false;
        savePatch({ preferH264: false });
      }
    }
    home.audioOnly = home.quality === 'audio';

    renderHome();
    toast(T('linkAnalyzed'), 'success');
    if (auto) setTimeout(function () { startDownload(); }, 260);
  }

  function pickQuality(q) {
    if (q === home.quality && !home.exactFormat) return;
    home.exactFormat = '';
    home.exactLabel = '';
    if (q !== 'best' && q !== 'audio' && num(q) > 1080 && home.preferH264) {
      home.preferH264 = false;
      savePatch({ preferH264: false });
      toast(T('h264High'), 'info', 4500);
      toast(T('vp9Warn'), 'warn', 4500);
    }
    home.quality = q;
    home.audioOnly = q === 'audio';
    savePatch({ defaultQuality: q });
    renderHome();
  }

  function toggleH264() {
    home.preferH264 = !home.preferH264;
    savePatch({ preferH264: home.preferH264 });
    if (home.preferH264) {
      home.exactFormat = '';
      home.exactLabel = '';
      if (home.quality !== 'best' && home.quality !== 'audio') {
        var allowed = false;
        var hs = (home.info && home.info.heightsH264) || [];
        for (var i = 0; i < hs.length; i++) if (String(hs[i]) === home.quality) { allowed = true; break; }
        if (!allowed) { home.quality = 'best'; home.audioOnly = false; }
      }
    }
    renderHome();
  }

  function pickCodec(id) {
    var info = home.info;
    if (!info) return;
    if (id === 'h264' && !info.hasH264) return;
    if (id === 'vp9' && !info.hasVP9) return;
    if (id === 'av1' && !info.hasAV1) return;
    home.codec = id;
    savePatch({ codec: id });
    if (home.preferH264 && home.quality !== 'best' && home.quality !== 'audio' && num(home.quality) > 1080) {
      home.preferH264 = false;
      savePatch({ preferH264: false });
    }
    renderHome();
  }

  function startDownload() {
    if (!home.info) {
      toast(T('startFromHome'), 'warn');
      return;
    }
    if (engine.error) {
      toast(T('engineFailed'), 'error');
      return;
    }
    var info = home.info;
    var q = home.audioOnly ? 'audio' : (home.quality || 'best');
    var container = home.audioOnly ? (home.audioFormat || 'mp3') : (home.container || 'mp4');
    var selCodec = home.audioOnly ? 'auto' : effectiveCodec(q);

    var legacySel = formatSelector(q, container, '', selCodec);
    var formatSel = legacySel;
    if (home.exactFormat) {
      var ef = findFormat(info, home.exactFormat);
      if (ef && ef.hasVideo && !ef.hasAudio) formatSel = home.exactFormat + '+bestaudio/' + legacySel;
      else if (ef && ef.hasVideo && ef.hasAudio) formatSel = home.exactFormat + '/' + legacySel;
      else formatSel = home.exactFormat + '/bestaudio';
    } else {
      var exactSel = exactSelector(pickFormats(info, q, home.audioOnly, selCodec, container));
      if (exactSel) formatSel = exactSel + '/' + legacySel;
    }

    var label = home.exactFormat ? home.exactLabel : qualityLabel(q);
    var payload = {
      url: info.webpageUrl || info.url || home.url,
      title: info.title || '',
      thumbnail: info.thumbnail || '',
      qualityLabel: label,
      formatSel: formatSel,
      outDir: S.downloadDir || '',
      template: S.fileTemplate || '%(title)s.%(ext)s',
      audioOnly: !!home.audioOnly,
      audioFormat: home.audioFormat || 'mp3',
      mergeTo: !home.audioOnly && home.container !== 'auto',
      container: home.audioOnly ? home.audioFormat : (home.container || 'mp4'),
      embedMeta: S.embedMeta !== false,
      embedThumbnail: S.embedThumbnail !== false,
      writeSubs: !!S.writeSubs,
      embedSubs: !!S.embedSubs,
      cookiesFile: S.cookiesFile || '',
      rateLimit: home.rateLimit || 0
    };

    var res = null;
    try {
      var raw = nativeCall('enqueue', JSON.stringify(payload));
      res = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (!res || !res.ok) {
      if (res && res.error === 'duplicate') {
        toast(T('duplicate'), 'info');
        jobFilter = 'active';
        go('downloads');
      } else {
        toast((res && res.error) || T('unknownError'), 'error');
      }
      return;
    }
    toast(T('added', { title: truncate(info.title || info.url, 40) }), 'success');
    go('downloads');
    pollJobs(true);
  }

  /* ── home render ────────────────────────────────────────────────────── */

  function updateBannerHtml() {
    if (!updates.update || !updates.latest) return '';
    return '<div class="card upd-banner">' +
      '<span class="upd-ico">' + icon('downloads') + '</span>' +
      '<div class="upd-text"><b>' + esc(T('updateAvailable', { v: updates.latest.version || '' })) + '</b>' +
      '<small>' + esc(T('updateAvailableSub')) + '</small></div>' +
      '<button class="btn primary sm" type="button" data-act="update-app">' + esc(T('updateNow')) + '</button>' +
      '</div>';
  }

  function renderHome() {
    var el = $('homeBody');
    if (!el) return;
    var banner = updateBannerHtml();
    if (home.probing) { el.innerHTML = banner + probingHtml(); return; }
    if (home.error) { el.innerHTML = banner + homeErrorHtml(); return; }
    if (!home.info) { el.innerHTML = banner + tipsHtml(); return; }
    el.innerHTML = banner + mediaCardHtml(home.info) + qualityCardHtml(home.info) +
      formatCardHtml(home.info) + (home.audioOnly ? '' : codecCardHtml(home.info)) +
      saveCardHtml() + advancedCardHtml(home.info) + ctaHtml();
    syncRateFill();
  }

  function tipsHtml() {
    return '<div class="card">' +
      '<div class="card-title">' + icon('info') + esc(T('howTo')) + '</div>' +
      '<div class="steps">' +
      '<div class="step"><i>1</i><span>' + esc(T('tip1')) + '</span></div>' +
      '<div class="step"><i>2</i><span>' + esc(T('tip2')) + '</span></div>' +
      '<div class="step"><i>3</i><span>' + esc(T('tip3')) + '</span></div>' +
      '</div></div>';
  }

  function probingHtml() {
    return '<div class="card media-card">' +
      '<div class="thumb"><div class="skel" style="width:100%;height:100%"></div></div>' +
      '<div class="media-info">' +
      '<div class="skel" style="height:15px;width:88%;border-radius:6px"></div>' +
      '<div class="skel" style="height:15px;width:56%;border-radius:6px;margin-top:8px"></div>' +
      '<div class="skel" style="height:11px;width:42%;border-radius:5px;margin-top:11px"></div>' +
      '</div></div>' +
      '<div class="card loading-card"><span class="spinner"></span>' + esc(T('analyzing')) + '</div>';
  }

  function homeErrorHtml() {
    return '<div class="card">' +
      '<div class="err-box"><b>' + icon('alert') + esc(T('probeError')) + '</b>' + esc(home.error) + '</div>' +
      '<div class="actions-row" style="margin-top:10px">' +
      '<button class="btn soft sm" type="button" data-act="retry-probe">' + icon('refresh') + esc(T('retry')) + '</button>' +
      '<button class="btn ghost sm" type="button" data-act="open-video">' + icon('external') + esc(T('openInBrowser')) + '</button>' +
      '</div></div>';
  }

  function mediaCardHtml(info) {
    var dur = info.durationText || fmtTime(info.duration);
    var meta = [];
    if (info.uploader) meta.push('<span>' + icon('users') + esc(info.uploader) + '</span>');
    if (num(info.viewCount) > 0) meta.push('<span>' + icon('eye') + fmtCount(info.viewCount) + ' ' + esc(T('views')) + '</span>');
    if (num(info.likeCount) > 0) meta.push('<span>' + icon('like') + fmtCount(info.likeCount) + ' ' + esc(T('likes')) + '</span>');
    if (info.isPlaylist) {
      var pn = num(info.playlistCount);
      meta.push('<span>' + icon('queue') + esc(pn > 0 ? T('playlistVideos', { n: pn }) : T('playlist')) + '</span>');
    }
    return '<div class="card media-card">' +
      '<div class="thumb">' +
      (info.thumbnail ? '<img src="' + esc(info.thumbnail) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') +
      '<button class="play" type="button" data-act="open-video" aria-label="' + esc(T('openInBrowser')) + '"><span>' + icon('play') + '</span></button>' +
      (info.isLive ? '<span class="live-badge">' + esc(T('live')) + '</span>' : '') +
      (dur && !info.isLive ? '<span class="dur">' + esc(dur) + '</span>' : '') +
      '</div>' +
      '<div class="media-info"><h2>' + esc(info.title || info.url) + '</h2>' +
      (meta.length ? '<div class="media-meta">' + meta.join('') + '</div>' : '') +
      '<div class="actions-row" style="margin-top:10px">' +
      '<button class="btn ghost sm" type="button" data-act="copy-link">' + icon('copy') + esc(T('copyLink')) + '</button>' +
      '<button class="btn ghost sm" type="button" data-act="share-link">' + icon('share') + esc(T('share')) + '</button>' +
      '<button class="icon-btn" type="button" data-act="open-video" title="' + esc(T('openInBrowser')) + '">' + icon('external') + '</button>' +
      '</div></div></div>';
  }

  function qualityCardHtml(info) {
    var qs = ['best'];
    var heights = info.heights || [];
    for (var i = 0; i < heights.length; i++) qs.push(String(heights[i]));
    qs.push('audio');
    var chips = '';
    for (var k = 0; k < qs.length; k++) {
      var q = qs[k];
      var label = q === 'best' ? T('maximum') : (q === 'audio' ? T('audioOnly') : q + 'p');
      var sz = estimateSize(info, q, q === 'audio', effectiveCodec(q));
      var sub = sz > 0 ? '~' + fmtBytes(sz) : '';
      var ic = q === 'audio' ? 'music' : (q === 'best' ? 'sparkles' : 'video');
      var sel = !home.exactFormat && home.quality === q;
      chips += '<button class="chip q' + (sel ? ' on' : '') + '" type="button" data-act="quality" data-q="' + esc(q) + '">' +
        icon(ic) + '<b>' + esc(label) + '</b>' + (sub ? '<small>' + esc(sub) + '</small>' : '') + '</button>';
    }
    var maxH = 0;
    for (var h = 0; h < heights.length; h++) maxH = Math.max(maxH, num(heights[h]));
    var h264 = '';
    if (info.hasH264) {
      h264 = '<div class="row"><div class="grow"><div class="lbl">' + esc(T('compatH264')) + '</div></div>' +
        '<button class="toggle' + (home.preferH264 ? ' on' : '') + '" type="button" role="switch" aria-checked="' +
        (home.preferH264 ? 'true' : 'false') + '" data-act="h264" aria-label="' + esc(T('compatH264')) + '"></button></div>';
      if (maxH > 1080) h264 += '<div class="hint-box warn">' + icon('alert') + '<div>' + esc(T('h264Hint')) + '</div></div>';
    }
    return '<div class="sec"><div class="sec-head"><h2>' + esc(T('quality')) + '</h2></div>' +
      '<div class="card tight">' + h264 +
      '<div class="chips" style="' + (h264 ? 'margin-top:12px' : '') + '">' + chips + '</div>' +
      '</div></div>';
  }

  function formatCardHtml() {
    var opts = home.audioOnly ? AUDIO_OPTS : CONTAINER_OPTS;
    var cur = home.audioOnly ? home.audioFormat : home.container;
    var chips = '';
    for (var i = 0; i < opts.length; i++) {
      var v = opts[i];
      var label = v === 'auto' ? T('original') : up(v);
      chips += '<button class="chip' + (cur === v ? ' on' : '') + '" type="button" data-act="' +
        (home.audioOnly ? 'audiofmt' : 'container') + '" data-v="' + esc(v) + '">' + esc(label) + '</button>';
    }
    return '<div class="sec"><div class="sec-head"><h2>' + esc(home.audioOnly ? T('audioFormat') : T('container')) +
      '</h2></div><div class="card tight"><div class="chips">' + chips + '</div></div></div>';
  }

  function codecNote(id) {
    if (id === 'auto') {
      var c = autoCodecName(home.audioOnly ? 'audio' : home.quality);
      return T('codecAuto') + (c ? ' · ' + c : '');
    }
    if (id === 'h264') return T('codecH264');
    if (id === 'vp9') return T('vp9Note');
    if (id === 'av1') return T('av1Note');
    return '';
  }
  function codecCardHtml(info) {
    var list = [
      { id: 'auto', name: T('auto'), avail: true },
      { id: 'h264', name: 'H.264', avail: !!info.hasH264 },
      { id: 'vp9', name: 'VP9', avail: !!info.hasVP9 },
      { id: 'av1', name: 'AV1', avail: !!info.hasAV1 }
    ];
    var chips = '';
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      chips += '<button class="chip' + (home.codec === c.id ? ' on' : '') + '" type="button" data-act="codec" data-v="' +
        esc(c.id) + '"' + (c.avail ? '' : ' disabled') + '>' + icon('video') + esc(c.name) + '</button>';
    }
    var note = '';
    for (var k = 0; k < list.length; k++) if (list[k].id === home.codec) note = codecNote(home.codec);
    return '<div class="sec"><div class="sec-head"><h2>' + esc(T('codec')) + '</h2></div>' +
      '<div class="card tight"><div class="chips">' + chips + '</div>' +
      (note ? '<div class="hint-box">' + icon('info') + '<div>' + esc(note) + '</div></div>' : '') +
      '</div></div>';
  }

  function saveCardHtml() {
    var path = S.downloadDir || '';
    return '<div class="sec"><div class="sec-head"><h2>' + esc(T('saveTo')) + '</h2></div>' +
      '<div class="card tight">' +
      '<div class="field"><span class="ico">' + icon('folder') + '</span><span class="path" title="' + esc(path) + '">' + esc(path) + '</span>' +
      '<button class="icon-btn tiny" type="button" data-act="folder-change" title="' + esc(T('change')) + '">' + icon('folder') + '</button>' +
      '<button class="icon-btn tiny" type="button" data-act="folder-open" title="' + esc(T('openFolder')) + '">' + icon('external') + '</button></div>' +
      '<div class="field-label">' + esc(T('fileTemplate')) + '</div>' +
      '<div class="field"><input id="homeTemplate" type="text" autocomplete="off" spellcheck="false" value="' +
      esc(S.fileTemplate || '%(title)s.%(ext)s') + '" placeholder="%(title)s.%(ext)s"></div>' +
      '<div class="field-hint">%(title)s · %(id)s · %(ext)s · %(upload_date)s · %(duration)s</div>' +
      '<div class="switch-block">' +
      switchRow('embedThumbnail', T('embedCover')) +
      switchRow('embedMeta', T('metadata')) +
      switchRow('writeSubs', T('subtitles')) +
      '</div></div></div>';
  }
  function switchRow(key, label) {
    var on = !!S[key];
    return '<div class="row"><div class="grow"><div class="lbl">' + esc(label) + '</div></div>' +
      '<button class="toggle' + (on ? ' on' : '') + '" type="button" role="switch" aria-checked="' +
      (on ? 'true' : 'false') + '" data-act="opt" data-key="' + esc(key) + '" aria-label="' + esc(label) + '"></button></div>';
  }

  function advancedCardHtml(info) {
    if (!home.advanced) {
      return '<div class="sec"><button class="btn ghost wide" type="button" data-act="adv-toggle">' +
        icon('settings') + esc(T('more')) + '</button></div>';
    }
    var rate = home.rateLimit || 0;
    var pct = Math.round(rate / 8192 * 100);
    var cookieName = S.cookiesName || basename(S.cookiesFile) || T('noCookies');
    return '<div class="sec"><div class="card tight">' +
      '<div class="adv-head"><b>' + esc(T('speedLimit')) + '</b><span id="rateValue">' +
      esc(rate ? rate + T('kbS') : T('unlimited')) + '</span></div>' +
      '<div class="slider-wrap"><input id="homeRate" type="range" min="0" max="8192" step="64" value="' + rate +
      '" style="--fill:' + pct + '%"></div>' +
      '<div class="row" style="margin-top:6px"><div class="grow"><div class="lbl">' + esc(T('cookies')) + '</div>' +
      '<div class="desc">' + esc(cookieName) + '</div></div>' +
      '<button class="btn ghost sm" type="button" data-act="cookies-pick">' + icon('cookie') + esc(T('cookiesPick')) + '</button>' +
      (S.cookiesFile ? '<button class="icon-btn tiny" type="button" data-act="cookies-clear" title="' + esc(T('cookiesClear')) + '">' + icon('trash') + '</button>' : '') +
      '</div>' +
      '<div class="row" style="margin-top:6px"><div class="grow"><div class="lbl">' + esc(T('exactFormats')) + '</div>' +
      '<div class="desc">' + esc(T('exactHint')) + '</div></div>' +
      '<button class="btn ghost sm" type="button" data-act="formats-open">' + icon('queue') + esc(T('formats')) + '</button></div>' +
      (home.exactFormat ? '<div class="hint-box">' + icon('check') + '<div>' + esc(T('formatLabel')) + esc(home.exactLabel) + '</div></div>' : '') +
      '<button class="btn ghost wide sm" type="button" data-act="adv-toggle" style="margin-top:10px">' + esc(T('hideMore')) + '</button>' +
      '</div></div>';
  }

  function syncRateFill() {
    var el = $('homeRate');
    if (!el) return;
    el.style.setProperty('--fill', Math.round((num(el.value) / 8192) * 100) + '%');
    var val = num(el.value);
    home.rateLimit = val;
    var lab = $('rateValue');
    if (lab) lab.textContent = val ? val + T('kbS') : T('unlimited');
  }

  function ctaHtml() {
    var hint = home.exactFormat ? T('formatLabel') + home.exactLabel : qualityLabel(home.audioOnly ? 'audio' : home.quality);
    return '<div class="cta"><div class="cta-info"><small>' + esc(T('willSave')) + '</small><b title="' + esc(hint) + '">' +
      esc(hint) + '</b></div><button class="btn primary" type="button" data-act="download">' +
      icon('downloads') + esc(T('download')) + '</button></div>';
  }

  /* ── channel ────────────────────────────────────────────────────────── */

  function openChannel(input) {
    var value = String(input == null ? channel.input : input || '').trim();
    if (!value) { tokenFocus('channelInput'); toast(T('channelPh'), 'info'); return; }
    if (channel.loading) { toast(T('waitChannel'), 'info'); return; }
    channel.input = value;
    channel.loading = true;
    channel.error = '';
    channel.data = null;
    channel.requested = {};
    channel.stats = {};
    renderChannel();
    nativeCall('channel', value);
  }

  function onChannel(ev) {
    channel.loading = false;
    if (!ev.ok) {
      channel.error = ev.error || T('channelNotFound');
      channel.data = null;
      renderChannel();
      toast(T('channelOpenError'), 'error');
      return;
    }
    channel.error = '';
    channel.data = ev.channel || null;
    channel.requested = {};
    channel.stats = {};
    renderChannel();
  }

  function emptyState(ic, title, hint) {
    return '<div class="empty"><div class="ring">' + icon(ic) + '</div><b>' + esc(title) + '</b>' +
      (hint ? '<p>' + esc(hint) + '</p>' : '') + '</div>';
  }

  function renderChannel() {
    var el = $('channelBody');
    if (!el) return;
    if (channel.loading) {
      el.innerHTML = '<div class="card loading-card"><span class="spinner"></span><span>' + esc(T('channelLoad')) + '</span>' +
        '<button class="icon-btn tiny" type="button" data-act="channel-cancel" style="margin-left:auto" title="' + esc(T('cancelBtn')) + '">' + icon('close') + '</button></div>' +
        '<div class="card"><div class="skel" style="height:64px;border-radius:18px"></div>' +
        '<div class="skel" style="height:52px;border-radius:14px;margin-top:10px"></div>' +
        '<div class="skel" style="height:52px;border-radius:14px;margin-top:8px"></div></div>';
      return;
    }
    if (channel.error) {
      el.innerHTML = '<div class="card"><div class="err-box"><b>' + icon('alert') + esc(T('channelNotFound')) + '</b>' +
        esc(channel.error) + '</div><button class="btn soft sm" type="button" data-act="channel-retry" style="margin-top:10px">' +
        icon('refresh') + esc(T('retry')) + '</button></div>';
      return;
    }
    var ch = channel.data;
    if (!ch) {
      el.innerHTML = emptyState('channels', T('channelsTitle'), T('channelsSub'));
      return;
    }
    var videos = ch.videos || [];
    var stats = [];
    if (ch.followersKnown && num(ch.followers) > 0)
      stats.push('<span>' + icon('users') + fmtCount(ch.followers) + ' ' + esc(T('subscribers')) + '</span>');
    stats.push('<span>' + icon('video') + esc(T('videosCount', { n: videos.length })) + '</span>');

    var rows = '';
    for (var i = 0; i < videos.length; i++) {
      var v = videos[i];
      var vs = channel.stats[v.url] || null;
      rows += '<button class="card vid-row" type="button" data-act="pick-video" data-url="' + esc(v.url) + '" data-stats-url="' + esc(v.url) + '">' +
        '<span class="vid-thumb">' + (v.thumbnail ? '<img src="' + esc(v.thumbnail) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') +
        (num(v.duration) > 0 ? '<span class="dur">' + esc(fmtTime(v.duration)) + '</span>' : '') + '</span>' +
        '<span class="vid-main"><h3>' + esc(v.title) + '</h3><span class="vid-meta">' + videoMetaHtml(v, vs) + '</span></span>' +
        '<span class="icon-btn tiny">' + icon('downloads') + '</span></button>';
    }

    el.innerHTML = '<div class="card">' +
      '<div class="ch-head">' +
      '<div class="ch-avatar">' + (ch.avatar ? '<img src="' + esc(ch.avatar) + '" alt="" referrerpolicy="no-referrer">' : icon('users')) + '</div>' +
      '<div class="ch-main"><h2>' + esc(ch.title || ch.handle || T('channelsTitle')) + '</h2>' +
      '<p>' + esc(ch.handle || ch.url || '') + '</p>' +
      '<div class="ch-stats">' + stats.join('') + '</div></div></div>' +
      (ch.description ? '<div class="card-sub ch-desc">' + esc(ch.description) + '</div>' : '') +
      '<div class="actions-row">' +
      '<button class="btn ghost sm" type="button" data-act="channel-share">' + icon('share') + esc(T('share')) + '</button>' +
      '<button class="btn ghost sm" type="button" data-act="channel-refresh">' + icon('refresh') + esc(T('update')) + '</button>' +
      '</div></div>' +
      (videos.length ? '<div class="sec-head" style="margin-top:4px"><h2>' + esc(T('videos')) + '</h2><span class="muted">' +
        videos.length + '</span></div>' + rows : emptyState('video', T('channelEmpty'), ''));

    setupChannelObserver();
  }

  function videoMetaHtml(v, stats) {
    var parts = [];
    var views = stats && num(stats.views) > 0 ? num(stats.views) : num(v.views);
    var likes = stats && num(stats.likes) > 0 ? num(stats.likes) : num(v.likes);
    if (likes > 0) parts.push('<span>' + icon('like') + fmtCount(likes) + '</span>');
    if (views > 0) parts.push('<span>' + icon('eye') + fmtCount(views) + '</span>');
    if (!parts.length && num(v.duration) > 0) parts.push('<span>' + icon('history') + fmtTime(v.duration) + '</span>');
    return parts.join('');
  }

  function requestStats(url) {
    if (!url || channel.requested[url]) return;
    channel.requested[url] = true;
    nativeCall('videoStats', url);
  }
  function setupChannelObserver() {
    var rows = document.querySelectorAll('[data-stats-url]');
    if (!rows.length) return;
    if (!window.IntersectionObserver) {
      var lim = Math.min(rows.length, 8);
      for (var i = 0; i < lim; i++) requestStats(rows[i].getAttribute('data-stats-url'));
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      for (var i = 0; i < entries.length; i++) {
        if (!entries[i].isIntersecting) continue;
        var row = entries[i].target;
        var url = row.getAttribute('data-stats-url');
        requestStats(url);
        io.unobserve(row);
      }
    }, { rootMargin: '120px' });
    for (var k = 0; k < rows.length; k++) io.observe(rows[k]);
  }
  function onVideoStats(ev) {
    if (!ev || !ev.ok || !ev.url) return;
    channel.stats[ev.url] = { likes: num(ev.likes), views: num(ev.views) };
    var ch = channel.data;
    if (!ch) return;
    var videos = ch.videos || [];
    var video = null;
    for (var i = 0; i < videos.length; i++) if (videos[i].url === ev.url) { video = videos[i]; break; }
    if (!video) return;
    var rows = document.querySelectorAll('[data-stats-url]');
    for (var k = 0; k < rows.length; k++) {
      if (rows[k].getAttribute('data-stats-url') !== ev.url) continue;
      var meta = rows[k].querySelector('.vid-meta');
      if (meta) meta.innerHTML = videoMetaHtml(video, channel.stats[ev.url]);
    }
  }

  /* ── queue ──────────────────────────────────────────────────────────── */

  function isActive(j) { return j.state === 'running' || j.state === 'queued'; }
  function stageText(j) {
    if (j.state === 'done') return T(j.stage === 'done_nometa' ? 'stageNoMeta' : 'stageDone');
    if (j.state === 'failed') return T('stageError');
    if (j.state === 'paused') return T('stagePaused');
    if (j.state === 'canceled') return T('stageCanceled');
    var map = {
      queued: 'stageQueued', prep: 'stagePrep', download: 'stageDownload', merge: 'stageMerge',
      audio: 'stageAudio', subs: 'stageSubs', saving: 'stageSaving', retry_nocookies: 'stageRetry',
      done: 'stageDone', done_nometa: 'stageNoMeta', error: 'stageError', paused: 'stagePaused', canceled: 'stageCanceled'
    };
    return T(map[j.stage] || 'stagePrep');
  }
  function stageClass(j) {
    if (j.state === 'done') return 'done';
    if (j.state === 'failed') return 'err';
    if (j.state === 'paused') return 'paused';
    return '';
  }

  function renderJobs() {
    var el = $('jobsList');
    var filters = $('downloadFilters');
    if (!el || !filters) return;
    var active = 0, done = 0, failed = 0;
    for (var i = 0; i < jobs.length; i++) {
      if (isActive(jobs[i])) active++;
      if (jobs[i].state === 'done') done++;
      if (jobs[i].state === 'failed') failed++;
    }
    var filterDefs = [
      ['all', T('filterAll'), jobs.length],
      ['active', T('filterActive'), active],
      ['done', T('filterDone'), done],
      ['failed', T('filterFailed'), failed]
    ];
    var fh = '';
    for (var f = 0; f < filterDefs.length; f++) {
      var fd = filterDefs[f];
      fh += '<button class="chip' + (jobFilter === fd[0] ? ' on' : '') + '" type="button" data-filter="' + fd[0] + '">' +
        esc(fd[1]) + ' <span class="cnt">' + fd[2] + '</span></button>';
    }
    filters.innerHTML = fh;

    var finished = 0;
    for (var c = 0; c < jobs.length; c++) if (!isActive(jobs[c])) finished++;
    var clearBtn = $('clearFinishedBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', finished === 0);

    var list = [];
    for (var k = 0; k < jobs.length; k++) {
      var j = jobs[k];
      if (jobFilter === 'active' && !isActive(j)) continue;
      if (jobFilter === 'done' && j.state !== 'done') continue;
      if (jobFilter === 'failed' && j.state !== 'failed') continue;
      list.push(j);
    }
    if (!jobs.length) {
      el.innerHTML = emptyState('downloads', T('queueEmpty'), T('queueEmptyHint'));
      return;
    }
    if (!list.length) {
      el.innerHTML = emptyState('queue', T('queueEmpty'), T('queueEmptyHint'));
      return;
    }
    var html = '';
    for (var n = 0; n < list.length; n++) html += jobCardHtml(list[n]);
    el.innerHTML = html;
  }

  function jobCardHtml(j) {
    var pct = clamp(num(j.pct), 0, 100);
    var cls = stageClass(j);
    var title = j.title || j.url || '';
    var meta = [];
    if (j.state === 'running') {
      if (num(j.speed) > 0) meta.push(fmtSpeed(j.speed));
      if (num(j.eta) > 0) meta.push(T('etaLeft', { t: fmtEta(j.eta) }));
      if (num(j.total) > 0) meta.push(fmtBytes(j.downloaded) + ' / ' + fmtBytes(j.total));
      else if (num(j.downloaded) > 0) meta.push(fmtBytes(j.downloaded));
    } else if (j.state === 'done') {
      if (num(j.total) > 0) meta.push(fmtBytes(j.total));
      if (j.file) meta.push(basename(j.file));
    } else if (j.state === 'paused' || j.state === 'canceled') {
      if (num(j.downloaded) > 0) meta.push(fmtBytes(j.downloaded));
    } else if (j.state === 'failed') {
      if (num(j.total) > 0) meta.push(fmtBytes(j.total));
    } else {
      if (num(j.approx) > 0) meta.push('~' + fmtBytes(j.approx));
    }
    return '<div class="card job-card">' +
      '<div class="job-top">' +
      '<div class="job-thumb">' + (j.thumbnail ? '<img src="' + esc(j.thumbnail) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' :
        '<span class="ico">' + icon(j.audioOnly ? 'music' : 'video') + '</span>') + '</div>' +
      '<div class="job-main"><h3>' + esc(title) + '</h3>' +
      '<div class="job-sub"><span>' + esc(j.quality || '') + '</span>' +
      '<span class="st ' + cls + '">· ' + esc(stageText(j)) + '</span></div></div>' +
      '<span class="job-pct">' + Math.round(pct) + '%</span></div>' +
      '<div class="bar ' + cls + '"><i style="width:' + pct + '%"></i></div>' +
      (meta.length ? '<div class="job-meta">' + esc(meta.join(' · ')) + '</div>' : '') +
      (j.state === 'failed' && j.error ? '<div class="job-error" data-act="job-error" data-id="' + j.id + '">' + esc(j.error) + '</div>' : '') +
      '<div class="job-actions">' + jobActionsHtml(j) + '</div></div>';
  }

  function jobActionsHtml(j) {
    function b(ico, act, label) {
      return '<button class="icon-btn" type="button" data-act="' + act + '" data-id="' + j.id + '" title="' + esc(label) +
        '" aria-label="' + esc(label) + '">' + icon(ico) + '</button>';
    }
    var out = '';
    if (j.state === 'running' || j.state === 'queued') {
      out += b('pause', 'pause', T('pause'));
      out += b('close', 'cancel', T('cancel'));
    } else if (j.state === 'paused') {
      out += b('play', 'resume', T('resume'));
      out += b('close', 'cancel', T('cancel'));
    } else if (j.state === 'failed' || j.state === 'canceled') {
      out += b('retry', 'retry', T('retry'));
      out += b('trash', 'remove', T('remove'));
    } else if (j.state === 'done') {
      out += b('play', 'open-file', T('showFile'));
      out += b('share', 'share-file', T('share'));
      out += b('trash', 'remove', T('remove'));
    }
    return out;
  }

  function pollJobs(force) {
    var raw = nativeCall('jobs');
    if (raw == null) return;
    var arr;
    try { arr = typeof raw === 'string' ? JSON.parse(raw) : raw; } catch (e) { return; }
    if (!Array.isArray(arr)) return;
    var doneBefore = 0, i;
    for (i = 0; i < jobs.length; i++) if (jobs[i].state === 'done') doneBefore++;
    var sigParts = [];
    for (i = 0; i < arr.length; i++) {
      var j = arr[i];
      sigParts.push([j.id, j.state, j.stage, Math.round(num(j.pct) * 10) / 10, Math.round(num(j.speed) / 1024),
        Math.round(num(j.eta)), Math.round(num(j.total) / 1024), j.file || '', j.error || ''].join(':'));
    }
    var sig = sigParts.join('|');
    jobs = arr;
    updateBadge();
    if (force || sig !== lastJobsSig) {
      lastJobsSig = sig;
      if (screen === 'downloads') renderJobs();
    }
    var doneAfter = 0;
    for (i = 0; i < jobs.length; i++) if (jobs[i].state === 'done') doneAfter++;
    if (doneAfter !== doneBefore) refreshHistory();
  }

  function updateBadge() {
    var n = 0;
    for (var i = 0; i < jobs.length; i++) if (isActive(jobs[i])) n++;
    var b = $('jobsBadge');
    if (!b) return;
    if (n > 0) { b.hidden = false; b.textContent = n > 99 ? '99+' : String(n); }
    else { b.hidden = true; b.textContent = ''; }
  }

  /* ── history ────────────────────────────────────────────────────────── */

  function refreshHistory() {
    var raw = nativeCall('history');
    if (raw != null) {
      try {
        var arr = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(arr)) historyItems = arr;
      } catch (e) {}
    }
    if (screen === 'history') renderHistory();
  }

  function renderHistory() {
    var statsEl = $('historyStats');
    var listEl = $('historyList');
    if (!statsEl || !listEl) return;
    var total = 0;
    for (var i = 0; i < historyItems.length; i++) total += num(historyItems[i].size);
    var folder = basename(S.downloadDir || '') || '—';
    statsEl.innerHTML =
      '<div class="stat"><b>' + historyItems.length + '</b><span>' + esc(filesLabel(historyItems.length)) + '</span></div>' +
      '<div class="stat"><b>' + esc(fmtBytes(total)) + '</b><span>' + esc(T('totalSize')) + '</span></div>' +
      '<div class="stat"><b title="' + esc(S.downloadDir || '') + '">' + esc(folder) + '</b><span>' + esc(T('downloadFolder')) + '</span></div>';

    var clearBtn = $('clearHistoryBtn');
    if (clearBtn) clearBtn.classList.toggle('hidden', historyItems.length === 0);
    var sc = $('historySearchClear');
    if (sc) sc.style.visibility = histQuery ? 'visible' : 'hidden';

    var q = histQuery.trim().toLowerCase();
    var filtered = [];
    for (var k = 0; k < historyItems.length; k++) {
      var h = historyItems[k];
      if (q && String(h.title || '').toLowerCase().indexOf(q) < 0 &&
          String(h.url || '').toLowerCase().indexOf(q) < 0) continue;
      filtered.push(h);
    }
    if (!historyItems.length) {
      listEl.innerHTML = emptyState('history', T('historyEmpty'), T('historyEmptyHint'));
      return;
    }
    if (!filtered.length) {
      listEl.innerHTML = emptyState('search', T('nothingFound'), '');
      return;
    }
    var html = '';
    for (var n = 0; n < filtered.length; n++) {
      var e = filtered[n];
      var exists = e.exists !== false;
      var meta = [];
      if (num(e.size) > 0) meta.push(fmtBytes(e.size));
      if (e.date) meta.push(fmtDate(e.date));
      if (e.quality) meta.push(e.quality);
      if (!exists) meta.push(T('fileNotFound'));
      html += '<div class="card hist-card">' +
        '<div class="hist-ico' + (exists ? '' : ' missing') + '">' + icon(e.audio ? 'music' : 'video') + '</div>' +
        '<div class="hist-main"><h3>' + esc(e.title || e.url || '') + '</h3>' +
        '<div class="hist-meta">' + esc(meta.join(' · ')) + '</div></div>' +
        '<div class="hist-actions">' +
        (exists ? '<button class="icon-btn tiny" type="button" data-act="hist-open" data-path="' + esc(e.filePath || '') + '" title="' + esc(T('showFile')) + '">' + icon('play') + '</button>' : '') +
        (exists ? '<button class="icon-btn tiny" type="button" data-act="hist-share" data-path="' + esc(e.filePath || '') + '" title="' + esc(T('share')) + '">' + icon('share') + '</button>' : '') +
        '<button class="icon-btn tiny" type="button" data-act="hist-remove" data-url="' + esc(e.url || '') + '" title="' + esc(T('removeHistory')) + '">' + icon('trash') + '</button>' +
        '</div></div>';
    }
    listEl.innerHTML = html;
  }

  /* ── settings ───────────────────────────────────────────────────────── */

  function chipRow(opts, current, act, labelFn, iconFn, attrName) {
    var out = '<div class="chips">';
    for (var i = 0; i < opts.length; i++) {
      var v = opts[i];
      var attr = attrName || 'data-v';
      out += '<button class="chip' + (current === v ? ' on' : '') + '" type="button" data-act="' + act + '" ' +
        attr + '="' + esc(v) + '">' + (iconFn ? icon(iconFn(v)) : '') + esc(labelFn(v)) + '</button>';
    }
    return out + '</div>';
  }
  function qualityOptLabel(q) { return q === 'best' ? T('maximum') : (q === 'audio' ? T('audio') : q + 'p'); }
  function containerOptLabel(c) { return c === 'auto' ? T('original') : up(c); }
  function shareOptLabel(q) {
    if (q === 'default') return T('asDefault');
    return qualityOptLabel(q);
  }

  function compRow(ic, name, value, ok, actionHtml) {
    return '<div class="comp-row"><div class="comp-ico">' + icon(ic) + '</div>' +
      '<div class="comp-main"><b>' + esc(name) + '</b><span class="' + (ok ? 'ok' : 'bad') + '">' + esc(value) + '</span></div>' +
      (actionHtml || '') + '</div>';
  }

  function renderSettings() {
    var el = $('settingsBody');
    if (!el) return;
    var engTxt = engine.ready ? (engine.version || ytdlpVersion || T('engineReady'))
      : (engine.error ? T('engineError') : T('engineStarting'));
    var updateBtn = '<button class="btn ghost sm" type="button" data-act="update"' +
      ((!engine.ready || updating) ? ' disabled' : '') + '>' + icon('refresh') + esc(updating ? T('updating') : T('update')) + '</button>';
    var comp =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('components')) + '</h2><p>' + esc(T('componentsDesc')) + '</p></div></div>' +
      compRow('refresh', T('ytdlp'), ytdlpVersion || engine.version || '…', engine.ready, updateBtn) +
      compRow('video', T('ffmpeg'), T('bundled'), true, '') +
      compRow('shield', T('engine'), engTxt, engine.ready, '') +
      '</div>';

    var dir = S.downloadDir || '';
    var updBadge = '';
    if (updates.checking) updBadge = '<span class="status-pill">' + icon('refresh') + esc(T('checking')) + '</span>';
    else if (updates.update && updates.latest) updBadge = '<span class="status-pill warn">' + icon('downloads') + 'v' + esc(updates.latest.version || '') + '</span>';
    var updCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('appUpdates')) + '</h2><p>' +
      esc(T('appUpdatesDesc', { v: appVersion })) + '</p></div>' + updBadge + '</div>' +
      '<div class="actions-row" style="margin-top:2px">' +
      '<button class="btn soft sm" type="button" data-act="check-updates"' + (updates.checking ? ' disabled' : '') + '>' +
      icon('refresh') + esc(updates.checking ? T('checking') : T('checkUpdates')) + '</button>' +
      '<button class="btn ghost sm" type="button" data-act="versions-open">' + icon('downloads') + esc(T('allVersions')) + '</button>' +
      (updates.update && updates.latest
        ? '<button class="btn primary sm" type="button" data-act="update-now">' + esc(T('updateNow')) + '</button>' : '') +
      '</div>' +
      '<div class="set-row"><div><div class="lbl">' + esc(T('autoCheck')) + '</div><div class="desc">' + esc(T('autoCheckHint')) + '</div></div>' +
      toggleButton('autoupd', S.checkAppUpdates !== false, T('autoCheck')) + '</div>' +
      '</div>';

    var downloadsCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('downloads')) + '</h2><p>' + esc(T('downloadsDesc')) + '</p></div></div>' +
      '<div class="set-row"><div><div class="lbl">' + esc(T('folder')) + '</div><div class="desc">' + esc(T('extFolder')) + '</div></div>' +
      '<div class="mini-actions">' +
      '<button class="icon-btn" type="button" data-act="folder-open" title="' + esc(T('openFolder')) + '">' + icon('external') + '</button>' +
      '<button class="icon-btn" type="button" data-act="folder-change" title="' + esc(T('change')) + '">' + icon('folder') + '</button>' +
      '</div></div>' +
      '<div class="field"><span class="ico">' + icon('folder') + '</span><span class="path" title="' + esc(dir) + '">' + esc(dir) + '</span></div>' +
      '<div class="field-label">' + esc(T('fileTemplate')) + '</div>' +
      '<div class="field"><input id="setTemplate" type="text" autocomplete="off" spellcheck="false" value="' +
      esc(S.fileTemplate || '%(title)s.%(ext)s') + '" placeholder="%(title)s.%(ext)s"></div>' +
      '<div class="field-hint">%(title)s · %(id)s · %(ext)s · %(upload_date)s · %(duration)s</div>' +
      '<div class="set-row"><div><div class="lbl">' + esc(T('parallel')) + '</div><div class="desc">' + esc(T('parallelHint')) + '</div></div>' +
      '<div class="stepper"><button class="icon-btn tiny" type="button" data-act="parallel-dec" title="' + esc(T('less')) + '">' + icon('minus') + '</button>' +
      '<b>' + (num(S.maxParallel) || 1) + '</b>' +
      '<button class="icon-btn tiny" type="button" data-act="parallel-inc" title="' + esc(T('moreBtn')) + '">' + icon('plus') + '</button></div></div>' +
      '<div class="set-row"><div><div class="lbl">' + esc(T('fastMode')) + '</div><div class="desc">' + esc(T('fastModeHint')) + '</div></div>' +
      toggleButton('fast', fastMode(), T('fastMode')) + '</div>' +
      '<div class="set-row"><div><div class="lbl">' + esc(T('notifyDone')) + '</div>' +
      (!notifAllowed ? '<div class="desc warn-text">' + esc(T('notifOff')) + '</div>' : '') + '</div>' +
      toggleButton('notif', !!S.notifications, T('notifyDone')) + '</div>' +
      '</div>';

    var defs =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('defaults')) + '</h2><p>' + esc(T('defaultsDesc')) + '</p></div></div>' +
      '<div class="block-label">' + esc(T('quality')) + '</div>' +
      chipRow(QUALITY_OPTS, S.defaultQuality || 'best', 'defq', qualityOptLabel) +
      '<div class="block-label">' + esc(T('container')) + '</div>' +
      chipRow(CONTAINER_OPTS, S.defaultContainer || 'mp4', 'defc', containerOptLabel) +
      '<div class="block-label">' + esc(T('audioFormat')) + '</div>' +
      chipRow(AUDIO_OPTS, S.audioFormat || 'mp3', 'defa', function (v) { return up(v); }) +
      '<div class="block-label">' + esc(T('shareQuality')) + '</div>' +
      chipRow(SHARE_OPTS, S.shareQuality || 'default', 'shareq', shareOptLabel) +
      '</div>';

    var cookieName = S.cookiesName || basename(S.cookiesFile) || T('noCookies');
    var cookiesCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('accessPrivate')) + '</h2><p>' + esc(T('accessPrivateDesc')) + '</p></div></div>' +
      '<div class="field"><span class="ico">' + icon('cookie') + '</span><span class="path" title="' + esc(S.cookiesFile || '') + '">' + esc(cookieName) + '</span></div>' +
      '<div class="actions-row" style="margin-top:10px">' +
      '<button class="btn soft sm" type="button" data-act="cookies-pick">' + icon('cookie') + esc(T('cookiesPick')) + '</button>' +
      (S.cookiesFile ? '<button class="btn ghost sm" type="button" data-act="cookies-clear">' + esc(T('cookiesClear')) + '</button>' : '') +
      '</div><div class="hint-box">' + icon('info') + '<div>' + esc(T('cookiesHint')) + '</div></div></div>';

    var allFilesCard = '';
    if (sdkInt >= 30) {
      allFilesCard = '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('allFiles')) + '</h2><p>' +
        esc(T('allFilesDesc')) + '</p></div>' +
        (allFilesAllowed ? '<span class="status-pill ok">' + icon('check') + esc(T('allFilesOn')) + '</span>' :
          '<button class="btn soft sm" type="button" data-act="allfiles">' + esc(T('allFilesGrant')) + '</button>') +
        '</div></div>';
    }

    var accHtml = '';
    var labels = ACCENT_LABELS[lang] || ACCENT_LABELS.ru;
    for (var a = 0; a < ACCENTS.length; a++) {
      var ac = ACCENTS[a];
      accHtml += '<button class="acc' + (S.accent === ac.name ? ' on' : '') + '" type="button" data-act="accent" data-name="' +
        esc(ac.name) + '" style="background:linear-gradient(135deg,' + ac.a1 + ',' + ac.a2 + ')" aria-label="' +
        esc(labels[a]) + '"><small>' + esc(labels[a]) + '</small></button>';
    }
    var interfaceCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('interface')) + '</h2></div></div>' +
      '<div class="block-label">' + esc(T('accent')) + '</div><div class="accents acc-row">' + accHtml + '</div>' +
      '<div class="block-label">' + esc(T('language')) + '</div>' +
      '<div class="lang-row">' +
      '<button class="chip' + (lang === 'ru' ? ' on' : '') + '" type="button" data-act="lang" data-v="ru">Русский</button>' +
      '<button class="chip' + (lang === 'en' ? ' on' : '') + '" type="button" data-act="lang" data-v="en">English</button>' +
      '<button class="chip' + (lang === 'uk' ? ' on' : '') + '" type="button" data-act="lang" data-v="uk">Українська</button>' +
      '</div></div>';

    var dataCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('data')) + '</h2><p>' +
      esc(T('dataDesc', { path: dataDir || '—' })) + '</p></div></div>' +
      '<div class="row"><div class="grow"><div class="lbl">' + esc(T('reset')) + '</div></div>' +
      '<button class="btn danger sm" type="button" data-act="reset">' + esc(T('resetBtn')) + '</button></div></div>';

    var aboutCard =
      '<div class="card set-card"><div class="set-head"><div><h2>' + esc(T('about')) + '</h2><p>' + esc(T('aboutDesc')) + '</p></div></div>' +
      '<button class="about-row" type="button" data-act="open-url" data-url="https://t.me/LOADUCK">' + icon('telegram') +
      '<span>' + esc(T('telegram')) + '</span><span class="chev">' + icon('chevron') + '</span></button>' +
      '<button class="about-row" type="button" data-act="open-url" data-url="https://github.com/slipptech-tech/LOADUCK">' + icon('github') +
      '<span>' + esc(T('github')) + '</span><span class="chev">' + icon('chevron') + '</span></button>' +
      '<div class="about-row">' + icon('info') + '<span>' + esc(T('version', { v: appVersion })) + '</span></div>' +
      '</div>';

    el.innerHTML = comp + updCard + downloadsCard + defs + cookiesCard + allFilesCard + interfaceCard + dataCard + aboutCard;
  }

  function toggleButton(act, on, label) {
    return '<button class="toggle' + (on ? ' on' : '') + '" type="button" role="switch" aria-checked="' +
      (on ? 'true' : 'false') + '" data-act="' + act + '" aria-label="' + esc(label) + '"></button>';
  }

  /* ── settings actions ───────────────────────────────────────────────── */

  function setLang(next, persist) {
    if (next !== 'ru' && next !== 'en' && next !== 'uk') next = 'ru';
    lang = next;
    if (persist) savePatch({ lang: next });
    document.documentElement.lang = lang;
    applyStatic();
    renderEngine();
    renderHome();
    renderChannel();
    renderJobs();
    renderHistory();
    renderSettings();
  }

  function setAccentAction(name) {
    S.accent = name;
    applyAccent(name);
    savePatch({ accent: name });
    renderSettings();
  }

  function doReset() {
    var res = null;
    try {
      var raw = nativeCall('resetSettings');
      res = raw ? JSON.parse(raw) : null;
    } catch (e) {}
    if (res && res.settings) setSettings(res.settings);
    if (res && res.downloadDir) S.downloadDir = res.downloadDir;
    lang = S.lang || 'ru';
    document.documentElement.lang = lang;
    histQuery = '';
    jobFilter = 'all';
    applyAccent(S.accent);
    applyStatic();
    resetHomeForm(false);
    renderAll();
    toast(T('resetDone'), 'success');
  }

  /* ── static text / navigation / boot ────────────────────────────────── */

  function applyStatic() {
    setText('homeTitle', T('homeTitle'));
    setText('homeSub', T('homeSub'));
    setText('channelsTitle', T('channelsTitle'));
    setText('channelsSub', T('channelsSub'));
    setText('downloadsTitle', T('downloadsTitle'));
    setText('downloadsSub', T('downloadsSub'));
    setText('historyTitle', T('historyTitle'));
    setText('historySub', T('historySub'));
    setText('settingsTitle', T('settingsTitle'));
    setText('settingsSub', T('settingsSub'));
    setText('findText', T('find'));
    setText('channelOpenText', T('open'));
    setText('urlHint', T('urlHint'));
    setText('verPill', appVersion);
    setText('splashVer', T('version', { v: appVersion }));
    if (!engine.ready) setText('splashText', engine.error ? T('engineFailed') : T('engineStarting'));

    var inputs = [
      ['urlInput', 'urlPh'], ['channelInput', 'channelPh'], ['historySearch', 'searchHistory']
    ];
    for (var i = 0; i < inputs.length; i++) {
      var el = $(inputs[i][0]);
      if (el) el.setAttribute('placeholder', T(inputs[i][1]));
    }
    each('.tabbar em[data-label]', function (el) {
      var key = el.getAttribute('data-label');
      el.textContent = T('nav' + key.charAt(0).toUpperCase() + key.slice(1));
    });
    each('[data-icon]', function (el) {
      var name = el.getAttribute('data-icon');
      if (name && !el.firstElementChild) el.innerHTML = icon(name);
    });
    var titles = [
      ['pasteBtn', 'paste'], ['channelPasteBtn', 'paste'], ['historySearchClear', 'clear'],
      ['clearFinishedBtn', 'clearFinished'], ['clearHistoryBtn', 'clearHistory']
    ];
    for (var k = 0; k < titles.length; k++) {
      var b = $(titles[k][0]);
      if (b) b.setAttribute('title', T(titles[k][1]));
    }
    document.documentElement.lang = lang;
  }

  function renderEngine() {
    var pill = $('enginePill');
    var txt = $('engineText');
    if (!pill || !txt) return;
    pill.classList.remove('ready', 'error');
    if (engine.ready) pill.classList.add('ready');
    else if (engine.error) pill.classList.add('error');
    var label = engine.ready ? (engine.version || ytdlpVersion || T('engineReady'))
      : (engine.error ? T('engineError') : T('engineStarting'));
    txt.textContent = label;
    pill.setAttribute('title', engine.error || label);
    if (!engine.ready) setText('splashText', engine.error ? T('engineFailed') : T('engineStarting'));
  }

  function renderAll() {
    applyStatic();
    renderEngine();
    renderHome();
    renderChannel();
    renderJobs();
    renderHistory();
    renderSettings();
    updateBadge();
  }

  function go(name) {
    var sections = document.querySelectorAll('.screen');
    var found = false;
    for (var i = 0; i < sections.length; i++) {
      var on = sections[i].getAttribute('data-screen') === name;
      sections[i].classList.toggle('active', on);
      if (on) found = true;
    }
    if (!found) return;
    screen = name;
    each('.tabbar button', function (b) { b.classList.toggle('active', b.getAttribute('data-go') === name); });
    var main = $('main');
    if (main) main.scrollTop = 0;
    if (name === 'downloads') { renderJobs(); pollJobs(true); }
    else if (name === 'history') refreshHistory();
    else if (name === 'settings') { renderSettings(); refreshRuntime(); }
    else if (name === 'home') renderHome();
    else if (name === 'channels') renderChannel();
  }

  function tokenFocus(id) {
    var el = $(id);
    if (el) { try { el.focus(); } catch (e) {} }
  }

  function hideSplash() {
    var sp = $('splash');
    if (sp) sp.classList.add('hide');
  }

  /* ── bindings ───────────────────────────────────────────────────────── */

  function bindStatic() {
    var obEl = $('onboarding');
    if (obEl) obEl.addEventListener('click', onOnboardClick);
    var wnEl = $('whatsnew');
    if (wnEl) wnEl.addEventListener('click', onWhatsNewClick);
    var tabbar = $('tabbar');
    if (tabbar) tabbar.addEventListener('click', function (e) {
      var b = e.target.closest ? e.target.closest('[data-go]') : null;
      if (b) go(b.getAttribute('data-go'));
    });
    var enginePill = $('enginePill');
    if (enginePill) enginePill.addEventListener('click', function () { go('settings'); });

    var findBtn = $('findBtn');
    if (findBtn) findBtn.addEventListener('click', function () { probe($('urlInput') ? $('urlInput').value : home.url); });
    var urlInput = $('urlInput');
    if (urlInput) {
      urlInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); probe(urlInput.value); }
      });
      urlInput.addEventListener('input', function () { home.url = urlInput.value; });
    }
    var pasteBtn = $('pasteBtn');
    if (pasteBtn) pasteBtn.addEventListener('click', function () {
      var t = nativeCall('pasteText');
      if (!t) { toast(T('pasteEmpty'), 'info'); return; }
      if (urlInput) { urlInput.value = t; home.url = t; }
    });

    var channelBtn = $('channelBtn');
    if (channelBtn) channelBtn.addEventListener('click', function () {
      openChannel($('channelInput') ? $('channelInput').value : channel.input);
    });
    var channelInput = $('channelInput');
    if (channelInput) channelInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); openChannel(channelInput.value); }
    });
    var channelPasteBtn = $('channelPasteBtn');
    if (channelPasteBtn) channelPasteBtn.addEventListener('click', function () {
      var t = nativeCall('pasteText');
      if (!t) { toast(T('pasteEmpty'), 'info'); return; }
      if (channelInput) { channelInput.value = t; channel.input = t; }
    });

    var homeBody = $('homeBody');
    if (homeBody) {
      homeBody.addEventListener('click', function (e) {
        var el = e.target.closest ? e.target.closest('[data-act]') : null;
        if (el) handleHomeAct(el.getAttribute('data-act'), el);
      });
      homeBody.addEventListener('input', function (e) {
        if (e.target.id === 'homeRate') syncRateFill();
        else if (e.target.id === 'homeTemplate') S.fileTemplate = e.target.value;
      });
      homeBody.addEventListener('change', function (e) {
        if (e.target.id !== 'homeTemplate') return;
        var v = String(e.target.value || '').trim() || '%(title)s.%(ext)s';
        e.target.value = v;
        savePatch({ fileTemplate: v });
      });
    }

    var settingsBody = $('settingsBody');
    if (settingsBody) {
      settingsBody.addEventListener('click', function (e) {
        var el = e.target.closest ? e.target.closest('[data-act]') : null;
        if (el) handleSettingsAct(el.getAttribute('data-act'), el);
      });
      settingsBody.addEventListener('input', function (e) {
        if (e.target.id === 'setTemplate') S.fileTemplate = e.target.value;
      });
      settingsBody.addEventListener('change', function (e) {
        if (e.target.id !== 'setTemplate') return;
        var v = String(e.target.value || '').trim() || '%(title)s.%(ext)s';
        e.target.value = v;
        savePatch({ fileTemplate: v });
      });
    }

    var channelBody = $('channelBody');
    if (channelBody) channelBody.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!el) return;
      var act = el.getAttribute('data-act');
      if (act === 'channel-cancel') {
        nativeCall('cancelChannel');
        channel.loading = false;
        renderChannel();
      } else if (act === 'channel-retry') {
        openChannel(channel.input);
      } else if (act === 'channel-refresh') {
        openChannel(channel.input);
      } else if (act === 'channel-share') {
        var ch = channel.data;
        nativeCall('shareText', (ch && (ch.url || ch.title)) || channel.input);
      } else if (act === 'pick-video') {
        var u = el.getAttribute('data-url');
        if (!u) return;
        if (channel.loading) nativeCall('cancelChannel');
        channel.loading = false;
        home.url = u;
        var inp = $('urlInput');
        if (inp) inp.value = u;
        go('home');
        probe(u);
      }
    });

    var downloadFilters = $('downloadFilters');
    if (downloadFilters) downloadFilters.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-filter]') : null;
      if (!el) return;
      jobFilter = el.getAttribute('data-filter');
      renderJobs();
    });
    var jobsList = $('jobsList');
    if (jobsList) jobsList.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-act]') : null;
      if (el) handleJobAct(el.getAttribute('data-act'), el);
    });
    var clearFinished = $('clearFinishedBtn');
    if (clearFinished) clearFinished.addEventListener('click', function () {
      nativeCall('clearFinished');
      pollJobs(true);
    });

    var historyList = $('historyList');
    if (historyList) historyList.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!el) return;
      var act = el.getAttribute('data-act');
      if (act === 'hist-open') nativeCall('openFile', el.getAttribute('data-path'));
      else if (act === 'hist-share') nativeCall('shareFile', el.getAttribute('data-path'));
      else if (act === 'hist-remove') {
        var url = el.getAttribute('data-url');
        nativeCall('removeHistory', url);
        var next = [];
        for (var i = 0; i < historyItems.length; i++) if (historyItems[i].url !== url) next.push(historyItems[i]);
        historyItems = next;
        renderHistory();
      }
    });
    var historySearch = $('historySearch');
    if (historySearch) historySearch.addEventListener('input', function () {
      histQuery = historySearch.value;
      renderHistory();
    });
    var historySearchClear = $('historySearchClear');
    if (historySearchClear) historySearchClear.addEventListener('click', function () {
      histQuery = '';
      if (historySearch) { historySearch.value = ''; historySearch.focus(); }
      renderHistory();
    });
    var clearHistory = $('clearHistoryBtn');
    if (clearHistory) clearHistory.addEventListener('click', function () {
      confirmModal(T('clearHistory'), T('clearHistory') + '?', T('clear'), true).then(function (ok) {
        if (!ok) return;
        nativeCall('clearHistory');
        historyItems = [];
        renderHistory();
      });
    });

    var scrim = $('scrim');
    if (scrim) scrim.addEventListener('click', closeSheet);
    var sheet = $('sheet');
    if (sheet) sheet.addEventListener('click', function (e) {
      var el = e.target.closest ? e.target.closest('[data-act]') : null;
      if (!el) return;
      var act = el.getAttribute('data-act');
      if (act === 'sheet-close') closeSheet();
      else if (act === 'rel-get') {
        var v = el.getAttribute('data-v');
        var rel = (updates.latest && String(updates.latest.version) === String(v)) ? updates.latest : findRelease(v);
        if (rel) startAppUpdate(rel);
      } else if (act === 'exact') {
        var id = el.getAttribute('data-id');
        var f = null;
        var fs = (home.info && home.info.formats) || [];
        for (var i = 0; i < fs.length; i++) if (fs[i].id === id) { f = fs[i]; break; }
        if (home.exactFormat === id) {
          home.exactFormat = '';
          home.exactLabel = '';
        } else if (f) {
          home.exactFormat = id;
          home.exactLabel = formatRowLabel(f) + ' · ' + up(f.ext || '');
        }
        closeSheet();
        renderHome();
      }
    });

    document.addEventListener('error', function (e) {
      var t = e.target;
      if (t && t.tagName === 'IMG') t.style.visibility = 'hidden';
    }, true);
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) { pollJobs(false); refreshRuntime(); }
    });
  }

  function handleHomeAct(act, el) {
    if (act === 'quality') pickQuality(el.getAttribute('data-q'));
    else if (act === 'update-app') startAppUpdate(updates.latest);
    else if (act === 'h264') toggleH264();
    else if (act === 'container') { home.container = el.getAttribute('data-v'); renderHome(); }
    else if (act === 'audiofmt') { home.audioFormat = el.getAttribute('data-v'); renderHome(); }
    else if (act === 'codec') pickCodec(el.getAttribute('data-v'));
    else if (act === 'folder-change') nativeCall('pickFolder');
    else if (act === 'folder-open') nativeCall('openDownloadFolder');
    else if (act === 'opt') {
      var key = el.getAttribute('data-key');
      if (!key) return;
      S[key] = !S[key];
      var patch = {};
      patch[key] = S[key];
      savePatch(patch);
      renderHome();
    } else if (act === 'adv-toggle') {
      home.advanced = !home.advanced;
      renderHome();
    } else if (act === 'cookies-pick') nativeCall('pickCookies');
    else if (act === 'cookies-clear') nativeCall('clearCookies');
    else if (act === 'formats-open') openFormatsSheet();
    else if (act === 'download') startDownload();
    else if (act === 'copy-link') {
      nativeCall('copyText', (home.info && (home.info.webpageUrl || home.info.url)) || home.url);
    } else if (act === 'share-link') {
      nativeCall('shareText', (home.info && (home.info.webpageUrl || home.info.url)) || home.url);
    } else if (act === 'open-video') {
      nativeCall('openUrl', (home.info && (home.info.webpageUrl || home.info.url)) || home.url);
    } else if (act === 'retry-probe') probe(home.url);
    else if (act === 'new-link') {
      resetHomeForm(false);
      var inp = $('urlInput');
      if (inp) inp.value = '';
      renderHome();
      tokenFocus('urlInput');
    }
  }

  function handleSettingsAct(act, el) {
    if (act === 'check-updates') checkAppUpdate(true);
    else if (act === 'versions-open') openReleasesSheet();
    else if (act === 'update-now') startAppUpdate(updates.latest);
    else if (act === 'autoupd') {
      savePatch({ checkAppUpdates: !(S.checkAppUpdates !== false) });
      renderSettings();
    } else if (act === 'fast') {
      savePatch({ fastMode: !fastMode() });
      renderSettings();
      renderHome();
    } else if (act === 'update') {
      if (updating) return;
      updating = true;
      renderSettings();
      nativeCall('updateYtdlp');
    } else if (act === 'folder-change') nativeCall('pickFolder');
    else if (act === 'folder-open') nativeCall('openDownloadFolder');
    else if (act === 'parallel-dec') {
      savePatch({ maxParallel: clamp((num(S.maxParallel) || 2) - 1, 1, 8) });
      renderSettings();
    } else if (act === 'parallel-inc') {
      savePatch({ maxParallel: clamp((num(S.maxParallel) || 2) + 1, 1, 8) });
      renderSettings();
    } else if (act === 'notif') {
      var want = !S.notifications;
      savePatch({ notifications: want });
      if (want && !notifAllowed) nativeCall('requestNotifications');
      renderSettings();
      setTimeout(refreshRuntime, 400);
    } else if (act === 'defq') { savePatch({ defaultQuality: el.getAttribute('data-v') }); renderSettings(); }
    else if (act === 'defc') { savePatch({ defaultContainer: el.getAttribute('data-v') }); renderSettings(); }
    else if (act === 'defa') { savePatch({ audioFormat: el.getAttribute('data-v') }); renderSettings(); }
    else if (act === 'shareq') { savePatch({ shareQuality: el.getAttribute('data-v') }); renderSettings(); }
    else if (act === 'cookies-pick') nativeCall('pickCookies');
    else if (act === 'cookies-clear') nativeCall('clearCookies');
    else if (act === 'allfiles') { nativeCall('requestAllFiles'); setTimeout(refreshRuntime, 500); }
    else if (act === 'accent') setAccentAction(el.getAttribute('data-name'));
    else if (act === 'lang') setLang(el.getAttribute('data-v'), true);
    else if (act === 'reset') {
      confirmModal(T('reset'), T('resetAsk'), T('resetBtn'), true).then(function (ok) { if (ok) doReset(); });
    } else if (act === 'open-url') {
      var url = el.getAttribute('data-url');
      if (url) nativeCall('openUrl', url);
    }
  }

  function handleJobAct(act, el) {
    var id = Number(el.getAttribute('data-id'));
    if (!isFinite(id)) return;
    var job = null;
    for (var i = 0; i < jobs.length; i++) if (Number(jobs[i].id) === id) { job = jobs[i]; break; }
    if (act === 'job-error') {
      if (job) messageModal(T('errorPrefix') + (job.title || ''), job.error || T('unknownError'));
      return;
    }
    if (act === 'pause') nativeCall('pause', id);
    else if (act === 'resume' || act === 'retry') nativeCall('retry', id);
    else if (act === 'cancel') nativeCall('cancel', id);
    else if (act === 'remove') nativeCall('removeJob', id);
    else if (act === 'open-file') { if (job && job.file) nativeCall('openFile', job.file); else toast(T('fileNotFound'), 'error'); }
    else if (act === 'share-file') { if (job && job.file) nativeCall('shareFile', job.file); else toast(T('fileNotFound'), 'error'); }
    setTimeout(function () { pollJobs(true); }, 120);
  }

  function openFormatsSheet() {
    var info = home.info;
    if (!info) return;
    var list = (info.formats || []).slice();
    list.sort(function (a, b) {
      var av = a.hasVideo ? num(a.height) : -1;
      var bv = b.hasVideo ? num(b.height) : -1;
      if (av !== bv) return bv - av;
      return num(b.tbr) - num(a.tbr);
    });
    var rows = '';
    for (var i = 0; i < list.length; i++) {
      var f = list[i];
      var label = formatRowLabel(f);
      var parts = [];
      var vc = codecShort(f.vcodec);
      if (vc) parts.push(vc);
      if (f.hasAudio) {
        var ac = codecShort(f.acodec);
        if (ac) parts.push(ac);
      }
      var meta = up(f.ext || '') + ' · ' + (parts.length ? parts.join(' / ') : '—');
      if (num(f.fps) > 0) meta += ' · ' + Math.round(num(f.fps)) + ' fps';
      var size = num(f.filesize) > 0 ? fmtBytes(f.filesize) : '';
      var sel = home.exactFormat === f.id;
      rows += '<button class="fmt-row' + (sel ? ' on' : '') + '" type="button" data-act="exact" data-id="' + esc(f.id) + '">' +
        '<span class="fmt-ico">' + icon(f.hasVideo ? 'video' : 'music') + '</span>' +
        '<span class="fmt-main"><b>' + esc(label) + '</b><small>' + esc(meta) + '</small></span>' +
        '<span class="fmt-size">' + esc(size) + '</span><span class="fmt-id">' + esc(f.id) + '</span></button>';
    }
    openSheet('<div class="handle"></div>' +
      '<div class="sheet-title-row"><h2>' + esc(T('formats')) + '</h2>' +
      '<button class="icon-btn" type="button" data-act="sheet-close" title="' + esc(T('close')) + '">' + icon('close') + '</button></div>' +
      '<div class="sheet-sub">' + esc(T('exactHint')) + '</div>' +
      '<div class="fmt-list">' + (rows || '<div class="sheet-sub">' + esc(T('noVideo')) + '</div>') + '</div>');
  }

  function handleIntake(url) {
    url = String(url || '').trim();
    if (!url) return;
    if (home.probing) {
      nativeCall('cancelProbe');
      home.probing = false;
    }
    closeSheet();
    if (closeModalFn) closeModalFn();
    go('home');
    home.url = url;
    home.pendingAuto = true;
    var inp = $('urlInput');
    if (inp) inp.value = url;
    probe(url);
  }

  /* ── first-run onboarding ───────────────────────────────────────────── */

  function recommendedQuality() {
    var cores = num(navigator.hardwareConcurrency) || 4;
    var mem = num(navigator.deviceMemory) || 4;
    if (cores <= 4 || mem <= 3) return '720';
    return '1080';
  }
  function obQualityLabel(q) {
    if (q === 'best') return T('qualityBest');
    if (q === 'audio') return T('qualityAudio');
    return q + 'p';
  }
  function obLangLabel(code) {
    return code === 'en' ? 'English' : (code === 'uk' ? 'Українська' : 'Русский');
  }
  function obContainerLabel() {
    var c = onboard.mode === 'device' ? 'mp4' : (S.defaultContainer || 'mp4');
    return c === 'auto' ? T('original') : up(c);
  }
  function obAccentLabel() {
    var labels = ACCENT_LABELS[onboard.lang] || ACCENT_LABELS.ru;
    for (var i = 0; i < ACCENTS.length; i++) if (ACCENTS[i].name === onboard.accent) return labels[i];
    return onboard.accent;
  }
  function obRow(ic, label, value) {
    return '<div class="ob-srow"><span class="ico">' + icon(ic) + '</span><span>' + esc(label) +
      '</span><b>' + esc(value) + '</b></div>';
  }
  function obAccentHtml() {
    var labels = ACCENT_LABELS[onboard.lang] || ACCENT_LABELS.ru;
    var html = '';
    for (var i = 0; i < ACCENTS.length; i++) {
      var a = ACCENTS[i];
      html += '<button class="ob-acc' + (onboard.accent === a.name ? ' on' : '') + '" type="button" data-ob="accent" data-name="' +
        esc(a.name) + '" style="background:linear-gradient(135deg,' + a.a1 + ',' + a.a2 + ')" aria-label="' +
        esc(labels[i]) + '"><small>' + esc(labels[i]) + '</small></button>';
    }
    return '<div class="ob-accents">' + html + '</div>';
  }

  function renderOnboarding(reset) {
    var el = $('onboarding');
    if (!el) return;
    var prevTop = el.scrollTop;
    var dots = '';
    for (var d = 0; d < 3; d++) {
      dots += '<i class="' + (d === onboard.step ? 'on' : (d < onboard.step ? 'done' : '')) + '"></i>';
    }
    var head = '<div class="ob-top"><div class="ob-brand"><img src="logo.png" alt=""><b>LOADUCK</b></div>' +
      '<div class="ob-dots">' + dots + '</div></div>';

    var body = '';
    if (onboard.step === 0) {
      body = '<div class="ob-hero"><img class="ob-logo" src="logo.png" alt="">' +
        '<h1 class="ob-title">' + esc(T('obHello')) + '</h1>' +
        '<p class="ob-sub">' + esc(T('obThanks')) + '</p></div>' +
        '<div class="ob-options">' +
        '<button class="ob-opt primary" type="button" data-ob="device"><span class="ico">' + icon('sparkles') +
        '</span><span><b>' + esc(T('obSetupForDevice')) + '</b><small>' + esc(T('obSetupForDeviceHint')) +
        '</small></span><span class="chev">' + icon('chevron') + '</span></button>' +
        '<button class="ob-opt" type="button" data-ob="manual"><span class="ico">' + icon('settings') +
        '</span><span><b>' + esc(T('obSetupManual')) + '</b><small>' + esc(T('obSetupManualHint')) +
        '</small></span><span class="chev">' + icon('chevron') + '</span></button>' +
        '</div><button class="ob-skip" type="button" data-ob="skip">' + esc(T('obSkip')) + '</button>';
    } else if (onboard.step === 1) {
      if (onboard.mode === 'device') {
        body = '<div class="ob-badge">' + icon('sparkles') + esc(T('obRecommended')) + '</div>' +
          '<h2 class="ob-title2">' + esc(T('obDeviceTitle')) + '</h2>' +
          '<p class="ob-sub">' + esc(T('obDeviceHint')) + '</p>' +
          '<div class="ob-summary">' +
          obRow('video', T('obDeviceQuality'), obQualityLabel(onboard.quality)) +
          obRow('check', T('obDeviceFormat'), 'MP4 · H.264') +
          obRow('queue', T('obDeviceParallel'), '2') +
          '</div><div class="ob-note">' + esc(T('obAnyTime')) + '</div>';
      } else {
        var langs = [['ru', 'Русский'], ['en', 'English'], ['uk', 'Українська']];
        var langChips = '';
        for (var l = 0; l < langs.length; l++) {
          langChips += '<button class="chip' + (onboard.lang === langs[l][0] ? ' on' : '') +
            '" type="button" data-ob="lang" data-v="' + langs[l][0] + '">' + langs[l][1] + '</button>';
        }
        body = '<h2 class="ob-title2">' + esc(T('obManualTitle')) + '</h2>' +
          '<p class="ob-sub">' + esc(T('obManualHint')) + '</p>' +
          '<div class="ob-label">' + esc(T('obLanguage')) + '</div><div class="ob-chips">' + langChips + '</div>';
      }
      body += '<div class="ob-label">' + esc(T('obColor')) + '</div>' + obAccentHtml() +
        '<div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">' + esc(T('obBack')) +
        '</button><button class="btn primary" type="button" data-ob="next">' + esc(T('obContinue')) + '</button></div>';
    } else {
      var sum = '';
      if (onboard.mode === 'device') {
        sum += obRow('video', T('obSummaryQuality'), obQualityLabel(onboard.quality || S.defaultQuality || 'best'));
      }
      sum += obRow('check', T('obSummaryFormat'), obContainerLabel() + ' · H.264') +
        obRow('globe', T('obSummaryLanguage'), obLangLabel(onboard.lang)) +
        obRow('sparkles', T('obSummaryColor'), obAccentLabel());
      body = '<div class="ob-ready"><div class="ob-ready-ico">' + icon('check') + '</div>' +
        '<h2 class="ob-title">' + esc(T('obReadyTitle')) + '</h2>' +
        '<p class="ob-sub">' + esc(T('obReadyText')) + '</p></div>' +
        '<div class="ob-summary">' + sum + '</div>' +
        '<div class="ob-actions"><button class="btn ghost" type="button" data-ob="back">' + esc(T('obBack')) +
        '</button><button class="btn primary" type="button" data-ob="finish">' + esc(T('obOpen')) + '</button></div>';
    }
    el.innerHTML = '<div class="ob-card">' + head + '<div class="ob-body">' + body + '</div></div>';
    el.scrollTop = reset ? 0 : prevTop;
  }

  function showOnboarding() {
    if (onboard.active || S.onboarded) return;
    var el = $('onboarding');
    if (!el) return;
    if (onboard.timer) { clearTimeout(onboard.timer); onboard.timer = 0; }
    onboard.active = true;
    onboard.step = 0;
    onboard.mode = '';
    onboard.accent = S.accent || ACCENTS[0].name;
    onboard.lang = lang;
    applyAccent(onboard.accent);
    renderOnboarding(true);
    el.hidden = false;
    requestAnimationFrame(function () { el.classList.add('show'); });
    document.body.classList.add('ob-open');
  }

  function onboardBack() {
    if (onboard.step > 0) {
      onboard.step--;
      renderOnboarding(true);
    }
  }

  function finishOnboarding(skipped) {
    if (!onboard.active) return;
    var patch = {
      onboarded: true,
      lastSeenVersion: appVersion,
      accent: onboard.accent || S.accent,
      lang: onboard.lang || lang,
      defaultQuality: (!skipped && onboard.mode === 'device') ? (onboard.quality || S.defaultQuality || 'best') : (S.defaultQuality || 'best'),
      defaultContainer: onboard.mode === 'device' ? 'mp4' : (S.defaultContainer || 'mp4'),
      audioFormat: S.audioFormat || 'mp3',
      preferH264: true
    };
    if (onboard.mode === 'device') patch.maxParallel = 2;
    savePatch(patch);
    applyAccent(S.accent);
    applyStatic();
    renderAll();
    renderEngine();
    home.quality = S.defaultQuality || 'best';
    home.container = S.defaultContainer || 'mp4';
    home.audioFormat = S.audioFormat || 'mp3';
    home.preferH264 = S.preferH264 !== false;
    home.codec = S.codec || 'auto';
    renderHome();

    var el = $('onboarding');
    onboard.active = false;
    document.body.classList.remove('ob-open');
    if (el) {
      el.classList.remove('show');
      setTimeout(function () {
        if (!onboard.active) { el.hidden = true; el.innerHTML = ''; }
      }, 420);
    }
    setTimeout(function () { toast(T('obSaved'), 'success'); }, 460);
  }

  function onOnboardClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-ob]') : null;
    if (!b) return;
    var act = b.getAttribute('data-ob');
    if (act === 'device' || act === 'manual') {
      onboard.mode = act;
      onboard.step = 1;
      if (act === 'device') onboard.quality = recommendedQuality();
      renderOnboarding(true);
    } else if (act === 'accent') {
      onboard.accent = b.getAttribute('data-name') || onboard.accent;
      applyAccent(onboard.accent);
      renderOnboarding(false);
    } else if (act === 'lang') {
      var v = b.getAttribute('data-v');
      if (v && v !== onboard.lang) {
        onboard.lang = v;
        setLang(v, false);
        renderOnboarding(false);
      }
    } else if (act === 'next') {
      onboard.step = 2;
      renderOnboarding(true);
    } else if (act === 'back') {
      onboard.step = Math.max(0, onboard.step - 1);
      renderOnboarding(true);
    } else if (act === 'skip') {
      finishOnboarding(true);
    } else if (act === 'finish') {
      finishOnboarding(false);
    }
  }

  /* ── what's new ─────────────────────────────────────────────────────── */

  function scheduleWhatsNew(delay) {
    if (!S.onboarded || S.lastSeenVersion === appVersion) return;
    if (whatsNew.active || onboard.active) return;
    if (whatsNew.timer) clearTimeout(whatsNew.timer);
    whatsNew.timer = setTimeout(showWhatsNew, delay);
  }

  function renderWhatsNew() {
    var el = $('whatsnew');
    if (!el) return;
    var items = [
      ['downloads', T('wnUpdatesT'), T('wnUpdatesD')],
      ['refresh', T('wnSpeedT'), T('wnSpeedD')],
      ['shield', T('wnStableT'), T('wnStableD')]
    ];
    var list = '';
    for (var i = 0; i < items.length; i++) {
      list += '<div class="wn-item"><span class="ico">' + icon(items[i][0]) + '</span><span><b>' +
        esc(items[i][1]) + '</b><small>' + esc(items[i][2]) + '</small></span></div>';
    }
    el.innerHTML = '<div class="ob-card wn-card">' +
      '<div class="ob-top"><span class="ob-brand"><img src="logo.png" alt="">LOADUCK</span>' +
      '<span class="wn-ver">v' + esc(appVersion) + '</span></div>' +
      '<div class="ob-body">' +
      '<div class="wn-hero"><div class="wn-logo">' + icon('sparkles') + '</div>' +
      '<h2 class="ob-title">' + esc(T('wnTitle')) + '</h2>' +
      '<p class="ob-sub">' + esc(T('wnSub', { v: appVersion })) + '</p></div>' +
      '<div class="wn-list">' + list + '</div>' +
      '<div class="ob-actions"><button class="btn primary" type="button" data-wn="close">' +
      esc(T('wnContinue')) + '</button></div>' +
      '</div></div>';
  }

  function showWhatsNew() {
    if (whatsNew.active || onboard.active) return;
    if (!S.onboarded || S.lastSeenVersion === appVersion) return;
    var el = $('whatsnew');
    if (!el) return;
    if (whatsNew.timer) { clearTimeout(whatsNew.timer); whatsNew.timer = 0; }
    whatsNew.active = true;
    renderWhatsNew();
    el.hidden = false;
    requestAnimationFrame(function () { el.classList.add('show'); });
    document.body.classList.add('ob-open');
  }

  function closeWhatsNew() {
    if (!whatsNew.active) return;
    whatsNew.active = false;
    savePatch({ lastSeenVersion: appVersion });
    document.body.classList.remove('ob-open');
    var el = $('whatsnew');
    if (el) {
      el.classList.remove('show');
      setTimeout(function () {
        if (!whatsNew.active) { el.hidden = true; el.innerHTML = ''; }
      }, 420);
    }
  }

  function onWhatsNewClick(e) {
    var b = e.target && e.target.closest ? e.target.closest('[data-wn]') : null;
    if (b) closeWhatsNew();
  }

  /* ── boot ───────────────────────────────────────────────────────────── */

  function boot() {
    if (MOCK) initMock();
    var b = null;
    try {
      var raw = MOCK ? Mock.bootstrap() : nativeCall('bootstrap');
      b = raw ? JSON.parse(raw) : null;
    } catch (e) { b = null; }
    b = b || {};

    setSettings(b.settings || {});
    if (MOCK && params.get('whatsnew') === '1') {
      S.onboarded = true;
      S.lastSeenVersion = '';
    }
    lang = b.lang || S.lang || 'ru';
    if (lang !== 'ru' && lang !== 'en' && lang !== 'uk') lang = 'ru';
    appVersion = b.appVersion || '1.6.1';
    ytdlpVersion = b.ytdlpVersion || '';
    dataDir = b.dataDir || '';
    engine = b.engine || { ready: false, error: '', version: ytdlpVersion };
    if (!engine.version) engine.version = ytdlpVersion;
    notifAllowed = b.notif !== false;
    allFilesAllowed = b.allFiles !== false;
    sdkInt = num(b.sdk) || 30;
    jobs = Array.isArray(b.jobs) ? b.jobs : [];
    historyItems = Array.isArray(b.history) ? b.history : [];

    document.documentElement.lang = lang;
    applyAccent(S.accent);
    bindStatic();
    applyStatic();
    resetHomeForm(false);
    renderAll();
    updateBadge();

    var startScreen = params.get('screen');
    if (startScreen && /^(home|channels|downloads|history|settings)$/.test(startScreen)) go(startScreen);

    uiReady = true;
    var queued = queuedEvents.slice();
    queuedEvents = [];
    for (var i = 0; i < queued.length; i++) {
      if (queued[i][0] === 'intake') handleIntake(queued[i][1].url);
      else handleEvent(queued[i][0], queued[i][1]);
    }
    if (b.intake) handleIntake(b.intake);

    if (engine.ready) {
      setTimeout(hideSplash, 620);
      if (S.onboarded) scheduleWhatsNew(1350);
      else scheduleOnboarding(1050);
    } else if (engine.error) {
      setTimeout(hideSplash, 900);
      scheduleOnboarding(1250);
    } else {
      setTimeout(hideSplash, 12000);
      scheduleOnboarding(12500);
    }
    startPolling();
    if (S.checkAppUpdates !== false) {
      setTimeout(function () {
        if (!onboard.active && !whatsNew.active && !updates.checking) checkAppUpdate(false);
      }, 4200);
    }

    if (MOCK) {
      if (params.get('probe') === '1') setTimeout(function () { probe(DEMO_URL); }, 180);
      if (params.get('channel') === '1') setTimeout(function () { openChannel('@BlenderStudio'); }, 180);
    }
  }

  function startPolling() {
    setInterval(function () {
      if (document.hidden) return;
      pollJobs(false);
    }, 1000);
    setInterval(function () {
      if (document.hidden) return;
      if (screen === 'history') refreshHistory();
    }, 5000);
  }

  /* ── mock bridge (browser preview at 9:16) ──────────────────────────── */

  var mock = null;
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function nowSec() { return Math.floor(Date.now() / 1000); }

  function mockDefaults() {
    return {
      downloadDir: '/storage/emulated/0/Movies/LOADUCK',
      fileTemplate: '%(title)s.%(ext)s',
      defaultQuality: 'best',
      defaultContainer: 'mp4',
      audioFormat: 'mp3',
      shareQuality: 'default',
      maxParallel: 2,
      embedMeta: true,
      embedThumbnail: true,
      embedSubs: false,
      writeSubs: false,
      notifications: true,
      preferH264: true,
      codec: 'auto',
      fastMode: true,
      checkAppUpdates: true,
      lang: 'ru',
      accent: 'Утка',
      cookiesFile: '',
      cookiesName: ''
    };
  }

  function mockInfo(input) {
    function f(id, ext, vcodec, acodec, res, h, fps, size, tbr, proto) {
      var hv = !!vcodec && vcodec !== 'none';
      var ha = !!acodec && acodec !== 'none';
      return {
        id: id, ext: ext, vcodec: vcodec, acodec: acodec, resolution: res, note: '',
        height: h, width: 0, fps: fps, filesize: size, tbr: tbr, proto: proto || 'https',
        hasVideo: hv, hasAudio: ha, combined: hv && ha
      };
    }
    var formats = [
      f('401', 'mp4', 'av01.0.13M.08', 'none', '3840x2160', 2160, 60, 322 * 1024 * 1024, 7200),
      f('337', 'webm', 'vp09.02.51.10', 'none', '3840x2160', 2160, 60, 386 * 1024 * 1024, 8600),
      f('400', 'mp4', 'av01.0.12M.08', 'none', '2560x1440', 1440, 60, 162 * 1024 * 1024, 3600),
      f('308', 'webm', 'vp09.00.41.08', 'none', '2560x1440', 1440, 60, 188 * 1024 * 1024, 4200),
      f('299', 'mp4', 'avc1.64002a', 'none', '1920x1080', 1080, 60, 84 * 1024 * 1024, 1900),
      f('312', 'mp4', 'avc1.64002a', 'none', '1920x1080', 1080, 60, 300 * 1024 * 1024, 4200, 'm3u8_native'),
      f('137', 'mp4', 'avc1.640028', 'none', '1920x1080', 1080, 30, 48 * 1024 * 1024, 1100),
      f('617', 'webm', 'vp09.00.51.10', 'none', '1920x1080', 1080, 60, 260 * 1024 * 1024, 4000, 'm3u8_native'),
      f('136', 'mp4', 'avc1.4d401f', 'none', '1280x720', 720, 30, 24 * 1024 * 1024, 540),
      f('135', 'mp4', 'avc1.4d401e', 'none', '854x480', 480, 30, 12 * 1024 * 1024, 280),
      f('134', 'mp4', 'avc1.4d401e', 'none', '640x360', 360, 30, 7 * 1024 * 1024, 160),
      f('140', 'm4a', 'none', 'mp4a.40.2', 'audio only', 0, 0, 9 * 1024 * 1024, 129),
      f('251', 'webm', 'none', 'opus', 'audio only', 0, 0, 11 * 1024 * 1024, 156)
    ];
    var url = input && /^https?:\/\//.test(input) ? input : 'https://www.youtube.com/watch?v=aqz-KE-bpKQ';
    return {
      id: 'aqz-KE-bpKQ',
      title: 'Big Buck Bunny — 4K HDR: как Blender сделал легенду открытой анимации',
      uploader: 'Blender Studio',
      extractor: 'YouTube',
      extractorKey: 'Youtube',
      webpageUrl: url,
      url: url,
      description: '',
      duration: 596,
      durationText: '9:56',
      viewCount: 12840000,
      likeCount: 342000,
      isLive: false,
      isPlaylist: false,
      playlistCount: 0,
      thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/hqdefault.jpg',
      formats: formats,
      heights: [2160, 1440, 1080, 720, 480, 360],
      heightsH264: [1080, 720, 480, 360],
      hasH264: true,
      hasVP9: true,
      hasAV1: true
    };
  }

  function mockChannel() {
    var defs = [
      ['aqz-KE-bpKQ', 'Big Buck Bunny — 4K HDR: как Blender сделал легенду открытой анимации', 596, 12840000, 342000],
      ['YE7VzlLtp-4', 'Sintel: короткометражка, которая сломала мне сердце', 888, 5210000, 128000],
      ['eRsGyueVLvQ', 'Tears of Steel: научная фантастика без бюджета', 734, 3180000, 96000],
      ['LXb3EKWsInQ', 'Cosmos Laundromat — первый открытый полнометражный фильм', 722, 2450000, 71000],
      ['jNQXAC9IVRw', 'Me at the zoo — первое видео в истории YouTube', 19, 128000000, 4200000],
      ['dQw4w9WgXcQ', 'Rick Astley — Never Gonna Give You Up (Official Video) 4K', 213, 1680000000, 17200000]
    ];
    var videos = [];
    for (var i = 0; i < defs.length; i++) {
      var d = defs[i];
      videos.push({
        id: d[0], url: 'https://www.youtube.com/watch?v=' + d[0], title: d[1],
        duration: d[2], views: d[3], likes: d[4],
        thumbnail: 'https://i.ytimg.com/vi/' + d[0] + '/mqdefault.jpg'
      });
    }
    return {
      title: 'Blender Studio', handle: '@BlenderStudio', url: 'https://www.youtube.com/@BlenderStudio',
      avatar: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg',
      description: 'Открытые фильмы, исходники и уроки Blender.',
      followers: 1280000, followersKnown: true, videos: videos
    };
  }

  function mockJob(id, title, state, pct, extra) {
    var j = {
      id: id, url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', title: title,
      thumbnail: 'https://i.ytimg.com/vi/aqz-KE-bpKQ/mqdefault.jpg', quality: 'Максимум · AV1',
      audioOnly: false, state: state, stage: state === 'running' ? 'download' : state,
      pct: pct, speed: 0, eta: 0, downloaded: 0, total: 0, approx: 0, file: '', error: '',
      createdAt: nowSec()
    };
    if (extra) for (var k in extra) j[k] = extra[k];
    return j;
  }

  function initMock() {
    if (mock) return;
    var now = nowSec();
    var j1 = mockJob(1, 'Big Buck Bunny — 4K HDR: как Blender сделал легенду открытой анимации', 'running', 58, {
      speed: 5.4 * 1024 * 1024, eta: 24, downloaded: 45 * 1024 * 1024, total: 78 * 1024 * 1024,
      quality: '2160p · MP4 · AV1', createdAt: now - 60
    });
    var j2 = mockJob(2, 'Sintel: короткометражка, которая сломала мне сердце', 'queued', 0, {
      quality: '1080p · MP4 · H.264', createdAt: now - 120
    });
    var j3 = mockJob(3, 'Tears of Steel: научная фантастика без бюджета', 'done', 100, {
      quality: '1080p · MP4 · H.264', total: 42 * 1024 * 1024, downloaded: 42 * 1024 * 1024,
      file: '/storage/emulated/0/Movies/LOADUCK/Tears of Steel.mp4', createdAt: now - 3600
    });
    var j4 = mockJob(4, 'Cosmos Laundromat — первый открытый полнометражный фильм', 'failed', 12, {
      quality: '720p · MP4 · H.264', error: 'ERROR: Video unavailable. This video is not available in your country.',
      createdAt: now - 7200
    });
    mock = {
      settings: mockDefaults(), jobs: [j1, j2, j3, j4], notif: true, allFiles: true,
      ytdlp: '2025.11.10', nextId: 5, probeSeq: 0, channelSeq: 0, probeTimer: null, channelTimer: null,
      history: [
        { url: 'https://www.youtube.com/watch?v=eRsGyueVLvQ', title: 'Tears of Steel: научная фантастика без бюджета', filePath: '/storage/emulated/0/Movies/LOADUCK/Tears of Steel.mp4', size: 42 * 1024 * 1024, quality: '1080p · MP4 · H.264', date: now - 3600, thumbnail: 'https://i.ytimg.com/vi/eRsGyueVLvQ/mqdefault.jpg', audio: false, exists: true },
        { url: 'https://www.youtube.com/watch?v=LXb3EKWsInQ', title: 'Cosmos Laundromat — первый открытый полнометражный фильм', filePath: '/storage/emulated/0/Movies/LOADUCK/Cosmos Laundromat.mp4', size: 68 * 1024 * 1024, quality: '1080p · MP4 · AV1', date: now - 90000, thumbnail: 'https://i.ytimg.com/vi/LXb3EKWsInQ/mqdefault.jpg', audio: false, exists: true },
        { url: 'https://www.youtube.com/watch?v=jNQXAC9IVRw', title: 'Me at the zoo — первое видео в истории YouTube', filePath: '/storage/emulated/0/Movies/LOADUCK/Me at the zoo.mp4', size: 2 * 1024 * 1024, quality: '360p · MP4 · H.264', date: now - 180000, thumbnail: 'https://i.ytimg.com/vi/jNQXAC9IVRw/mqdefault.jpg', audio: false, exists: true },
        { url: 'https://soundcloud.com/example/track', title: 'Lo-fi mix для работы — 2 часа', filePath: '/storage/emulated/0/Movies/LOADUCK/Lo-fi mix.mp3', size: 96 * 1024 * 1024, quality: 'Только аудио · MP3', date: now - 360000, thumbnail: '', audio: true, exists: false }
      ]
    };
    setInterval(mockTick, 700);
  }

  function mockTick() {
    if (!mock) return;
    var max = num(mock.settings.maxParallel) || 2;
    var running = 0;
    var i;
    for (i = 0; i < mock.jobs.length; i++) if (mock.jobs[i].state === 'running') running++;
    for (i = mock.jobs.length - 1; i >= 0; i--) {
      var q = mock.jobs[i];
      if (q.state === 'queued' && running < max) {
        q.state = 'running';
        q.stage = 'prep';
        q.total = q.total || 46 * 1024 * 1024;
        running++;
      }
    }
    for (i = 0; i < mock.jobs.length; i++) {
      var j = mock.jobs[i];
      if (j.state !== 'running') continue;
      if (j.stage === 'prep') j.stage = 'download';
      j.pct = Math.min(100, num(j.pct) + 2 + Math.random() * 1.6);
      j.total = j.total || 46 * 1024 * 1024;
      j.downloaded = Math.floor(j.total * j.pct / 100);
      j.speed = (4 + Math.random() * 3) * 1024 * 1024;
      j.eta = Math.max(1, Math.round((j.total - j.downloaded) / j.speed));
      if (j.pct > 95) j.stage = j.audioOnly ? 'audio' : 'merge';
      if (j.pct >= 100) {
        j.pct = 100;
        j.state = 'done';
        j.stage = 'done';
        j.speed = 0;
        j.eta = 0;
        j.downloaded = j.total;
        if (!j.file) {
          var ext = j.audioOnly ? 'mp3' : 'mp4';
          j.file = '/storage/emulated/0/Movies/LOADUCK/' + String(j.title || 'video').replace(/[\\/:*?"<>|]/g, '_') + '.' + ext;
        }
        var exists = false;
        for (var h = 0; h < mock.history.length; h++) if (mock.history[h].url === j.url) exists = true;
        if (!exists) {
          mock.history.unshift({
            url: j.url, title: j.title, filePath: j.file, size: j.total, quality: j.quality,
            date: nowSec(), thumbnail: j.thumbnail, audio: !!j.audioOnly, exists: true
          });
        }
      }
    }
  }

  function mockRelease(version, current) {
    return {
      version: version, tag: 'v' + version, name: 'LOADUCK ' + version,
      date: '2026-12-0' + (version.charAt(version.length - 1) || '1') + 'T12:00:00Z',
      notes: '', url: 'https://github.com/slipptech-tech/LOADUCK/releases/download/v' + version + '/loaduck-android-' + version + '.apk',
      file: 'loaduck-android-' + version + '.apk', size: 46 * 1024 * 1024,
      prerelease: false, current: !!current, newer: version !== appVersion
    };
  }

  var Mock = {
    bootstrap: function () {
      return JSON.stringify({
        settings: clone(mock.settings),
        jobs: clone(mock.jobs),
        history: clone(mock.history),
        engine: { ready: true, error: '', version: mock.ytdlp },
        appVersion: '1.6.1',
        ytdlpVersion: mock.ytdlp,
        lang: mock.settings.lang,
        downloadDir: mock.settings.downloadDir,
        notif: mock.notif,
        allFiles: mock.allFiles,
        sdk: 34,
        dataDir: '/data/user/0/com.slipptech.loaduck/files',
        intake: params.get('intake') || '',
        probeRunning: false
      });
    },
    settings: function () { return JSON.stringify(mock.settings); },
    saveSettings: function (json) {
      try {
        var p = JSON.parse(json || '{}');
        for (var k in p) if (Object.prototype.hasOwnProperty.call(p, k)) mock.settings[k] = p[k];
        mock.settings.maxParallel = clamp(num(mock.settings.maxParallel) || 2, 1, 8);
        return JSON.stringify({ ok: true, settings: clone(mock.settings), downloadDir: mock.settings.downloadDir });
      } catch (e) { return JSON.stringify({ ok: false, error: String(e) }); }
    },
    resetSettings: function () {
      var dir = mock.settings.downloadDir;
      mock.settings = mockDefaults();
      mock.settings.downloadDir = dir;
      return JSON.stringify({ ok: true, settings: clone(mock.settings), downloadDir: dir });
    },
    probe: function (input) {
      var id = ++mock.probeSeq;
      if (mock.probeTimer) clearTimeout(mock.probeTimer);
      mock.probeTimer = setTimeout(function () {
        if (id !== mock.probeSeq) return;
        emitLocal('probe', { ok: true, info: mockInfo(input) });
      }, 820);
    },
    cancelProbe: function () { mock.probeSeq++; if (mock.probeTimer) clearTimeout(mock.probeTimer); },
    channel: function () {
      var id = ++mock.channelSeq;
      if (mock.channelTimer) clearTimeout(mock.channelTimer);
      mock.channelTimer = setTimeout(function () {
        if (id !== mock.channelSeq) return;
        emitLocal('channel', { ok: true, channel: mockChannel() });
      }, 900);
    },
    cancelChannel: function () { mock.channelSeq++; if (mock.channelTimer) clearTimeout(mock.channelTimer); },
    videoStats: function (url) {
      setTimeout(function () {
        var seed = 0;
        for (var i = 0; i < String(url).length; i++) seed += String(url).charCodeAt(i);
        emitLocal('vstats', { ok: true, url: url, views: 200000 + seed * 977, likes: 3000 + seed * 13 });
      }, 700);
    },
    enqueue: function (json) {
      try {
        var o = JSON.parse(json || '{}');
        if (!o.url) return JSON.stringify({ ok: false, error: 'empty_url' });
        for (var i = 0; i < mock.jobs.length; i++) {
          var j0 = mock.jobs[i];
          if (j0.url === o.url && (j0.state === 'running' || j0.state === 'queued'))
            return JSON.stringify({ ok: false, error: 'duplicate', id: j0.id });
        }
        var id = mock.nextId++;
        mock.jobs.unshift({
          id: id, url: o.url, title: o.title || o.url, thumbnail: o.thumbnail || '',
          quality: o.qualityLabel || '', audioOnly: !!o.audioOnly, state: 'queued', stage: 'queued',
          pct: 0, speed: 0, eta: 0, downloaded: 0, total: 0, approx: 0, file: '', error: '',
          createdAt: nowSec()
        });
        return JSON.stringify({ ok: true, id: id });
      } catch (e) { return JSON.stringify({ ok: false, error: String(e) }); }
    },
    jobs: function () { return JSON.stringify(mock.jobs); },
    pause: function (id) {
      for (var i = 0; i < mock.jobs.length; i++) if (Number(mock.jobs[i].id) === Number(id)) {
        mock.jobs[i].state = 'paused'; mock.jobs[i].stage = 'paused'; mock.jobs[i].speed = 0; mock.jobs[i].eta = 0;
      }
    },
    resume: function (id) {
      for (var i = 0; i < mock.jobs.length; i++) if (Number(mock.jobs[i].id) === Number(id)) {
        mock.jobs[i].state = 'queued'; mock.jobs[i].stage = 'queued'; mock.jobs[i].error = '';
      }
    },
    cancel: function (id) {
      for (var i = 0; i < mock.jobs.length; i++) if (Number(mock.jobs[i].id) === Number(id)) {
        mock.jobs[i].state = 'canceled'; mock.jobs[i].stage = 'canceled'; mock.jobs[i].speed = 0; mock.jobs[i].eta = 0;
      }
    },
    retry: function (id) { Mock.resume(id); },
    removeJob: function (id) {
      mock.jobs = mock.jobs.filter(function (j) { return Number(j.id) !== Number(id); });
    },
    clearFinished: function () {
      mock.jobs = mock.jobs.filter(function (j) { return j.state === 'running' || j.state === 'queued' || j.state === 'paused'; });
    },
    history: function () { return JSON.stringify(clone(mock.history)); },
    clearHistory: function () { mock.history = []; },
    removeHistory: function (url) {
      mock.history = mock.history.filter(function (e) { return e.url !== url; });
    },
    openUrl: function () { emitLocal('toast', { text: T('openInBrowser'), kind: 'info' }); },
    openFile: function () { emitLocal('toast', { text: T('showFile'), kind: 'info' }); },
    shareFile: function () { emitLocal('toast', { text: T('sendFile'), kind: 'info' }); },
    openDownloadFolder: function () { emitLocal('toast', { text: mock.settings.downloadDir, kind: 'info' }); },
    copyText: function (text) {
      try { if (navigator.clipboard) navigator.clipboard.writeText(text || ''); } catch (e) {}
      emitLocal('toast', { text: T('copied'), kind: 'success' });
    },
    pasteText: function () { return DEMO_URL; },
    shareText: function () { emitLocal('toast', { text: T('shareLink'), kind: 'info' }); },
    pickCookies: function () {
      setTimeout(function () {
        mock.settings.cookiesFile = '/data/user/0/com.slipptech.loaduck/files/cookies.txt';
        mock.settings.cookiesName = 'youtube.com_cookies.txt';
        emitLocal('toast', { text: T('cookiesLoaded', { name: mock.settings.cookiesName }), kind: 'success' });
        emitLocal('cookies', clone(mock.settings));
      }, 350);
    },
    clearCookies: function () {
      mock.settings.cookiesFile = '';
      mock.settings.cookiesName = '';
      emitLocal('cookies', clone(mock.settings));
    },
    pickFolder: function () {
      setTimeout(function () {
        mock.settings.downloadDir = '/storage/emulated/0/Download/LOADUCK';
        emitLocal('toast', { text: T('folderChanged'), kind: 'success' });
        emitLocal('folder', {
          ok: true, path: mock.settings.downloadDir, downloadDir: mock.settings.downloadDir,
          settings: clone(mock.settings)
        });
      }, 350);
    },
    requestAllFiles: function () { mock.allFiles = true; return true; },
    allFiles: function () { return mock.allFiles; },
    requestNotifications: function () { mock.notif = true; },
    updateYtdlp: function () {
      setTimeout(function () {
        emitLocal('update', { ok: true, status: 'ALREADY_UP_TO_DATE', version: mock.ytdlp });
      }, 900);
    },
    checkAppUpdate: function () {
      var has = params.get('upd') === '1';
      setTimeout(function () {
        emitLocal('appUpdate', {
          ok: true, current: appVersion, update: has,
          latest: has ? mockRelease('1.6.2', false) : mockRelease(appVersion, true)
        });
      }, 650);
    },
    listAppReleases: function () {
      setTimeout(function () {
        emitLocal('appReleases', {
          ok: true, current: appVersion,
          releases: [mockRelease('1.6.2', false), mockRelease('1.6.1', true), mockRelease('1.6.0', false)]
        });
      }, 600);
    },
    downloadAppUpdate: function (url, fileName, version) {
      var pct = 0;
      var total = 46 * 1024 * 1024;
      var timer = setInterval(function () {
        pct = Math.min(100, pct + 9);
        emitLocal('appUpdateProgress', { version: version, downloaded: total * pct / 100, total: total, pct: pct });
        if (pct < 100) return;
        clearInterval(timer);
        setTimeout(function () {
          emitLocal('appUpdateReady', {
            ok: true, version: version, path: '/data/cache/updates/' + fileName,
            file: fileName, size: total
          });
        }, 240);
      }, 130);
    },
    installAppUpdate: function () {
      setTimeout(function () { emitLocal('appInstall', { ok: true, status: 'opened' }); }, 150);
    },
    engineStatus: function () { return JSON.stringify({ ready: true, error: '', version: mock.ytdlp }); },
    appInfo: function () {
      return JSON.stringify({
        version: '1.6.1', ytdlp: mock.ytdlp, engineReady: true, engineError: '',
        downloadDir: mock.settings.downloadDir, allFiles: mock.allFiles, notif: mock.notif
      });
    }
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
