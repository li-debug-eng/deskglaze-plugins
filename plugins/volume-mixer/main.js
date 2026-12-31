// DeskGlaze 分应用音量合成器 + 音频输出快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\vol.ps1"';
const MAX_APPS = 60;
const MAX_OUTPUTS = 24;
const MAX_MENU_OUTPUTS = 12;
const MAX_MENU_ITEMS = 30;
const VOLUME_PRESETS = [25, 50, 75, 100];
const SLIDER_THROTTLE_MS = 180;
const HELPER_COOLDOWN_MS = 5 * 60 * 1000;
const FULL_BG_SYNC_MS = 5 * 60 * 1000;
const SWITCH_BACKOFF_MS = [350, 500, 800, 1200];

const APP_LABELS = Object.assign(Object.create(null), {
  cloudmusic: ['网易云音乐', 'NetEase Cloud Music'],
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
  msedge: ['Edge', 'Edge'],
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
  hasEndpoint: false,
  masterAvailable: false,
  switchingOutput: false,
  endpointId: '',
  activeOutputKind: 'speaker',
  activeOutputName: '',
  outputsSig: '',
  activeAppsCount: 0,
  mutedAppsCount: 0,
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
let bgTimer = 0;
let postSwitchTimer = 0;
let refreshSeq = 0;
let settingsVer = 0;
let fullRefreshInFlight = false;
let briefInFlight = false;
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
let lastSlideAt = 0;
let lastFullRefreshAt = 0;
let queueRunning = false;
let pendingDrainRefresh = false;
let topologyDirty = false;
let mustReconcileSwitch = false;
let mustReconcileSettings = false;
let mustReconcileError = false;
let mustReconcileErrorMsg = '';
let lastSessionsSetting = desk.settings.sessions || 'all';
let lastSyncCallsSetting = desk.settings.sync_calls || '0';
let lastBarSetting = desk.settings.bar ?? '1';
let helperExe = '';
let helperCooldownUntil = 0;
let helperConsecFails = 0;
let helperGen = 0;
let tokenSeq = 0;
let outTokenById = Object.create(null);
let outIdByToken = Object.create(null);
let appTokenByKey = Object.create(null);
let appKeyByToken = Object.create(null);
const pendingSliders = Object.create(null);
const sliderLastEmit = Object.create(null);
const mutationQueue = [];

function t(zh, en) {
  return EN ? en : zh;
}

function isSafeHelperPath(p) {
  if (typeof p !== 'string' || p.length < 20 || p.length > 260) return false;
  if (/["{}\x00-\x1f\x7f]/.test(p)) return false;
  if (!/^[A-Za-z]:\\(?:[^\\/:*?"<>|{}\x00-\x1f\x7f]+\\)+DeskGlaze\\cache\\volume-mixer\\volctl_[0-9a-f]{16}\.exe$/.test(p)) {
    return false;
  }
  const segs = p.slice(3).split('\\');
  for (let i = 0; i < segs.length; i++) {
    if (!segs[i] || segs[i] === '.' || segs[i] === '..') return false;
  }
  return true;
}

function applyDiscoveredHelper(res) {
  if (!res || !res.__fromPs) return;
  if (isSafeHelperPath(res.helper)) {
    if (res.helper !== helperExe) {
      helperExe = res.helper;
      helperConsecFails = 0;
      helperCooldownUntil = 0;
      helperGen += 1;
    }
  } else if (helperExe) {
    // 任意被接纳的 PS 读取若未返回有效直调路径（缺失或非法），均立即停用旧 helper
    helperExe = '';
    helperConsecFails = 0;
    helperCooldownUntil = 0;
    helperGen += 1;
  }
}

function resetAppTokens() {
  appTokenByKey = Object.create(null);
  appKeyByToken = Object.create(null);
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
  const nextByKey = Object.create(null);
  const nextByTok = Object.create(null);
  for (let i = 0; i < apps.length; i++) {
    const key = apps[i].key;
    const tok = appTokenByKey[key] || String(++tokenSeq);
    nextByKey[key] = tok;
    nextByTok[tok] = key;
  }
  appTokenByKey = nextByKey;
  appKeyByToken = nextByTok;
  for (const k of Object.keys(sliderLastEmit)) {
    if (k.startsWith('app:') && !nextByKey[k.slice(4)]) {
      delete sliderLastEmit[k];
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
  endpointGen += 1;
  state.endpointId = '';
  state.masterAvailable = false;
  state.apps = [];
  state.appsTotal = 0;
  state.activeAppsCount = 0;
  state.mutedAppsCount = 0;
  resetAppTokens();
  delete sliderLastEmit.master;
  topologyDirty = true;
  state.error = reason;
}

function outputIcon(outDev) {
  if (outDev && outDev.kind === 'headset') return 'E7F6';
  if (outDev && outDev.kind === 'display') return 'E7F4';
  const n = ((outDev && outDev.name) || '').toLowerCase();
  if (
    n.includes('耳机') ||
    n.includes('headphone') ||
    n.includes('headset') ||
    n.includes('earphone') ||
    n.includes('earbud') ||
    n.includes('airpods')
  ) {
    return 'E7F6';
  }
  if (n.includes('hdmi') || n.includes('displayport') || n.includes('monitor') || n.includes('显示器')) {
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
    return outputIcon({ kind: state.activeOutputKind, name: state.activeOutputName });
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

function localizedAppName(app) {
  if (app.sys) return t('系统声音', 'System Sounds');
  let k = String(app.key || '').toLowerCase();
  if (k.startsWith('app:')) k = k.slice(4);
  if (Object.prototype.hasOwnProperty.call(APP_LABELS, k)) {
    return EN ? APP_LABELS[k][1] : APP_LABELS[k][0];
  }
  return app.name || k;
}

const B64U = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function encodeArg(s) {
  const str = String(s || '');
  const bytes = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xd800 && cp <= 0xdbff && i + 1 < str.length) {
      const lo = str.charCodeAt(i + 1);
      if (lo >= 0xdc00 && lo <= 0xdfff) {
        cp = ((cp - 0xd800) << 10) + (lo - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (cp < 0x80) {
      bytes.push(cp);
    } else if (cp < 0x800) {
      bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f)
      );
    }
  }
  let out = 'b64:';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64U[b0 >> 2];
    out += B64U[((b0 & 3) << 4) | (b1 >> 4)];
    if (has1) out += B64U[((b1 & 15) << 2) | (b2 >> 6)];
    if (has2) out += B64U[b2 & 63];
  }
  return out;
}

function endpointSuffix(epId) {
  return epId ? ` ${encodeArg(epId)}` : '';
}

function hasQueuedOutput() {
  return mutationQueue.some((x) => x.key === 'output');
}

function hasPendingMutations() {
  return queueRunning || mutationQueue.length > 0 || Object.keys(pendingSliders).length > 0;
}

function sessionsArg() {
  return desk.settings.sessions === 'active' ? 'active' : 'all';
}

function syncCallsArg() {
  return desk.settings.sync_calls === '1' ? '1' : '0';
}

function bgIntervalMs() {
  return (desk.settings.bar ?? '1') === '0' ? 60000 : 15000;
}

function buildMenu(mv, muted) {
  if ((desk.settings.bar ?? '1') === '0') return [];
  const items = [];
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
      const fullDefault = o.allRolesDefault !== undefined ? !!o.allRolesDefault : !!o.isDefault;
      const prefix = fullDefault ? '✓ ' : o.isDefault ? '• ' : '';
      items.push({
        text: prefix + o.name,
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
    const tok = appTokenByKey[a.key];
    if (!tok) return;
    const av = Math.max(0, Math.min(100, Number(a.vol) || 0));
    const baseName = localizedAppName(a);
    const label = a.active && !a.sys ? `${baseName} · ${t('播放中', 'Playing')}` : baseName;
    if (state.appMode === 'mute') {
      const restoreVol = Math.max(0, Math.min(100, Number(a.confirmedVol) || av));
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
    const fullDefault = o.allRolesDefault !== undefined ? !!o.allRolesDefault : !!o.isDefault;
    const parts = splitDeviceName(o.name);
    const row = {
      tag: 'row',
      text: parts.main,
      right: fullDefault
        ? t('当前', 'Active')
        : o.isDefault
          ? t('部分默认', 'Partial')
          : t('切换', 'Use'),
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
  const mv = Math.max(0, Math.min(100, Number(state.master.vol) || 0));
  const usable =
    state.ready &&
    !requiresManualConfirmation &&
    state.hasEndpoint &&
    !!state.endpointId &&
    state.masterAvailable &&
    !state.switchingOutput;
  const activeApps = Math.max(0, Number(state.activeAppsCount) || 0);

  let tileSub;
  if (!state.ready) {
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
  } else if (activeApps > 0) {
    tileSub = t(`${mv}% · ${activeApps} 个播放中`, `${mv}% · ${activeApps} active`);
  } else {
    tileSub = `${mv}%`;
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
  const mv = Math.max(0, Math.min(100, Number(state.master.vol) || 0));
  const els = [];

  els.push({
    tag: 'title',
    text: t('应用音量', 'Volume Mixer'),
    icon: 'E9E9',
    right: t('← 控制中心', '← Control'),
    open: ':control',
  });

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

function helperErrorText(errCode, fallbackZh, fallbackEn) {
  if (errCode === 'constrained_language' || errCode === 'helper_unavailable') {
    return t('当前 PowerShell 环境受限，无法加载音频控制接口', 'PowerShell environment restricted; audio helper unavailable');
  }
  return t(fallbackZh, fallbackEn);
}

function parseVolOutput(out, kind) {
  const lines = String(out || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) {
    throw new Error('empty_output');
  }
  const res = JSON.parse(lines[lines.length - 1]);
  if (!res || typeof res !== 'object') {
    throw new Error('invalid_json');
  }
  if (res.ok === false) {
    const err = new Error(res.error || 'command_failed');
    if (res.error !== 'helper_unavailable') err.isAppError = true;
    throw err;
  }
  if (kind === 'mutation') {
    if (res.ok !== true) {
      throw new Error('invalid_mutation_response');
    }
  } else if (kind === 'unmuteall') {
    if (res.ok !== true || typeof res.changed !== 'number') {
      throw new Error('invalid_unmuteall_response');
    }
  } else if (kind === 'brief') {
    if (
      res.ok !== true ||
      typeof res.hasEndpoint !== 'boolean' ||
      typeof res.masterAvailable !== 'boolean' ||
      !res.master ||
      typeof res.master.vol !== 'number' ||
      typeof res.master.mute !== 'boolean' ||
      typeof res.outputsCount !== 'number' ||
      typeof res.activeApps !== 'number'
    ) {
      throw new Error('invalid_brief');
    }
  } else if (kind === 'status') {
    if (
      res.ok !== true ||
      typeof res.hasEndpoint !== 'boolean' ||
      typeof res.masterAvailable !== 'boolean' ||
      !res.master ||
      typeof res.master.vol !== 'number' ||
      typeof res.master.mute !== 'boolean' ||
      !Array.isArray(res.outputs) ||
      !Array.isArray(res.apps)
    ) {
      throw new Error('invalid_status');
    }
  }
  return res;
}

async function runVol(args, kind = 'mutation', timeout = 15) {
  const isRead = kind === 'status' || kind === 'brief';
  const now = Date.now();
  if (helperExe && now >= helperCooldownUntil) {
    const attemptGen = helperGen;
    const attemptExe = helperExe;
    try {
      const fastOut = await desk.run(`"${attemptExe}" ${args}`, { timeout: Math.min(timeout, 10) });
      const res = parseVolOutput(fastOut, kind);
      if (attemptGen === helperGen && attemptExe === helperExe) {
        helperConsecFails = 0;
        helperCooldownUntil = 0;
      }
      return res;
    } catch (e) {
      if (e && e.isAppError) throw e;
      if (attemptGen === helperGen && attemptExe === helperExe) {
        helperConsecFails += 1;
        if (!isRead || helperConsecFails >= 2) {
          helperCooldownUntil = Date.now() + HELPER_COOLDOWN_MS;
          helperGen += 1;
        }
      }
      // 写命令遇到模糊或协议错误绝不自动重放，交由调用方触发状态回读确认
      if (!isRead) throw e;
    }
  }

  const out = await desk.run(`${PS} ${args}`, { timeout });
  const res = parseVolOutput(out, kind);
  Object.defineProperty(res, '__fromPs', { value: true });
  return res;
}

async function refreshBrief() {
  if (
    state.shown ||
    !state.ready ||
    state.switchingOutput ||
    requiresManualConfirmation ||
    fullRefreshInFlight ||
    briefInFlight ||
    hasPendingMutations() ||
    topologyDirty ||
    mustReconcileSwitch ||
    mustReconcileSettings ||
    mustReconcileError ||
    pendingDrainRefresh ||
    Date.now() - lastSlideAt <= 2500
  ) {
    return;
  }

  const seq = ++refreshSeq;
  const gen = mutationGen;
  const sVer = settingsVer;
  let needFullRefresh = false;
  briefInFlight = true;
  try {
    const res = await runVol('brief', 'brief', 12);
    if (seq !== refreshSeq) return;
    if (sVer !== settingsVer) {
      mustReconcileSettings = true;
      return;
    }
    if (
      gen !== mutationGen ||
      state.shown ||
      requiresManualConfirmation ||
      hasPendingMutations() ||
      Date.now() - lastSlideAt < 1500
    ) {
      return;
    }

    applyDiscoveredHelper(res);

    const prevHasEp = state.hasEndpoint;
    const prevEp = state.endpointId;
    const prevOutTotal = state.outputsTotal;
    const prevSig = state.outputsSig;
    const nextEp = res.hasEndpoint && typeof res.endpointId === 'string' ? res.endpointId : '';
    const nextSig = typeof res.outputsSig === 'string' ? res.outputsSig : '';

    state.hasEndpoint = !!res.hasEndpoint;
    state.masterAvailable = !!res.masterAvailable;
    state.endpointId = nextEp;
    state.activeOutputKind = typeof res.outputKind === 'string' ? res.outputKind : 'speaker';
    state.activeOutputName = typeof res.outputName === 'string' ? res.outputName : '';
    state.activeAppsCount = Math.max(0, Math.round(Number(res.activeApps) || 0));
    const mVol = Math.max(0, Math.min(100, Math.round(res.master.vol)));
    state.master = {
      vol: mVol,
      confirmedVol: mVol,
      mute: !!res.master.mute,
    };

    const epChanged = nextEp !== prevEp;
    if (epChanged) {
      endpointGen += 1;
      state.apps = [];
      state.appsTotal = 0;
      state.mutedAppsCount = 0;
      resetAppTokens();
      state.outputs.forEach((o) => {
        o.isDefault = o.id === nextEp;
        o.allRolesDefault = false;
      });
    }

    if (
      res.hasEndpoint !== prevHasEp ||
      epChanged ||
      res.outputsCount !== prevOutTotal ||
      (nextSig && nextSig !== prevSig)
    ) {
      topologyDirty = true;
      needFullRefresh = true;
    }
  } catch (e) {
    const code = e && e.message ? e.message : 'brief_failed';
    console.error('vol brief failed:', code);
  } finally {
    if (seq === refreshSeq) {
      briefInFlight = false;
      drawChrome();
      if (!hasPendingMutations() && (mustReconcileSwitch || mustReconcileSettings || mustReconcileError || pendingDrainRefresh)) {
        schedulePostDrainReconcile();
      } else if (needFullRefresh && !hasPendingMutations() && !requiresManualConfirmation) {
        refresh(true);
      }
    }
  }
}

async function refresh(silent = false, opts = {}) {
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
  briefInFlight = false;
  if (!silent) {
    state.loading = true;
    if (!opts.reconciledError && !requiresManualConfirmation) state.error = '';
    draw();
  }
  try {
    const res = await runVol(`status ${sessionsArg()} ${syncCallsArg()}`, 'status', 15);
    if (seq !== refreshSeq) return;
    if (sVer !== settingsVer) {
      mustReconcileSettings = true;
      if (opts.reconcilePlain) pendingDrainRefresh = true;
      return;
    }
    if (gen !== mutationGen) {
      // 若本次是必要回读且期间出现新写入，保留全部回读义务待写队列排空后再读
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
    if (silent && !opts.force && Date.now() - lastSlideAt < 1500) return;

    const nextHasEp = !!res.hasEndpoint;
    const nextEp = nextHasEp && typeof res.endpointId === 'string' ? res.endpointId : '';

    // 若正等待设备切换确认，校验返回端点是否为目标端点
    if (state.switchingOutput) {
      if (hasQueuedOutput() || sGen !== switchGen) {
        mustReconcileSwitch = true;
        return;
      }
      if (expectedEndpointId && (!nextHasEp || nextEp !== expectedEndpointId)) {
        if (switchRetryCount < SWITCH_BACKOFF_MS.length) {
          switchRetryCount += 1;
          mustReconcileSwitch = true;
          return;
        }
        // 重试耗尽仍未切到目标设备：进入人工确认门控，自动轮询不得自行解封写入
        applyDiscoveredHelper(res);
        state.ready = true;
        state.initFailed = false;
        if (!wasReady) becameReady = true;
        state.hasEndpoint = nextHasEp;
        state.outputs = res.outputs.slice(0, MAX_OUTPUTS);
        state.outputsTotal = Number(res.outputsTotal) || state.outputs.length;
        state.outputsSig = typeof res.outputsSig === 'string' ? res.outputsSig : '';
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
      // 目标端点已确认到达（或原明确失败后的确认）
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
      // 人工确认门控期间的自动刷新/过期手动刷新仅刷新输出设备列表，绝不解封主音量/应用写入
      applyDiscoveredHelper(res);
      state.ready = true;
      state.initFailed = false;
      state.hasEndpoint = nextHasEp;
      state.outputs = res.outputs.slice(0, MAX_OUTPUTS);
      state.outputsTotal = Number(res.outputsTotal) || state.outputs.length;
      state.outputsSig = typeof res.outputsSig === 'string' ? res.outputsSig : '';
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

    applyDiscoveredHelper(res);

    const prevEp = state.endpointId;
    const epChanged = nextEp !== prevEp;
    if (epChanged) {
      endpointGen += 1;
      resetAppTokens();
    }

    state.ready = true;
    if (!wasReady) becameReady = true;
    state.initFailed = false;
    state.hasEndpoint = nextHasEp;
    state.masterAvailable = !!res.masterAvailable;
    state.endpointId = nextEp;
    const mVol = Math.max(0, Math.min(100, Math.round(res.master.vol)));
    state.master = {
      vol: mVol,
      confirmedVol: mVol,
      mute: !!res.master.mute,
    };
    state.outputs = res.outputs.slice(0, MAX_OUTPUTS);
    state.outputsTotal = Number(res.outputsTotal) || state.outputs.length;
    state.outputsSig = typeof res.outputsSig === 'string' ? res.outputsSig : '';
    syncOutputTokens(state.outputs);

    const defOut = state.outputs.find((o) => o.isDefault);
    state.activeOutputKind = typeof res.outputKind === 'string'
      ? res.outputKind
      : (defOut && defOut.kind) || 'speaker';
    state.activeOutputName = typeof res.outputName === 'string'
      ? res.outputName
      : (defOut && defOut.name) || '';

    state.apps = res.apps.slice(0, MAX_APPS).map((a) => {
      const av = Math.max(0, Math.min(100, Math.round(Number(a.vol) || 0)));
      const hasMuted = a.hasMuted !== undefined ? !!a.hasMuted : !!a.mute;
      return { ...a, vol: av, confirmedVol: av, hasMuted };
    });
    state.appsTotal = Number(res.appsTotal) || state.apps.length;
    state.activeAppsCount = typeof res.activeApps === 'number'
      ? Math.max(0, Math.round(res.activeApps))
      : state.apps.filter((a) => a.active && !a.sys).length;
    state.mutedAppsCount = typeof res.mutedApps === 'number'
      ? Math.max(0, Math.round(res.mutedApps))
      : state.apps.filter((a) => !a.sys && a.mute).length;
    syncAppTokens(state.apps);

    topologyDirty = false;
    lastFullRefreshAt = Date.now();

    // 仅在真正接受最新设置与最新写代次的快照后才清除必要回读标志
    if (opts.reconcileSwitch) mustReconcileSwitch = false;
    if (opts.reconcileSettings) mustReconcileSettings = false;
    if (opts.reconcilePlain) pendingDrainRefresh = false;
    if (opts.reconciledError) {
      mustReconcileError = false;
      mustReconcileErrorMsg = '';
      state.error = opts.reconciledError;
    } else if (!mustReconcileError) {
      state.error = '';
    }
  } catch (e) {
    const code = e && e.message ? e.message : 'status_failed';
    console.error('vol status failed:', code);
    if (seq === refreshSeq) {
      // 若期间发生新写入或设置变更，该失败属于过期读取，保留必要回读义务不清除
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
        // 切换后回读失败：进入人工确认门控，自动轮询不得自行解封写入
        const msg = helperErrorText(
          code,
          '输出设备已切换但同步新状态失败，请点击刷新确认',
          'Output switched but state sync failed; tap Refresh to confirm'
        );
        enterManualConfirmGate(msg);
        if (opts.reconciledError) {
          mustReconcileError = false;
          mustReconcileErrorMsg = '';
        }
        if (opts.reconcileSettings) mustReconcileSettings = false;
        if (opts.reconcilePlain) pendingDrainRefresh = false;
      } else if (opts.reconciledError) {
        mustReconcileError = false;
        mustReconcileErrorMsg = '';
        state.error = helperErrorText(
          code,
          '操作失败且无法同步状态，请点击刷新',
          'Update failed and state sync failed; tap Refresh'
        );
      } else if (opts.reconcileSwitch) {
        mustReconcileSwitch = false;
        state.error = helperErrorText(
          code,
          '输出设备已切换但同步新状态失败，请点击刷新',
          'Output switched but state sync failed; tap Refresh'
        );
      } else if (opts.reconcileSettings) {
        mustReconcileSettings = false;
        state.error = helperErrorText(
          code,
          '设置已变更但同步状态失败，请点击刷新',
          'Settings updated but state sync failed; tap Refresh'
        );
      } else if (opts.reconcilePlain) {
        pendingDrainRefresh = false;
        state.error = helperErrorText(
          code,
          '同步最新音频状态失败，请点击刷新重试',
          'Failed to sync latest audio state; tap Refresh'
        );
      } else if (!silent || !state.ready) {
        state.error = helperErrorText(
          code,
          '读取音频状态失败，请点击刷新重试',
          'Failed to read audio state; tap Refresh'
        );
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

function handleMutationFailure(errCode, syncedZh, syncedEn) {
  mustReconcileError = true;
  mustReconcileErrorMsg = helperErrorText(errCode, syncedZh, syncedEn);
  state.error = t('操作失败，正在同步当前状态…', 'Update failed; syncing state…');
  draw();
}

async function drainMutationQueue() {
  if (queueRunning) return;
  queueRunning = true;
  try {
    while (mutationQueue.length > 0) {
      const item = mutationQueue.shift();
      try {
        const res = await runVol(item.args, item.kind || 'mutation', 15);
        if (item.onSuccess) item.onSuccess(res);
        if (state.error && !mustReconcileError && !requiresManualConfirmation) {
          state.error = '';
          draw();
        }
      } catch (e) {
        const code = e && e.message ? e.message : 'mutation_failed';
        const isAppError = !!(e && e.isAppError);
        console.error('vol mutation failed:', code);
        if (item.onError) item.onError(code, isAppError);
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

function enqueueMutation(key, args, opts = {}) {
  dropQueuedByKey(key);
  mutationQueue.push({
    key,
    args,
    kind: opts.kind || 'mutation',
    onSuccess: opts.onSuccess,
    onError: opts.onError,
  });
  drainMutationQueue();
}

function emitSliderNow(sliderKey, enqueueFn) {
  const now = Date.now();
  sliderLastEmit[sliderKey] = now;
  lastSlideAt = now;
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

  // 节流首帧：超过节流窗口且队列空闲时立即写入，拖动中实时生效
  if (elapsed >= SLIDER_THROTTLE_MS && !queueRunning) {
    emitSliderNow(sliderKey, enqueueFn);
    return;
  }

  // 节流尾帧：队列忙或窗口期内合并为最新值，确保拖动中途持续追帧且松手落到最终值
  const waitMs = elapsed >= SLIDER_THROTTLE_MS
    ? 80
    : Math.max(40, SLIDER_THROTTLE_MS - elapsed);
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

function flushAllPendingSliders() {
  for (const key of Object.keys(pendingSliders)) {
    flushPendingSlider(key);
  }
}

function applyMasterMute(targetMute) {
  if (requiresManualConfirmation || !state.masterAvailable || !state.endpointId) return;
  ++mutationGen;
  lastSlideAt = Date.now();
  const ep = state.endpointId;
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
  enqueueMutation(`mastermute:${ep}`, `mastermute ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
    onSuccess: () => {
      if (state.endpointId === ep && !pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
        state.master.vol = state.master.confirmedVol;
        draw();
      }
    },
    onError: (code) => handleMutationFailure(code, '切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced'),
  });
}

function resetBgTimer() {
  if (bgTimer) {
    clearInterval(bgTimer);
    bgTimer = 0;
  }
  bgTimer = setInterval(() => {
    if (
      state.shown ||
      requiresManualConfirmation ||
      state.switchingOutput ||
      hasPendingMutations() ||
      Date.now() - lastSlideAt <= 2500
    ) {
      return;
    }
    const dueFull = Date.now() - lastFullRefreshAt >= FULL_BG_SYNC_MS;
    if (
      !state.ready ||
      topologyDirty ||
      dueFull ||
      state.outputs.length === 0 ||
      mustReconcileSwitch ||
      mustReconcileSettings ||
      mustReconcileError ||
      pendingDrainRefresh
    ) {
      refresh(true);
    } else {
      refreshBrief();
    }
  }, bgIntervalMs());
}

desk.on('act', ({ act, text }) => {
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

  // 输出切换命令本身允许覆盖尚未执行的切换；主音量和应用滑块在切换未确认前暂不发送
  if (act && act.startsWith('out:')) {
    const tok = act.slice(4);
    const targetId = outIdByToken[tok];
    const outDev = targetId ? state.outputs.find((o) => o.id === targetId) : null;
    if (!outDev) return;
    const fullDefault = outDev.allRolesDefault !== undefined ? !!outDev.allRolesDefault : !!outDev.isDefault;
    if (
      fullDefault &&
      !state.switchingOutput &&
      !requiresManualConfirmation &&
      !topologyDirty &&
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
    flushAllPendingSliders();
    lastSlideAt = 0;
    delete sliderLastEmit.master;
    // 切换开始即失效旧端点与旧主音量快照，直到目标端点真实状态到达前禁止主音量/应用写入
    state.switchingOutput = true;
    state.endpointId = '';
    state.masterAvailable = false;
    state.apps = [];
    state.appsTotal = 0;
    state.activeAppsCount = 0;
    state.mutedAppsCount = 0;
    resetAppTokens();
    topologyDirty = true;
    state.loading = true;
    state.error = '';
    draw();
    enqueueMutation('output', `output ${encodeArg(targetId)} ${syncCallsArg()}`, {
      onSuccess: () => {
        if (mySwitchGen !== switchGen) return;
        // 保持 switchingOutput 门控直到后续状态快照真正确认目标端点到达
        state.outputs.forEach((o) => {
          o.isDefault = o.id === targetId;
          o.allRolesDefault = o.id === targetId;
        });
        const activeOut = state.outputs.find((o) => o.id === targetId);
        if (activeOut) {
          state.activeOutputKind = activeOut.kind || 'speaker';
          state.activeOutputName = activeOut.name || '';
        }
        mustReconcileSwitch = true;
        draw();
      },
      onError: (code, isAppError) => {
        if (mySwitchGen !== switchGen) return;
        if (!isAppError) {
          // 模糊传输失败（如超时）：保留 expectedEndpointId 验证目标是否生效，若未生效由耗尽分支转入人工确认门控
          mustReconcileSwitch = true;
          handleMutationFailure(code, '切换输出设备超时或状态不明，正在确认当前设备', 'Output switch status uncertain; verifying device');
        } else {
          // 明确应用错误可能已部分切换角色：直接转入人工确认门控，要求用户刷新确认或重新选择设备
          enterManualConfirmGate(
            helperErrorText(code, '切换输出设备失败，请点击刷新确认当前设备', 'Failed to switch output; tap Refresh to confirm')
          );
          draw();
        }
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
    lastSlideAt = Date.now();
    const ep = state.endpointId;
    cancelPendingSlider('master');
    dropQueuedByKey(`master:${ep}`);
    dropQueuedByKey(`mastermute:${ep}`);
    state.master.vol = v;
    state.master.mute = false;
    state.error = '';
    draw();
    enqueueMutation(`master:${ep}`, `master ${v}${endpointSuffix(ep)}`, {
      onSuccess: () => {
        if (state.endpointId === ep) {
          state.master.confirmedVol = v;
          if (!pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
            state.master.vol = state.master.confirmedVol;
            draw();
          }
        }
      },
      onError: (code) => handleMutationFailure(code, '主音量调节失败，已同步当前状态', 'Failed to set master volume; state synced'),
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
    lastSlideAt = Date.now();
    const ep = state.endpointId;
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    if (v === 0) {
      // 拖到 0 时还原预览值为最近一次已确认物理音量，避免连续拖动后取消静音显示未落盘中间值
      state.master.vol = state.master.confirmedVol;
      state.master.mute = true;
    } else {
      state.master.vol = v;
      state.master.mute = false;
    }
    state.error = '';
    draw();
    const cmd = v === 0
      ? `mastermute 1${endpointSuffix(ep)}`
      : `master ${v}${endpointSuffix(ep)}`;
    const qKey = v === 0 ? `mastermute:${ep}` : `master:${ep}`;
    scheduleSlider('master', () => {
      if (v > 0) dropQueuedByKey(`mastermute:${ep}`);
      enqueueMutation(qKey, cmd, {
        onSuccess: () => {
          if (state.endpointId === ep) {
            if (v > 0) state.master.confirmedVol = v;
            if (!pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
              state.master.vol = state.master.confirmedVol;
              draw();
            }
          }
        },
        onError: (code) => handleMutationFailure(code, '主音量调节失败，已同步当前状态', 'Failed to set master volume; state synced'),
      });
    }, v === 0);
    return;
  }

  if (act && act.startsWith('unmute_all:')) {
    if (Number(act.slice(11)) !== endpointGen) {
      draw();
      return;
    }
    const ep = state.endpointId;
    if (state.mutedAppsCount <= 0 && !state.apps.some((a) => !a.sys && a.mute)) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    for (let i = 0; i < state.apps.length; i++) {
      const a = state.apps[i];
      if (a.sys) continue;
      const sk = `app:${a.key}`;
      if (pendingSliders[sk] && pendingSliders[sk].isMuteOnly) {
        cancelPendingSlider(sk);
      } else {
        flushPendingSlider(sk);
      }
      dropQueuedByKey(`appmute:${ep}:${a.key}`);
      if (a.mute || a.hasMuted) {
        a.mute = false;
        a.hasMuted = false;
        a.vol = a.confirmedVol;
      }
    }
    state.mutedAppsCount = 0;
    state.error = '';
    draw();
    enqueueMutation(`unmuteall:${ep}`, `unmuteall${endpointSuffix(ep)}`, {
      kind: 'unmuteall',
      onSuccess: () => {
        // 批量取消静音后始终排空回读一次，确保界面与实际音频会话完全一致
        pendingDrainRefresh = true;
      },
      onError: (code) => handleMutationFailure(code, '取消全部应用静音失败，已同步当前状态', 'Failed to unmute all apps; state synced'),
    });
    return;
  }

  if (act && act.startsWith('appmute:')) {
    const ep = state.endpointId;
    const tok = act.slice(8);
    const appKey = appKeyByToken[tok];
    const app = appKey ? state.apps.find((a) => a.key === appKey) : null;
    if (!app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    // 开关开启 (text === '1') 表示声音开启，关闭 (text === '0') 表示静音
    const targetMute = text === '0';
    const hadMuted = !!app.hasMuted;
    app.mute = targetMute;
    app.hasMuted = targetMute;
    if (!app.sys) {
      if (targetMute && !hadMuted) state.mutedAppsCount += 1;
      else if (!targetMute && hadMuted) state.mutedAppsCount = Math.max(0, state.mutedAppsCount - 1);
    }
    const sk = `app:${appKey}`;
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
    const keyArg = encodeArg(appKey);
    enqueueMutation(`appmute:${ep}:${appKey}`, `appmute ${keyArg} ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
      onSuccess: () => {
        if (state.endpointId === ep) {
          const cur = state.apps.find((a) => a.key === appKey);
          if (cur && !pendingSliders[sk] && !mutationQueue.some((x) => x.key === `app:${ep}:${appKey}`)) {
            cur.vol = cur.confirmedVol;
            draw();
          }
        }
      },
      onError: (code) => handleMutationFailure(code, '切换应用静音失败，已同步当前状态', 'Failed to toggle app mute; state synced'),
    });
    return;
  }

  if (act && act.startsWith('app:')) {
    const ep = state.endpointId;
    const tok = act.slice(4);
    const appKey = appKeyByToken[tok];
    const app = appKey ? state.apps.find((a) => a.key === appKey) : null;
    if (!app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    const hadMuted = !!app.hasMuted;
    const nextMuted = v === 0;
    if (v === 0) {
      app.vol = app.confirmedVol;
      app.mute = true;
      app.hasMuted = true;
    } else {
      app.vol = v;
      app.mute = false;
      app.hasMuted = false;
    }
    if (!app.sys) {
      if (nextMuted && !hadMuted) state.mutedAppsCount += 1;
      else if (!nextMuted && hadMuted) state.mutedAppsCount = Math.max(0, state.mutedAppsCount - 1);
    }
    state.error = '';
    draw();
    const keyArg = encodeArg(appKey);
    const cmd = v === 0
      ? `appmute ${keyArg} 1${endpointSuffix(ep)}`
      : `app ${keyArg} ${v}${endpointSuffix(ep)}`;
    const qKey = v === 0 ? `appmute:${ep}:${appKey}` : `app:${ep}:${appKey}`;
    scheduleSlider(`app:${appKey}`, () => {
      if (v > 0) dropQueuedByKey(`appmute:${ep}:${appKey}`);
      enqueueMutation(qKey, cmd, {
        onSuccess: () => {
          if (state.endpointId === ep) {
            const cur = state.apps.find((a) => a.key === appKey);
            if (cur) {
              if (v > 0) cur.confirmedVol = v;
              if (!pendingSliders[`app:${appKey}`] && !mutationQueue.some((x) => x.key === `app:${ep}:${appKey}`)) {
                cur.vol = cur.confirmedVol;
                draw();
              }
            }
          }
        },
        onError: (code) => handleMutationFailure(code, '应用音量调节失败，已同步当前状态', 'Failed to set app volume; state synced'),
      });
    }, v === 0);
  }
});

desk.on('set', () => {
  const nextSessions = desk.settings.sessions || 'all';
  const nextSyncCalls = desk.settings.sync_calls || '0';
  const nextBar = desk.settings.bar ?? '1';
  const needReload = nextSessions !== lastSessionsSetting || nextSyncCalls !== lastSyncCallsSetting;
  const barChanged = nextBar !== lastBarSetting;
  lastSessionsSetting = nextSessions;
  lastSyncCallsSetting = nextSyncCalls;
  lastBarSetting = nextBar;
  if (barChanged) resetBgTimer();
  draw();
  if (needReload) {
    settingsVer += 1;
    mustReconcileSettings = true;
    if (hasPendingMutations()) {
      schedulePostDrainReconcile();
    } else {
      refresh(true, { force: true, reconcileSettings: true });
    }
  }
});

desk.on('theme', () => draw(true));

desk.on('show', () => {
  state.shown = true;
  drawPanel();
  if (requiresManualConfirmation) {
    // 人工确认门控期间不自动静默刷新，由用户明确点击「刷新」或重新选择设备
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
      Date.now() - lastSlideAt > 2000
    ) {
      refresh(true);
    }
  }, 4000);
});

desk.on('hide', () => {
  state.shown = false;
  clearInterval(panelTimer);
  panelTimer = 0;
});

draw(true);
refresh(true);
resetBgTimer();
