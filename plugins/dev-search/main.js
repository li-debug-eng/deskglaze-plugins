// DeskGlaze 应用面板开发者搜索扩展（无顶栏占用，通过快捷键打开应用面板搜索即用，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\dev.ps1"';

function t(zh, en) {
  return EN ? en : zh;
}

const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const B64U_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

let pendingKill = null; // { token, pid, port, name, fullName, addr, startTicks, expiresAt }
let lastKillNotice = '';
let cachedIps = []; // 供面板展开查看已返回的网卡 IP
let cachedIpsTotal = 0;
let killSeq = 0;
const inFlight = {};
const armedCandidates = {}; // token -> candidate

function isKillAllowed() {
  return desk.settings.allow_kill === '1';
}

function getDefaultPwdLen() {
  const n = Math.round(Number(desk.settings.pwd_len) || 16);
  return Math.max(8, Math.min(64, n));
}

function clearKillState() {
  pendingKill = null;
  for (const k of Object.keys(armedCandidates)) {
    delete armedCandidates[k];
  }
}

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    let cp = str.charCodeAt(i);
    if (cp >= 0xD800 && cp <= 0xDBFF) {
      if (i + 1 < str.length) {
        const lo = str.charCodeAt(i + 1);
        if (lo >= 0xDC00 && lo <= 0xDFFF) {
          cp = ((cp - 0xD800) << 10) + (lo - 0xDC00) + 0x10000;
          i++;
        } else {
          cp = 0xFFFD;
        }
      } else {
        cp = 0xFFFD;
      }
    } else if (cp >= 0xDC00 && cp <= 0xDFFF) {
      cp = 0xFFFD;
    }

    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
    else if (cp < 0x10000) out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    else out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
  }
  return out;
}

function encodeArg(str) {
  const bytes = utf8Bytes(String(str || ''));
  let out = 'b64:';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const has1 = i + 1 < bytes.length;
    const has2 = i + 2 < bytes.length;
    const b1 = has1 ? bytes[i + 1] : 0;
    const b2 = has2 ? bytes[i + 2] : 0;
    out += B64U_CHARS[b0 >> 2];
    out += B64U_CHARS[((b0 & 3) << 4) | (b1 >> 4)];
    if (has1) out += B64U_CHARS[((b1 & 15) << 2) | (b2 >> 6)];
    if (has2) out += B64U_CHARS[b2 & 63];
  }
  return out;
}

function drawPanel() {
  desk.bar(null);
  const els = [];

  if (pendingKill && (!isKillAllowed() || pendingKill.expiresAt <= Date.now())) {
    pendingKill = null;
  }

  if (pendingKill) {
    els.push({
      tag: 'title',
      text: t('确认结束进程', 'Confirm Termination'),
      icon: 'E7BA',
    });
    // 进程名、PID、端口各自独立成行，避免长进程名或长 IPv6 地址遮挡 PID/端口
    els.push({
      tag: 'row',
      text: pendingKill.name,
      sub: t('目标进程名（确认时将复检完整镜像名与创建时间）', 'Target process (full name & creation time re-checked)'),
      icon: 'E711',
      bold: true,
    });
    els.push({
      tag: 'row',
      text: `PID ${pendingKill.pid}`,
      sub: t('将复检当前用户、桌面会话与系统关键进程标记', 'Re-validates owner, session & critical process flag'),
      icon: 'E8D7',
    });
    els.push({
      tag: 'row',
      text: t(`端口 :${pendingKill.port}`, `Port :${pendingKill.port}`),
      sub: `${pendingKill.addr} · ${t('TCP 监听地址（确认时复检端口归属）', 'TCP listener (port ownership re-checked)')}`,
      icon: 'E968',
    });
    els.push({
      tag: 'columns',
      items: [
        [{ tag: 'button', text: t('确认结束', 'Terminate'), icon: 'E711', check: true, act: `confirmkill:${pendingKill.token}` }],
        [{ tag: 'button', text: t('取消', 'Cancel'), icon: 'E72B', act: 'cancelkill' }],
      ],
    });
    els.push({ tag: 'gap' });
  }

  if (lastKillNotice) {
    els.push({
      tag: 'row',
      text: lastKillNotice,
      icon: 'E946',
      bold: true,
    });
  }

  if (cachedIps.length > 0) {
    els.push({
      tag: 'title',
      text: t('本机网络地址', 'Local Network Addresses'),
      icon: 'E968',
    });
    for (const x of cachedIps) {
      els.push({
        tag: 'row',
        text: x.ip,
        sub: `${x.iface} · IPv${x.v || 4}`,
        icon: 'E968',
      });
    }
    if (cachedIpsTotal > cachedIps.length) {
      els.push({
        tag: 'text',
        text: t(
          `仅显示前 ${cachedIps.length} 个（共检测到 ${cachedIpsTotal} 个，上限 24 个，可用 ip4 / ip6 筛选）`,
          `Showing first ${cachedIps.length} of ${cachedIpsTotal} (capped at 24; use ip4 / ip6 to filter)`
        ),
        dim: true,
      });
    }
    els.push({ tag: 'gap' });
  }

  els.push({ tag: 'title', text: t('开发搜索用法速查', 'Dev Search Cheat Sheet'), icon: 'E943' });
  els.push({ tag: 'row', text: t('= 2560/1.5  或  0xff', '= 2560/1.5  or  0xff'), sub: t('算式求值与十/十六/二进制互转（回车复制）', 'Math & radix converter (Enter to copy)'), icon: 'E8EF' });
  els.push({ tag: 'row', text: t('ts  或  ts 1766770000', 'ts  or  ts 1766770000'), sub: t('当前时间戳、时间戳 ↔ 日期互转', 'Unix timestamp converter'), icon: 'E823' });
  els.push({
    tag: 'row',
    text: isKillAllowed()
      ? t('port 8080  或  kill 3000', 'port 8080  or  kill 3000')
      : t('port 8080  或  port node', 'port 8080  or  port node'),
    sub: isKillAllowed()
      ? t('查看监听端口；kill 需精确匹配并二次确认', 'Inspect ports; kill requires exact target & confirmation')
      : t('查看 TCP 监听端口与 PID（可在设置中开启 kill）', 'Inspect TCP listening ports (enable kill in settings)'),
    icon: 'E968',
  });
  els.push({ tag: 'row', text: 'b64 / b64d / url / urld', sub: t('UTF-8 Base64 与 URL 编解码', 'UTF-8 Base64 & URL encode/decode'), icon: 'E943' });
  els.push({ tag: 'row', text: t('#0A84FF  或  rgb(10,132,255)', '#0A84FF  or  rgb(10,132,255)'), sub: t('HEX ↔ RGB ↔ HSL 颜色互转', 'HEX / RGB / HSL color converter'), icon: 'E790' });
  els.push({ tag: 'row', text: 'uuid / pwd / ip / ip4 / ip6', sub: t('系统加密随机密码、UUID v4、本机 IPv4/IPv6', 'CSPRNG password, UUID v4, local IPv4/IPv6'), icon: 'E8D7' });

  desk.panel(els);
}

// ---------- 安全数学表达式解析器（遵循标准优先级：-2^2 = -4，2^-3 = 0.125） ----------
function parseExactRadixLiteral(raw) {
  const s = raw.trim();
  const m = s.match(/^([+-])?(0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+)$/);
  if (!m) return null;
  const neg = m[1] === '-';
  const lit = m[2].replace(/_/g, '');
  if (lit.length <= 2 || lit.length > 130) return null;
  try {
    if (typeof BigInt === 'function') {
      let bi = BigInt(lit);
      if (neg) bi = -bi;
      const dec = bi.toString(10);
      const absBi = bi < 0n ? -bi : bi;
      const sign = bi < 0n ? '-' : '';
      const hex = `${sign}0x${absBi.toString(16).toUpperCase()}`;
      const bin = absBi <= 0xFFFFn ? `${sign}0b${absBi.toString(2)}` : null;
      return { dec, hex, bin };
    }
  } catch {
    return null;
  }
  const base = lit[1].toLowerCase() === 'x' ? 16 : lit[1].toLowerCase() === 'b' ? 2 : 8;
  const num = parseInt(lit.slice(2), base);
  if (!Number.isSafeInteger(num)) return null;
  const signed = neg ? -num : num;
  return {
    dec: String(signed),
    hex: (signed < 0 ? '-0x' : '0x') + Math.abs(signed).toString(16).toUpperCase(),
    bin: Math.abs(signed) <= 0xFFFF ? (signed < 0 ? '-0b' : '0b') + Math.abs(signed).toString(2) : null,
  };
}

function evalMath(raw) {
  const s = raw.trim().replace(/\^/g, '**').replace(/×/g, '*').replace(/÷/g, '/');
  if (!s || s.length > 120) return null;

  const tokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '0' && i + 1 < s.length && (s[i + 1] === 'x' || s[i + 1] === 'X')) {
      let j = i + 2;
      while (j < s.length && /[0-9a-fA-F_]/.test(s[j])) j++;
      const hex = s.slice(i + 2, j).replace(/_/g, '');
      if (!hex) return null;
      const v = parseInt(hex, 16);
      if (!Number.isSafeInteger(v)) return null;
      tokens.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (ch === '0' && i + 1 < s.length && (s[i + 1] === 'b' || s[i + 1] === 'B')) {
      let j = i + 2;
      while (j < s.length && /[01_]/.test(s[j])) j++;
      const bin = s.slice(i + 2, j).replace(/_/g, '');
      if (!bin) return null;
      const v = parseInt(bin, 2);
      if (!Number.isSafeInteger(v)) return null;
      tokens.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (ch === '0' && i + 1 < s.length && (s[i + 1] === 'o' || s[i + 1] === 'O')) {
      let j = i + 2;
      while (j < s.length && /[0-7_]/.test(s[j])) j++;
      const oct = s.slice(i + 2, j).replace(/_/g, '');
      if (!oct) return null;
      const v = parseInt(oct, 8);
      if (!Number.isSafeInteger(v)) return null;
      tokens.push({ t: 'num', v });
      i = j;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      let j = i;
      while (j < s.length && /[0-9._eE]/.test(s[j])) {
        if ((s[j] === 'e' || s[j] === 'E') && j + 1 < s.length && (s[j + 1] === '+' || s[j + 1] === '-')) j += 2;
        else j++;
      }
      const num = Number(s.slice(i, j).replace(/_/g, ''));
      if (!Number.isFinite(num)) return null;
      tokens.push({ t: 'num', v: num });
      i = j;
      continue;
    }
    if (/[a-zA-Z]/.test(ch)) {
      let j = i;
      while (j < s.length && /[a-zA-Z0-9]/.test(s[j])) j++;
      tokens.push({ t: 'id', v: s.slice(i, j).toLowerCase() });
      i = j;
      continue;
    }
    if (ch === '*' && s[i + 1] === '*') {
      tokens.push({ t: 'op', v: '**' });
      i += 2;
      continue;
    }
    if ('+-*/%(),'.includes(ch)) {
      tokens.push({ t: 'op', v: ch });
      i++;
      continue;
    }
    return null;
  }

  let pos = 0;
  const peek = () => tokens[pos];
  const next = () => tokens[pos++];

  const FUNCS = {
    sqrt: Math.sqrt, abs: Math.abs, round: Math.round, floor: Math.floor, ceil: Math.ceil,
    sin: Math.sin, cos: Math.cos, tan: Math.tan, log: Math.log, log2: Math.log2, log10: Math.log10,
    min: Math.min, max: Math.max, pow: Math.pow,
  };
  const CONSTS = { pi: Math.PI, e: Math.E };

  function parseExpr() {
    let left = parseTerm();
    while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseTerm() {
    let left = parseUnary();
    while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/' || peek().v === '%')) {
      const op = next().v;
      const right = parseUnary();
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }
  function parseUnary() {
    if (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePower();
  }
  function parsePower() {
    let base = parsePrimary();
    if (peek() && peek().t === 'op' && peek().v === '**') {
      next();
      base = Math.pow(base, parseUnary());
    }
    return base;
  }
  function parsePrimary() {
    const tk = peek();
    if (!tk) throw new Error('eof');
    if (tk.t === 'num') { next(); return tk.v; }
    if (tk.t === 'id') {
      next();
      if (tk.v in CONSTS) return CONSTS[tk.v];
      if (tk.v in FUNCS && peek() && peek().t === 'op' && peek().v === '(') {
        next();
        const args = [];
        if (!(peek() && peek().t === 'op' && peek().v === ')')) {
          args.push(parseExpr());
          while (peek() && peek().t === 'op' && peek().v === ',') {
            next();
            args.push(parseExpr());
          }
        }
        if (!peek() || peek().v !== ')') throw new Error('paren');
        next();
        return FUNCS[tk.v](...args);
      }
      throw new Error('id');
    }
    if (tk.t === 'op' && tk.v === '(') {
      next();
      const v = parseExpr();
      if (!peek() || peek().v !== ')') throw new Error('paren');
      next();
      return v;
    }
    throw new Error('tok');
  }

  try {
    const val = parseExpr();
    if (pos !== tokens.length || !Number.isFinite(val)) return null;
    return val;
  } catch {
    return null;
  }
}

function fmtNum(v) {
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toPrecision(12)));
}

// ---------- 严格 UTF-8 Base64（拒绝畸形填充、尾随脏比特与 UTF-16 代理码点） ----------
function bytesToUtf8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xE0) === 0xC0) {
      if (i >= bytes.length || (bytes[i] & 0xC0) !== 0x80) throw new Error('utf8');
      const cp = ((b0 & 0x1F) << 6) | (bytes[i++] & 0x3F);
      if (cp < 0x80) throw new Error('utf8');
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xF0) === 0xE0) {
      if (i + 1 >= bytes.length || (bytes[i] & 0xC0) !== 0x80 || (bytes[i + 1] & 0xC0) !== 0x80) throw new Error('utf8');
      const cp = ((b0 & 0x0F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
      if (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF)) throw new Error('utf8');
      out += String.fromCharCode(cp);
    } else if ((b0 & 0xF8) === 0xF0) {
      if (i + 2 >= bytes.length || (bytes[i] & 0xC0) !== 0x80 || (bytes[i + 1] & 0xC0) !== 0x80 || (bytes[i + 2] & 0xC0) !== 0x80) throw new Error('utf8');
      const cp = ((b0 & 0x07) << 18) | ((bytes[i++] & 0x3F) << 12) | ((bytes[i++] & 0x3F) << 6) | (bytes[i++] & 0x3F);
      if (cp < 0x10000 || cp > 0x10FFFF) throw new Error('utf8');
      out += String.fromCodePoint(cp);
    } else {
      throw new Error('utf8');
    }
  }
  return out;
}

function b64Encode(str) {
  const bytes = utf8Bytes(str);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b = i + 1 < bytes.length ? bytes[i + 1] : 0, c = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const n = (a << 16) | (b << 8) | c;
    out += B64_CHARS[(n >> 18) & 63] + B64_CHARS[(n >> 12) & 63]
      + (i + 1 < bytes.length ? B64_CHARS[(n >> 6) & 63] : '=')
      + (i + 2 < bytes.length ? B64_CHARS[n & 63] : '=');
  }
  return out;
}

function b64Decode(b64) {
  const trimmed = String(b64 || '').replace(/\s+/g, '');
  if (!trimmed) return null;
  const isStd = /^[A-Za-z0-9+/]+={0,2}$/.test(trimmed);
  const isUrl = /^[A-Za-z0-9_-]+={0,2}$/.test(trimmed);
  if (!isStd && !isUrl) return null;
  const hasPad = trimmed.includes('=');
  if (hasPad && trimmed.length % 4 !== 0) return null;
  if (!hasPad && trimmed.length % 4 === 1) return null;

  const norm = isUrl ? trimmed.replace(/-/g, '+').replace(/_/g, '/') : trimmed;
  const padded = hasPad ? norm : norm + '='.repeat((4 - (norm.length % 4)) % 4);
  const bytes = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c1 = B64_CHARS.indexOf(padded[i]);
    const c2 = B64_CHARS.indexOf(padded[i + 1]);
    const isPad3 = padded[i + 2] === '=';
    const isPad4 = padded[i + 3] === '=';
    if (isPad3 && !isPad4) return null;
    if ((isPad3 || isPad4) && i + 4 !== padded.length) return null;
    const c3 = isPad3 ? -2 : B64_CHARS.indexOf(padded[i + 2]);
    const c4 = isPad4 ? -2 : B64_CHARS.indexOf(padded[i + 3]);
    if (c1 < 0 || c2 < 0 || c3 === -1 || c4 === -1) return null;
    if (isPad3 && (c2 & 0x0F) !== 0) return null;
    if (!isPad3 && isPad4 && (c3 & 0x03) !== 0) return null;
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) bytes.push(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) bytes.push(((c3 & 3) << 6) | c4);
  }
  try { return bytesToUtf8(bytes); } catch { return null; }
}

// ---------- 严格日历日期与时间戳格式化 ----------
function fmtLocalDate(d) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function parseStrictDate(arg) {
  const m = arg.match(
    /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s](\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.(\d{1,9}))?)?)?(Z|[+-]\d{2}:?\d{2})?$/i
  );
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const day = Number(m[3]);
  const hr = m[4] !== undefined ? Number(m[4]) : 0;
  const mi = m[5] !== undefined ? Number(m[5]) : 0;
  const se = m[6] !== undefined ? Number(m[6]) : 0;
  const ms = m[7] !== undefined ? Number(m[7].slice(0, 3).padEnd(3, '0')) : 0;
  const tz = m[8] || '';

  if (mo < 1 || mo > 12 || day < 1 || day > 31 || hr > 23 || mi > 59 || se > 59) return null;

  // 先以 UTC 校验实际日历年月日（防止 2026-02-31 自动进位）
  const checkUtc = new Date(Date.UTC(y, mo - 1, day, hr, mi, se, ms));
  if (
    checkUtc.getUTCFullYear() !== y ||
    checkUtc.getUTCMonth() !== mo - 1 ||
    checkUtc.getUTCDate() !== day
  ) {
    return null;
  }

  if (!tz) {
    const local = new Date(y, mo - 1, day, hr, mi, se, ms);
    return Number.isNaN(local.getTime()) ? null : local;
  }
  if (tz.toUpperCase() === 'Z') {
    return checkUtc;
  }
  const tzSign = tz[0] === '+' ? 1 : -1;
  const tzDigits = tz.slice(1).replace(':', '');
  const tzH = Number(tzDigits.slice(0, 2));
  const tzM = Number(tzDigits.slice(2, 4));
  if (tzH > 23 || tzM > 59) return null;
  const offsetMs = tzSign * (tzH * 60 + tzM) * 60 * 1000;
  return new Date(checkUtc.getTime() - offsetMs);
}

// ---------- 颜色转换 ----------
function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b);
  let h = 0, s = 0;
  const l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  return `hsl(${Math.round(h * 360)}, ${Math.round(s * 100)}%, ${Math.round(l * 100)}%)`;
}

function parseColor(q) {
  let m = q.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/);
  if (m) {
    let h = m[1];
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    const hex = `#${h.toUpperCase()}`;
    return [
      { text: `rgb(${r}, ${g}, ${b})`, sub: `${hex} · ${t('回车复制 RGB', 'Copy RGB')}`, icon: 'E790', copy: `rgb(${r}, ${g}, ${b})` },
      { text: rgbToHsl(r, g, b), sub: `${hex} · ${t('回车复制 HSL', 'Copy HSL')}`, icon: 'E790', copy: rgbToHsl(r, g, b) },
    ];
  }
  m = q.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (m) {
    const r = Number(m[1]), g = Number(m[2]), b = Number(m[3]);
    if (r <= 255 && g <= 255 && b <= 255) {
      const hex = '#' + [r, g, b].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
      return [
        { text: hex, sub: `rgb(${r}, ${g}, ${b}) · ${t('回车复制 HEX', 'Copy HEX')}`, icon: 'E790', copy: hex },
        { text: rgbToHsl(r, g, b), sub: `${hex} · ${t('回车复制 HSL', 'Copy HSL')}`, icon: 'E790', copy: rgbToHsl(r, g, b) },
      ];
    }
  }
  return null;
}

function localizeHelperError(code) {
  switch (code) {
    case 'helper_unavailable':
      return t('PowerShell 环境受限，本地辅助脚本不可用', 'PowerShell environment restricted; helper unavailable');
    case 'tcp_table_failed':
      return t('读取系统 TCP 监听表失败', 'Failed to read system TCP listener table');
    default:
      return t('本地辅助脚本查询失败，请重试', 'Local helper query failed; please retry');
  }
}

function localizeKillError(code) {
  switch (code) {
    case 'helper_unavailable':
      return t('PowerShell 环境受限，无法执行进程操作', 'PowerShell environment restricted; helper unavailable');
    case 'invalid_pid':
    case 'invalid_port':
    case 'invalid_identity':
      return t('进程标识无效', 'Invalid process target');
    case 'identity_mismatch':
      return t('进程完整名称已变化，已中止操作', 'Process identity changed; aborted');
    case 'protected_process':
      return t('受保护的系统或核心进程，已拒绝结束', 'Protected system/core process; refused');
    case 'wrong_session':
      return t('目标不在当前桌面会话中，已拒绝结束', 'Target is outside current session; refused');
    case 'not_current_user':
      return t('目标不属于当前用户，已拒绝结束', 'Target is not owned by current user; refused');
    case 'critical_process':
      return t('系统关键进程，已拒绝结束', 'Windows critical process; refused');
    case 'process_not_found':
      return t('进程已退出或不存在', 'Process already exited');
    case 'pid_reused':
      return t('PID 已被其他进程复用，已中止操作', 'PID was reused by another process; aborted');
    case 'port_not_owned':
      return t('该进程已不再监听原端口，已中止操作', 'Process no longer owns the target port; aborted');
    case 'tcp_table_failed':
      return t('无法复检端口归属，已中止操作', 'Could not verify port ownership; aborted');
    case 'access_denied':
      return t('权限不足，无法结束该进程', 'Access denied');
    default:
      return t('结束进程失败', 'Failed to terminate process');
  }
}

function runDev(args, timeout = 8, dedupKey = '') {
  if (dedupKey && inFlight[dedupKey]) {
    return inFlight[dedupKey];
  }
  const p = (async () => {
    const out = await desk.run(`${PS} ${args}`, { timeout });
    const lines = String(out || '').trim().split(/\r?\n/).filter(Boolean);
    if (lines.length === 0) throw new Error('empty_output');
    const res = JSON.parse(lines[lines.length - 1]);
    if (!res || typeof res !== 'object') throw new Error('invalid_json');
    return res;
  })();
  if (dedupKey) {
    inFlight[dedupKey] = p;
    // 使用 then(cleanup, cleanup) 避免 finally 产生未处理 Promise 拒绝
    const cleanup = () => { delete inFlight[dedupKey]; };
    p.then(cleanup, cleanup);
  }
  return p;
}

function pruneArmedCandidates() {
  const now = Date.now();
  for (const k of Object.keys(armedCandidates)) {
    if (armedCandidates[k].expiresAt <= now) delete armedCandidates[k];
  }
}

function helperFailureRow(code) {
  return [{
    text: localizeHelperError(code),
    sub: t('请检查系统 PowerShell 策略或稍后重试', 'Check PowerShell environment or try again'),
    icon: 'E7BA',
  }];
}

// ---------- 主搜索入口 ----------
desk.on('search', async ({ q }) => {
  const s = (q || '').trim();
  if (!s) return [];
  const lo = s.toLowerCase();

  // 1. 速查帮助（不使用单字符 ?，避免干扰普通搜索）
  if (lo === 'dev' || lo === 'dev?' || lo === 'dev help') {
    return [
      { text: t('= 2560/1.5  或  0xff', '= 2560/1.5  or  0xff'), sub: t('算式求值 & 进制互转', 'Math & radix'), icon: 'E8EF', open: ':plugin:dev-search' },
      { text: t('ts  或  ts 1766770000', 'ts  or  ts 1766770000'), sub: t('Unix 时间戳 ↔ 日期时间', 'Timestamp converter'), icon: 'E823', open: ':plugin:dev-search' },
      { text: t('port 8080  或  kill 3000', 'port 8080  or  kill 3000'), sub: t('端口查询与二次确认结束进程', 'Port inspect / confirmed kill'), icon: 'E968', open: ':plugin:dev-search' },
      { text: 'b64 / b64d / url / urld', sub: t('Base64 & URL 编解码', 'Base64 / URL'), icon: 'E943', open: ':plugin:dev-search' },
      { text: 'uuid / pwd / ip / #0A84FF', sub: t('UUID、加密随机密码、IPv4/IPv6、颜色转换', 'UUID / CSPRNG pwd / IP / color'), icon: 'E8D7', open: ':plugin:dev-search' },
    ];
  }

  // 2. 颜色转换
  const col = parseColor(s);
  if (col) return col;

  // 3. UUID v4（系统 CSPRNG）
  if (lo === 'uuid') {
    try {
      const res = await runDev('rand uuid', 8, 'rand:uuid');
      if (res.ok !== true || typeof res.uuid !== 'string') return helperFailureRow(res.error);
      const u = res.uuid;
      return [
        { text: u, sub: t('UUID v4（小写）· 回车复制', 'UUID v4 (lowercase) · Copy'), icon: 'E8D7', copy: u },
        { text: u.toUpperCase(), sub: t('UUID v4（大写）· 回车复制', 'UUID v4 (uppercase) · Copy'), icon: 'E8D7', copy: u.toUpperCase() },
        { text: u.replace(/-/g, ''), sub: t('UUID v4（无连字符）· 回车复制', 'UUID v4 (compact) · Copy'), icon: 'E8D7', copy: u.replace(/-/g, '') },
      ];
    } catch {
      console.error('dev rand uuid failed');
      return helperFailureRow('exec_failed');
    }
  }

  // 4. 随机密码（系统 CSPRNG，裸 pwd 使用设置长度，显式 pwd <数字> 优先使用输入长度）
  const pwdMatch = lo.match(/^pwd(?:\s+(\d{1,3}))?$/);
  if (pwdMatch) {
    const rawLen = pwdMatch[1] ? Number(pwdMatch[1]) : getDefaultPwdLen();
    const len = Math.max(8, Math.min(64, rawLen));
    try {
      const res = await runDev(`rand pwd ${len}`, 8, `rand:pwd:${len}`);
      if (res.ok !== true || typeof res.strong !== 'string' || typeof res.alnum !== 'string') {
        return helperFailureRow(res.error);
      }
      return [
        { text: res.strong, sub: t(`${len} 位随机密码（含符号，CSPRNG）· 回车复制`, `${len}-char password (symbols, CSPRNG) · Copy`), icon: 'E8D7', copy: res.strong },
        { text: res.alnum, sub: t(`${len} 位随机密码（字母+数字，CSPRNG）· 回车复制`, `${len}-char alphanumeric (CSPRNG) · Copy`), icon: 'E8D7', copy: res.alnum },
      ];
    } catch {
      console.error('dev rand pwd failed');
      return helperFailureRow('exec_failed');
    }
  }

  // 5. 时间戳转换（支持 ts 0、秒/毫秒时间戳与严格日历日期校验）
  if (lo === 'ts' || lo.startsWith('ts ')) {
    const arg = s.slice(2).trim();
    if (!arg) {
      const now = new Date();
      const sec = String(Math.floor(now.getTime() / 1000));
      const ms = String(now.getTime());
      const loc = fmtLocalDate(now);
      return [
        { text: sec, sub: t(`当前 Unix 时间戳（秒）· ${loc}`, `Unix seconds · ${loc}`), icon: 'E823', copy: sec },
        { text: ms, sub: t('当前 Unix 时间戳（毫秒）· 回车复制', 'Unix milliseconds · Copy'), icon: 'E823', copy: ms },
        { text: loc, sub: t('当前本地时间 · 回车复制', 'Local time · Copy'), icon: 'E823', copy: loc },
        { text: now.toISOString(), sub: t('当前 ISO 8601 (UTC) · 回车复制', 'ISO 8601 UTC · Copy'), icon: 'E823', copy: now.toISOString() },
      ];
    }
    if (/^\d{1,13}$/.test(arg)) {
      const num = Number(arg);
      const ms = arg.length <= 10 ? num * 1000 : num;
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        const loc = fmtLocalDate(d);
        return [
          { text: loc, sub: t(`本地时间 (${arg}) · 回车复制`, `Local time (${arg}) · Copy`), icon: 'E823', copy: loc },
          { text: d.toISOString(), sub: t('UTC ISO 8601 · 回车复制', 'UTC ISO 8601 · Copy'), icon: 'E823', copy: d.toISOString() },
        ];
      }
    } else {
      const d = parseStrictDate(arg);
      if (d) {
        const sec = String(Math.floor(d.getTime() / 1000));
        const ms = String(d.getTime());
        return [
          { text: sec, sub: t(`${fmtLocalDate(d)} → 秒级时间戳 · 复制`, 'Unix seconds · Copy'), icon: 'E823', copy: sec },
          { text: ms, sub: t('毫秒级时间戳 · 回车复制', 'Unix milliseconds · Copy'), icon: 'E823', copy: ms },
        ];
      }
    }
    return [];
  }

  // 6. Base64 & URL 编解码（安全处理孤立 UTF-16 代理码点）
  if (lo.startsWith('b64 ') && s.length > 4) {
    const enc = b64Encode(s.slice(4));
    return [{ text: enc, sub: t('Base64 编码结果 · 回车复制', 'Base64 encoded · Copy'), icon: 'E943', copy: enc }];
  }
  if (lo.startsWith('b64d ') && s.length > 5) {
    const rawB64 = s.slice(5).trim();
    const dec = b64Decode(rawB64);
    if (dec !== null) return [{ text: dec, sub: t('Base64 解码结果 · 回车复制', 'Base64 decoded · Copy'), icon: 'E943', copy: dec }];
    return [{ text: t('无效的 Base64 或 UTF-8 字符串', 'Invalid Base64 or UTF-8 string'), sub: t('请检查填充与字符格式', 'Check padding and characters'), icon: 'E783' }];
  }
  if (lo.startsWith('url ') && s.length > 4) {
    try {
      const enc = encodeURIComponent(s.slice(4));
      return [{ text: enc, sub: t('URL 编码结果 · 回车复制', 'URL encoded · Copy'), icon: 'E71B', copy: enc }];
    } catch {
      return [{ text: t('包含无法编码的非法字符序列', 'Input contains invalid Unicode sequence'), sub: t('请检查输入字符', 'Check input characters'), icon: 'E783' }];
    }
  }
  if (lo.startsWith('urld ') && s.length > 5) {
    try {
      const dec = decodeURIComponent(s.slice(5).trim());
      return [{ text: dec, sub: t('URL 解码结果 · 回车复制', 'URL decoded · Copy'), icon: 'E71B', copy: dec }];
    } catch {
      return [{ text: t('无效的 URL 编码', 'Invalid URL encoding'), sub: t('请检查 % 转义序列', 'Check percent-encoding'), icon: 'E783' }];
    }
  }

  // 7. 本机网络地址（支持 ip / ip4 / ip6，按默认路由与物理网卡优先）
  if (lo === 'ip' || lo === 'ip4' || lo === 'ip6') {
    const fam = lo === 'ip4' ? 'v4' : lo === 'ip6' ? 'v6' : 'all';
    try {
      const res = await runDev(`ip ${fam}`, 8, `ip:${fam}`);
      if (res.ok !== true || !Array.isArray(res.ips)) return helperFailureRow(res.error);
      const total = Number(res.total) || res.ips.length;
      cachedIps = res.ips;
      cachedIpsTotal = total;
      if (res.ips.length === 0) {
        return [{
          text: lo === 'ip6'
            ? t('未检测到可用的 IPv6 地址', 'No usable IPv6 address found')
            : t('未检测到可用的局域网 IP', 'No usable LAN IP found'),
          icon: 'E968',
        }];
      }
      const hasOverflow = total > 6 || res.ips.length > 6;
      const limit = hasOverflow ? 5 : 6;
      const items = res.ips.slice(0, limit).map((x) => ({
        text: x.ip,
        sub: `${x.iface} · IPv${x.v || 4} · ${t('回车复制 IP', 'Enter to copy IP')}`,
        icon: 'E968',
        copy: x.ip,
      }));
      if (hasOverflow) {
        drawPanel();
        const moreTitle = total > res.ips.length
          ? t(`查看前 ${res.ips.length} / ${total} 个网络地址`, `View ${res.ips.length} of ${total} addresses`)
          : t(`查看全部 ${res.ips.length} 个网络地址`, `View all ${res.ips.length} addresses`);
        items.push({
          text: moreTitle,
          sub: t('可用 ip4 / ip6 筛选，或回车在面板展开', 'Filter with ip4 / ip6 or open panel'),
          icon: 'E968',
          open: ':plugin:dev-search',
        });
      }
      return items;
    } catch {
      console.error('dev ip failed');
      return helperFailureRow('exec_failed');
    }
  }

  // 8. 查端口（只读查询，支持前缀/子串过滤）
  if (lo === 'port' || lo.startsWith('port ') || lo.startsWith('port:')) {
    const rawFilter = s.slice(4).replace(/^[:：\s]+/, '').trim();
    const arg = rawFilter ? `ports ${encodeArg(rawFilter)}` : 'ports';
    try {
      const res = await runDev(arg, 8, arg);
      if (res.ok !== true || !Array.isArray(res.ports)) return helperFailureRow(res.error);
      if (res.ports.length === 0) {
        return [{
          text: rawFilter ? t('未找到匹配的监听端口或进程', 'No matching listening port or process') : t('当前无用户态监听端口', 'No listening ports'),
          sub: t('仅扫描 TCP LISTEN 进程', 'TCP LISTEN processes'),
          icon: 'E968',
        }];
      }
      return res.ports.slice(0, 6).map((p) => ({
        text: `:${p.port}  ${p.name}`,
        sub: `PID ${p.pid} · ${p.addr} · ${t('回车复制 PID', 'Enter to copy PID')}`,
        icon: 'E968',
        copy: String(p.pid),
      }));
    } catch {
      console.error('dev ports failed');
      return helperFailureRow('exec_failed');
    }
  }

  // 9. 结束监听进程（默认关闭，需设置开启 allow_kill；必须精确匹配且在面板二次确认）
  if (lo === 'kill' || lo.startsWith('kill ') || lo.startsWith('kill:')) {
    if (!isKillAllowed()) {
      return [{
        text: t('已关闭结束进程功能', 'Process termination is disabled'),
        sub: t('请在「设置 → 插件 → 开发搜索」中开启「允许结束监听进程」', 'Enable "Allow terminating listeners" in plugin settings'),
        icon: 'E72E',
      }];
    }
    const rawTarget = s.slice(4).replace(/^[:：\s]+/, '').trim();
    if (!rawTarget) {
      return [{
        text: t('请输入精确端口号或完整进程名，例如 kill 3000', 'Enter exact port or full process name, e.g. kill 3000'),
        sub: t('仅允许结束当前用户的非关键监听进程，且需二次确认', 'Current-user non-critical listeners only, with confirmation'),
        icon: 'E968',
      }];
    }
    const arg = `ports-exact ${encodeArg(rawTarget)}`;
    try {
      const res = await runDev(arg, 8, arg);
      // 异步返回后再次复检 allow_kill 开关，防止中途关闭后仍生成候选
      if (!isKillAllowed()) {
        return [{
          text: t('已关闭结束进程功能', 'Process termination is disabled'),
          sub: t('请在插件设置中开启「允许结束监听进程」', 'Enable "Allow terminating listeners" in settings'),
          icon: 'E72E',
        }];
      }
      if (res.ok !== true || !Array.isArray(res.ports)) return helperFailureRow(res.error);
      if (res.ports.length === 0) {
        return [{
          text: t('未找到精确匹配的监听端口或进程', 'No exact listening port or process match'),
          sub: t('kill 仅精确匹配端口号或完整进程名', 'kill requires an exact port number or full process name'),
          icon: 'E968',
        }];
      }
      pruneArmedCandidates();
      const items = [];
      for (const p of res.ports.slice(0, 6)) {
        if (!p.killable || !p.fullName) {
          items.push({
            text: `${p.name} (:${p.port})`,
            sub: `PID ${p.pid} · ${t('系统、非当前用户或无法确认身份的进程，禁止结束', 'Protected, other-user, or unverified process')}`,
            icon: 'E72E',
          });
          continue;
        }
        const token = String(++killSeq);
        armedCandidates[token] = {
          token,
          pid: p.pid,
          port: p.port,
          name: p.name,
          fullName: String(p.fullName),
          addr: p.addr,
          startTicks: String(p.startTicks || ''),
          expiresAt: Date.now() + 60000,
        };
        items.push({
          text: t(`结束 ${p.name} (:${p.port})`, `Terminate ${p.name} (:${p.port})`),
          sub: `PID ${p.pid} · ${p.addr}:${p.port} · ${t('回车打开二次确认面板', 'Enter to open confirmation panel')}`,
          icon: 'E711',
          act: `armkill:${token}`,
        });
      }
      return items;
    } catch {
      console.error('dev kill-lookup failed');
      return helperFailureRow('exec_failed');
    }
  }

  // 10. 算式计算 & 进制转换
  const isExplicitEq = s.startsWith('=');
  const expr = isExplicitEq ? s.slice(1).trim() : s;
  if (!expr) return [];

  // 独立进制字面量（支持 BigInt 精确转换，不丢失 64 位精度）
  const exactRadix = parseExactRadixLiteral(expr);
  if (exactRadix) {
    const out = [{
      text: `= ${exactRadix.dec}`,
      sub: `${expr} · ${t('十进制 · 回车复制', 'Decimal · Copy')}`,
      icon: 'E8EF',
      copy: exactRadix.dec,
    }, {
      text: exactRadix.hex,
      sub: t('十六进制 · 回车复制', 'Hexadecimal · Copy'),
      icon: 'E8EF',
      copy: exactRadix.hex,
    }];
    if (exactRadix.bin) {
      out.push({ text: exactRadix.bin, sub: t('二进制 · 回车复制', 'Binary · Copy'), icon: 'E8EF', copy: exactRadix.bin });
    }
    return out;
  }

  const looksIsoDate = /^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(expr);
  const looksUsDate = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/.test(expr);
  const looksBareNumber = /^[+-]?\d+(?:\.\d+)?$/.test(expr);
  const allowBareMath = desk.settings.bare_math === '1';
  const looksBareMath = allowBareMath && !looksIsoDate && !looksUsDate && !looksBareNumber
    && /\d/.test(expr)
    && /[+\-*/%^()×÷]/.test(expr)
    && /^[0-9a-zA-Z_+\-*/%^().,\s×÷]+$/.test(expr);

  if (isExplicitEq || looksBareMath) {
    const val = evalMath(expr);
    if (val !== null) {
      const dec = fmtNum(val);
      const out = [{
        text: `= ${dec}`,
        sub: `${expr} · ${t('回车复制结果', 'Enter to copy')}`,
        icon: 'E8EF',
        copy: dec,
      }];
      if (Number.isSafeInteger(val)) {
        const hex = (val < 0 ? '-0x' : '0x') + Math.abs(val).toString(16).toUpperCase();
        out.push({ text: hex, sub: t('十六进制 · 回车复制', 'Hexadecimal · Copy'), icon: 'E8EF', copy: hex });
        if (Math.abs(val) <= 0xFFFF) {
          const bin = (val < 0 ? '-0b' : '0b') + Math.abs(val).toString(2);
          out.push({ text: bin, sub: t('二进制 · 回车复制', 'Binary · Copy'), icon: 'E8EF', copy: bin });
        }
      }
      return out;
    }
  }

  return [];
});

desk.on('act', async ({ act }) => {
  if (!act) return;

  if (act === 'cancelkill') {
    pendingKill = null;
    lastKillNotice = '';
    drawPanel();
    return;
  }

  if (act.startsWith('armkill:')) {
    if (!isKillAllowed()) {
      clearKillState();
      lastKillNotice = t('已关闭结束进程功能，操作已取消', 'Process termination disabled; cancelled');
      drawPanel();
      return;
    }
    pruneArmedCandidates();
    const token = act.slice(8);
    const cand = armedCandidates[token];
    if (!cand) {
      lastKillNotice = t('该进程条目已过期，请重新搜索 kill 目标', 'Target expired; search kill target again');
      pendingKill = null;
      drawPanel();
      desk.open(':plugin:dev-search');
      return;
    }
    pendingKill = { ...cand, expiresAt: Date.now() + 30000 };
    lastKillNotice = '';
    drawPanel();
    desk.open(':plugin:dev-search');
    return;
  }

  if (act.startsWith('confirmkill:')) {
    if (!isKillAllowed()) {
      clearKillState();
      lastKillNotice = t('已关闭结束进程功能，操作已取消', 'Process termination disabled; cancelled');
      drawPanel();
      return;
    }
    const token = act.slice(12);
    if (!pendingKill || pendingKill.token !== token || pendingKill.expiresAt <= Date.now()) {
      pendingKill = null;
      lastKillNotice = t('确认已过期，请重新搜索 kill 目标', 'Confirmation expired; search kill target again');
      drawPanel();
      return;
    }
    const target = pendingKill;
    pendingKill = null;
    delete armedCandidates[token];
    drawPanel();

    try {
      const res = await runDev(
        `kill ${target.pid} ${target.port} ${target.startTicks} ${encodeArg(target.fullName)}`,
        8
      );
      if (res.ok === true) {
        lastKillNotice = t(`已结束进程 ${target.name} (PID ${target.pid} · :${target.port})`, `Terminated ${target.name} (PID ${target.pid} · :${target.port})`);
        drawPanel();
        desk.notify({
          title: t(`已结束进程 ${target.name}`, `Terminated ${target.name}`),
          sub: `PID ${target.pid} · :${target.port}`,
          icon: 'E73E',
        });
      } else {
        const msg = localizeKillError(res.error);
        lastKillNotice = `${target.name} (PID ${target.pid}): ${msg}`;
        drawPanel();
        desk.notify({
          title: t(`结束进程失败 (${target.name})`, `Failed to terminate ${target.name}`),
          sub: msg,
          icon: 'E783',
        });
      }
    } catch {
      console.error('dev kill failed');
      lastKillNotice = t(`结束进程失败 (${target.name})`, `Failed to terminate ${target.name}`);
      drawPanel();
      desk.notify({
        title: t(`结束进程失败 (${target.name})`, `Failed to terminate ${target.name}`),
        sub: t('脚本执行异常', 'Helper execution error'),
        icon: 'E783',
      });
    }
  }
});

desk.on('set', () => {
  if (!isKillAllowed()) {
    clearKillState();
  }
  drawPanel();
});
desk.on('theme', drawPanel);
desk.on('show', drawPanel);

drawPanel();
