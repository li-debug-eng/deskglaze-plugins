// DeskGlaze 防息屏（Keep Awake）+ 电源计划快切插件（纯本地运行，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\caff.ps1"';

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
  untilTs: Number(saved.untilTs) || 0,
  totalMs: Number(saved.totalMs) || 0,
  preset: saved.preset || '30m',
  plans: [],
  activeGuid: '',
  loading: false,
  shown: false,
};

let tickTimer = 0;
let pulseTimer = 0;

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

function draw(includePanel = true) {
  const now = Date.now();
  const timed = state.enabled && state.untilTs > 0;
  const leftMs = timed ? Math.max(0, state.untilTs - now) : 0;

  const tileSub = state.enabled
    ? (timed ? shortRemain(leftMs) : t('保持唤醒中', 'Keeping awake'))
    : activePlanName();

  desk.control({
    text: tileSub,
    icon: 'EC32',
    check: state.enabled,
    act: 'toggle',
  });

  if (desk.settings.bar !== '0') {
    desk.bar({
      icon: 'EC32',
      text: '',
      color: state.enabled ? 'FF9F0A' : undefined,
    });
  } else {
    desk.bar(null);
  }

  // 灵动岛状态指示：passive 等级缩成旁边小圆点，不抢占音乐歌词主胶囊
  if (state.enabled && desk.settings.island !== '0') {
    const isle = {
      text: timed ? t(`防息屏 ${formatRemain(leftMs)}`, `Awake ${formatRemain(leftMs)}`) : t('防息屏已开启', 'Keeping awake'),
      sub: desk.settings.keep_display === '0' ? t('仅阻止休眠', 'Sleep prevented') : t('阻止息屏与休眠', 'Display & sleep prevented'),
      icon: 'EC32',
      color: 'FF9F0A',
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

  const swSub = !state.enabled
    ? t('开启后阻止自动息屏与休眠', 'Prevent display sleep & standby')
    : timed
      ? t(`剩余 ${formatRemain(leftMs)} · 到时自动关闭`, `${formatRemain(leftMs)} remaining`)
      : t('持续生效中 · 需手动关闭', 'Active indefinitely');

  els.push({
    tag: 'switch',
    text: t('保持唤醒（防息屏）', 'Keep Awake'),
    sub: swSub,
    icon: 'EC32',
    check: state.enabled,
    act: 'power',
    bold: true,
    color: state.enabled ? 'FF9F0A' : undefined,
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
    state.plans.forEach((p, idx) => {
      const row = {
        tag: 'row',
        text: p.name,
        right: p.active ? t('当前', 'Active') : t('切换', 'Use'),
        icon: planIcon(p.name),
        bold: !!p.active,
        act: `plan:${idx}`,
      };
      if (p.active) row.color = '0A84FF';
      els.push(row);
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

async function runCaff(args, timeout = 10) {
  const out = await desk.run(`${PS} ${args}`, { timeout });
  const line = out.trim().split(/\r?\n/).pop() || '{}';
  return JSON.parse(line);
}

async function refreshPlans(silent = false) {
  if (!silent) {
    state.loading = true;
    draw(true);
  }
  try {
    const res = await runCaff('status', 10);
    if (Array.isArray(res.plans)) state.plans = res.plans;
    if (res.active) state.activeGuid = res.active;
  } catch (e) {
    console.error('caff status failed:', e);
  } finally {
    state.loading = false;
    draw(true);
  }
}

function sendPulse() {
  if (!state.enabled) return;
  const keepDisp = desk.settings.keep_display === '0' ? '0' : '1';
  runCaff(`pulse ${keepDisp}`, 8).catch((e) => console.error('caff pulse failed:', e));
}

function syncTimers() {
  clearInterval(pulseTimer);
  clearInterval(tickTimer);
  pulseTimer = 0;
  tickTimer = 0;

  if (!state.enabled) return;

  sendPulse();
  pulseTimer = setInterval(() => {
    if (!state.enabled) return;
    if (state.untilTs > 0 && Date.now() >= state.untilTs) {
      finishExpired();
      return;
    }
    sendPulse();
  }, 30000);

  if (state.untilTs > 0) {
    tickTimer = setInterval(() => {
      if (!state.enabled) return;
      if (Date.now() >= state.untilTs) {
        finishExpired();
      } else if (state.shown) {
        draw(true);
      } else if (desk.settings.island !== '0') {
        draw(false);
      }
    }, 1000);
  }
}

function finishExpired() {
  state.enabled = false;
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
  state.enabled = !!on;
  if (state.enabled) {
    const p = presetByKey(state.preset);
    if (p.mins > 0) {
      state.totalMs = p.mins * 60 * 1000;
      state.untilTs = Date.now() + state.totalMs;
    } else {
      state.totalMs = 0;
      state.untilTs = 0;
    }
  } else {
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
    refreshPlans(false);
    return;
  }
  if (act && act.startsWith('plan:')) {
    const idx = Number(act.slice(5));
    const plan = state.plans[idx];
    if (!plan || plan.active) return;
    if (!/^[0-9a-fA-F-]{36}$/.test(plan.guid)) return;
    state.plans.forEach((p, i) => { p.active = i === idx; });
    state.activeGuid = plan.guid;
    draw(true);
    runCaff(`plan ${plan.guid}`, 10)
      .then(() => setTimeout(() => refreshPlans(true), 250))
      .catch((e) => console.error('switch plan failed:', e));
  }
});

desk.on('set', () => {
  if (state.enabled) sendPulse();
  draw(true);
});

desk.on('show', () => {
  state.shown = true;
  refreshPlans(false);
});

desk.on('hide', () => {
  state.shown = false;
});

syncTimers();
draw(true);
refreshPlans(true);
