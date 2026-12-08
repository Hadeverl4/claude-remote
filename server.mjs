// Claude Remote — điều khiển Claude Code (dùng model bên thứ ba / custom provider) từ điện thoại.
// Chạy: node server.mjs   (cấu hình trong .env)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { query, listSessions, getSessionMessages } from '@anthropic-ai/claude-agent-sdk';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ENV_FILE = path.join(ROOT, '.env');

// ---------- Config ----------
if (fs.existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

if (!process.env.ACCESS_TOKEN) {
  const token = crypto.randomBytes(18).toString('base64url');
  const cur = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
  fs.writeFileSync(ENV_FILE, /^ACCESS_TOKEN=.*$/m.test(cur)
    ? cur.replace(/^ACCESS_TOKEN=.*$/m, `ACCESS_TOKEN=${token}`)
    : cur + `\nACCESS_TOKEN=${token}\n`);
  process.env.ACCESS_TOKEN = token;
  console.log('[setup] Đã tạo ACCESS_TOKEN mới và lưu vào .env');
}

if (process.env.ACCESS_TOKEN.length < 16) {
  console.error('[lỗi] ACCESS_TOKEN quá ngắn (cần >= 16 ký tự). Xoá dòng ACCESS_TOKEN trong .env để tự sinh token mạnh.');
  process.exit(1);
}

const PORT = Number(process.env.PORT || 8787);
const HOST = process.env.HOST || '127.0.0.1';
const ACCESS_TOKEN = process.env.ACCESS_TOKEN;
const DEFAULT_CWD = process.env.DEFAULT_CWD || path.join(process.env.USERPROFILE || process.env.HOME || ROOT, 'Documents');
const DEFAULT_MODE = process.env.DEFAULT_PERMISSION_MODE || 'default';
const IDLE_MINUTES = Number(process.env.IDLE_MINUTES || 60);
const MODELS = (process.env.MODEL_CHOICES || '').split(',').map(s => s.trim()).filter(Boolean);

// Env truyền cho Claude Code: toàn bộ env hiện tại (đã gồm ANTHROPIC_* từ .env), bỏ biến riêng của server.
function childEnv() {
  const env = { ...process.env };
  for (const k of ['ACCESS_TOKEN', 'PORT', 'HOST', 'DEFAULT_CWD', 'DEFAULT_PERMISSION_MODE', 'IDLE_MINUTES', 'MODEL_CHOICES', 'TUNNEL', 'OPEN_CONNECT_PAGE']) delete env[k];
  for (const [k, v] of Object.entries(env)) if (v === '') delete env[k]; // biến để trống trong .env = không đặt
  return env;
}

// ---------- Helpers ----------
// Cookie phiên = HMAC(ACCESS_TOKEN): giữ đăng nhập qua restart; đổi token là mọi thiết bị bị đăng xuất.
const SESSION_COOKIE = crypto.createHmac('sha256', ACCESS_TOKEN).update('claude-remote-session-v1').digest('base64url');
const loginFails = new Map(); // ip -> {n, until}
const globalFails = []; // thời điểm các lần đăng nhập sai (mọi IP)

function safeEqual(a, b) {
  const ba = Buffer.from(String(a)), bb = Buffer.from(String(b));
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

function parseCookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

function isAuthed(req) {
  const c = parseCookies(req).cr_session;
  if (c && safeEqual(c, SESSION_COOKIE)) return true;
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') && safeEqual(h.slice(7), ACCESS_TOKEN);
}

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
};

// IP thật của client: chỉ tin X-Forwarded-For khi request đến từ proxy cục bộ (Tailscale Serve, cloudflared).
function clientIp(req) {
  const remote = req.socket.remoteAddress || '';
  const fromLocalProxy = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (!fromLocalProxy) return remote;
  // cf-connecting-ip do Cloudflare đặt (client không giả được qua Cloudflare).
  // Với X-Forwarded-For lấy phần tử CUỐI — do proxy gần nhất thêm vào; phần đầu client tự ghi được.
  const cf = req.headers['cf-connecting-ip'];
  if (cf) return String(cf).trim();
  const xff = req.headers['x-forwarded-for'];
  return xff ? xff.split(',').pop().trim() : remote;
}

// Chống CSRF (cùng với cookie SameSite=Strict): request thay đổi trạng thái phải có header tùy chỉnh.
// Trang web khác không gửi được header này nếu không qua CORS preflight, mà server không hề cho phép CORS.
// Cách này không phụ thuộc Host/Origin nên vẫn đúng sau Tailscale Serve hay cloudflared.
function sameOrigin(req) {
  return req.headers['x-claude-remote'] === '1';
}

function send(res, status, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8',
    'Cache-Control': 'no-store',
    ...SECURITY_HEADERS,
    ...headers,
  });
  res.end(isObj ? JSON.stringify(body) : body);
}

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Body quá lớn'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(Object.assign(new Error('JSON không hợp lệ'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

const trunc = (s, n) => (s && s.length > n ? s.slice(0, n) + `\n… (${s.length - n} ký tự nữa)` : s);

function blockText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(b => (b.type === 'text' ? b.text : b.type === 'image' ? '[ảnh]' : '')).filter(Boolean).join('\n');
}

// Chuyển message của SDK / transcript thành các event gọn cho UI.
function normalize(msg) {
  const out = [];
  if (!msg || msg.parent_tool_use_id) return out; // bỏ qua message của subagent
  const m = msg.message || {};
  if (msg.type === 'assistant') {
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (b.type === 'text' && b.text?.trim()) out.push({ kind: 'assistant', text: b.text });
      else if (b.type === 'thinking' && b.thinking?.trim()) out.push({ kind: 'thinking', text: trunc(b.thinking, 4000) });
      else if (b.type === 'tool_use') out.push({ kind: 'tool_use', id: b.id, name: b.name, input: trunc(JSON.stringify(b.input, null, 2), 6000) });
    }
  } else if (msg.type === 'user') {
    const c = m.content;
    if (typeof c === 'string') {
      if (c.trim()) out.push({ kind: 'user', text: c });
    } else if (Array.isArray(c)) {
      const texts = [];
      for (const b of c) {
        if (b.type === 'tool_result') {
          out.push({ kind: 'tool_result', id: b.tool_use_id, isError: !!b.is_error, text: trunc(blockText(b.content), 4000) });
        } else if (b.type === 'text' && b.text?.trim()) texts.push(b.text);
        else if (b.type === 'image') texts.push('[ảnh]');
      }
      if (texts.length && !msg.isSynthetic) out.push({ kind: 'user', text: texts.join('\n') });
    }
  } else if (msg.type === 'result') {
    out.push({
      kind: 'result', subtype: msg.subtype, isError: !!msg.is_error,
      durationMs: msg.duration_ms, cost: msg.total_cost_usd, turns: msg.num_turns,
      errors: msg.errors,
    });
  } else if (msg.type === 'system' && msg.subtype === 'init') {
    out.push({ kind: 'init', model: msg.model, cwd: msg.cwd, permissionMode: msg.permissionMode, version: msg.claude_code_version, apiKeySource: msg.apiKeySource });
  } else if (msg.type === 'system' && msg.subtype === 'compact_boundary') {
    out.push({ kind: 'system', text: 'Đã nén (compact) hội thoại' });
  }
  return out;
}

// ---------- Runner: một phiên Claude Code đang sống ----------
class AsyncQueue {
  constructor() { this.items = []; this.waiters = []; this.closed = false; }
  push(x) { const w = this.waiters.shift(); if (w) w({ value: x, done: false }); else this.items.push(x); }
  close() { this.closed = true; for (const w of this.waiters.splice(0)) w({ value: undefined, done: true }); }
  [Symbol.asyncIterator]() {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift(), done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise(r => this.waiters.push(r));
      },
    };
  }
}

const runners = new Map(); // runnerId -> Runner

class Runner {
  constructor({ cwd, resume, permissionMode, model }) {
    this.id = crypto.randomUUID();
    this.cwd = cwd;
    this.sessionId = resume || null;
    this.permissionMode = permissionMode || DEFAULT_MODE;
    this.model = model || process.env.ANTHROPIC_MODEL || '';
    this.log = [];
    this.seq = 0;
    this.recent = []; // sự kiện tạm (delta, status) — không lưu vào log nhưng vẫn giao cho client đang poll
    this.waiters = new Set(); // các long-poll đang chờ sự kiện mới
    this.lastPoll = 0;
    this.pending = new Map();
    this.busy = false;
    this.title = '';
    this.lastActivity = Date.now();
    this.inbox = new AsyncQueue();
    this.q = null;
    this.closed = false;
  }

  emit(ev, persist = true) {
    ev.seq = ++this.seq;
    ev.ts = Date.now();
    const buf = persist ? this.log : this.recent;
    buf.push(ev);
    if (buf.length > (persist ? 3000 : 1500)) buf.splice(0, buf.length - (persist ? 3000 : 1500));
    for (const wake of this.waiters) wake();
  }

  eventsAfter(after) {
    const out = [];
    for (const ev of this.log) if (ev.seq > after) out.push(ev);
    for (const ev of this.recent) if (ev.seq > after) out.push(ev);
    return out.sort((a, b) => a.seq - b.seq);
  }

  // Long-poll: trả ngay nếu có sự kiện mới, không thì chờ tối đa `ms`.
  // Dùng thay cho SSE vì Cloudflare Quick Tunnel không chuyển tiếp SSE.
  poll(after, ms, req) {
    this.lastPoll = Date.now();
    const ready = this.eventsAfter(after);
    if (ready.length || this.closed) return Promise.resolve(ready);
    return new Promise(resolve => {
      let timer;
      const done = () => {
        clearTimeout(timer); this.waiters.delete(wake); this.lastPoll = Date.now();
        // gom thêm chút để delta văn bản đi theo cụm thay vì từng mẩu
        setTimeout(() => resolve(this.eventsAfter(after)), 60);
      };
      const wake = () => done();
      this.waiters.add(wake);
      timer = setTimeout(done, ms);
      req.on('close', () => { clearTimeout(timer); this.waiters.delete(wake); });
    });
  }

  get watching() { return this.waiters.size > 0 || Date.now() - this.lastPoll < 60_000; }

  setBusy(b) {
    if (this.busy === b) return;
    this.busy = b;
    this.emit({ kind: 'status', busy: b }, false);
  }

  async loadHistory() {
    if (!this.sessionId) return;
    try {
      const msgs = await getSessionMessages(this.sessionId, { dir: this.cwd });
      const tail = msgs.slice(-400);
      if (msgs.length > tail.length) this.emit({ kind: 'system', text: `(Ẩn ${msgs.length - tail.length} tin nhắn cũ hơn)` });
      for (const m of tail) for (const ev of normalize(m)) { ev.history = true; this.emit(ev); }
      this.emit({ kind: 'system', text: 'Đã tải lịch sử phiên — gửi tin nhắn để tiếp tục' });
    } catch (e) {
      this.emit({ kind: 'error', text: 'Không đọc được lịch sử: ' + e.message });
    }
  }

  start() {
    const options = {
      cwd: this.cwd,
      permissionMode: this.permissionMode,
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      includePartialMessages: true,
      env: childEnv(),
      canUseTool: (tool, input, opts) => this.askPermission(tool, input, opts),
      stderr: d => { const s = String(d).trim(); if (s) console.error('[claude]', s.slice(0, 500)); },
    };
    if (this.model) options.model = this.model;
    if (this.sessionId) options.resume = this.sessionId;
    // cho phép đổi sang bypassPermissions giữa chừng từ điện thoại
    options.allowDangerouslySkipPermissions = true;

    this.q = query({ prompt: this.inbox, options });
    (async () => {
      try {
        for await (const msg of this.q) {
          this.lastActivity = Date.now();
          if (msg.session_id && msg.session_id !== this.sessionId) {
            this.sessionId = msg.session_id;
            this.emit({ kind: 'session', sessionId: this.sessionId });
          }
          if (msg.type === 'stream_event') {
            const e = msg.event;
            if (!msg.parent_tool_use_id && e?.type === 'content_block_delta' && e.delta?.type === 'text_delta') {
              this.emit({ kind: 'delta', text: e.delta.text }, false);
            }
            continue;
          }
          for (const ev of normalize(msg)) this.emit(ev);
          if (msg.type === 'result') this.setBusy(false);
        }
      } catch (e) {
        this.emit({ kind: 'error', text: String(e?.message || e) });
      } finally {
        this.setBusy(false);
        this.q = null;
        if (!this.closed) this.emit({ kind: 'system', text: 'Tiến trình Claude Code đã dừng — gửi tin nhắn để khởi động lại' });
      }
    })();
  }

  sendUser(text, images = []) {
    if (!this.q) { this.inbox = new AsyncQueue(); this.start(); }
    const content = [];
    for (const img of images) {
      const m = /^data:(image\/[\w.+-]+);base64,(.+)$/.exec(img || '');
      if (m) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
    }
    if (text) content.push({ type: 'text', text });
    if (!this.title && text) this.title = text.slice(0, 80);
    this.emit({ kind: 'user', text: text + (images.length ? `\n[${images.length} ảnh]` : '') });
    this.setBusy(true);
    this.lastActivity = Date.now();
    this.inbox.push({ type: 'user', message: { role: 'user', content }, parent_tool_use_id: null });
  }

  askPermission(tool, input, { signal, suggestions, decisionReason, blockedPath }) {
    const reqId = crypto.randomUUID();
    return new Promise(resolve => {
      const finish = (result, label) => {
        if (!this.pending.has(reqId)) return;
        this.pending.delete(reqId);
        this.emit({ kind: 'permission_done', reqId, label });
        resolve(result);
      };
      this.pending.set(reqId, { tool, input, suggestions, finish });
      this.emit({
        kind: 'permission', reqId, tool,
        input: tool === 'AskUserQuestion' || tool === 'ExitPlanMode' ? input : trunc(JSON.stringify(input, null, 2), 8000),
        canAlways: !!suggestions?.length, reason: decisionReason, blockedPath,
      });
      signal?.addEventListener('abort', () => finish({ behavior: 'deny', message: 'Đã huỷ' }, 'Đã huỷ'));
    });
  }

  answer(reqId, body) {
    const p = this.pending.get(reqId);
    if (!p) return false;
    if (body.decision === 'deny') {
      p.finish({ behavior: 'deny', message: body.message || 'Người dùng từ chối', interrupt: !!body.interrupt }, 'Từ chối');
    } else if (p.tool === 'AskUserQuestion') {
      p.finish({ behavior: 'allow', updatedInput: { ...p.input, answers: body.answers || {} } }, 'Đã trả lời');
    } else {
      const r = { behavior: 'allow', updatedInput: p.input };
      if (body.decision === 'always' && p.suggestions?.length) r.updatedPermissions = p.suggestions;
      p.finish(r, body.decision === 'always' ? 'Luôn cho phép' : 'Cho phép');
    }
    return true;
  }

  async interrupt() {
    for (const [, p] of this.pending) p.finish({ behavior: 'deny', message: 'Đã dừng', interrupt: true }, 'Đã dừng');
    try { await this.q?.interrupt(); } catch (e) { this.emit({ kind: 'error', text: 'Dừng lỗi: ' + e.message }); }
  }

  async setMode(mode) {
    this.permissionMode = mode;
    if (this.q) {
      try { await this.q.setPermissionMode(mode); } catch (e) { this.emit({ kind: 'error', text: e.message }); return; }
    }
    this.emit({ kind: 'system', text: `Chế độ quyền: ${mode}` });
  }

  async setModel(model) {
    this.model = model;
    if (this.q) {
      try { await this.q.setModel(model || undefined); } catch (e) { this.emit({ kind: 'error', text: e.message }); return; }
    }
    this.emit({ kind: 'system', text: `Model: ${model || '(mặc định)'}` });
  }

  close() {
    this.closed = true;
    for (const [, p] of this.pending) p.finish({ behavior: 'deny', message: 'Phiên đã đóng' }, 'Đã đóng');
    this.inbox.close();
    try { this.q?.close(); } catch {}
    for (const wake of this.waiters) wake();
    runners.delete(this.id);
  }

  info() {
    return {
      id: this.id, cwd: this.cwd, sessionId: this.sessionId, busy: this.busy, title: this.title,
      permissionMode: this.permissionMode, model: this.model, pending: this.pending.size,
      lastActivity: this.lastActivity, watching: this.watching,
    };
  }
}

// Dọn phiên nhàn rỗi + bộ đếm đăng nhập sai
setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of loginFails) if (f.until < now && loginFails.size > 1000) loginFails.delete(ip);
  for (const r of runners.values()) {
    if (!r.busy && r.pending.size === 0 && !r.watching && now - r.lastActivity > IDLE_MINUTES * 60_000) {
      console.log('[idle] đóng phiên', r.id);
      r.close();
    }
  }
}, 60_000);

// ---------- Danh sách model ----------
// Gộp 3 nguồn: (1) model cấu hình trong .env, (2) GET /v1/models của provider (kiểu Anthropic hoặc OpenAI/OpenRouter),
// (3) danh sách Claude Code tự biết (supportedModels) khi provider không trả danh sách.
let modelCache = { at: 0, models: [], error: null };

function configuredModels() {
  const out = [];
  const add = (id, note) => { if (id && !out.some(m => m.id === id)) out.push({ id, name: id, source: 'config', note }); };
  add(process.env.ANTHROPIC_MODEL, 'mặc định');
  add(process.env.ANTHROPIC_DEFAULT_OPUS_MODEL, 'opus');
  add(process.env.ANTHROPIC_DEFAULT_SONNET_MODEL, 'sonnet');
  add(process.env.ANTHROPIC_DEFAULT_HAIKU_MODEL, 'haiku');
  for (const m of MODELS) add(m);
  return out;
}

async function fetchProviderModels() {
  const base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');
  const headers = { accept: 'application/json', 'anthropic-version': '2023-06-01' };
  if (process.env.ANTHROPIC_API_KEY) headers['x-api-key'] = process.env.ANTHROPIC_API_KEY;
  if (process.env.ANTHROPIC_AUTH_TOKEN) headers.authorization = `Bearer ${process.env.ANTHROPIC_AUTH_TOKEN}`;
  else if (process.env.CLAUDE_CODE_OAUTH_TOKEN) {
    headers.authorization = `Bearer ${process.env.CLAUDE_CODE_OAUTH_TOKEN}`;
    headers['anthropic-beta'] = 'oauth-2025-04-20';
  }
  // Token chỉ gửi tới đúng ANTHROPIC_BASE_URL — nơi Claude Code vốn đã gửi nó.
  const urls = /\/v1$/.test(base) ? [`${base}/models`] : [`${base}/v1/models`, `${base}/models`];
  let firstErr = null; // báo lỗi của đường dẫn chính (/v1/models), không để đường dẫn dự phòng đè lên
  for (const u of urls) {
    try {
      const models = [];
      let next = `${u}?limit=1000`;
      for (let page = 0; next && page < 20; page++) {
        const r = await fetch(next, { headers, signal: AbortSignal.timeout(8000) });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        const list = Array.isArray(j) ? j : Array.isArray(j.data) ? j.data : Array.isArray(j.models) ? j.models : null;
        if (!list) throw new Error('định dạng không nhận ra');
        for (const m of list) {
          const id = typeof m === 'string' ? m : m.id || m.name;
          if (id && !models.some(x => x.id === id)) models.push({ id: String(id), name: String(m.display_name || m.name || id), source: 'provider' });
        }
        // phân trang kiểu Anthropic
        next = j.has_more && j.last_id ? `${u}?limit=1000&after_id=${encodeURIComponent(j.last_id)}` : null;
      }
      return { models };
    } catch (e) { firstErr ??= e.name === 'TimeoutError' ? 'hết thời gian chờ' : e.message; }
  }
  return { models: [], error: firstErr || 'không rõ' };
}

async function listModels({ refresh, runner }) {
  if (refresh || Date.now() - modelCache.at > 10 * 60_000) {
    const { models, error } = await fetchProviderModels();
    modelCache = { at: Date.now(), models, error: error || null };
  }
  const merged = configuredModels();
  for (const m of modelCache.models) {
    const dup = merged.find(x => x.id === m.id);
    if (dup) dup.name = m.name; // giữ nhãn .env nhưng dùng tên hiển thị của provider
    else merged.push(m);
  }
  // Provider không liệt kê được: dùng danh sách Claude Code tự biết (aliases opus/sonnet/haiku…)
  if (!modelCache.models.length && runner?.q) {
    try {
      const sm = await Promise.race([runner.q.supportedModels(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 5000))]);
      for (const m of sm || []) if (m.value && !merged.some(x => x.id === m.value)) merged.push({ id: m.value, name: m.displayName || m.value, source: 'claude-code', note: m.description });
    } catch {}
  }
  // Phiên chưa chạy lần nào: vẫn đưa các tên gọi chuẩn của Claude Code (với provider bên thứ ba,
  // chúng trỏ tới ANTHROPIC_DEFAULT_OPUS/SONNET/HAIKU_MODEL).
  if (!modelCache.models.length && !merged.some(m => m.source === 'claude-code')) {
    for (const [id, name] of [['opus', 'Opus'], ['sonnet', 'Sonnet'], ['haiku', 'Haiku']]) {
      if (!merged.some(m => m.id === id)) merged.push({ id, name, source: 'claude-code' });
    }
  }
  return { models: merged, providerCount: modelCache.models.length, providerError: modelCache.error, fetchedAt: modelCache.at };
}

// ---------- HTTP ----------
const PUBLIC = path.join(ROOT, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };

function serveStatic(req, res, pathname) {
  const rel = pathname === '/' ? 'index.html' : pathname.slice(1);
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return send(res, 404, 'Not found');
  res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ...SECURITY_HEADERS });
  fs.createReadStream(file).pipe(res);
}

async function projectList() {
  const seen = new Map();
  try {
    const all = await listSessions({ limit: 500 });
    for (const s of all) {
      if (!s.cwd) continue;
      const cur = seen.get(s.cwd);
      if (!cur || s.lastModified > cur.lastModified) seen.set(s.cwd, { cwd: s.cwd, lastModified: s.lastModified });
    }
  } catch (e) { console.error('listSessions', e.message); }
  return [...seen.values()].sort((a, b) => b.lastModified - a.lastModified);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  const ip = clientIp(req);

  try {
    if (!p.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
      return serveStatic(req, res, p);
    }
    if (req.method !== 'GET' && !sameOrigin(req)) return send(res, 403, { error: 'Origin không hợp lệ' });

    if (p === '/api/login' && req.method === 'POST') {
      const f = loginFails.get(ip);
      if (f && f.until > Date.now()) return send(res, 429, { error: 'Thử sai quá nhiều, đợi vài phút' });
      // Giới hạn tổng (mọi IP) để chống dò token phân tán: tối đa 50 lần sai / 10 phút.
      const now = Date.now();
      while (globalFails.length && globalFails[0] < now - 10 * 60_000) globalFails.shift();
      if (globalFails.length >= 50) return send(res, 429, { error: 'Tạm khoá đăng nhập, thử lại sau' });
      const { token } = await readBody(req);
      if (!token || !safeEqual(token, ACCESS_TOKEN)) {
        globalFails.push(now);
        const n = (f?.n || 0) + 1;
        loginFails.set(ip, { n, until: n >= 8 ? Date.now() + 10 * 60_000 : 0 });
        return send(res, 401, { error: 'Sai token' });
      }
      loginFails.delete(ip);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'Set-Cookie': `cr_session=${SESSION_COOKIE}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
    }

    if (!isAuthed(req)) {
      // Bearer token sai cũng bị tính như đăng nhập sai (chống dò token qua header).
      if (req.headers.authorization) {
        const f = loginFails.get(ip);
        const now = Date.now();
        while (globalFails.length && globalFails[0] < now - 10 * 60_000) globalFails.shift();
        if ((f && f.until > now) || globalFails.length >= 50) return send(res, 429, { error: 'Thử sai quá nhiều, đợi vài phút' });
        const n = (f?.n || 0) + 1;
        loginFails.set(ip, { n, until: n >= 8 ? now + 10 * 60_000 : 0 });
        globalFails.push(now);
      }
      return send(res, 401, { error: 'Chưa đăng nhập' });
    }

    if (p === '/api/me') {
      return send(res, 200, {
        ok: true, defaultCwd: DEFAULT_CWD, defaultMode: DEFAULT_MODE, models: MODELS,
        defaultModel: process.env.ANTHROPIC_MODEL || '', baseUrl: process.env.ANTHROPIC_BASE_URL || '(mặc định Anthropic)',
      });
    }

    if (p === '/api/models') {
      const r = runners.get(url.searchParams.get('runner') || '');
      return send(res, 200, await listModels({ refresh: url.searchParams.get('refresh') === '1', runner: r }));
    }

    if (p === '/api/projects') return send(res, 200, await projectList());

    if (p === '/api/sessions') {
      const dir = url.searchParams.get('cwd');
      const list = await listSessions({ dir: dir || undefined, limit: 60 });
      const live = new Map([...runners.values()].filter(r => r.sessionId).map(r => [r.sessionId, r.id]));
      return send(res, 200, list.map(s => ({
        sessionId: s.sessionId, title: s.customTitle || s.summary || s.firstPrompt || '(không tên)',
        lastModified: s.lastModified, cwd: s.cwd, gitBranch: s.gitBranch, runnerId: live.get(s.sessionId) || null,
      })));
    }

    if (p === '/api/runners' && req.method === 'GET') {
      return send(res, 200, [...runners.values()].map(r => r.info()).sort((a, b) => b.lastActivity - a.lastActivity));
    }

    if (p === '/api/runners' && req.method === 'POST') {
      const body = await readBody(req);
      const cwd = path.resolve(body.cwd || DEFAULT_CWD);
      if (!fs.existsSync(cwd) || !fs.statSync(cwd).isDirectory()) return send(res, 400, { error: 'Thư mục không tồn tại: ' + cwd });
      if (body.resume) {
        const existing = [...runners.values()].find(r => r.sessionId === body.resume);
        if (existing) return send(res, 200, existing.info());
      }
      const r = new Runner({ cwd, resume: body.resume, permissionMode: body.permissionMode, model: body.model });
      if (body.title) r.title = body.title;
      runners.set(r.id, r);
      await r.loadHistory();
      return send(res, 200, r.info());
    }

    const m = /^\/api\/runners\/([\w-]+)(?:\/(\w+))?$/.exec(p);
    if (m) {
      const r = runners.get(m[1]);
      if (!r) return send(res, 404, { error: 'Phiên không còn' });
      const action = m[2];

      if (!action && req.method === 'GET') return send(res, 200, r.info());
      if (!action && req.method === 'DELETE') { r.close(); return send(res, 200, { ok: true }); }

      if (action === 'poll' && req.method === 'GET') {
        const after = Math.max(0, Number(url.searchParams.get('after')) || 0);
        const wait = Math.min(25_000, Math.max(0, Number(url.searchParams.get('wait')) || 25_000));
        // now=1: lần tải đầu, trả ngay (kể cả khi chưa có sự kiện) để hiện trạng thái phiên
        const events = await r.poll(after, url.searchParams.get('now') === '1' ? 0 : wait, req);
        if (res.writableEnded || req.destroyed) return;
        return send(res, 200, { info: r.info(), closed: r.closed, events });
      }

      if (req.method !== 'POST') return send(res, 405, { error: 'Method' });
      const body = await readBody(req);
      if (action === 'send') {
        if (!body.text?.trim() && !body.images?.length) return send(res, 400, { error: 'Trống' });
        r.sendUser(body.text?.trim() || '', body.images || []);
        return send(res, 200, { ok: true });
      }
      if (action === 'permission') return send(res, r.answer(body.reqId, body) ? 200 : 404, { ok: true });
      if (action === 'interrupt') { await r.interrupt(); return send(res, 200, { ok: true }); }
      if (action === 'mode') { await r.setMode(body.mode); return send(res, 200, { ok: true }); }
      if (action === 'model') { await r.setModel(body.model); return send(res, 200, { ok: true }); }
      return send(res, 404, { error: 'Không rõ hành động' });
    }

    send(res, 404, { error: 'Not found' });
  } catch (e) {
    console.error(e);
    if (!res.headersSent) send(res, e.status || 500, { error: String(e.message || e) });
  }
});

// ---------- Truy cập từ điện thoại: đường hầm HTTPS ----------
// TUNNEL=cloudflare (mặc định): cloudflared quick tunnel, link https://*.trycloudflare.com (đổi mỗi lần khởi động)
// TUNNEL=tailscale: tailscale serve, link cố định https://<máy>.<tailnet>.ts.net (chỉ thiết bị trong tailnet)
// TUNNEL=none: không mở đường hầm (dùng LAN hoặc tự cấu hình)
const TUNNEL = (process.env.TUNNEL || 'cloudflare').toLowerCase();
const CONNECT_FILE = path.join(ROOT, 'connect.html');
let tunnelProc = null, stopping = false;

async function publishLink(url, kind) {
  const link = `${url}/#t=${ACCESS_TOKEN}`;
  console.log(`\n📱 Mở trên điện thoại (${kind}):\n   ${url}\n   (link đăng nhập nhanh + mã QR: ${CONNECT_FILE})\n`);
  let qr = '';
  try { qr = await (await import('qrcode')).toString(link, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }); } catch {}
  const e = s => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  fs.writeFileSync(CONNECT_FILE, `<!DOCTYPE html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Kết nối Claude Remote</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#141413;color:#f0eee6;font:15px/1.5 system-ui,sans-serif}
.c{background:#1e1d1b;border:1px solid #34322e;border-radius:22px;padding:28px;max-width:380px;text-align:center}h1{font-size:20px;margin:0 0 6px}p{color:#8f8c83;margin:0 0 18px}
.qr{background:#fff;border-radius:14px;padding:12px;width:260px;margin:0 auto 18px}a{color:#e88a6b;word-break:break-all}small{display:block;margin-top:16px;color:#8f8c83}</style></head>
<body><div class="c"><h1>Quét bằng điện thoại</h1><p>Mở camera điện thoại và quét mã để đăng nhập Claude Remote.</p>
<div class="qr">${qr}</div><a href="${e(link)}">${e(url)}</a>
<small>Mã QR chứa mật khẩu đăng nhập — đừng chia sẻ ảnh chụp trang này.<br>Kết nối: ${e(kind)} · tạo lúc ${new Date().toLocaleString('vi-VN')}</small></div></body></html>`);
  if (process.env.OPEN_CONNECT_PAGE !== '0') {
    execFile('cmd', ['/c', 'start', '', CONNECT_FILE], { windowsHide: true }, () => {});
  }
}

// Nếu lần trước server bị tắt đột ngột, cloudflared cũ có thể còn chạy: dọn theo PID đã lưu.
const PID_FILE = path.join(ROOT, '.tunnel.pid');
function killStaleTunnel() {
  try {
    const pid = Number(fs.readFileSync(PID_FILE, 'utf8'));
    // lọc theo cả PID lẫn tên file: không bao giờ kill nhầm tiến trình khác được cấp lại PID cũ
    if (pid) execFile('taskkill', ['/F', '/FI', `PID eq ${pid}`, '/FI', 'IMAGENAME eq cloudflared.exe'], { windowsHide: true }, () => {});
  } catch {}
}

function startCloudflare() {
  console.log('[tunnel] Đang mở Cloudflare Tunnel…');
  const proc = spawn('cloudflared', ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${PORT}`], { windowsHide: true });
  tunnelProc = proc;
  if (proc.pid) fs.writeFileSync(PID_FILE, String(proc.pid));
  let found = false;
  const onData = d => {
    const m = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(String(d));
    if (m && !found) { found = true; publishLink(m[0], 'Cloudflare Tunnel'); }
  };
  proc.stdout.on('data', onData);
  proc.stderr.on('data', onData);
  proc.on('error', e => console.log('[tunnel] Không chạy được cloudflared:', e.message, '— cài từ https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/'));
  proc.on('exit', code => {
    tunnelProc = null;
    if (stopping) return;
    console.log(`[tunnel] cloudflared đã thoát (mã ${code}), thử lại sau 10 giây — link mới sẽ khác link cũ.`);
    setTimeout(startCloudflare, 10_000);
  });
}

function startTailscale() {
  execFile('tailscale', ['serve', '--bg', `http://127.0.0.1:${PORT}`], { timeout: 20_000, windowsHide: true }, err => {
    if (err) return console.log('[tunnel] tailscale serve lỗi:', String(err.message).split('\n')[0], '— đã đăng nhập Tailscale chưa?');
    execFile('tailscale', ['status', '--json'], { timeout: 5000, windowsHide: true }, (err2, stdout) => {
      try {
        const dns = JSON.parse(stdout).Self?.DNSName?.replace(/\.$/, '');
        if (dns) publishLink(`https://${dns}`, 'Tailscale');
      } catch { console.log('[tunnel] Không đọc được tên máy Tailscale'); }
    });
  });
}

function shutdown() {
  stopping = true;
  try { tunnelProc?.kill(); } catch {}
  for (const r of runners.values()) r.close();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('exit', () => { try { tunnelProc?.kill(); } catch {} });

server.listen(PORT, HOST, () => {
  console.log(`\nClaude Remote đang chạy: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`Provider: ${process.env.ANTHROPIC_BASE_URL || '(mặc định Anthropic)'}  Model: ${process.env.ANTHROPIC_MODEL || '(mặc định)'}`);
  if (TUNNEL === 'cloudflare') { killStaleTunnel(); setTimeout(startCloudflare, 500); }
  else if (TUNNEL === 'tailscale') startTailscale();
  else console.log('[tunnel] Tắt (TUNNEL=none).');
});
