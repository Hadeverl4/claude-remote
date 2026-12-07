// Claude Remote — điều khiển Claude Code (dùng model bên thứ ba / custom provider) từ điện thoại.
// Chạy: node server.mjs   (cấu hình trong .env)
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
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
  for (const k of ['ACCESS_TOKEN', 'PORT', 'HOST', 'DEFAULT_CWD', 'DEFAULT_PERMISSION_MODE', 'IDLE_MINUTES', 'MODEL_CHOICES']) delete env[k];
  for (const [k, v] of Object.entries(env)) if (v === '') delete env[k]; // biến để trống trong .env = không đặt
  return env;
}

// ---------- Helpers ----------
// Cookie phiên = HMAC(ACCESS_TOKEN): giữ đăng nhập qua restart; đổi token là mọi thiết bị bị đăng xuất.
const SESSION_COOKIE = crypto.createHmac('sha256', ACCESS_TOKEN).update('claude-remote-session-v1').digest('base64url');
const loginFails = new Map(); // ip -> {n, until}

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
  const xff = req.headers['x-forwarded-for'];
  return fromLocalProxy && xff ? xff.split(',')[0].trim() : remote;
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
      if (size > limit) { reject(new Error('Body quá lớn')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error('JSON không hợp lệ')); }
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
    this.clients = new Set();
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
    if (persist) {
      this.log.push(ev);
      if (this.log.length > 3000) this.log.splice(0, this.log.length - 3000);
    }
    const line = `id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`;
    for (const res of this.clients) res.write(line);
  }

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
    for (const res of this.clients) res.end();
    runners.delete(this.id);
  }

  info() {
    return {
      id: this.id, cwd: this.cwd, sessionId: this.sessionId, busy: this.busy, title: this.title,
      permissionMode: this.permissionMode, model: this.model, pending: this.pending.size,
      lastActivity: this.lastActivity, clients: this.clients.size,
    };
  }
}

// Dọn phiên nhàn rỗi + bộ đếm đăng nhập sai
setInterval(() => {
  const now = Date.now();
  for (const [ip, f] of loginFails) if (f.until < now && loginFails.size > 1000) loginFails.delete(ip);
  for (const r of runners.values()) {
    if (!r.busy && r.pending.size === 0 && r.clients.size === 0 && now - r.lastActivity > IDLE_MINUTES * 60_000) {
      console.log('[idle] đóng phiên', r.id);
      r.close();
    }
  }
}, 60_000);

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
      const { token } = await readBody(req);
      if (!token || !safeEqual(token, ACCESS_TOKEN)) {
        const n = (f?.n || 0) + 1;
        loginFails.set(ip, { n, until: n >= 8 ? Date.now() + 10 * 60_000 : 0 });
        return send(res, 401, { error: 'Sai token' });
      }
      loginFails.delete(ip);
      const secure = req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : '';
      return send(res, 200, { ok: true }, { 'Set-Cookie': `cr_session=${SESSION_COOKIE}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${secure}` });
    }

    if (!isAuthed(req)) return send(res, 401, { error: 'Chưa đăng nhập' });

    if (p === '/api/me') {
      return send(res, 200, {
        ok: true, defaultCwd: DEFAULT_CWD, defaultMode: DEFAULT_MODE, models: MODELS,
        defaultModel: process.env.ANTHROPIC_MODEL || '', baseUrl: process.env.ANTHROPIC_BASE_URL || '(mặc định Anthropic)',
      });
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

      if (action === 'events') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        const after = Number(req.headers['last-event-id'] || url.searchParams.get('after') || 0);
        res.write(`data: ${JSON.stringify({ kind: 'hello', info: r.info() })}\n\n`);
        for (const ev of r.log) if (ev.seq > after) res.write(`id: ${ev.seq}\ndata: ${JSON.stringify(ev)}\n\n`);
        // gửi lại các yêu cầu quyền đang chờ (phòng khi đã bị cắt khỏi log)
        r.clients.add(res);
        const ping = setInterval(() => res.write(': ping\n\n'), 20_000);
        req.on('close', () => { clearInterval(ping); r.clients.delete(res); });
        return;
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
    if (!res.headersSent) send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`\nClaude Remote đang chạy: http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
  console.log(`Provider: ${process.env.ANTHROPIC_BASE_URL || '(mặc định Anthropic)'}  Model: ${process.env.ANTHROPIC_MODEL || '(mặc định)'}`);
  execFile('tailscale', ['status', '--json'], { timeout: 5000, windowsHide: true }, (err, stdout) => {
    if (err) return console.log('Tailscale: chưa chạy — xem README để truy cập từ điện thoại.');
    try {
      const dns = JSON.parse(stdout).Self?.DNSName?.replace(/\.$/, '');
      if (dns) console.log(`Từ điện thoại (sau khi chạy "tailscale serve"): https://${dns}/#t=${ACCESS_TOKEN}`);
    } catch {}
  });
});
