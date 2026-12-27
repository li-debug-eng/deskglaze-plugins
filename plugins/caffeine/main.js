// DeskGlaze 防息屏（Keep Awake）+ 电源计划快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\caff.ps1"';
const PULSE_MS = 20000;
const RETRY_PULSE_MS = 5000;
const GUID_RE = /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

const PRESETS = [
  { key: '30m', mins: 30, zh: '30 分钟', en: '30 min' },
  { key: '1h',  mins: 60, zh: '1 小时',  en: '1 hr' },
  { key: '2h',  mins: 120, zh: '2 小时', en: '2 hrs' },
  { key: 'inf', mins: 0,  zh: '一直',    en: 'Always' },
];

function t(zh, en) {
  return EN ? en : zh;
}

function presetByKey(k) {
  return PRESETS.find((p) => p.key === k) || PRESETS[0];
}

function presetByLabel(lbl) {
  return PRESETS.find((p) => p.zh === lbl || p.en === lbl) || PRESETS[0];
}

function presetLabel(p) {
  return EN ? p.en : p.zh;
}

const saved = desk.storage.get('caffeine', { enabled: false, untilTs: 0, totalMs: 0, preset: '30m' });
if (saved.enabled && saved.untilTs > 0 && saved.untilTs <= Date.now()) {
  saved.enabled = false;
  saved.untilTs = 0;
  saved.totalMs = 0;
  desk.storage.set('caffeine', saved);
}

const state = {
  enabled: !!saved.enabled,
  pulseStatus: saved.enabled ? 'pending' : 'idle', // idle | pending | ok | error
  pulseFailCount: 0,
  pulseError: '',
  untilTs: Number(saved.untilTs) || 0,
  totalMs: Number(saved.totalMs) || 0,
  preset: saved.preset || '30m',
  plans: [],
  activeGuid: '',
  planError: '',
  loading: false,
  shown: false,
};

let tickTimer = 0;
let pulseTimer = 0;
let retryPulseTimer = 0;
let pulseInFlight = false;
let pulseRerun = false;
let pulseSession = 0;

let planGen = 0;
let planRefreshSeq = 0;
let planStatusInFlight = false;
let planQueueRunning = false;
let queuedPlanGuid = '';
let pendingPlanRefresh = false;
let pendingPlanError = '';
let lastTileSub = '';

function saveState() {
  desk.storage.set('caffeine', {
    enabled: state.enabled,
    untilTs: state.untilTs,
    totalMs: state.totalMs,
    preset: state.preset,
  });
}

function planIcon(name) {
  const n = (name || '').toLowerCase();
  if (n.includes('节能') || n.includes('saver') || n.includes('eco')) return 'EC4A';
  if (n.includes('高性') || n.includes('卓越') || n.includes('性能') || n.includes('high') || n.includes('ultimate')) return 'E945';
  return 'E9D9';
}

function activePlanName() {
  const p = state.plans.find((x) => x.active);
  return p ? p.name : t('已关闭', 'Off');
}

function formatRemain(ms) {
  const sec = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function shortRemain(ms) {
  const mins = Math.max(1, Math.ceil(ms / 60000));
  if (mins >= 60) {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? t(`剩 ${h}时${m}分`, `${h}h ${m}m left`) : t(`剩 ${h} 小时`, `${h}h left`);
  }
  return t(`剩 ${mins} 分钟`, `${mins}m left`);
}

function computeTileSub(now) {
  if (!state.enabled) return activePlanName();
  if (state.pulseStatus === 'pending') return t('正在启用…', 'Activating…');
  if (state.pulseStatus === 'error') return t('心跳失败', 'Pulse failed');
  if (state.untilTs > 0) return shortRemain(Math.max(0, state.untilTs - now));
  return t('保持唤醒中', 'Keeping awake');
}

function hasPendingPlanWrites() {
  return planQueueRunning || !!queuedPlanGuid;
}

function draw(includePanel = true) {
  const now = Date.now();
  const timed = state.enabled && state.untilTs > 0;
  const leftMs = timed ? Math.max(0, state.untilTs - now) : 0;
  const confirmedActive = state.enabled && state.pulseStatus === 'ok';

  const tileSub = computeTileSub(now);
  lastTileSub = tileSub;

  desk.control({
    text: tileSub,
    icon: state.pulseStatus === 'error' ? 'E7BA' : 'EC32',
    check: confirmedActive,
    act: 'toggle',
  });

  if (desk.settings.bar !== '0') {
    // 顶栏不硬编码固定颜色，兼容浅色/深色/透明顶栏及 look_bar_ink 设置
    desk.bar({
      icon: state.pulseStatus === 'error' ? 'E7BA' : 'EC32',
      text: confirmedActive ? (timed ? formatRemain(leftMs) : '') : '',
    });
  } else {
    desk.bar(null);
  }

  // 灵动岛状态指示：仅在心跳已确认生效后上岛，passive 等级不抢占音乐歌词主胶囊
  if (confirmedActive && desk.settings.island !== '0') {
    const isle = {
      text: timed ? t(`防息屏 ${formatRemain(leftMs)}`, `Awake ${formatRemain(leftMs)}`) : t('防息屏已开启', 'Keeping awake'),
      sub: desk.settings.keep_display === '0' ? t('仅阻止休眠', 'Sleep prevented') : t('阻止息屏与休眠', 'Display & sleep prevented'),
      icon: 'EC32',
      color: desk.dark ? '#FFB340' : '#B45309',
      level: 'passive',
    };
    if (timed && state.totalMs > 0) {
      isle.value = Math.max(1, Math.min(100, Math.round((leftMs / state.totalMs) * 100)));
    }
    desk.island(isle);
  } else {
    desk.island(null);
  }

  if (!includePanel) return;

  const els = [];

  els.push({
    tag: 'title',
    text: t('防息屏与电源', 'Awake & Power'),
    icon: 'EC32',
    right: t('← 控制中心', '← Control'),
    open: ':control',
  });

  const activeErr = state.pulseError || state.planError;
  if (activeErr) {
    els.push({
      tag: 'row',
      text: activeErr,
      icon: 'E7BA',
      bold: true,
    });
  }

  let swSub;
  if (!state.enabled) {
    swSub = t('开启后阻止自动息屏与休眠', 'Prevent display sleep & standby');
  } else if (state.pulseStatus === 'pending') {
    swSub = t('正在确认防息屏状态…', 'Confirming keep-awake pulse…');
  } else if (state.pulseStatus === 'error') {
    swSub = t('防息屏心跳未确认，保护可能未生效', 'Keep-awake pulse failed; protection unconfirmed');
  } else if (timed) {
    swSub = t(`剩余 ${formatRemain(leftMs)} · 到时自动关闭`, `${formatRemain(leftMs)} remaining`);
  } else {
    swSub = t('持续生效中 · 需手动关闭', 'Active indefinitely');
  }

  els.push({
    tag: 'switch',
    text: t('保持唤醒（防息屏）', 'Keep Awake'),
    sub: swSub,
    icon: 'EC32',
    check: state.enabled,
    act: 'power',
    bold: true,
  });

  els.push({
    tag: 'select',
    options: PRESETS.map(presetLabel),
    value: presetLabel(presetByKey(state.preset)),
    act: 'preset',
  });

  els.push({
    tag: 'title',
    text: t('电源计划', 'Power Plans'),
    right: state.loading ? t('刷新中…', 'Refreshing…') : t('刷新', 'Refresh'),
    act: 'refresh',
  });

  if (state.plans.length === 0) {
    els.push({ tag: 'text', text: t('未读取到电源计划', 'No power plans found'), dim: true });
  } else {
    state.plans.slice(0, 32).forEach((p, idx) => {
      els.push({
        tag: 'row',
        text: p.name,
        right: p.active ? t('当前', 'Active') : t('切换', 'Use'),
        icon: planIcon(p.name),
        bold: !!p.active,
        check: !!p.active,
        act: `plan:${idx}`,
      });
    });
  }

  els.push({ tag: 'gap' });
  els.push({
    tag: 'columns',
    items: [
      [{ tag: 'button', text: t('电源与睡眠设置', 'Power Settings'), icon: 'E713', open: 'ms-settings:powersleep' }],
      [{ tag: 'button', text: t('返回控制中心', 'Control Center'), icon: 'E76B', open: ':control' }],
    ],
  });

  desk.panel(els);
}

async function runCaff(args, kind = 'mutation', timeout = 10) {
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
    if (!Array.isArray(res.plans)) {
      throw new Error('invalid_status');
    }
  }
  return res;
}

async function refreshPlans(silent = false, opts = {}) {
  if (!opts.force && hasPendingPlanWrites()) {
    pendingPlanRefresh = true;
    return;
  }
  if (silent && !opts.force && planStatusInFlight) return;

  const seq = ++planRefreshSeq;
  const gen = planGen;
  planStatusInFlight = true;
  if (!silent) {
    state.loading = true;
    if (!opts.reconciledError) state.planError = '';
    draw(true);
  }
  try {
    const res = await runCaff('status', 'status', 10);
    if (seq !== planRefreshSeq) return;
    if (gen !== planGen) return;
    if (!opts.force && hasPendingPlanWrites()) return;

    state.plans = res.plans.slice(0, 32);
    state.activeGuid = typeof res.active === 'string' ? res.active : '';
    state.planError = opts.reconciledError || '';
  } catch (e) {
    console.error('caff status failed:', e && e.message ? e.message : e);
    if (seq === planRefreshSeq) {
      if (opts.reconciledError) {
        state.planError = t('切换电源计划失败且无法同步状态，请点击刷新', 'Plan switch failed and sync failed; tap Refresh');
      } else if (!silent) {
        state.planError = t('读取电源计划失败，请重试', 'Failed to load power plans; please retry');
      }
    }
  } finally {
    if (seq === planRefreshSeq) {
      planStatusInFlight = false;
      state.loading = false;
      draw(true);
    }
  }
}

async function drainPlanQueue() {
  if (planQueueRunning) return;
  planQueueRunning = true;
  try {
    while (queuedPlanGuid) {
      const guid = queuedPlanGuid;
      queuedPlanGuid = '';
      try {
        await runCaff(`plan ${guid}`, 'mutation', 10);
        if (!pendingPlanError) state.planError = '';
        pendingPlanRefresh = true;
      } catch (e) {
        console.error('switch plan failed:', e && e.message ? e.message : e);
        pendingPlanError = t('切换电源计划失败，已同步当前状态', 'Failed to switch power plan; state synced');
        state.planError = t('切换电源计划失败，正在同步当前状态…', 'Failed to switch power plan; syncing state…');
        draw(true);
      }
    }
  } finally {
    planQueueRunning = false;
    if (!hasPendingPlanWrites() && (pendingPlanError || pendingPlanRefresh)) {
      const errMsg = pendingPlanError;
      pendingPlanError = '';
      pendingPlanRefresh = false;
      refreshPlans(true, { force: true, reconciledError: errMsg });
    }
  }
}

function enqueuePlanSwitch(guid) {
  queuedPlanGuid = guid;
  drainPlanQueue();
}

async function sendPulse() {
  if (!state.enabled) return;
  if (pulseInFlight) {
    pulseRerun = true;
    return;
  }
  if (retryPulseTimer) {
    clearTimeout(retryPulseTimer);
    retryPulseTimer = 0;
  }
  const session = pulseSession;
  const keepDisp = desk.settings.keep_display === '0' ? '0' : '1';
  pulseInFlight = true;
  try {
    await runCaff(`pulse ${keepDisp}`, 'mutation', 8);
    if (session !== pulseSession || !state.enabled) return;
    state.pulseStatus = 'ok';
    state.pulseFailCount = 0;
    state.pulseError = '';
    draw(true);
  } catch (e) {
    console.error('caff pulse failed:', e && e.message ? e.message : e);
    if (session !== pulseSession || !state.enabled) return;
    state.pulseFailCount += 1;
    state.pulseStatus = 'error';
    state.pulseError = state.pulseFailCount >= 3
      ? t('防息屏心跳连续失败，保护可能未生效', 'Keep-awake pulse failed repeatedly; protection unconfirmed')
      : t('防息屏心跳失败，正在重试…', 'Keep-awake pulse failed; retrying…');
    draw(true);
    if (state.pulseFailCount < 3 && !retryPulseTimer) {
      retryPulseTimer = setTimeout(() => {
        retryPulseTimer = 0;
        if (session === pulseSession && state.enabled) sendPulse();
      }, RETRY_PULSE_MS);
    }
  } finally {
    pulseInFlight = false;
    if (pulseRerun && session === pulseSession && state.enabled) {
      pulseRerun = false;
      sendPulse();
    } else {
      pulseRerun = false;
    }
  }
}

function syncTimers() {
  clearInterval(pulseTimer);
  clearInterval(tickTimer);
  if (retryPulseTimer) clearTimeout(retryPulseTimer);
  pulseTimer = 0;
  tickTimer = 0;
  retryPulseTimer = 0;

  if (!state.enabled) return;

  sendPulse();
  pulseTimer = setInterval(() => {
    if (!state.enabled) return;
    if (state.untilTs > 0 && Date.now() >= state.untilTs) {
      finishExpired();
      return;
    }
    sendPulse();
  }, PULSE_MS);

  if (state.untilTs > 0) {
    tickTimer = setInterval(() => {
      if (!state.enabled) return;
      const now = Date.now();
      if (now >= state.untilTs) {
        finishExpired();
      } else if (state.shown) {
        draw(true);
      } else if (desk.settings.island !== '0' || desk.settings.bar !== '0' || computeTileSub(now) !== lastTileSub) {
        draw(false);
      }
    }, 1000);
  }
}

function finishExpired() {
  pulseSession += 1;
  state.enabled = false;
  state.pulseStatus = 'idle';
  state.pulseFailCount = 0;
  state.pulseError = '';
  state.untilTs = 0;
  state.totalMs = 0;
  saveState();
  syncTimers();
  draw(true);
  desk.notify({
    title: t('防息屏已自动结束', 'Keep Awake finished'),
    sub: t('系统已恢复正常自动息屏与休眠设置', 'Normal display sleep settings restored'),
    icon: 'EC32',
  });
}

function setEnabled(on) {
  pulseSession += 1;
  state.enabled = !!on;
  state.pulseFailCount = 0;
  state.pulseError = '';
  if (state.enabled) {
    state.pulseStatus = 'pending';
    const p = presetByKey(state.preset);
    if (p.mins > 0) {
      state.totalMs = p.mins * 60 * 1000;
      state.untilTs = Date.now() + state.totalMs;
    } else {
      state.totalMs = 0;
      state.untilTs = 0;
    }
  } else {
    state.pulseStatus = 'idle';
    state.untilTs = 0;
    state.totalMs = 0;
  }
  saveState();
  syncTimers();
  draw(true);
}

desk.on('act', ({ act, text }) => {
  if (act === 'toggle' || act === 'power') {
    const wantOn = text === '1' ? true : text === '0' ? false : !state.enabled;
    setEnabled(wantOn);
    return;
  }
  if (act === 'preset') {
    const p = presetByLabel(text);
    state.preset = p.key;
    if (state.enabled) {
      if (p.mins > 0) {
        state.totalMs = p.mins * 60 * 1000;
        state.untilTs = Date.now() + state.totalMs;
      } else {
        state.totalMs = 0;
        state.untilTs = 0;
      }
      syncTimers();
    }
    saveState();
    draw(true);
    return;
  }
  if (act === 'refresh') {
    if (hasPendingPlanWrites()) {
      pendingPlanRefresh = true;
      state.loading = true;
      draw(true);
    } else {
      refreshPlans(false);
    }
    return;
  }
  if (act && act.startsWith('plan:')) {
    const idx = Number(act.slice(5));
    const plan = state.plans[idx];
    if (!plan || plan.active) return;
    if (!GUID_RE.test(plan.guid)) return;
    planGen += 1;
    state.plans.forEach((p, i) => { p.active = i === idx; });
    state.activeGuid = plan.guid;
    state.planError = '';
    draw(true);
    enqueuePlanSwitch(plan.guid);
  }
});

desk.on('set', () => {
  if (state.enabled) sendPulse();
  draw(true);
});

desk.on('theme', () => draw(true));

desk.on('show', () => {
  state.shown = true;
  if (!hasPendingPlanWrites()) {
    refreshPlans(false);
  } else {
    pendingPlanRefresh = true;
  }
});

desk.on('hide', () => {
  state.shown = false;
});

syncTimers();
draw(true);
refreshPlans(true);
