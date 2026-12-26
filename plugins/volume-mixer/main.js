// DeskGlaze 分应用音量合成器 + 音频输出快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\vol.ps1"';

const state = {
  master: { vol: 50, mute: false },
  outputs: [],
  apps: [],
  loading: false,
  shown: false,
};

let panelTimer = 0;
let bgTimer = 0;
let refreshSeq = 0;
const debounceTimers = {};
let lastSlideAt = 0;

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

function safeArg(s) {
  return String(s || '').replace(/["\r\n\0]/g, '');
}

function draw() {
  const muted = !!state.master.mute;
  const mv = Math.max(0, Math.min(100, Number(state.master.vol) || 0));
  const activeApps = state.apps.filter((a) => a.active && !a.sys).length;

  // 控制中心方块：点图标静音/取消静音，点卡片打开分应用混音器面板
  const tileSub = muted
    ? t('已静音', 'Muted')
    : activeApps > 0
      ? t(`${mv}% · ${activeApps} 个播放中`, `${mv}% · ${activeApps} active`)
      : `${mv}%`;

  desk.control({
    text: tileSub,
    icon: muted ? 'E74F' : 'E9E9',
    check: !muted,
    act: 'toggle_mute',
  });

  if (desk.settings.bar !== '0') {
    desk.bar({ icon: muted ? 'E74F' : 'E9E9', text: '', color: muted ? '8E8E93' : undefined });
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

  // 主音量卡片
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

  // 分应用音量卡片
  els.push({
    tag: 'title',
    text: t('正在运行的应用', 'Applications'),
    right: state.loading ? t('刷新中…', 'Refreshing…') : t('刷新', 'Refresh'),
    act: 'refresh',
  });

  if (state.apps.length === 0) {
    els.push({
      tag: 'text',
      text: t('当前没有活动音频会话', 'No active audio sessions'),
      dim: true,
    });
  } else {
    state.apps.forEach((a, idx) => {
      const av = Math.max(0, Math.min(100, Number(a.vol) || 0));
      const label = a.active && !a.sys ? `${a.name} · ${t('播放中', 'Playing')}` : a.name;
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
  }

  // 输出设备快切卡片
  if (state.outputs.length > 0) {
    els.push({
      tag: 'title',
      text: t('输出设备', 'Output devices'),
    });
    state.outputs.forEach((o, idx) => {
      const row = {
        tag: 'row',
        text: o.name,
        right: o.isDefault ? t('当前', 'Active') : t('切换', 'Use'),
        icon: outputIcon(o.name),
        bold: !!o.isDefault,
        act: `out:${idx}`,
      };
      if (o.isDefault) row.color = '0A84FF';
      els.push(row);
    });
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

async function runVol(args, timeout = 12) {
  const out = await desk.run(`${PS} ${args}`, { timeout });
  const line = out.trim().split(/\r?\n/).pop() || '{}';
  return JSON.parse(line);
}

async function refresh(silent = false) {
  const seq = ++refreshSeq;
  if (!silent) {
    state.loading = true;
    draw();
  }
  try {
    const res = await runVol('status', 12);
    if (seq !== refreshSeq) return;
    if (Date.now() - lastSlideAt < 1500 && silent) return;
    if (res.master) state.master = res.master;
    if (Array.isArray(res.outputs)) state.outputs = res.outputs;
    if (Array.isArray(res.apps)) state.apps = res.apps;
  } catch (e) {
    console.error('vol status failed:', e);
  } finally {
    if (seq === refreshSeq) {
      state.loading = false;
      draw();
    }
  }
}

function scheduleCmd(key, fn, delayMs = 220) {
  if (debounceTimers[key]) clearTimeout(debounceTimers[key]);
  debounceTimers[key] = setTimeout(() => {
    delete debounceTimers[key];
    fn();
  }, delayMs);
}

desk.on('act', ({ act, text }) => {
  if (act === 'refresh') {
    refresh(false);
    return;
  }
  if (act === 'toggle_mute') {
    lastSlideAt = Date.now();
    const wantUnmuted = text === '1' ? true : text === '0' ? false : state.master.mute;
    state.master.mute = !wantUnmuted;
    draw();
    runVol(`mastermute ${state.master.mute ? '1' : '0'}`).catch((e) => console.error(e));
    return;
  }
  if (act === 'master_mute') {
    lastSlideAt = Date.now();
    state.master.mute = text === '1';
    draw();
    runVol(`mastermute ${state.master.mute ? '1' : '0'}`).catch((e) => console.error(e));
    return;
  }
  if (act === 'master') {
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    state.master.vol = v;
    state.master.mute = v === 0;
    draw();
    scheduleCmd('master', () => {
      if (v === 0) runVol('mastermute 1').catch((e) => console.error(e));
      else runVol(`master ${v}`).catch((e) => console.error(e));
    });
    return;
  }
  if (act && act.startsWith('app:')) {
    const idx = Number(act.slice(4));
    const app = state.apps[idx];
    if (!app) return;
    lastSlideAt = Date.now();
    const v = Math.max(0, Math.min(100, Math.round(Number(text) || 0)));
    app.vol = v;
    app.mute = v === 0;
    draw();
    const key = safeArg(app.key);
    scheduleCmd(`app:${key}`, () => {
      if (v === 0) runVol(`appmute "${key}" 1`).catch((e) => console.error(e));
      else runVol(`app "${key}" ${v}`).catch((e) => console.error(e));
    });
    return;
  }
  if (act && act.startsWith('out:')) {
    const idx = Number(act.slice(4));
    const outDev = state.outputs[idx];
    if (!outDev || outDev.isDefault) return;
    lastSlideAt = 0;
    state.outputs.forEach((o, i) => { o.isDefault = i === idx; });
    draw();
    const id = safeArg(outDev.id);
    runVol(`output "${id}"`)
      .then(() => setTimeout(() => refresh(true), 350))
      .catch((e) => console.error(e));
  }
});

desk.on('set', () => draw());

desk.on('show', () => {
  state.shown = true;
  refresh(false);
  clearInterval(panelTimer);
  panelTimer = setInterval(() => {
    if (Date.now() - lastSlideAt > 2000) refresh(true);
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
  if (!state.shown && Date.now() - lastSlideAt > 2500) refresh(true);
}, 15000);
