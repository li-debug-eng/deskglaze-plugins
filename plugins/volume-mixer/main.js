// DeskGlaze 分应用音量合成器 + 音频输出快切插件（API 11 原生音频版，纯本地不联网）
const EN = desk.lang === 'en';
const MAX_APPS = 60;
const MAX_OUTPUTS = 24;
const MAX_MENU_OUTPUTS = 12;
const MAX_MENU_ITEMS = 30;
const VOLUME_PRESETS = [25, 50, 75, 100];
const SLIDER_THROTTLE_MS = 30;
const SWITCH_BACKOFF_MS = [120, 220, 400, 700, 1100];
const PANEL_POLL_MS = 2000;
const EVENT_DEBOUNCE_MS = 50;
const VOLUME_ECHO_MS = 280;

const HAS_NATIVE_AUDIO =
  typeof desk.audio === 'object' &&
  desk.audio !== null &&
  typeof desk.audio.get === 'function' &&
  typeof desk.audio.set === 'function' &&
  typeof desk.audio.output === 'function' &&
  typeof desk.audio.sessions === 'function' &&
  typeof desk.audio.setSession === 'function';

const APP_LABELS = Object.assign(Object.create(null), {
  cloudmusic: ['网易云音乐', 'NetEase Cloud Music'],
  'netease cloud music': ['网易云音乐', 'NetEase Cloud Music'],
  qqmusic: ['QQ 音乐', 'QQ Music'],
  kugou: ['酷狗音乐', 'KuGou Music'],
  kwmusic: ['酷我音乐', 'KuWo Music'],
  wechat: ['微信', 'WeChat'],
  weixin: ['微信', 'WeChat'],
  qq: ['QQ', 'QQ'],
  feishu: ['飞书', 'Feishu'],
  lark: ['飞书', 'Lark'],
  dingtalk: ['钉钉', 'DingTalk'],
  wemeetapp: ['腾讯会议', 'Tencent Meeting'],
  teams: ['Microsoft Teams', 'Microsoft Teams'],
  'ms-teams': ['Microsoft Teams', 'Microsoft Teams'],
  zoom: ['Zoom', 'Zoom'],
  chrome: ['Chrome', 'Chrome'],
  'google chrome': ['Chrome', 'Chrome'],
  msedge: ['Edge', 'Edge'],
  'microsoft edge': ['Edge', 'Edge'],
  firefox: ['Firefox', 'Firefox'],
  arc: ['Arc', 'Arc'],
  brave: ['Brave', 'Brave'],
  bilibili: ['哔哩哔哩', 'Bilibili'],
  douyin: ['抖音', 'Douyin'],
  potplayermini64: ['PotPlayer', 'PotPlayer'],
  potplayermini: ['PotPlayer', 'PotPlayer'],
  mpv: ['mpv', 'mpv'],
  vlc: ['VLC', 'VLC'],
  musicbee: ['MusicBee', 'MusicBee'],
  foobar2000: ['foobar2000', 'foobar2000'],
  wallpaper64: ['Wallpaper Engine', 'Wallpaper Engine'],
  wallpaper32: ['Wallpaper Engine', 'Wallpaper Engine'],
  spotify: ['Spotify', 'Spotify'],
  discord: ['Discord', 'Discord'],
  telegram: ['Telegram', 'Telegram'],
  steam: ['Steam', 'Steam'],
  obs64: ['OBS Studio', 'OBS Studio'],
});

const state = {
  ready: false,
  initFailed: false,
  unsupported: !HAS_NATIVE_AUDIO,
  hasEndpoint: false,
  masterAvailable: false,
  switchingOutput: false,
  endpointId: '',
  activeOutputName: '',
  outputsSig: '',
  activeAppsCount: 0,
  mutedAppsCount: 0,
  allMutedNonSysIds: [],
  appMode: 'volume',
  master: { vol: 50, confirmedVol: 50, mute: false },
  outputs: [],
  outputsTotal: 0,
  apps: [],
  appsTotal: 0,
  loading: false,
  shown: false,
  error: '',
};

let panelTimer = 0;
let postSwitchTimer = 0;
let eventSyncTimer = 0;
let volumeEchoTimer = 0;
let pendingEventFull = false;
let refreshSeq = 0;
let settingsVer = 0;
let fullRefreshInFlight = false;
let masterRefreshInFlight = false;
let pendingManualRefresh = false;
let pendingManualConfirm = false;
let pendingManualConfirmGen = 0;
let mutationGen = 0;
let endpointGen = 0;
let switchGen = 0;
let expectedEndpointId = '';
let switchRetryCount = 0;
let requiresManualConfirmation = false;
let manualConfirmGen = 0;
let manualConfirmReason = '';
let lastMasterSlideAt = 0;
let lastSlideAt = 0;
let queueRunning = false;
let pendingDrainRefresh = false;
let mustReconcileSwitch = false;
let mustReconcileSettings = false;
let mustReconcileError = false;
let mustReconcileErrorMsg = '';
let lastSessionsSetting = desk.settings.sessions || 'all';
let tokenSeq = 0;
let outTokenById = Object.create(null);
let outIdByToken = Object.create(null);
let appTokenById = Object.create(null);
let appIdByToken = Object.create(null);
const pendingSliders = Object.create(null);
const sliderLastEmit = Object.create(null);
const mutationQueue = [];
const cleanups = [];

function t(zh, en) {
  return EN ? en : zh;
}

function sanitizeLabel(s, maxLen = 80) {
  const cleaned = String(s || '')
    .replace(/[\x00-\x1f\x7f-\x9f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen) : cleaned;
}

function clampPct(v) {
  return Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
}

function pctFromScalar(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(100, Math.round(n * 100)));
}

function scalarFromPct(pct) {
  return Math.max(0, Math.min(1, clampPct(pct) / 100));
}

function isSystemSoundsName(name) {
  return name === '系统声音' || name === 'System Sounds';
}

function resetAppTokens() {
  appTokenById = Object.create(null);
  appIdByToken = Object.create(null);
  for (const k of Object.keys(sliderLastEmit)) {
    if (k.startsWith('app:')) delete sliderLastEmit[k];
  }
}

function syncOutputTokens(outputs) {
  const nextById = Object.create(null);
  const nextByTok = Object.create(null);
  for (let i = 0; i < outputs.length; i++) {
    const id = outputs[i].id;
    const tok = outTokenById[id] || String(++tokenSeq);
    nextById[id] = tok;
    nextByTok[tok] = id;
  }
  outTokenById = nextById;
  outIdByToken = nextByTok;
}

function syncAppTokens(apps) {
  const nextById = Object.create(null);
  const nextByTok = Object.create(null);
  for (let i = 0; i < apps.length; i++) {
    const idKey = String(apps[i].id);
    const tok = appTokenById[idKey] || String(++tokenSeq);
    nextById[idKey] = tok;
    nextByTok[tok] = apps[i].id;
  }
  appTokenById = nextById;
  appIdByToken = nextByTok;
  for (const k of Object.keys(sliderLastEmit)) {
    if (k.startsWith('app:') && !nextById[k.slice(4)]) {
      delete sliderLastEmit[k];
    }
  }
}

function cancelAllPendingSliders() {
  for (const k of Object.keys(pendingSliders)) {
    clearTimeout(pendingSliders[k].timer);
    delete pendingSliders[k];
  }
}

function dropAllNonOutputMutations() {
  for (let i = mutationQueue.length - 1; i >= 0; i--) {
    if (mutationQueue[i].key !== 'output') {
      mutationQueue.splice(i, 1);
    }
  }
}

function enterManualConfirmGate(reason) {
  requiresManualConfirmation = true;
  manualConfirmGen += 1;
  manualConfirmReason = reason;
  state.switchingOutput = false;
  state.loading = false;
  expectedEndpointId = '';
  switchRetryCount = 0;
  mustReconcileSwitch = false;
  pendingManualConfirm = false;
  pendingManualRefresh = false;
  pendingDrainRefresh = false;
  if (postSwitchTimer) {
    clearTimeout(postSwitchTimer);
    postSwitchTimer = 0;
  }
  cancelAllPendingSliders();
  dropAllNonOutputMutations();
  endpointGen += 1;
  state.endpointId = '';
  state.masterAvailable = false;
  state.apps = [];
  state.appsTotal = 0;
  state.activeAppsCount = 0;
  state.mutedAppsCount = 0;
  state.allMutedNonSysIds = [];
  resetAppTokens();
  delete sliderLastEmit.master;
  state.error = reason;
}

function outputIcon(outDev) {
  const n = ((outDev && outDev.name) || '').toLowerCase();
  if (
    n.includes('耳机') ||
    n.includes('耳麦') ||
    n.includes('headphone') ||
    n.includes('headset') ||
    n.includes('earphone') ||
    n.includes('earbud') ||
    n.includes('airpods') ||
    n.includes('inzone')
  ) {
    return 'E7F6';
  }
  if (n.includes('hdmi') || n.includes('displayport') || n.includes('monitor') || n.includes('显示器') || n.includes('nvidia high definition')) {
    return 'E7F4';
  }
  return 'E7F5';
}

function volIcon(vol, mute) {
  if (mute || vol <= 0) return 'E74F';
  if (vol < 33) return 'E993';
  if (vol < 66) return 'E994';
  return 'E995';
}

function barIcon(mv, muted) {
  if ((!state.hasEndpoint && state.ready) || muted) return 'E74F';
  const mode = desk.settings.bar_icon || 'mixer';
  if (mode === 'device' && state.ready && state.hasEndpoint && !requiresManualConfirmation) {
    return outputIcon({ name: state.activeOutputName });
  }
  if (mode === 'level' && state.ready && state.hasEndpoint && state.masterAvailable && !requiresManualConfirmation) {
    return volIcon(mv, muted);
  }
  return 'E9E9';
}

function splitDeviceName(fullName) {
  const s = String(fullName || '').trim();
  if (!s.endsWith(')')) return { main: s, sub: '' };
  let depth = 0;
  let openIdx = -1;
  for (let i = s.length - 1; i >= 0; i--) {
    const ch = s[i];
    if (ch === ')') depth++;
    else if (ch === '(') {
      depth--;
      if (depth === 0) {
        openIdx = i;
        break;
      }
    }
  }
  if (openIdx <= 1 || s[openIdx - 1] !== ' ') return { main: s, sub: '' };
  const main = s.slice(0, openIdx).trim();
  const sub = s.slice(openIdx + 1, s.length - 1).trim();
  if (!main || !sub) return { main: s, sub: '' };
  let bal = 0;
  for (let i = 0; i < main.length; i++) {
    if (main[i] === '(') bal++;
    else if (main[i] === ')') {
      bal--;
      if (bal < 0) return { main: s, sub: '' };
    }
  }
  if (bal !== 0) return { main: s, sub: '' };
  return { main, sub };
}

function shortDeviceLabel(fullName) {
  const parts = splitDeviceName(fullName);
  const label = parts.main || fullName || '';
  return label.length > 10 ? label.slice(0, 10) + '…' : label;
}

function localizedAppName(app) {
  if (app.sys) return t('系统声音', 'System Sounds');
  const k = String(app.name || '').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(APP_LABELS, k)) {
    return EN ? APP_LABELS[k][1] : APP_LABELS[k][0];
  }
  return app.name || String(app.id);
}

function hasQueuedOutput() {
  return mutationQueue.some((x) => x.key === 'output');
}

function hasPendingMutations() {
  return queueRunning || mutationQueue.length > 0 || Object.keys(pendingSliders).length > 0;
}

function hasPendingMasterOrSwitch() {
  return (
    state.switchingOutput ||
    !!pendingSliders.master ||
    mutationQueue.some((x) => x.key === 'output' || x.key.startsWith('master:') || x.key.startsWith('mastermute:'))
  );
}

function computeOutputsSig(outputs, defId) {
  const ids = outputs.map((o) => o.id).sort();
  return `${defId || ''}|${ids.join('|')}`;
}

function parseDGAudio(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.outputs)) {
    throw new Error('invalid_audio_snapshot');
  }
  const seen = Object.create(null);
  const outputs = [];
  for (let i = 0; i < raw.outputs.length; i++) {
    const item = raw.outputs[i];
    if (!Array.isArray(item) || item.length < 3) continue;
    const id = typeof item[0] === 'string' ? item[0] : '';
    if (!id || seen[id]) continue;
    seen[id] = true;
    const name = sanitizeLabel(item[1], 80) || sanitizeLabel(id, 80);
    outputs.push({ id, name, isDefault: !!item[2] });
  }
  outputs.sort((a, b) => {
    if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
    const n = a.name.toLowerCase().localeCompare(b.name.toLowerCase());
    if (n !== 0) return n;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  const defOut = outputs.find((o) => o.isDefault) || null;
  const hasEndpoint = !!defOut;
  const endpointId = defOut ? defOut.id : '';
  const outputName = defOut ? defOut.name : '';

  const validState =
    Array.isArray(raw.state) &&
    raw.state.length >= 2 &&
    typeof raw.state[0] === 'number' &&
    Number.isFinite(raw.state[0]) &&
    typeof raw.state[1] === 'boolean';

  const masterAvailable = hasEndpoint && validState;
  const masterVol = masterAvailable ? pctFromScalar(raw.state[0]) : 0;
  const masterMute = masterAvailable ? !!raw.state[1] : false;

  return {
    hasEndpoint,
    masterAvailable,
    endpointId,
    outputName,
    outputsSig: computeOutputsSig(outputs, endpointId),
    master: { vol: masterVol, mute: masterMute },
    outputsTotal: outputs.length,
    outputs: outputs.slice(0, MAX_OUTPUTS),
  };
}

function parseSessions(raw, activeOnly) {
  if (!Array.isArray(raw)) {
    throw new Error('invalid_sessions');
  }
  const byId = Object.create(null);
  const order = [];
  for (let i = 0; i < raw.length; i++) {
    const s = raw[i];
    if (!s || typeof s !== 'object') continue;
    if (typeof s.id !== 'number' || !Number.isSafeInteger(s.id) || s.id < 0) continue;
    const name = sanitizeLabel(s.name, 80);
    if (!name) continue;
    const sys = isSystemSoundsName(name);
    if (!sys && name.toLowerCase() === 'deskglaze') continue;
    const vol = pctFromScalar(s.volume);
    const mute = !!s.mute;
    const active = !!s.active;
    const idKey = String(s.id);
    if (!byId[idKey]) {
      byId[idKey] = { id: s.id, name, vol, confirmedVol: vol, mute, active, sys };
      order.push(idKey);
    } else {
      const g = byId[idKey];
      g.vol = Math.max(g.vol, vol);
      g.confirmedVol = g.vol;
      g.mute = g.mute && mute;
      g.active = g.active || active;
    }
  }

  let activeAppsCount = 0;
  const allMutedNonSysIds = [];
  const nonSys = [];
  let sysApp = null;

  for (let i = 0; i < order.length; i++) {
    const g = byId[order[i]];
    if (g.sys) {
      sysApp = g;
      continue;
    }
    if (g.active) activeAppsCount++;
    if (g.mute) allMutedNonSysIds.push(g.id);
    if (activeOnly && !g.active) continue;
    nonSys.push(g);
  }

  nonSys.sort((a, b) => {
    if (a.active !== b.active) return a.active ? -1 : 1;
    const an = localizedAppName(a).toLowerCase();
    const bn = localizedAppName(b).toLowerCase();
    if (an !== bn) return an < bn ? -1 : 1;
    return a.id - b.id;
  });

  const appsTotal = nonSys.length + (sysApp ? 1 : 0);
  const maxNonSys = sysApp ? MAX_APPS - 1 : MAX_APPS;
  const apps = nonSys.slice(0, maxNonSys);
  if (sysApp) apps.push(sysApp);

  return {
    apps,
    appsTotal,
    activeAppsCount,
    allMutedNonSysIds,
  };
}

function buildMenu(mv, muted) {
  if ((desk.settings.bar ?? '1') === '0') return [];
  const items = [];
  if (state.unsupported) {
    items.push({ text: t('需要更新 DeskGlaze (API 11)', 'Update DeskGlaze (API 11)'), icon: 'E7BA', open: ':settings' });
    return items;
  }
  if (!state.ready) {
    items.push({ text: t('刷新音频状态', 'Refresh audio'), icon: 'E72C', act: 'refresh' });
    items.push({ text: t('系统声音设置', 'Sound Settings'), icon: 'E713', open: 'ms-settings:apps-volume' });
    return items;
  }
  if (state.switchingOutput) {
    items.push({ text: t('正在切换输出设备…', 'Switching output…'), icon: 'E9E9', act: 'refresh' });
    return items;
  }

  if (!requiresManualConfirmation && state.hasEndpoint && state.masterAvailable && state.endpointId) {
    const targetMuteFlag = muted ? '0' : '1';
    items.push({
      text: muted
        ? t(`取消静音 (${mv}%)`, `Unmute (${mv}%)`)
        : t(`静音主输出 (${mv}%)`, `Mute master (${mv}%)`),
      icon: muted ? 'E995' : 'E74F',
      act: `menu_mute:${endpointGen}:${targetMuteFlag}`,
    });
    for (let i = 0; i < VOLUME_PRESETS.length; i++) {
      const p = VOLUME_PRESETS[i];
      const active = !muted && mv === p;
      items.push({
        text: `${active ? '✓ ' : ''}${t(`主音量 ${p}%`, `Master ${p}%`)}`,
        icon: volIcon(p, false),
        act: `master_preset:${endpointGen}:${p}`,
      });
    }
  }

  if (state.outputs.length > 0) {
    if (items.length > 0) items.push({ sep: true });
    const count = Math.min(state.outputs.length, MAX_MENU_OUTPUTS);
    for (let i = 0; i < count; i++) {
      const o = state.outputs[i];
      const tok = outTokenById[o.id];
      if (!tok) continue;
      items.push({
        text: (o.isDefault ? '✓ ' : '') + o.name,
        icon: outputIcon(o),
        act: `out:${tok}`,
      });
    }
  }

  if (items.length > 0) items.push({ sep: true });
  items.push({ text: t('刷新', 'Refresh'), icon: 'E72C', act: 'refresh' });
  items.push({ text: t('系统声音设置', 'Sound Settings'), icon: 'E713', open: 'ms-settings:apps-volume' });
  return items.slice(0, MAX_MENU_ITEMS);
}

function appendAppsSection(els) {
  els.push({
    tag: 'title',
    text: desk.settings.sessions === 'active'
      ? t('正在播放的应用', 'Playing Applications')
      : t('正在运行的应用', 'Applications'),
    right: state.loading ? t('刷新中…', 'Refreshing…') : t('刷新', 'Refresh'),
    act: 'refresh',
  });

  if (!state.ready || state.switchingOutput) {
    els.push({
      tag: 'text',
      text: t('请稍候…', 'Please wait…'),
      dim: true,
    });
    return;
  }

  if (requiresManualConfirmation) {
    els.push({
      tag: 'text',
      text: t('请点击刷新确认当前设备后再调节应用音量', 'Tap Refresh to confirm current device before adjusting apps'),
      dim: true,
    });
    return;
  }

  if (!state.hasEndpoint || !state.endpointId) {
    els.push({
      tag: 'text',
      text: t('连接音频设备后可调节应用音量', 'Connect an audio device to adjust apps'),
      dim: true,
    });
    return;
  }

  const totalMutedApps = Math.max(0, Number(state.mutedAppsCount) || 0);

  if (state.apps.length === 0) {
    els.push({
      tag: 'text',
      text: desk.settings.sessions === 'active'
        ? t('当前没有正在播放的应用', 'No playing applications')
        : t('当前没有活动音频会话', 'No active audio sessions'),
      dim: true,
    });
    if (totalMutedApps > 0) {
      els.push({
        tag: 'button',
        text: t(`取消全部应用静音 (${totalMutedApps})`, `Unmute all apps (${totalMutedApps})`),
        icon: 'E995',
        act: `unmute_all:${endpointGen}`,
      });
    }
    return;
  }

  const modeVol = t('调节音量', 'Volume');
  const modeMute = t('快速静音', 'Quick Mute');
  els.push({
    tag: 'select',
    options: [modeVol, modeMute],
    value: state.appMode === 'mute' ? modeMute : modeVol,
    act: 'app_mode',
  });

  const shownApps = state.apps.slice(0, MAX_APPS);
  shownApps.forEach((a) => {
    const tok = appTokenById[String(a.id)];
    if (!tok) return;
    const av = clampPct(a.vol);
    const baseName = localizedAppName(a);
    const label = a.active && !a.sys ? `${baseName} · ${t('播放中', 'Playing')}` : baseName;
    if (state.appMode === 'mute') {
      const restoreVol = clampPct(a.confirmedVol);
      els.push({
        tag: 'switch',
        text: label,
        sub: a.mute
          ? t(`已静音 · 恢复至 ${restoreVol}%`, `Muted · restores ${restoreVol}%`)
          : `${av}%`,
        icon: a.sys ? (a.mute ? 'E74F' : 'E770') : volIcon(av, a.mute),
        check: !a.mute,
        act: `appmute:${tok}`,
      });
    } else {
      els.push({
        tag: 'slider',
        text: label,
        min: 0,
        max: 100,
        step: 1,
        value: a.mute ? 0 : av,
        right: a.mute ? t('静音', 'Muted') : `${av}%`,
        icon: a.sys ? (a.mute ? 'E74F' : 'E770') : volIcon(av, a.mute),
        act: `app:${tok}`,
      });
    }
  });

  if (totalMutedApps > 0) {
    els.push({
      tag: 'button',
      text: t(`取消全部应用静音 (${totalMutedApps})`, `Unmute all apps (${totalMutedApps})`),
      icon: 'E995',
      act: `unmute_all:${endpointGen}`,
    });
  }

  const hiddenApps = Math.max(0, (state.appsTotal || state.apps.length) - shownApps.length);
  if (hiddenApps > 0) {
    els.push({
      tag: 'text',
      text: t(`另有 ${hiddenApps} 个应用会话未显示`, `${hiddenApps} more app sessions not shown`),
      dim: true,
    });
  }
}

function appendOutputsSection(els) {
  if (state.outputs.length === 0) return;
  els.push({
    tag: 'title',
    text: t('输出设备', 'Output devices'),
  });
  const shownOutputs = state.outputs.slice(0, MAX_OUTPUTS);
  shownOutputs.forEach((o) => {
    const tok = outTokenById[o.id];
    if (!tok) return;
    const parts = splitDeviceName(o.name);
    const row = {
      tag: 'row',
      text: parts.main,
      right: o.isDefault ? t('当前', 'Active') : t('切换', 'Use'),
      icon: outputIcon(o),
      bold: !!o.isDefault,
      check: !!o.isDefault,
      act: `out:${tok}`,
    };
    if (parts.sub) row.sub = parts.sub;
    els.push(row);
  });
  const hiddenOutputs = Math.max(0, (state.outputsTotal || state.outputs.length) - shownOutputs.length);
  if (hiddenOutputs > 0) {
    els.push({
      tag: 'text',
      text: t(`另有 ${hiddenOutputs} 个输出设备未显示`, `${hiddenOutputs} more output devices not shown`),
      dim: true,
    });
  }
}

function drawChrome() {
  const muted = !!state.master.mute;
  const mv = clampPct(state.master.vol);
  const usable =
    !state.unsupported &&
    state.ready &&
    !requiresManualConfirmation &&
    state.hasEndpoint &&
    !!state.endpointId &&
    state.masterAvailable &&
    !state.switchingOutput;

  let tileSub;
  if (state.unsupported) {
    tileSub = t('需更新主程序', 'Update DeskGlaze');
  } else if (!state.ready) {
    tileSub = state.initFailed ? t('读取失败', 'Read failed') : t('读取中…', 'Loading…');
  } else if (state.switchingOutput) {
    tileSub = t('切换设备中…', 'Switching…');
  } else if (requiresManualConfirmation) {
    tileSub = t('需刷新确认', 'Tap Refresh');
  } else if (!state.hasEndpoint) {
    tileSub = t('无音频设备', 'No audio device');
  } else if (!state.masterAvailable || !state.endpointId) {
    tileSub = t('音量不可用', 'Unavailable');
  } else if (muted) {
    tileSub = t('已静音', 'Muted');
  } else if (state.shown && state.activeAppsCount > 0) {
    tileSub = t(`${mv}% · ${state.activeAppsCount} 个播放中`, `${mv}% · ${state.activeAppsCount} active`);
  } else {
    const devShort = shortDeviceLabel(state.activeOutputName);
    tileSub = devShort ? `${mv}% · ${devShort}` : `${mv}%`;
  }

  desk.control({
    text: tileSub,
    icon: (!state.hasEndpoint && state.ready) || muted ? 'E74F' : 'E9E9',
    check: usable && !muted,
    act: `toggle_mute:${endpointGen}`,
  });

  const barMode = desk.settings.bar ?? '1';
  if (barMode === '0') {
    desk.bar(null);
  } else {
    let barText = '';
    if (barMode === '2' && usable) {
      barText = muted ? t('静音', 'Mute') : `${mv}%`;
    }
    // 顶栏不硬编码固定颜色，始终遵循主题与透明顶栏墨色设置（look_bar_ink）
    desk.bar({
      icon: barIcon(mv, muted),
      text: barText,
    });
  }

  desk.menu(buildMenu(mv, muted));
}

function drawPanel() {
  const muted = !!state.master.mute;
  const mv = clampPct(state.master.vol);
  const els = [];

  els.push({
    tag: 'title',
    text: t('应用音量', 'Volume Mixer'),
    icon: 'E9E9',
    right: t('← 控制中心', '← Control'),
    open: ':control',
  });

  if (state.unsupported) {
    els.push({
      tag: 'row',
      text: t('当前 DeskGlaze 版本不支持 API 11 原生音频接口，请更新至最新版', 'DeskGlaze API 11 native audio is required; please update DeskGlaze'),
      icon: 'E7BA',
      bold: true,
    });
    desk.panel(els);
    return;
  }

  if (state.error) {
    els.push({
      tag: 'row',
      text: state.error,
      icon: 'E7BA',
      bold: true,
    });
  }

  // 主音量卡片
  if (!state.ready) {
    els.push({
      tag: 'text',
      text: state.initFailed
        ? t('读取音频状态失败，请点击下方刷新重试', 'Failed to read audio state; tap Refresh to retry')
        : t('正在读取音频设备…', 'Loading audio devices…'),
      dim: true,
    });
  } else if (state.switchingOutput) {
    els.push({
      tag: 'text',
      text: t('正在切换输出设备并同步音量…', 'Switching output device and syncing…'),
      dim: true,
    });
  } else if (requiresManualConfirmation) {
    els.push({
      tag: 'text',
      text: t('请点击刷新确认当前音频设备状态', 'Tap Refresh to confirm current audio device state'),
      dim: true,
    });
  } else if (!state.hasEndpoint) {
    els.push({
      tag: 'text',
      text: t('未检测到可用音频输出设备', 'No active audio output device found'),
      dim: true,
    });
  } else if (!state.masterAvailable || !state.endpointId) {
    els.push({
      tag: 'text',
      text: t('无法读取当前设备主音量，请点击刷新重试', 'Unable to read master volume; tap Refresh'),
      dim: true,
    });
  } else {
    els.push({
      tag: 'slider',
      text: t('主音量', 'Master'),
      min: 0,
      max: 100,
      step: 1,
      value: muted ? 0 : mv,
      right: muted ? t('已静音', 'Muted') : `${mv}%`,
      icon: volIcon(mv, muted),
      act: `master:${endpointGen}`,
    });
    els.push({
      tag: 'switch',
      text: t('静音主输出', 'Mute master'),
      icon: 'E74F',
      check: muted,
      act: `master_mute:${endpointGen}`,
    });
  }

  if (desk.settings.outputs_pos === 'top') {
    appendOutputsSection(els);
    appendAppsSection(els);
  } else {
    appendAppsSection(els);
    appendOutputsSection(els);
  }

  // 底部按钮
  els.push({ tag: 'gap' });
  els.push({
    tag: 'columns',
    items: [
      [{ tag: 'button', text: t('系统声音设置', 'Sound Settings'), icon: 'E713', open: 'ms-settings:apps-volume' }],
      [{ tag: 'button', text: t('返回控制中心', 'Control Center'), icon: 'E76B', open: ':control' }],
    ],
  });

  desk.panel(els);
}

function draw(forcePanel = false) {
  drawChrome();
  if (state.shown || forcePanel) {
    drawPanel();
  }
}

function applyMasterSnapshot(parsed, isEndpointChanged) {
  if (isEndpointChanged) {
    endpointGen += 1;
    resetAppTokens();
    state.apps = [];
    state.appsTotal = 0;
    state.activeAppsCount = 0;
    state.mutedAppsCount = 0;
    state.allMutedNonSysIds = [];
  }
  state.hasEndpoint = parsed.hasEndpoint;
  state.masterAvailable = parsed.masterAvailable;
  state.endpointId = parsed.endpointId;
  state.activeOutputName = parsed.outputName;
  state.outputs = parsed.outputs;
  state.outputsTotal = parsed.outputsTotal;
  state.outputsSig = parsed.outputsSig;
  syncOutputTokens(state.outputs);
  state.master = {
    vol: parsed.master.vol,
    confirmedVol: parsed.master.vol,
    mute: parsed.master.mute,
  };
}

async function refreshMasterOnly() {
  if (
    state.unsupported ||
    !state.ready ||
    state.switchingOutput ||
    requiresManualConfirmation ||
    fullRefreshInFlight ||
    masterRefreshInFlight ||
    hasPendingMutations()
  ) {
    return;
  }

  const seq = ++refreshSeq;
  const gen = mutationGen;
  const sVer = settingsVer;
  let needFull = false;
  masterRefreshInFlight = true;
  try {
    const raw = await desk.audio.get();
    if (seq !== refreshSeq) return;
    if (sVer !== settingsVer) {
      mustReconcileSettings = true;
      return;
    }
    if (
      gen !== mutationGen ||
      state.switchingOutput ||
      requiresManualConfirmation ||
      hasPendingMutations() ||
      Date.now() - lastMasterSlideAt < VOLUME_ECHO_MS
    ) {
      return;
    }

    const parsed = parseDGAudio(raw);
    const epChanged = parsed.endpointId !== state.endpointId || parsed.hasEndpoint !== state.hasEndpoint;
    applyMasterSnapshot(parsed, epChanged);
    if (epChanged && state.shown) {
      needFull = true;
    }
  } catch (e) {
    console.error('audio.get failed:', e && e.message ? e.message : String(e));
  } finally {
    if (seq === refreshSeq) {
      masterRefreshInFlight = false;
      draw();
      if (!hasPendingMutations() && (mustReconcileSwitch || mustReconcileSettings || mustReconcileError || pendingDrainRefresh)) {
        schedulePostDrainReconcile();
      } else if (needFull && !hasPendingMutations() && !requiresManualConfirmation) {
        refresh(true);
      }
    }
  }
}

async function refresh(silent = false, opts = {}) {
  if (state.unsupported) return;
  if (!opts.force && hasPendingMutations()) {
    pendingDrainRefresh = true;
    if (opts.manualConfirm) {
      pendingManualConfirm = true;
      pendingManualConfirmGen = opts.confirmGen !== undefined ? opts.confirmGen : manualConfirmGen;
    }
    return;
  }
  if (fullRefreshInFlight && !opts.force) {
    if (!silent) {
      pendingManualRefresh = true;
      if (opts.manualConfirm) {
        pendingManualConfirm = true;
        pendingManualConfirmGen = opts.confirmGen !== undefined ? opts.confirmGen : manualConfirmGen;
      }
      state.loading = true;
      draw();
    }
    return;
  }

  const seq = ++refreshSeq;
  const gen = mutationGen;
  const sVer = settingsVer;
  const sGen = switchGen;
  const wasReady = state.ready;
  let becameReady = false;
  fullRefreshInFlight = true;
  masterRefreshInFlight = false;
  if (!silent) {
    state.loading = true;
    if (!opts.reconciledError && !requiresManualConfirmation) state.error = '';
    draw();
  }
  try {
    const rawAudio = await desk.audio.get();
    if (seq !== refreshSeq) return;
    if (sVer !== settingsVer) {
      mustReconcileSettings = true;
      if (opts.reconcilePlain) pendingDrainRefresh = true;
      return;
    }
    if (gen !== mutationGen) {
      if (opts.reconcileSwitch) mustReconcileSwitch = true;
      if (opts.reconcileSettings) mustReconcileSettings = true;
      if (opts.reconcilePlain) pendingDrainRefresh = true;
      if (opts.reconciledError) {
        mustReconcileError = true;
        mustReconcileErrorMsg = opts.reconciledError;
      }
      return;
    }
    if (!opts.force && hasPendingMutations()) {
      pendingDrainRefresh = true;
      return;
    }

    const parsed = parseDGAudio(rawAudio);

    // 切换输出设备门控校验：确认系统默认端点已真正切换至目标端点
    if (state.switchingOutput) {
      if (hasQueuedOutput() || sGen !== switchGen) {
        mustReconcileSwitch = true;
        return;
      }
      if (expectedEndpointId && (!parsed.hasEndpoint || parsed.endpointId !== expectedEndpointId)) {
        if (switchRetryCount < SWITCH_BACKOFF_MS.length) {
          switchRetryCount += 1;
          mustReconcileSwitch = true;
          return;
        }
        state.ready = true;
        state.initFailed = false;
        if (!wasReady) becameReady = true;
        state.hasEndpoint = parsed.hasEndpoint;
        state.outputs = parsed.outputs;
        state.outputsTotal = parsed.outputsTotal;
        state.outputsSig = parsed.outputsSig;
        syncOutputTokens(state.outputs);
        enterManualConfirmGate(
          t('输出设备切换未生效，请点击刷新确认当前设备', 'Output switch did not take effect; tap Refresh to confirm')
        );
        if (opts.reconcileSettings) mustReconcileSettings = false;
        if (opts.reconcilePlain) pendingDrainRefresh = false;
        if (opts.reconciledError) {
          mustReconcileError = false;
          mustReconcileErrorMsg = '';
        }
        return;
      }
      state.switchingOutput = false;
      expectedEndpointId = '';
      switchRetryCount = 0;
      mustReconcileSwitch = false;
      requiresManualConfirmation = false;
      manualConfirmReason = '';
      if (postSwitchTimer) {
        clearTimeout(postSwitchTimer);
        postSwitchTimer = 0;
      }
    } else if (requiresManualConfirmation && !(opts.manualConfirm && opts.confirmGen === manualConfirmGen)) {
      state.ready = true;
      state.initFailed = false;
      state.hasEndpoint = parsed.hasEndpoint;
      state.outputs = parsed.outputs;
      state.outputsTotal = parsed.outputsTotal;
      state.outputsSig = parsed.outputsSig;
      syncOutputTokens(state.outputs);
      if (opts.reconcileSettings) mustReconcileSettings = false;
      if (opts.reconcilePlain) pendingDrainRefresh = false;
      if (opts.reconciledError) {
        mustReconcileError = false;
        mustReconcileErrorMsg = '';
      }
      state.error = manualConfirmReason;
      return;
    } else if (requiresManualConfirmation && opts.manualConfirm && opts.confirmGen === manualConfirmGen) {
      requiresManualConfirmation = false;
      manualConfirmReason = '';
    }

    // 仅在面板打开、显式刷新或有端点需要读取会话时查询 sessions，降低后台调用
    let parsedSessions = null;
    let sessionsError = false;
    const needSessions = parsed.hasEndpoint && (state.shown || !silent || opts.reconcileSettings || opts.reconcilePlain || opts.reconcileSwitch || !wasReady);
    if (needSessions) {
      try {
        const rawSessions = await desk.audio.sessions();
        if (seq !== refreshSeq) return;
        if (sVer !== settingsVer) {
          mustReconcileSettings = true;
          if (opts.reconcilePlain) pendingDrainRefresh = true;
          return;
        }
        if (gen !== mutationGen) {
          if (opts.reconcileSwitch) mustReconcileSwitch = true;
          if (opts.reconcileSettings) mustReconcileSettings = true;
          if (opts.reconcilePlain) pendingDrainRefresh = true;
          if (opts.reconciledError) {
            mustReconcileError = true;
            mustReconcileErrorMsg = opts.reconciledError;
          }
          return;
        }
        parsedSessions = parseSessions(rawSessions, desk.settings.sessions === 'active');
      } catch (se) {
        sessionsError = true;
        console.error('audio.sessions failed:', se && se.message ? se.message : String(se));
      }
    }

    const epChanged = parsed.endpointId !== state.endpointId || parsed.hasEndpoint !== state.hasEndpoint;
    applyMasterSnapshot(parsed, epChanged);

    if (!parsed.hasEndpoint) {
      state.apps = [];
      state.appsTotal = 0;
      state.activeAppsCount = 0;
      state.mutedAppsCount = 0;
      state.allMutedNonSysIds = [];
      resetAppTokens();
    } else if (parsedSessions) {
      state.apps = parsedSessions.apps;
      state.appsTotal = parsedSessions.appsTotal;
      state.activeAppsCount = parsedSessions.activeAppsCount;
      state.allMutedNonSysIds = parsedSessions.allMutedNonSysIds;
      state.mutedAppsCount = parsedSessions.allMutedNonSysIds.length;
      syncAppTokens(state.apps);
    }

    state.ready = true;
    if (!wasReady) becameReady = true;
    state.initFailed = false;

    if (opts.reconcileSwitch) mustReconcileSwitch = false;
    if (opts.reconcileSettings) mustReconcileSettings = false;
    if (opts.reconcilePlain) pendingDrainRefresh = false;
    if (opts.reconciledError) {
      mustReconcileError = false;
      mustReconcileErrorMsg = '';
      state.error = opts.reconciledError;
    } else if (sessionsError && (!silent || state.shown)) {
      state.error = t('读取应用会话失败，请点击刷新重试', 'Failed to read app sessions; tap Refresh');
    } else if (!mustReconcileError) {
      state.error = '';
    }
  } catch (e) {
    const msg = e && e.message ? e.message : String(e || 'audio_failed');
    console.error('audio status failed:', msg);
    if (seq === refreshSeq) {
      if (gen !== mutationGen || sVer !== settingsVer) {
        if (opts.reconcileSwitch) mustReconcileSwitch = true;
        if (opts.reconcileSettings || sVer !== settingsVer) mustReconcileSettings = true;
        if (opts.reconcilePlain) pendingDrainRefresh = true;
        if (opts.reconciledError) {
          mustReconcileError = true;
          mustReconcileErrorMsg = opts.reconciledError;
        }
        return;
      }
      if (!state.ready) state.initFailed = true;
      if (state.switchingOutput && !hasQueuedOutput()) {
        enterManualConfirmGate(
          t('输出设备已切换但同步新状态失败，请点击刷新确认', 'Output switched but state sync failed; tap Refresh to confirm')
        );
        if (opts.reconciledError) {
          mustReconcileError = false;
          mustReconcileErrorMsg = '';
        }
        if (opts.reconcileSettings) mustReconcileSettings = false;
        if (opts.reconcilePlain) pendingDrainRefresh = false;
      } else if (opts.reconciledError) {
        mustReconcileError = false;
        mustReconcileErrorMsg = '';
        state.error = t('操作失败且无法同步状态，请点击刷新', 'Update failed and state sync failed; tap Refresh');
      } else if (opts.reconcileSwitch) {
        mustReconcileSwitch = false;
        state.error = t('输出设备已切换但同步新状态失败，请点击刷新', 'Output switched but state sync failed; tap Refresh');
      } else if (opts.reconcileSettings) {
        mustReconcileSettings = false;
        state.error = t('设置已变更但同步状态失败，请点击刷新', 'Settings updated but state sync failed; tap Refresh');
      } else if (opts.reconcilePlain) {
        pendingDrainRefresh = false;
        state.error = t('同步最新音频状态失败，请点击刷新重试', 'Failed to sync latest audio state; tap Refresh');
      } else if (!silent || !state.ready) {
        state.error = t('读取音频状态失败，请点击刷新重试', 'Failed to read audio state; tap Refresh');
      }
    }
  } finally {
    if (seq === refreshSeq) {
      fullRefreshInFlight = false;
      state.loading = false;
      draw(becameReady);
      if (!hasPendingMutations() && (mustReconcileSwitch || mustReconcileSettings || mustReconcileError || pendingDrainRefresh)) {
        schedulePostDrainReconcile();
      } else if (pendingManualRefresh && !hasPendingMutations()) {
        const wantConfirm = pendingManualConfirm;
        const wantConfirmGen = pendingManualConfirmGen;
        pendingManualRefresh = false;
        pendingManualConfirm = false;
        refresh(false, { manualConfirm: wantConfirm, confirmGen: wantConfirmGen });
      }
    }
  }
}

function schedulePostDrainReconcile() {
  if (hasPendingMutations()) return;
  if (!mustReconcileError && !mustReconcileSwitch && !mustReconcileSettings && !pendingDrainRefresh) return;

  if (postSwitchTimer) {
    clearTimeout(postSwitchTimer);
    postSwitchTimer = 0;
  }

  const runSync = () => {
    postSwitchTimer = 0;
    if (hasPendingMutations()) return;
    const errMsg = mustReconcileError ? mustReconcileErrorMsg : '';
    const isSwitch = mustReconcileSwitch;
    const isSettings = mustReconcileSettings;
    const isPlain = pendingDrainRefresh;
    const isManualConfirm = pendingManualConfirm;
    const confirmGen = pendingManualConfirmGen;
    if (!errMsg && !isSwitch && !isSettings && !isPlain) return;
    pendingManualConfirm = false;
    refresh(true, {
      force: true,
      manualConfirm: isManualConfirm,
      confirmGen,
      reconciledError: errMsg || '',
      reconcileSwitch: isSwitch,
      reconcileSettings: isSettings,
      reconcilePlain: isPlain,
    });
  };

  if (mustReconcileSwitch) {
    const idx = Math.min(switchRetryCount, SWITCH_BACKOFF_MS.length - 1);
    postSwitchTimer = setTimeout(runSync, SWITCH_BACKOFF_MS[idx]);
  } else {
    runSync();
  }
}

function handleMutationFailure(syncedZh, syncedEn) {
  mustReconcileError = true;
  mustReconcileErrorMsg = t(syncedZh, syncedEn);
  state.error = t('操作失败，正在同步当前状态…', 'Update failed; syncing state…');
  draw();
}

async function drainMutationQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (mutationQueue.length > 0) {
      const item = mutationQueue.shift();
      // 非切换设备命令在真正执行前复核端点代次与门控，防止跨端点误写
      if (item.key !== 'output') {
        if (state.switchingOutput || requiresManualConfirmation || item.epGen !== endpointGen) {
          continue;
        }
      }
      try {
        const res = await item.run();
        if (item.onSuccess) item.onSuccess(res);
        if (state.error && !mustReconcileError && !requiresManualConfirmation) {
          state.error = '';
          draw();
        }
      } catch (e) {
        const msg = e && e.message ? e.message : String(e || 'mutation_failed');
        console.error('audio mutation failed:', msg);
        if (item.onError) item.onError(msg);
      }
    }
  } finally {
    queueRunning = false;
    schedulePostDrainReconcile();
  }
}

function dropQueuedByKey(key) {
  for (let i = mutationQueue.length - 1; i >= 0; i--) {
    if (mutationQueue[i].key === key) {
      mutationQueue.splice(i, 1);
    }
  }
}

function enqueueMutation(key, epGen, run, opts = {}) {
  dropQueuedByKey(key);
  mutationQueue.push({
    key,
    epGen,
    run,
    onSuccess: opts.onSuccess,
    onError: opts.onError,
  });
  drainMutationQueue();
}

function emitSliderNow(sliderKey, enqueueFn) {
  const now = Date.now();
  sliderLastEmit[sliderKey] = now;
  lastSlideAt = now;
  if (sliderKey === 'master') lastMasterSlideAt = now;
  enqueueFn();
}

function scheduleSlider(sliderKey, enqueueFn, isMuteOnly = false) {
  const now = Date.now();
  const last = sliderLastEmit[sliderKey] || 0;
  const elapsed = now - last;

  if (pendingSliders[sliderKey]) {
    clearTimeout(pendingSliders[sliderKey].timer);
    delete pendingSliders[sliderKey];
  }

  // 30ms 极低节流：首帧 0ms 直发，每个 ~100ms 拖动采样几乎零延迟跟手
  if (elapsed >= SLIDER_THROTTLE_MS && !queueRunning) {
    emitSliderNow(sliderKey, enqueueFn);
    return;
  }

  const waitMs = elapsed >= SLIDER_THROTTLE_MS
    ? 25
    : Math.max(15, SLIDER_THROTTLE_MS - elapsed);
  const timer = setTimeout(() => {
    delete pendingSliders[sliderKey];
    emitSliderNow(sliderKey, enqueueFn);
  }, waitMs);
  pendingSliders[sliderKey] = { timer, enqueueFn, isMuteOnly };
}

function cancelPendingSlider(sliderKey) {
  const entry = pendingSliders[sliderKey];
  if (!entry) return;
  clearTimeout(entry.timer);
  delete pendingSliders[sliderKey];
}

function flushPendingSlider(sliderKey) {
  const entry = pendingSliders[sliderKey];
  if (!entry) return;
  clearTimeout(entry.timer);
  delete pendingSliders[sliderKey];
  emitSliderNow(sliderKey, entry.enqueueFn);
}

function verifyReturnedMasterEndpoint(rawAudio, expectedEp) {
  try {
    const parsed = parseDGAudio(rawAudio);
    if (parsed.endpointId !== expectedEp) {
      pendingDrainRefresh = true;
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function applyMasterMute(targetMute) {
  if (requiresManualConfirmation || !state.masterAvailable || !state.endpointId) return;
  ++mutationGen;
  const now = Date.now();
  lastSlideAt = now;
  lastMasterSlideAt = now;
  const ep = state.endpointId;
  const myEpGen = endpointGen;
  state.master.mute = targetMute;
  if (!targetMute && !pendingSliders.master) {
    state.master.vol = state.master.confirmedVol;
  }
  state.error = '';
  draw();
  if (pendingSliders.master && pendingSliders.master.isMuteOnly) {
    cancelPendingSlider('master');
  } else {
    flushPendingSlider('master');
  }
  enqueueMutation(`mastermute:${ep}`, myEpGen, () => desk.audio.set({ mute: targetMute }), {
    onSuccess: (rawAudio) => {
      if (myEpGen !== endpointGen || state.endpointId !== ep) return;
      const parsed = verifyReturnedMasterEndpoint(rawAudio, ep);
      if (parsed && parsed.masterAvailable && !pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
        state.master.confirmedVol = parsed.master.vol;
        state.master.vol = parsed.master.vol;
        state.master.mute = parsed.master.mute;
        draw();
      }
    },
    onError: () => handleMutationFailure('切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced'),
  });
}

function scheduleEventSync(isOutputsEvent) {
  if (state.unsupported || requiresManualConfirmation) return;
  if (isOutputsEvent) pendingEventFull = true;
  if (eventSyncTimer) clearTimeout(eventSyncTimer);
  eventSyncTimer = setTimeout(() => {
    eventSyncTimer = 0;
    const isFull = pendingEventFull;
    pendingEventFull = false;
    if (requiresManualConfirmation) return;
    if (state.switchingOutput) {
      if (isFull && !hasPendingMutations()) {
        if (postSwitchTimer) {
          clearTimeout(postSwitchTimer);
          postSwitchTimer = 0;
        }
        refresh(true, { force: true, reconcileSwitch: true });
      }
      return;
    }
    if (hasPendingMutations()) {
      if (isFull) pendingDrainRefresh = true;
      return;
    }
    if (isFull) {
      refresh(true);
    } else if (Date.now() - lastMasterSlideAt < VOLUME_ECHO_MS) {
      scheduleVolumeEchoCheck();
    } else {
      refreshMasterOnly();
    }
  }, EVENT_DEBOUNCE_MS);
}

function scheduleVolumeEchoCheck() {
  if (volumeEchoTimer) clearTimeout(volumeEchoTimer);
  volumeEchoTimer = setTimeout(() => {
    volumeEchoTimer = 0;
    if (requiresManualConfirmation || state.switchingOutput || hasPendingMasterOrSwitch()) return;
    if (Date.now() - lastMasterSlideAt < VOLUME_ECHO_MS) {
      scheduleVolumeEchoCheck();
      return;
    }
    refreshMasterOnly();
  }, VOLUME_ECHO_MS + 40);
}

function addMutedId(id) {
  if (!state.allMutedNonSysIds.includes(id)) {
    state.allMutedNonSysIds.push(id);
    state.mutedAppsCount = state.allMutedNonSysIds.length;
  }
}

function removeMutedId(id) {
  const idx = state.allMutedNonSysIds.indexOf(id);
  if (idx >= 0) {
    state.allMutedNonSysIds.splice(idx, 1);
    state.mutedAppsCount = state.allMutedNonSysIds.length;
  }
}

function register(ev, fn) {
  const off = desk.on(ev, fn);
  if (typeof off === 'function') cleanups.push(off);
}

register('act', ({ act, text }) => {
  if (state.unsupported) return;

  if (act === 'refresh') {
    if (hasPendingMutations()) {
      pendingDrainRefresh = true;
      pendingManualConfirm = true;
      pendingManualConfirmGen = manualConfirmGen;
      state.loading = true;
      draw();
    } else {
      refresh(false, { manualConfirm: true, confirmGen: manualConfirmGen });
    }
    return;
  }

  if (act === 'app_mode') {
    const modeMute = t('快速静音', 'Quick Mute');
    state.appMode = text === modeMute ? 'mute' : 'volume';
    draw();
    return;
  }

  if (!state.ready) {
    if (!fullRefreshInFlight) refresh(false, { manualConfirm: true, confirmGen: manualConfirmGen });
    return;
  }

  if (act && act.startsWith('out:')) {
    const tok = act.slice(4);
    const targetId = outIdByToken[tok];
    const outDev = targetId ? state.outputs.find((o) => o.id === targetId) : null;
    if (!outDev) return;
    if (
      outDev.isDefault &&
      !state.switchingOutput &&
      !requiresManualConfirmation &&
      state.endpointId === targetId
    ) {
      return;
    }
    ++mutationGen;
    ++switchGen;
    ++endpointGen;
    ++manualConfirmGen;
    const mySwitchGen = switchGen;
    expectedEndpointId = targetId;
    switchRetryCount = 0;
    requiresManualConfirmation = false;
    manualConfirmReason = '';
    pendingManualConfirm = false;
    pendingManualRefresh = false;
    cancelAllPendingSliders();
    dropAllNonOutputMutations();
    lastSlideAt = 0;
    lastMasterSlideAt = 0;
    delete sliderLastEmit.master;

    state.switchingOutput = true;
    state.endpointId = '';
    state.masterAvailable = false;
    state.apps = [];
    state.appsTotal = 0;
    state.activeAppsCount = 0;
    state.mutedAppsCount = 0;
    state.allMutedNonSysIds = [];
    resetAppTokens();
    state.loading = true;
    state.error = '';
    draw();

    enqueueMutation('output', endpointGen, async () => {
      const ok = await desk.audio.output(targetId);
      if (ok === false) throw new Error('output_rejected');
      return true;
    }, {
      onSuccess: () => {
        if (mySwitchGen !== switchGen) return;
        state.outputs.forEach((o) => {
          o.isDefault = o.id === targetId;
        });
        const activeOut = state.outputs.find((o) => o.id === targetId);
        if (activeOut) state.activeOutputName = activeOut.name || '';
        mustReconcileSwitch = true;
        draw();
      },
      onError: () => {
        if (mySwitchGen !== switchGen) return;
        enterManualConfirmGate(
          t('切换输出设备失败，请点击刷新确认当前设备', 'Failed to switch output; tap Refresh to confirm')
        );
        draw();
      },
    });
    return;
  }

  if (state.switchingOutput || requiresManualConfirmation || !state.hasEndpoint || !state.endpointId) {
    return;
  }

  if (act && act.startsWith('toggle_mute:')) {
    if (Number(act.slice(12)) !== endpointGen) {
      draw();
      return;
    }
    const wantUnmuted = text === '1' ? true : text === '0' ? false : state.master.mute;
    applyMasterMute(!wantUnmuted);
    return;
  }

  if (act && act.startsWith('menu_mute:')) {
    const parts = act.split(':');
    if (parts.length !== 3 || Number(parts[1]) !== endpointGen) {
      draw();
      return;
    }
    if (parts[2] !== '0' && parts[2] !== '1') return;
    applyMasterMute(parts[2] === '1');
    return;
  }

  if (act && act.startsWith('master_mute:')) {
    if (Number(act.slice(12)) !== endpointGen) {
      draw();
      return;
    }
    applyMasterMute(text === '1');
    return;
  }

  if (act && act.startsWith('master_preset:')) {
    const parts = act.split(':');
    if (parts.length !== 3 || Number(parts[1]) !== endpointGen) {
      draw();
      return;
    }
    if (!state.masterAvailable) return;
    const v = Math.max(1, Math.min(100, Math.round(Number(parts[2]) || 0)));
    ++mutationGen;
    const now = Date.now();
    lastSlideAt = now;
    lastMasterSlideAt = now;
    const ep = state.endpointId;
    const myEpGen = endpointGen;
    cancelPendingSlider('master');
    dropQueuedByKey(`master:${ep}`);
    dropQueuedByKey(`mastermute:${ep}`);
    state.master.vol = v;
    state.master.mute = false;
    state.error = '';
    draw();
    enqueueMutation(`master:${ep}`, myEpGen, () => desk.audio.set({ volume: scalarFromPct(v), mute: false }), {
      onSuccess: (rawAudio) => {
        if (myEpGen !== endpointGen || state.endpointId !== ep) return;
        verifyReturnedMasterEndpoint(rawAudio, ep);
        state.master.confirmedVol = v;
        if (!pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
          state.master.vol = state.master.confirmedVol;
          draw();
        }
      },
      onError: () => handleMutationFailure('主音量调节失败，已同步当前状态', 'Failed to set master volume; state synced'),
    });
    return;
  }

  if (act && act.startsWith('master:')) {
    if (Number(act.slice(7)) !== endpointGen) {
      draw();
      return;
    }
    if (!state.masterAvailable) return;
    ++mutationGen;
    const now = Date.now();
    lastSlideAt = now;
    lastMasterSlideAt = now;
    const ep = state.endpointId;
    const myEpGen = endpointGen;
    const v = clampPct(text);
    if (v === 0) {
      state.master.vol = state.master.confirmedVol;
      state.master.mute = true;
    } else {
      state.master.vol = v;
      state.master.mute = false;
    }
    state.error = '';
    draw();
    const qKey = v === 0 ? `mastermute:${ep}` : `master:${ep}`;
    scheduleSlider('master', () => {
      if (v > 0) dropQueuedByKey(`mastermute:${ep}`);
      enqueueMutation(
        qKey,
        myEpGen,
        () => (v === 0 ? desk.audio.set({ mute: true }) : desk.audio.set({ volume: scalarFromPct(v), mute: false })),
        {
          onSuccess: (rawAudio) => {
            if (myEpGen !== endpointGen || state.endpointId !== ep) return;
            verifyReturnedMasterEndpoint(rawAudio, ep);
            if (v > 0) state.master.confirmedVol = v;
            if (!pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
              state.master.vol = state.master.confirmedVol;
              draw();
            }
          },
          onError: () => handleMutationFailure('主音量调节失败，已同步当前状态', 'Failed to set master volume; state synced'),
        }
      );
    }, v === 0);
    return;
  }

  if (act && act.startsWith('unmute_all:')) {
    if (Number(act.slice(11)) !== endpointGen) {
      draw();
      return;
    }
    const ep = state.endpointId;
    const myEpGen = endpointGen;
    const targetIds = state.allMutedNonSysIds.slice();
    for (let i = 0; i < state.apps.length; i++) {
      const a = state.apps[i];
      if (!a.sys && a.mute && !targetIds.includes(a.id)) targetIds.push(a.id);
    }
    if (targetIds.length === 0) return;

    ++mutationGen;
    lastSlideAt = Date.now();
    for (let i = 0; i < state.apps.length; i++) {
      const a = state.apps[i];
      if (a.sys) continue;
      const sk = `app:${a.id}`;
      if (pendingSliders[sk] && pendingSliders[sk].isMuteOnly) {
        cancelPendingSlider(sk);
      } else {
        flushPendingSlider(sk);
      }
      dropQueuedByKey(`appmute:${ep}:${a.id}`);
      if (a.mute) {
        a.mute = false;
        a.vol = a.confirmedVol;
      }
    }
    state.allMutedNonSysIds = [];
    state.mutedAppsCount = 0;
    state.error = '';
    draw();

    enqueueMutation(`unmuteall:${ep}`, myEpGen, async () => {
      let failed = 0;
      for (let i = 0; i < targetIds.length; i++) {
        if (myEpGen !== endpointGen || state.switchingOutput || requiresManualConfirmation) {
          return { aborted: true };
        }
        try {
          const ok = await desk.audio.setSession(targetIds[i], { mute: false });
          if (ok === false) failed++;
        } catch {
          failed++;
        }
      }
      if (failed > 0) throw new Error('partial_failure');
      return { aborted: false };
    }, {
      onSuccess: () => {
        pendingDrainRefresh = true;
      },
      onError: () => handleMutationFailure('取消全部应用静音失败，已同步当前状态', 'Failed to unmute all apps; state synced'),
    });
    return;
  }

  if (act && act.startsWith('appmute:')) {
    const ep = state.endpointId;
    const myEpGen = endpointGen;
    const tok = act.slice(8);
    const appId = appIdByToken[tok];
    const app = appId !== undefined ? state.apps.find((a) => a.id === appId) : null;
    if (!app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    // 开关开启 (text === '1') 表示声音开启，关闭 (text === '0') 表示静音
    const targetMute = text === '0';
    app.mute = targetMute;
    if (!app.sys) {
      if (targetMute) addMutedId(app.id);
      else removeMutedId(app.id);
    }
    const sk = `app:${app.id}`;
    if (pendingSliders[sk] && pendingSliders[sk].isMuteOnly) {
      cancelPendingSlider(sk);
    } else {
      flushPendingSlider(sk);
    }
    if (!targetMute && !pendingSliders[sk]) {
      app.vol = app.confirmedVol;
    }
    state.error = '';
    draw();
    enqueueMutation(`appmute:${ep}:${app.id}`, myEpGen, async () => {
      const ok = await desk.audio.setSession(app.id, { mute: targetMute });
      if (ok === false) throw new Error('set_session_failed');
      return true;
    }, {
      onSuccess: () => {
        if (myEpGen !== endpointGen || state.endpointId !== ep) return;
        const cur = state.apps.find((a) => a.id === app.id);
        if (cur && !pendingSliders[sk] && !mutationQueue.some((x) => x.key === `app:${ep}:${app.id}`)) {
          cur.vol = cur.confirmedVol;
          draw();
        }
      },
      onError: () => handleMutationFailure('切换应用静音失败，已同步当前状态', 'Failed to toggle app mute; state synced'),
    });
    return;
  }

  if (act && act.startsWith('app:')) {
    const ep = state.endpointId;
    const myEpGen = endpointGen;
    const tok = act.slice(4);
    const appId = appIdByToken[tok];
    const app = appId !== undefined ? state.apps.find((a) => a.id === appId) : null;
    if (!app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const v = clampPct(text);
    if (v === 0) {
      app.vol = app.confirmedVol;
      app.mute = true;
      if (!app.sys) addMutedId(app.id);
    } else {
      app.vol = v;
      app.mute = false;
      if (!app.sys) removeMutedId(app.id);
    }
    state.error = '';
    draw();
    const qKey = v === 0 ? `appmute:${ep}:${app.id}` : `app:${ep}:${app.id}`;
    scheduleSlider(`app:${app.id}`, () => {
      if (v > 0) dropQueuedByKey(`appmute:${ep}:${app.id}`);
      enqueueMutation(
        qKey,
        myEpGen,
        async () => {
          const opts = v === 0 ? { mute: true } : { volume: scalarFromPct(v), mute: false };
          const ok = await desk.audio.setSession(app.id, opts);
          if (ok === false) throw new Error('set_session_failed');
          return true;
        },
        {
          onSuccess: () => {
            if (myEpGen !== endpointGen || state.endpointId !== ep) return;
            const cur = state.apps.find((a) => a.id === app.id);
            if (cur) {
              if (v > 0) cur.confirmedVol = v;
              if (!pendingSliders[`app:${app.id}`] && !mutationQueue.some((x) => x.key === `app:${ep}:${app.id}`)) {
                cur.vol = cur.confirmedVol;
                draw();
              }
            }
          },
          onError: () => handleMutationFailure('应用音量调节失败，已同步当前状态', 'Failed to set app volume; state synced'),
        }
      );
    }, v === 0);
  }
});

register('set', () => {
  const nextSessions = desk.settings.sessions || 'all';
  const needReload = nextSessions !== lastSessionsSetting;
  lastSessionsSetting = nextSessions;
  draw();
  if (needReload && !state.unsupported) {
    settingsVer += 1;
    mustReconcileSettings = true;
    if (hasPendingMutations()) {
      schedulePostDrainReconcile();
    } else {
      refresh(true, { force: true, reconcileSettings: true });
    }
  }
});

register('theme', () => draw(true));

register('volume', () => scheduleEventSync(false));
register('outputs', () => scheduleEventSync(true));

register('show', () => {
  state.shown = true;
  drawPanel();
  if (state.unsupported) return;
  if (requiresManualConfirmation) {
    // 人工确认门控期间不自动刷新，等待用户明确点击「刷新」或重新选择设备
  } else if (state.switchingOutput) {
    if (!hasPendingMutations() && !fullRefreshInFlight && !postSwitchTimer) {
      schedulePostDrainReconcile();
    }
  } else if (!hasPendingMutations()) {
    refresh(false);
  } else {
    pendingDrainRefresh = true;
  }
  clearInterval(panelTimer);
  panelTimer = setInterval(() => {
    if (
      !state.switchingOutput &&
      !requiresManualConfirmation &&
      !hasPendingMutations() &&
      Date.now() - lastSlideAt > 1200
    ) {
      refresh(true);
    }
  }, PANEL_POLL_MS);
});

register('hide', () => {
  state.shown = false;
  clearInterval(panelTimer);
  panelTimer = 0;
  // 面板关闭后不保活后台定时器，由 volume/outputs 原生事件按需更新
  drawChrome();
});

register('unload', () => {
  clearInterval(panelTimer);
  clearTimeout(postSwitchTimer);
  clearTimeout(eventSyncTimer);
  clearTimeout(volumeEchoTimer);
  cancelAllPendingSliders();
  for (let i = 0; i < cleanups.length; i++) {
    try { cleanups[i](); } catch {}
  }
  cleanups.length = 0;
});

draw(true);
if (HAS_NATIVE_AUDIO) {
  refresh(true);
}
