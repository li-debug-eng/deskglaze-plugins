// DeskGlaze 分应用音量合成器 + 音频输出快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\vol.ps1"';
const MAX_APPS = 60;
const MAX_OUTPUTS = 24;

const state = {
  ready: false,
  endpointId: '',
  master: { vol: 50, mute: false },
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
let statusInFlight = false;
let mutationGen = 0;
let lastSlideAt = 0;
let queueRunning = false;
let pendingDrainRefresh = false;
let pendingErrorMsg = '';
let pendingSwitchReconcile = false;
const pendingSliders = {};
const mutationQueue = [];

function t(zh, en) {
  return EN ? en : zh;
}

function outputIcon(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('耳机') || n.includes('headphone') || n.includes('headset') || n.includes('inzone') || n.includes('clip') || n.includes('airpod') || n.includes('buds')) {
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

function hasPendingMutations() {
  return queueRunning || mutationQueue.length > 0 || Object.keys(pendingSliders).length > 0;
}

function draw() {
  const muted = !!state.master.mute;
  const mv = Math.max(0, Math.min(100, Number(state.master.vol) || 0));
  const activeApps = state.apps.filter((a) => a.active && !a.sys).length;

  // 控制中心方块：点图标静音/取消静音，点卡片打开分应用混音器面板
  const tileSub = !state.ready
    ? t('读取中…', 'Loading…')
    : muted
      ? t('已静音', 'Muted')
      : activeApps > 0
        ? t(`${mv}% · ${activeApps} 个播放中`, `${mv}% · ${activeApps} active`)
        : `${mv}%`;

  desk.control({
    text: tileSub,
    icon: muted ? 'E74F' : 'E9E9',
    check: state.ready && !muted,
    act: 'toggle_mute',
  });

  if (desk.settings.bar !== '0') {
    // 顶栏不硬编码固定颜色，始终遵循主题与透明顶栏墨色设置（look_bar_ink）
    desk.bar({ icon: muted ? 'E74F' : 'E9E9', text: '' });
  } else {
    desk.bar(null);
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
      text: t('正在读取音频设备…', 'Loading audio devices…'),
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
    text: t('正在运行的应用', 'Applications'),
    right: state.loading ? t('刷新中…', 'Refreshing…') : t('刷新', 'Refresh'),
    act: 'refresh',
  });

  if (!state.ready) {
    els.push({
      tag: 'text',
      text: t('请稍候…', 'Please wait…'),
      dim: true,
    });
  } else if (state.apps.length === 0) {
    els.push({
      tag: 'text',
      text: t('当前没有活动音频会话', 'No active audio sessions'),
      dim: true,
    });
  } else {
    const shownApps = state.apps.slice(0, MAX_APPS);
    shownApps.forEach((a, idx) => {
      const av = Math.max(0, Math.min(100, Number(a.vol) || 0));
      const baseName = a.sys ? t('系统声音', 'System Sounds') : a.name;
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
        icon: outputIcon(o.name),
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
  if (kind === 'mutation') {
    if (res.ok !== true) {
      throw new Error(res.error || 'command_failed');
    }
  } else if (kind === 'status') {
    if (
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
  statusInFlight = true;
  if (!silent) {
    state.loading = true;
    if (!opts.keepError) state.error = '';
    draw();
  }
  try {
    const res = await runVol('status', 'status', 12);
    if (seq !== refreshSeq) return;
    if (gen !== mutationGen) return;
    if (!opts.force && hasPendingMutations()) return;
    if (silent && !opts.force && Date.now() - lastSlideAt < 1500) return;

    state.ready = true;
    state.endpointId = typeof res.endpointId === 'string' ? res.endpointId : '';
    state.master = {
      vol: Math.max(0, Math.min(100, Math.round(res.master.vol))),
      mute: !!res.master.mute,
    };
    state.outputs = res.outputs.slice(0, MAX_OUTPUTS);
    state.outputsTotal = Number(res.outputsTotal) || res.outputs.length;
    state.apps = res.apps.slice(0, MAX_APPS);
    state.appsTotal = Number(res.appsTotal) || res.apps.length;

    if (opts.reconciledError) {
      state.error = opts.reconciledError;
    } else if (!opts.keepError) {
      state.error = '';
    }
  } catch (e) {
    console.error('vol status failed:', e);
    if (seq === refreshSeq) {
      if (opts.reconciledError) {
        state.error = t('操作失败且无法同步状态，请点击刷新', 'Update failed and state sync failed; tap Refresh');
      } else if (!silent) {
        state.error = t('读取音频状态失败，请重试', 'Failed to read audio state; please retry');
      }
    }
  } finally {
    if (seq === refreshSeq) {
      statusInFlight = false;
      state.loading = false;
      draw();
    }
  }
}

function schedulePostDrainReconcile() {
  if (hasPendingMutations()) return;
  const errMsg = pendingErrorMsg;
  const needSwitch = pendingSwitchReconcile;
  const needPlain = pendingDrainRefresh;

  if (!errMsg && !needSwitch && !needPlain) return;

  pendingErrorMsg = '';
  pendingSwitchReconcile = false;
  pendingDrainRefresh = false;

  if (postSwitchTimer) {
    clearTimeout(postSwitchTimer);
    postSwitchTimer = 0;
  }

  const runSync = () => {
    postSwitchTimer = 0;
    if (hasPendingMutations()) {
      if (errMsg) pendingErrorMsg = errMsg;
      if (needSwitch) pendingSwitchReconcile = true;
      if (needPlain) pendingDrainRefresh = true;
      return;
    }
    if (errMsg) {
      refresh(true, { force: true, reconciledError: errMsg });
    } else {
      refresh(true, { force: true });
    }
  };

  if (needSwitch) {
    postSwitchTimer = setTimeout(runSync, 350);
  } else {
    runSync();
  }
}

function handleMutationFailure(syncedMsg) {
  pendingErrorMsg = syncedMsg;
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
        if (state.error && !pendingErrorMsg) {
          state.error = '';
          draw();
        }
        if (item.onSuccess) item.onSuccess(res);
      } catch (e) {
        console.error('vol mutation failed:', e && e.message ? e.message : e);
        if (item.onError) item.onError(e);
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

  if (act === 'toggle_mute') {
    const ep = state.endpointId;
    if (!ep) {
      if (!statusInFlight) refresh(false);
      return;
    }
    ++mutationGen;
    lastSlideAt = Date.now();
    const wantUnmuted = text === '1' ? true : text === '0' ? false : state.master.mute;
    const targetMute = !wantUnmuted;
    state.master.mute = targetMute;
    state.error = '';
    draw();
    flushPendingSlider('master');
    enqueueMutation(`mastermute:${ep}`, `mastermute ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
      onError: () => handleMutationFailure(t('切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced')),
    });
    return;
  }

  if (act === 'master_mute') {
    const ep = state.endpointId;
    if (!ep) {
      if (!statusInFlight) refresh(false);
      return;
    }
    ++mutationGen;
    lastSlideAt = Date.now();
    const targetMute = text === '1';
    state.master.mute = targetMute;
    state.error = '';
    draw();
    flushPendingSlider('master');
    enqueueMutation(`mastermute:${ep}`, `mastermute ${targetMute ? '1' : '0'}${endpointSuffix(ep)}`, {
      onError: () => handleMutationFailure(t('切换静音失败，已同步当前状态', 'Failed to toggle mute; state synced')),
    });
    return;
  }

  if (act === 'master') {
    const ep = state.endpointId;
    if (!ep) {
      if (!statusInFlight) refresh(false);
      return;
    }
    ++mutationGen;
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    if (v === 0) {
      // 保留原有物理音量，只切换静音状态，避免立即取消静音时显示 0%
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
        onError: () => handleMutationFailure(t('主音量调节失败，已同步当前状态', 'Failed to set master volume; state synced')),
      });
    });
    return;
  }

  if (act && act.startsWith('app:')) {
    const ep = state.endpointId;
    const idx = Number(act.slice(4));
    const app = state.apps[idx];
    if (!ep || !app) return;
    ++mutationGen;
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    if (v === 0) {
      app.mute = true;
    } else {
      app.vol = v;
      app.mute = false;
    }
    state.error = '';
    draw();
    const keyArg = encodeArg(app.key);
    const cmd = v === 0
      ? `appmute ${keyArg} 1${endpointSuffix(ep)}`
      : `app ${keyArg} ${v}${endpointSuffix(ep)}`;
    scheduleSlider(`app:${app.key}`, () => {
      enqueueMutation(`app:${ep}:${app.key}`, cmd, {
        onError: () => handleMutationFailure(t('应用音量调节失败，已同步当前状态', 'Failed to set app volume; state synced')),
      });
    });
    return;
  }

  if (act && act.startsWith('out:')) {
    const idx = Number(act.slice(4));
    const outDev = state.outputs[idx];
    if (!outDev) return;
    const fullDefault = outDev.allRolesDefault !== undefined ? !!outDev.allRolesDefault : !!outDev.isDefault;
    if (fullDefault) return;
    ++mutationGen;
    lastSlideAt = 0;
    flushAllPendingSliders();
    const id = outDev.id;
    state.endpointId = id;
    state.outputs.forEach((o, i) => {
      o.isDefault = i === idx;
      o.allRolesDefault = i === idx;
    });
    state.apps = [];
    state.loading = true;
    state.error = '';
    draw();
    enqueueMutation('output', `output ${encodeArg(id)}`, {
      onSuccess: () => {
        pendingSwitchReconcile = true;
      },
      onError: () => handleMutationFailure(t('切换输出设备失败，已同步当前状态', 'Failed to switch output; state synced')),
    });
  }
});

desk.on('set', () => draw());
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
