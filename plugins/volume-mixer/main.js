// DeskGlaze 分应用音量合成器 + 音频输出快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\vol.ps1"';
const MAX_APPS = 60;
const MAX_OUTPUTS = 24;

const APP_LABELS = Object.assign(Object.create(null), {
  cloudmusic: ['网易云音乐', 'NetEase Cloud Music'],
  qqmusic: ['QQ 音乐', 'QQ Music'],
  wechat: ['微信', 'WeChat'],
  weixin: ['微信', 'WeChat'],
  chrome: ['Chrome', 'Chrome'],
  msedge: ['Edge', 'Edge'],
  firefox: ['Firefox', 'Firefox'],
  potplayermini64: ['PotPlayer', 'PotPlayer'],
  potplayermini: ['PotPlayer', 'PotPlayer'],
  wallpaper64: ['Wallpaper Engine', 'Wallpaper Engine'],
  wallpaper32: ['Wallpaper Engine', 'Wallpaper Engine'],
  spotify: ['Spotify', 'Spotify'],
  discord: ['Discord', 'Discord'],
  telegram: ['Telegram', 'Telegram'],
  vlc: ['VLC', 'VLC'],
  obs64: ['OBS Studio', 'OBS Studio'],
});

const state = {
  ready: false,
  initFailed: false,
  hasEndpoint: false,
  masterAvailable: false,
  switchingOutput: false,
  endpointId: '',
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
let statusInFlight = false;
let mutationGen = 0;
let lastSlideAt = 0;
let queueRunning = false;
let pendingDrainRefresh = false;
let mustReconcileSwitch = false;
let mustReconcileSettings = false;
let mustReconcileError = false;
let mustReconcileErrorMsg = '';
let lastSessionsSetting = desk.settings.sessions || 'all';
let lastSyncCallsSetting = desk.settings.sync_calls || '0';
const pendingSliders = {};
const mutationQueue = [];

function t(zh, en) {
  return EN ? en : zh;
}

function outputIcon(outDev) {
  if (outDev && outDev.kind === 'headset') return 'E7F6';
  const n = ((outDev && outDev.name) || '').toLowerCase();
  if (n.includes('耳机') || n.includes('headphone') || n.includes('headset') || n.includes('earphone') || n.includes('earbud')) {
    return 'E7F6';
  }
  return 'E7F5';
}

function volIcon(vol, mute) {
  if (mute || vol <= 0) return 'E74F';
  if (vol < 33) return 'E993';
  if (vol < 66) return 'E994';
  return 'E995';
}

function localizedAppName(app) {
  if (app.sys) return t('系统声音', 'System Sounds');
  const k = String(app.key || '').toLowerCase();
  if (Object.prototype.hasOwnProperty.call(APP_LABELS, k)) {
    return EN ? APP_LABELS[k][1] : APP_LABELS[k][0];
  }
  return app.name || app.key;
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

function draw() {
  const muted = !!state.master.mute;
  const mv = Math.max(0, Math.min(100, Number(state.master.vol) || 0));
  const usable = state.ready && state.hasEndpoint && state.masterAvailable && !state.switchingOutput;
  const activeApps = state.apps.filter((a) => a.active && !a.sys).length;

  let tileSub;
  if (!state.ready) {
    tileSub = state.initFailed ? t('读取失败', 'Read failed') : t('读取中…', 'Loading…');
  } else if (state.switchingOutput) {
    tileSub = t('切换设备中…', 'Switching…');
  } else if (!state.hasEndpoint) {
    tileSub = t('无音频设备', 'No audio device');
  } else if (!state.masterAvailable) {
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
    act: 'toggle_mute',
  });

  const barMode = desk.settings.bar ?? '1';
  if (barMode === '0') {
    desk.bar(null);
  } else {
    let barText = '';
    if (barMode === '2' && state.ready && state.hasEndpoint && state.masterAvailable) {
      barText = muted ? t('静音', 'Mute') : `${mv}%`;
    }
    // 顶栏不硬编码固定颜色，始终遵循主题与透明顶栏墨色设置（look_bar_ink）
    desk.bar({
      icon: (!state.hasEndpoint && state.ready) || muted ? 'E74F' : 'E9E9',
      text: barText,
    });
  }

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
  } else if (!state.hasEndpoint) {
    els.push({
      tag: 'text',
      text: t('未检测到可用音频输出设备', 'No active audio output device found'),
      dim: true,
    });
  } else if (!state.masterAvailable) {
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
      act: 'master',
    });
    els.push({
      tag: 'switch',
      text: t('静音主输出', 'Mute master'),
      icon: 'E74F',
      check: muted,
      act: 'master_mute',
    });
  }

  // 分应用音量卡片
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
  } else if (!state.hasEndpoint) {
    els.push({
      tag: 'text',
      text: t('连接音频设备后可调节应用音量', 'Connect an audio device to adjust apps'),
      dim: true,
    });
  } else if (state.apps.length === 0) {
    els.push({
      tag: 'text',
      text: desk.settings.sessions === 'active'
        ? t('当前没有正在播放的应用', 'No playing applications')
        : t('当前没有活动音频会话', 'No active audio sessions'),
      dim: true,
    });
  } else {
    const shownApps = state.apps.slice(0, MAX_APPS);
    shownApps.forEach((a, idx) => {
      const av = Math.max(0, Math.min(100, Number(a.vol) || 0));
      const baseName = localizedAppName(a);
      const label = a.active && !a.sys ? `${baseName} · ${t('播放中', 'Playing')}` : baseName;
      els.push({
        tag: 'slider',
        text: label,
        min: 0,
        max: 100,
        step: 2,
        value: a.mute ? 0 : av,
        right: a.mute || av === 0 ? t('静音', 'Muted') : `${av}%`,
        icon: a.sys ? (a.mute ? 'E74F' : 'E770') : volIcon(av, a.mute),
        act: `app:${idx}`,
      });
    });
    const hiddenApps = Math.max(0, (state.appsTotal || state.apps.length) - shownApps.length);
    if (hiddenApps > 0) {
      els.push({
        tag: 'text',
        text: t(`另有 ${hiddenApps} 个应用会话未显示`, `${hiddenApps} more app sessions not shown`),
        dim: true,
      });
    }
  }

  // 输出设备快切卡片
  if (state.outputs.length > 0) {
    els.push({
      tag: 'title',
      text: t('输出设备', 'Output devices'),
    });
    const shownOutputs = state.outputs.slice(0, MAX_OUTPUTS);
    shownOutputs.forEach((o, idx) => {
      const fullDefault = o.allRolesDefault !== undefined ? !!o.allRolesDefault : !!o.isDefault;
      els.push({
        tag: 'row',
        text: o.name,
        right: fullDefault
          ? t('当前', 'Active')
          : o.isDefault
            ? t('部分默认', 'Partial')
            : t('切换', 'Use'),
        icon: outputIcon(o),
        bold: !!o.isDefault,
        check: !!o.isDefault,
        act: `out:${idx}`,
      });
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

function helperErrorText(errCode, fallbackZh, fallbackEn) {
  if (errCode === 'helper_unavailable') {
    return t('当前 PowerShell 环境受限，无法加载音频控制接口', 'PowerShell environment restricted; audio helper unavailable');
  }
  return t(fallbackZh, fallbackEn);
}

async function runVol(args, kind = 'mutation', timeout = 12) {
  const out = await desk.run(`${PS} ${args}`, { timeout });
  const lines = String(out || '').trim().split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) {
    throw new Error('empty_output');
  }
  const res = JSON.parse(lines[lines.length - 1]);
  if (!res || typeof res !== 'object') {
    throw new Error('invalid_json');
  }
  if (res.ok === false) {
    throw new Error(res.error || 'command_failed');
  }
  if (kind === 'mutation') {
    if (res.ok !== true) {
      throw new Error(res.error || 'command_failed');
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

async function refresh(silent = false, opts = {}) {
  if (!opts.force && hasPendingMutations()) {
    pendingDrainRefresh = true;
    return;
  }
  if (silent && !opts.force && statusInFlight) return;

  const seq = ++refreshSeq;
  const gen = mutationGen;
  const sVer = settingsVer;
  statusInFlight = true;
  if (!silent) {
    state.loading = true;
    if (!opts.reconciledError) state.error = '';
    draw();
  }
  try {
    const res = await runVol(`status ${sessionsArg()} ${syncCallsArg()}`, 'status', 12);
    if (seq !== refreshSeq) return;
    if (sVer !== settingsVer) {
      mustReconcileSettings = true;
      return;
    }
    if (gen !== mutationGen) {
      // 若本次是必要回读且期间出现新写入，保留回读义务待写队列排空后再读
      if (opts.reconcileSwitch) mustReconcileSwitch = true;
      if (opts.reconcileSettings) mustReconcileSettings = true;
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

    state.ready = true;
    state.initFailed = false;
    state.switchingOutput = hasQueuedOutput();
    state.hasEndpoint = !!res.hasEndpoint;
    state.masterAvailable = !!res.masterAvailable;
    state.endpointId = state.hasEndpoint && typeof res.endpointId === 'string' ? res.endpointId : '';
    const mVol = Math.max(0, Math.min(100, Math.round(res.master.vol)));
    state.master = {
      vol: mVol,
      confirmedVol: mVol,
      mute: !!res.master.mute,
    };
    state.outputs = res.outputs.slice(0, MAX_OUTPUTS);
    state.outputsTotal = Number(res.outputsTotal) || res.outputs.length;
    state.apps = res.apps.slice(0, MAX_APPS).map((a) => {
      const av = Math.max(0, Math.min(100, Math.round(Number(a.vol) || 0)));
      return { ...a, vol: av, confirmedVol: av };
    });
    state.appsTotal = Number(res.appsTotal) || res.apps.length;

    // 仅在真正接受最新设置与最新写代次的快照后才清除必要回读标志
    if (opts.reconcileSwitch) mustReconcileSwitch = false;
    if (opts.reconcileSettings) mustReconcileSettings = false;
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
        if (opts.reconciledError) {
          mustReconcileError = true;
          mustReconcileErrorMsg = opts.reconciledError;
        }
        return;
      }
      if (!state.ready) state.initFailed = true;
      if (state.switchingOutput && !hasQueuedOutput()) {
        // 切换后回读失败：结束切换态展示刷新入口，但保持端点与主音量无效以防写错设备
        state.switchingOutput = false;
        state.endpointId = '';
        state.masterAvailable = false;
      }
      if (opts.reconciledError) {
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
      statusInFlight = false;
      state.loading = false;
      draw();
      if (!hasPendingMutations() && (mustReconcileSwitch || mustReconcileSettings || mustReconcileError || pendingDrainRefresh)) {
        schedulePostDrainReconcile();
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
    if (!errMsg && !isSwitch && !isSettings && !isPlain) return;
    pendingDrainRefresh = false;
    refresh(true, {
      force: true,
      reconciledError: errMsg || '',
      reconcileSwitch: isSwitch,
      reconcileSettings: isSettings,
    });
  };

  if (mustReconcileSwitch) {
    postSwitchTimer = setTimeout(runSync, 350);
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
        const res = await runVol(item.args, 'mutation', 12);
        if (item.onSuccess) item.onSuccess(res);
        if (state.error && !mustReconcileError) {
          state.error = '';
          draw();
        }
      } catch (e) {
        const code = e && e.message ? e.message : 'mutation_failed';
        console.error('vol mutation failed:', code);
        if (item.onError) item.onError(code);
      }
    }
  } finally {
    queueRunning = false;
    schedulePostDrainReconcile();
  }
}

function enqueueMutation(key, args, opts = {}) {
  for (let i = mutationQueue.length - 1; i >= 0; i--) {
    if (mutationQueue[i].key === key) {
      mutationQueue.splice(i, 1);
    }
  }
  mutationQueue.push({
    key,
    args,
    onSuccess: opts.onSuccess,
    onError: opts.onError,
  });
  drainMutationQueue();
}

function scheduleSlider(sliderKey, enqueueFn, delayMs = 220) {
  if (pendingSliders[sliderKey]) {
    clearTimeout(pendingSliders[sliderKey].timer);
  }
  const timer = setTimeout(() => {
    delete pendingSliders[sliderKey];
    enqueueFn();
  }, delayMs);
  pendingSliders[sliderKey] = { timer, enqueueFn };
}

function flushPendingSlider(sliderKey) {
  const entry = pendingSliders[sliderKey];
  if (!entry) return;
  clearTimeout(entry.timer);
  delete pendingSliders[sliderKey];
  entry.enqueueFn();
}

function flushAllPendingSliders() {
  for (const key of Object.keys(pendingSliders)) {
    flushPendingSlider(key);
  }
}

desk.on('act', ({ act, text }) => {
  if (act === 'refresh') {
    if (hasPendingMutations()) {
      pendingDrainRefresh = true;
      state.loading = true;
      draw();
    } else {
      refresh(false);
    }
    return;
  }

  if (!state.ready) {
    if (!statusInFlight) refresh(false);
    return;
  }

  // 输出切换命令本身允许覆盖尚未执行的切换；主音量和应用滑块在切换未确认前暂不发送
  if (act && act.startsWith('out:')) {
    const idx = Number(act.slice(4));
    const outDev = state.outputs[idx];
    if (!outDev) return;
    const fullDefault = outDev.allRolesDefault !== undefined ? !!outDev.allRolesDefault : !!outDev.isDefault;
    if (fullDefault && !state.switchingOutput) return;
    ++mutationGen;
    lastSlideAt = 0;
    flushAllPendingSliders();
    const targetId = outDev.id;
    // 切换开始即失效旧端点与旧主音量快照，直到新端点真实状态到达前禁止主音量/应用写入
    state.switchingOutput = true;
    state.endpointId = '';
    state.masterAvailable = false;
    state.apps = [];
    state.loading = true;
    state.error = '';
    draw();
    enqueueMutation('output', `output ${encodeArg(targetId)} ${syncCallsArg()}`, {
      onSuccess: () => {
        // 保持 switchingOutput 门控直到后续状态快照真正返回目标端点的音量与应用列表
        state.outputs.forEach((o) => {
          o.isDefault = o.id === targetId;
          o.allRolesDefault = o.id === targetId;
        });
        mustReconcileSwitch = true;
        draw();
      },
      onError: (code) => {
        // 切换可能部分成功；继续保持门控直到恢复读取确认系统实际默认端点
        handleMutationFailure(code, '切换输出设备失败，已同步当前状态', 'Failed to switch output; state synced');
      },
    });
    return;
  }

  if (state.switchingOutput || !state.hasEndpoint || !state.endpointId) {
    return;
  }

  if (act === 'toggle_mute') {
    if (!state.masterAvailable) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const ep = state.endpointId;
    const wantUnmuted = text === '1' ? true : text === '0' ? false : state.master.mute;
    const targetMute = !wantUnmuted;
    state.master.mute = targetMute;
    if (!targetMute && !pendingSliders.master) {
      state.master.vol = state.master.confirmedVol;
    }
    state.error = '';
    draw();
    flushPendingSlider('master');
    enqueueMutation(`mastermute:${ep}`, `mastermute ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
      onSuccess: () => {
        if (state.endpointId === ep && !pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
          state.master.vol = state.master.confirmedVol;
          draw();
        }
      },
      onError: (code) => handleMutationFailure(code, '切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced'),
    });
    return;
  }

  if (act === 'master_mute') {
    if (!state.masterAvailable) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const ep = state.endpointId;
    const targetMute = text === '1';
    state.master.mute = targetMute;
    if (!targetMute && !pendingSliders.master) {
      state.master.vol = state.master.confirmedVol;
    }
    state.error = '';
    draw();
    flushPendingSlider('master');
    enqueueMutation(`mastermute:${ep}`, `mastermute ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
      onSuccess: () => {
        if (state.endpointId === ep && !pendingSliders.master && !mutationQueue.some((x) => x.key === `master:${ep}`)) {
          state.master.vol = state.master.confirmedVol;
          draw();
        }
      },
      onError: (code) => handleMutationFailure(code, '切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced'),
    });
    return;
  }

  if (act === 'master') {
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
    scheduleSlider('master', () => {
      enqueueMutation(`master:${ep}`, cmd, {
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
    });
    return;
  }

  if (act && act.startsWith('app:')) {
    const ep = state.endpointId;
    const idx = Number(act.slice(4));
    const app = state.apps[idx];
    if (!app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    if (v === 0) {
      app.vol = app.confirmedVol;
      app.mute = true;
    } else {
      app.vol = v;
      app.mute = false;
    }
    state.error = '';
    draw();
    const appKey = app.key;
    const keyArg = encodeArg(appKey);
    const cmd = v === 0
      ? `appmute ${keyArg} 1${endpointSuffix(ep)}`
      : `app ${keyArg} ${v}${endpointSuffix(ep)}`;
    scheduleSlider(`app:${appKey}`, () => {
      enqueueMutation(`app:${ep}:${appKey}`, cmd, {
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
    });
  }
});

desk.on('set', () => {
  const nextSessions = desk.settings.sessions || 'all';
  const nextSyncCalls = desk.settings.sync_calls || '0';
  const needReload = nextSessions !== lastSessionsSetting || nextSyncCalls !== lastSyncCallsSetting;
  lastSessionsSetting = nextSessions;
  lastSyncCallsSetting = nextSyncCalls;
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

desk.on('theme', () => draw());

desk.on('show', () => {
  state.shown = true;
  if (!hasPendingMutations()) {
    refresh(false);
  } else {
    pendingDrainRefresh = true;
  }
  clearInterval(panelTimer);
  panelTimer = setInterval(() => {
    if (!hasPendingMutations() && Date.now() - lastSlideAt > 2000) refresh(true);
  }, 4000);
});

desk.on('hide', () => {
  state.shown = false;
  clearInterval(panelTimer);
  panelTimer = 0;
});

draw();
refresh(true);
bgTimer = setInterval(() => {
  if (!state.shown && !hasPendingMutations() && Date.now() - lastSlideAt > 2500) refresh(true);
}, 15000);
