// DeskGlaze 应用面板开发者搜索扩展（无顶栏占用，打开应用面板直接搜索即用，不联网）
const EN = desk.lang === 'en';
const PS = 'powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "{dir}\\dev.ps1"';

function t(zh, en) {
  return EN ? en : zh;
}

// 不占顶栏，仅在应用面板搜索中生效；自定义面板提供用法速查
desk.bar(null);
desk.panel([
  { tag: 'title', text: t('开发搜索用法速查', 'Dev Search Cheat Sheet'), icon: 'E943' },
  { tag: 'row', text: '= 2560/1.5  或  0xff', sub: t('算式求值与十/十六/二进制互转（回车复制）', 'Math & radix converter'), icon: 'E8EF' },
  { tag: 'row', text: 'ts  或  ts 1766770000', sub: t('当前时间戳、时间戳 ↔ 日期互转', 'Unix timestamp converter'), icon: 'E823' },
  { tag: 'row', text: 'port 7897  或  kill 3000', sub: t('查看监听端口对应进程；kill 前缀回车结束进程', 'Inspect or kill listening ports'), icon: 'E968' },
  { tag: 'row', text: 'b64 / b64d / url / urld', sub: t('UTF-8 Base64 与 URL 编解码', 'Base64 & URL encode/decode'), icon: 'E943' },
  { tag: 'row', text: '#0A84FF  或  rgb(10,132,255)', sub: t('HEX ↔ RGB ↔ HSL 颜色互转', 'Color converter'), icon: 'E790' },
  { tag: 'row', text: 'uuid / pwd 20 / ip', sub: t('生成 UUID v4、随机密码、查看本机局域网 IP', 'UUID, random password, LAN IP'), icon: 'E8D7' },
]);

// ---------- 安全数学表达式解析器（支持 + - * / % ** ( ) 0x 0b 0o 及常用函数） ----------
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
      tokens.push({ t: 'num', v: parseInt(hex, 16) });
      i = j;
      continue;
    }
    if (ch === '0' && i + 1 < s.length && (s[i + 1] === 'b' || s[i + 1] === 'B')) {
      let j = i + 2;
      while (j < s.length && /[01_]/.test(s[j])) j++;
      const bin = s.slice(i + 2, j).replace(/_/g, '');
      if (!bin) return null;
      tokens.push({ t: 'num', v: parseInt(bin, 2) });
      i = j;
      continue;
    }
    if (ch === '0' && i + 1 < s.length && (s[i + 1] === 'o' || s[i + 1] === 'O')) {
      let j = i + 2;
      while (j < s.length && /[0-7_]/.test(s[j])) j++;
      const oct = s.slice(i + 2, j).replace(/_/g, '');
      if (!oct) return null;
      tokens.push({ t: 'num', v: parseInt(oct, 8) });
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
    let left = parsePower();
    while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/' || peek().v === '%')) {
      const op = next().v;
      const right = parsePower();
      if (op === '*') left *= right;
      else if (op === '/') left /= right;
      else left %= right;
    }
    return left;
  }
  function parsePower() {
    let base = parseUnary();
    if (peek() && peek().t === 'op' && peek().v === '**') {
      next();
      base = Math.pow(base, parsePower());
    }
    return base;
  }
  function parseUnary() {
    if (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
      const op = next().v;
      const v = parseUnary();
      return op === '-' ? -v : v;
    }
    return parsePrimary();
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

// ---------- UTF-8 Base64 ----------
const B64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function utf8Bytes(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    const cp = str.codePointAt(i);
    if (cp > 0xFFFF) i++;
    if (cp < 0x80) out.push(cp);
    else if (cp < 0x800) out.push(0xC0 | (cp >> 6), 0x80 | (cp & 0x3F));
    else if (cp < 0x10000) out.push(0xE0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
    else out.push(0xF0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3F), 0x80 | ((cp >> 6) & 0x3F), 0x80 | (cp & 0x3F));
  }
  return out;
}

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
      if (cp < 0x800) throw new Error('utf8');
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
  const clean = b64.replace(/[\s-]/g, (m) => (m === '-' ? '+' : '')).replace(/_/g, '/');
  if (!clean || clean.length % 4 === 1) return null;
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const bytes = [];
  for (let i = 0; i < padded.length; i += 4) {
    const c1 = B64_CHARS.indexOf(padded[i]);
    const c2 = B64_CHARS.indexOf(padded[i + 1]);
    const c3 = padded[i + 2] === '=' ? -2 : B64_CHARS.indexOf(padded[i + 2]);
    const c4 = padded[i + 3] === '=' ? -2 : B64_CHARS.indexOf(padded[i + 3]);
    if (c1 < 0 || c2 < 0 || c3 === -1 || c4 === -1) return null;
    bytes.push((c1 << 2) | (c2 >> 4));
    if (c3 >= 0) bytes.push(((c2 & 15) << 4) | (c3 >> 2));
    if (c4 >= 0) bytes.push(((c3 & 3) << 6) | c4);
  }
  try { return bytesToUtf8(bytes); } catch { return null; }
}

// ---------- 时间戳格式化 ----------
function fmtLocalDate(d) {
  const p = (n, w = 2) => String(n).padStart(w, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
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

// ---------- UUID & Password ----------
function genUuid() {
  const hex = '0123456789abcdef';
  let out = '';
  for (let i = 0; i < 36; i++) {
    if (i === 8 || i === 13 || i === 18 || i === 23) out += '-';
    else if (i === 14) out += '4';
    else if (i === 19) out += hex[Math.floor(Math.random() * 4) + 8];
    else out += hex[Math.floor(Math.random() * 16)];
  }
  return out;
}

function genPassword(len, symbols) {
  const charset = symbols
    ? 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%^&*-_+='
    : 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
  let out = '';
  for (let i = 0; i < len; i++) out += charset[Math.floor(Math.random() * charset.length)];
  return out;
}

async function runDev(args, timeout = 8) {
  const out = await desk.run(`${PS} ${args}`, { timeout });
  const line = out.trim().split(/\r?\n/).pop() || '{}';
  return JSON.parse(line);
}

// ---------- 主搜索入口 ----------
desk.on('search', async ({ q }) => {
  const s = (q || '').trim();
  if (!s) return [];
  const lo = s.toLowerCase();

  // 1. 速查帮助
  if (lo === 'dev' || lo === 'dev?' || lo === '?') {
    return [
      { text: '= 2560/1.5  /  0xff', sub: t('算式求值 & 进制互转', 'Math & radix'), icon: 'E8EF', open: ':plugin:dev-search' },
      { text: 'ts  /  ts 1766770000', sub: t('Unix 时间戳 ↔ 日期时间', 'Timestamp converter'), icon: 'E823', open: ':plugin:dev-search' },
      { text: 'port 7897  /  kill 3000', sub: t('监听端口查询与一键结束进程', 'Port inspect / kill'), icon: 'E968', open: ':plugin:dev-search' },
      { text: 'b64 / b64d / url / urld', sub: t('Base64 & URL 编解码', 'Base64 / URL'), icon: 'E943', open: ':plugin:dev-search' },
      { text: 'uuid / pwd 20 / ip / #0A84FF', sub: t('UUID、随机密码、本机 IP、颜色转换', 'UUID / pwd / IP / color'), icon: 'E8D7', open: ':plugin:dev-search' },
    ];
  }

  // 2. 颜色转换
  const col = parseColor(s);
  if (col) return col;

  // 3. UUID 生成
  if (lo === 'uuid') {
    const u = genUuid();
    return [
      { text: u, sub: t('UUID v4（小写）· 回车复制', 'UUID v4 (lowercase) · Enter to copy'), icon: 'E8D7', copy: u },
      { text: u.toUpperCase(), sub: t('UUID v4（大写）· 回车复制', 'UUID v4 (uppercase) · Enter to copy'), icon: 'E8D7', copy: u.toUpperCase() },
      { text: u.replace(/-/g, ''), sub: t('UUID v4（无连字符）· 回车复制', 'UUID v4 (compact) · Enter to copy'), icon: 'E8D7', copy: u.replace(/-/g, '') },
    ];
  }

  // 4. 随机密码生成
  if (lo === 'pwd' || lo.startsWith('pwd ')) {
    const len = Math.max(8, Math.min(64, Number(s.slice(3).trim()) || 16));
    const p1 = genPassword(len, true);
    const p2 = genPassword(len, false);
    return [
      { text: p1, sub: t(`${len} 位强密码（含符号）· 回车复制`, `${len}-char strong password · Copy`), icon: 'E8D7', copy: p1 },
      { text: p2, sub: t(`${len} 位密码（字母+数字）· 回车复制`, `${len}-char alphanumeric · Copy`), icon: 'E8D7', copy: p2 },
    ];
  }

  // 5. 时间戳转换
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
    if (/^\d{9,13}$/.test(arg)) {
      const ms = arg.length <= 10 ? Number(arg) * 1000 : Number(arg);
      const d = new Date(ms);
      if (!Number.isNaN(d.getTime())) {
        const loc = fmtLocalDate(d);
        return [
          { text: loc, sub: t(`本地时间 (${arg}) · 回车复制`, `Local time (${arg}) · Copy`), icon: 'E823', copy: loc },
          { text: d.toISOString(), sub: t('UTC ISO 8601 · 回车复制', 'UTC ISO 8601 · Copy'), icon: 'E823', copy: d.toISOString() },
        ];
      }
    } else {
      const parsed = arg.includes('T') ? arg : arg.replace(/-/g, '/');
      const d = new Date(parsed);
      if (!Number.isNaN(d.getTime())) {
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

  // 6. Base64 & URL 编解码
  if (lo.startsWith('b64 ') && s.length > 4) {
    const enc = b64Encode(s.slice(4));
    return [{ text: enc, sub: t('Base64 编码结果 · 回车复制', 'Base64 encoded · Copy'), icon: 'E943', copy: enc }];
  }
  if (lo.startsWith('b64d ') && s.length > 5) {
    const dec = b64Decode(s.slice(5).trim());
    if (dec !== null) return [{ text: dec, sub: t('Base64 解码结果 · 回车复制', 'Base64 decoded · Copy'), icon: 'E943', copy: dec }];
    return [{ text: t('无效的 Base64 字符串', 'Invalid Base64'), sub: s.slice(5).trim(), icon: 'E783' }];
  }
  if (lo.startsWith('url ') && s.length > 4) {
    const enc = encodeURIComponent(s.slice(4));
    return [{ text: enc, sub: t('URL 编码结果 · 回车复制', 'URL encoded · Copy'), icon: 'E71B', copy: enc }];
  }
  if (lo.startsWith('urld ') && s.length > 5) {
    try {
      const dec = decodeURIComponent(s.slice(5).trim());
      return [{ text: dec, sub: t('URL 解码结果 · 回车复制', 'URL decoded · Copy'), icon: 'E71B', copy: dec }];
    } catch {
      return [{ text: t('无效的 URL 编码', 'Invalid URL encoding'), sub: s.slice(5).trim(), icon: 'E783' }];
    }
  }

  // 7. 本机局域网 IP
  if (lo === 'ip') {
    try {
      const res = await runDev('ip', 8);
      const ips = Array.isArray(res.ips) ? res.ips : [];
      if (ips.length === 0) return [{ text: t('未检测到局域网 IP', 'No LAN IP found'), icon: 'E968' }];
      return ips.slice(0, 6).map((x) => ({
        text: x.ip,
        sub: `${x.iface} · ${t('回车复制 IP', 'Enter to copy IP')}`,
        icon: 'E968',
        copy: x.ip,
      }));
    } catch (e) {
      console.error('dev ip failed:', e);
      return [];
    }
  }

  // 8. 查端口 / 结束占用端口进程
  if (lo === 'port' || lo.startsWith('port ') || lo.startsWith('port:') || lo === 'kill' || lo.startsWith('kill ') || lo.startsWith('kill:')) {
    const isKill = lo === 'kill' || lo.startsWith('kill ') || lo.startsWith('kill:');
    const filter = s.slice(4).replace(/^[:：\s]+/, '').trim().replace(/[^a-zA-Z0-9._-]/g, '');
    try {
      const res = await runDev(filter ? `ports ${filter}` : 'ports', 8);
      const ports = Array.isArray(res.ports) ? res.ports : [];
      if (ports.length === 0) {
        return [{
          text: filter ? t(`未找到监听端口或进程：${filter}`, `No listening port matching: ${filter}`) : t('当前无用户态监听端口', 'No listening ports'),
          sub: t('仅扫描 TCP LISTEN 进程', 'TCP LISTEN processes'),
          icon: 'E968',
        }];
      }
      const items = [];
      for (const p of ports.slice(0, isKill ? 6 : 5)) {
        if (isKill) {
          items.push({
            text: t(`结束 ${p.name} (:${p.port})`, `Kill ${p.name} (:${p.port})`),
            sub: `PID ${p.pid} · ${p.addr}:${p.port} · ${t('回车立即结束进程', 'Enter to kill process')}`,
            icon: 'E711',
            act: `kill:${p.pid}:${p.name}:${p.port}`,
          });
        } else {
          items.push({
            text: `:${p.port}  ${p.name}`,
            sub: `PID ${p.pid} · ${p.addr} · ${t('回车复制 PID（输入 kill 端口号 可直接结束）', 'Enter to copy PID (use "kill <port>" to terminate)')}`,
            icon: 'E968',
            copy: String(p.pid),
          });
        }
      }
      if (!isKill && filter && ports.length === 1) {
        const p = ports[0];
        items.push({
          text: t(`结束进程 ${p.name} (PID ${p.pid})`, `Kill ${p.name} (PID ${p.pid})`),
          sub: t(`释放端口 :${p.port}`, `Free port :${p.port}`),
          icon: 'E711',
          act: `kill:${p.pid}:${p.name}:${p.port}`,
        });
      }
      return items.slice(0, 6);
    } catch (e) {
      console.error('dev ports failed:', e);
      return [];
    }
  }

  // 9. 算式计算 & 进制转换
  const isExplicitEq = s.startsWith('=');
  const expr = isExplicitEq ? s.slice(1).trim() : s;
  const looksRadix = /^0[xXoObB][0-9a-fA-F_]+$/.test(expr);
  const looksMath = /\d/.test(expr) && /[+\-*/%^()]/.test(expr) && /^[0-9a-zA-Z_+\-*/%^().,\s×÷]+$/.test(expr);
  if (isExplicitEq || looksRadix || looksMath) {
    const val = evalMath(expr);
    if (val !== null) {
      const dec = fmtNum(val);
      const out = [{
        text: `= ${dec}`,
        sub: `${expr} · ${t('回车复制结果', 'Enter to copy')}`,
        icon: 'E8EF',
        copy: dec,
      }];
      if (Number.isInteger(val) && Math.abs(val) <= 0xFFFFFFFFFFFF) {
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
  if (!act || !act.startsWith('kill:')) return;
  const parts = act.split(':');
  const pid = Number(parts[1]);
  const name = parts[2] || `PID ${pid}`;
  const port = parts[3] || '';
  if (!Number.isInteger(pid) || pid <= 4) return;
  try {
    const res = await runDev(`kill ${pid}`, 8);
    if (res.ok) {
      desk.notify({
        title: t(`已结束进程 ${name}`, `Terminated ${name}`),
        sub: port ? `PID ${pid} · :${port}` : `PID ${pid}`,
        icon: 'E73E',
      });
    } else {
      desk.notify({
        title: t(`结束进程失败 (${name})`, `Failed to terminate ${name}`),
        sub: res.error || t('可能权限不足或进程已退出', 'Permission denied or already exited'),
        icon: 'E783',
      });
    }
  } catch (e) {
    console.error('kill failed:', e);
  }
});
