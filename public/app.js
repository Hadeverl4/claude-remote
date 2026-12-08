'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let ME = null, es = null, current = null;

// ---------- Icons (inline SVG, stroke = currentColor) ----------
const sv = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const I = {
  spark: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.5l1.9 6.1 6.1 1.9-6.1 1.9L12 18.5l-1.9-6.1L4 10.5l6.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z" opacity=".75"/></svg>',
  back: sv('<path d="M15 18l-6-6 6-6"/>'),
  chev: sv('<path d="M9 18l6-6-6-6"/>'),
  bell: sv('<path d="M6 8a6 6 0 1112 0c0 7 3 8 3 8H3s3-1 3-8"/><path d="M10.3 21a1.9 1.9 0 003.4 0"/>'),
  refresh: sv('<path d="M21 12a9 9 0 11-3-6.7L21 8"/><path d="M21 3v5h-5"/>'),
  folder: sv('<path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z"/>'),
  arrowR: sv('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  plus: sv('<path d="M12 5v14M5 12h14"/>'),
  chat: sv('<path d="M21 12a8 8 0 01-11.6 7.1L4 20l1-4.6A8 8 0 1121 12z"/>'),
  close: sv('<path d="M18 6L6 18M6 6l12 12"/>'),
  send: sv('<path d="M12 19V5M5 12l7-7 7 7"/>'),
  stop: '<svg viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="2.5"/></svg>',
  clip: sv('<path d="M21 11.5l-8.6 8.6a5.5 5.5 0 01-7.8-7.8l8.6-8.6a3.7 3.7 0 015.2 5.2l-8.6 8.6a1.8 1.8 0 01-2.6-2.6l7.9-7.9"/>'),
  check: sv('<path d="M20 6L9 17l-5-5"/>'),
  x: sv('<path d="M18 6L6 18M6 6l12 12"/>'),
  shield: sv('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'),
  plan: sv('<path d="M9 5h11M9 12h11M9 19h11M4 5h.01M4 12h.01M4 19h.01"/>'),
  help: sv('<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 015 .5c0 1.7-2.5 2-2.5 4M12 17h.01"/>'),
  cpu: sv('<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 9h6v6H9zM9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>'),
  globe: sv('<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 010 18M12 3a14 14 0 000 18"/>'),
  lock: sv('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 018 0v4"/>'),
  branch: sv('<circle cx="6" cy="6" r="2.5"/><circle cx="6" cy="18" r="2.5"/><circle cx="18" cy="8" r="2.5"/><path d="M6 8.5v7M18 10.5c0 4-6 3-11 5.5"/>'),
  brain: sv('<path d="M9 4a3 3 0 00-3 3 3 3 0 00-2 5 3 3 0 002 5 3 3 0 006 0V7a3 3 0 00-3-3zM15 4a3 3 0 013 3 3 3 0 012 5 3 3 0 01-2 5 3 3 0 01-6 0"/>'),
  // tool icons
  terminal: sv('<path d="M4 17l6-5-6-5M12 19h8"/>'),
  file: sv('<path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z"/><path d="M14 3v5h5"/>'),
  edit: sv('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/>'),
  search: sv('<circle cx="11" cy="11" r="7"/><path d="M21 21l-4.3-4.3"/>'),
  list: sv('<path d="M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>'),
  bot: sv('<rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13h.01M15 13h.01"/>'),
  tool: sv('<path d="M14.7 6.3a4 4 0 005 5L13 18l-3 3-4-4 3-3 6.7-6.7a4 4 0 01-1-1z"/>'),
};
const TOOL_ICON = { Bash: 'terminal', PowerShell: 'terminal', Read: 'file', Write: 'edit', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit', Grep: 'search', Glob: 'search', WebFetch: 'globe', WebSearch: 'globe', TodoWrite: 'list', Task: 'bot', Agent: 'bot' };

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Claude-Remote': '1' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, method: opts.method || (opts.body ? 'POST' : 'GET') });
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('auth'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút';
  if (s < 86400) return Math.floor(s / 3600) + ' giờ'; if (s < 86400 * 30) return Math.floor(s / 86400) + ' ngày';
  return new Date(ms).toLocaleDateString('vi-VN');
}
const base = p => p.split(/[\\/]/).filter(Boolean).pop() || p;
const hostOf = u => { try { return new URL(u).host; } catch { return u; } };
function tileColor(name) {
  let h = 0; for (const c of name) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const hue = [14, 32, 150, 190, 215, 265, 330][h % 7];
  return `background:hsl(${hue} 55% 55% / .16);color:hsl(${hue} 60% 62%)`;
}
function toast(msg) {
  const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg;
  document.body.appendChild(t); setTimeout(() => t.remove(), 2600);
}
const fail = e => { if (e.message !== 'auth') toast(e.message); };

// ---------- Markdown tối giản, an toàn ----------
function md(src) {
  const blocks = [];
  src = src.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_, l, code) => { blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  const inline = t => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  const lines = src.split('\n'); let html = '', list = null, para = [], table = [];
  const flushP = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  const flushL = () => { if (list) { html += `</${list}>`; list = null; } };
  const flushT = () => {
    if (!table.length) return;
    const rows = table.filter(r => !/^\s*\|?\s*:?-{2,}/.test(r)).map(r => r.replace(/^\s*\||\|\s*$/g, '').split('|'));
    html += '<table>' + rows.map((c, i) => '<tr>' + c.map(x => `<${i ? 'td' : 'th'}>${inline(x.trim())}</${i ? 'td' : 'th'}>`).join('') + '</tr>').join('') + '</table>';
    table = [];
  };
  for (const ln of lines) {
    let m;
    if (/^\s*\|.*\|\s*$/.test(ln)) { flushP(); flushL(); table.push(ln); continue; } else flushT();
    if ((m = /^\u0000(\d+)\u0000$/.exec(ln.trim()))) { flushP(); flushL(); html += blocks[m[1]]; continue; }
    if ((m = /^(#{1,6})\s+(.*)/.exec(ln))) { flushP(); flushL(); html += `<h3>${inline(m[2])}</h3>`; continue; }
    if ((m = /^\s*[-*]\s+(.*)/.exec(ln))) { flushP(); if (list !== 'ul') { flushL(); html += '<ul>'; list = 'ul'; } html += `<li>${inline(m[1])}</li>`; continue; }
    if ((m = /^\s*\d+[.)]\s+(.*)/.exec(ln))) { flushP(); if (list !== 'ol') { flushL(); html += '<ol>'; list = 'ol'; } html += `<li>${inline(m[1])}</li>`; continue; }
    if (!ln.trim()) { flushP(); flushL(); continue; }
    flushL(); para.push(ln);
  }
  flushP(); flushL(); flushT();
  return html.replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}

// ---------- Thông báo ----------
let swReg = null;
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').then(r => swReg = r).catch(() => {});
function notify(title, body) {
  if (!document.hidden) return;
  navigator.vibrate?.([120, 60, 120]);
  if (window.Notification?.permission === 'granted') {
    if (swReg) swReg.showNotification(title, { body, tag: 'claude-remote', renotify: true, icon: '/icon.svg' });
    else try { new Notification(title, { body }); } catch {}
  }
}

// ---------- Login ----------
function showLogin(err) {
  closeStream();
  app.innerHTML = `<div class="login">
    <div class="mark lg">${I.spark}</div>
    <h1>Claude Remote</h1>
    <p>Điều khiển Claude Code trên máy tính của bạn từ bất cứ đâu.</p>
    <form id="lf">
      <label class="field">${I.lock}<input type="password" id="tok" placeholder="Access token" autocomplete="current-password" autocapitalize="off" spellcheck="false"></label>
      <button class="btn primary block lg">Đăng nhập</button>
    </form>
    <div class="err">${esc(err || '')}</div>
    <p class="muted" style="font-size:12.5px;margin-top:18px">Token nằm ở dòng <span class="mono">ACCESS_TOKEN</span> trong file <span class="mono">.env</span> trên máy tính.</p>
  </div>`;
  $('#lf').onsubmit = async e => { e.preventDefault(); await doLogin($('#tok').value.trim()); };
}
async function doLogin(token) {
  try { await api('/api/login', { body: { token } }); location.hash = '#/'; boot(); }
  catch (e) { showLogin(e.message); }
}

// ---------- Home ----------
async function showHome() {
  closeStream();
  app.innerHTML = `
    <div class="top"><div class="mark">${I.spark}</div><div class="ttl"><b>Claude Remote</b><small>Máy tính đang trực tuyến</small></div>
      <button class="ibtn" id="bell" aria-label="Bật thông báo">${I.bell}</button>
      <button class="ibtn" id="rf" aria-label="Làm mới">${I.refresh}</button></div>
    <div class="scroll"><div class="pad">
      <div class="hero"><h2>Hôm nay làm gì nào?</h2><p>Mở một dự án để tiếp tục phiên cũ hoặc bắt đầu phiên mới.</p>
        <div class="chips"><span class="chip ok"><span class="dot idle"></span>Online</span>
          <span class="chip">${I.globe}${esc(hostOf(ME.baseUrl))}</span>
          ${ME.defaultModel ? `<span class="chip">${I.cpu}${esc(ME.defaultModel)}</span>` : ''}</div></div>
      <form id="pf" class="field">${I.folder}<input type="text" id="path" placeholder="Đường dẫn thư mục…" value="${esc(ME.defaultCwd)}" autocapitalize="off" spellcheck="false">
        <button class="btn primary" aria-label="Mở">${I.arrowR}</button></form>
      <div id="live"></div>
      <div class="section"><h3>Dự án gần đây</h3><span class="count" id="pc"></span></div>
      <div class="list" id="projects"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
    </div></div>`;
  $('#rf').onclick = showHome;
  $('#bell').onclick = async () => {
    if (!window.Notification) return toast('Trình duyệt không hỗ trợ thông báo');
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Đã bật thông báo' : 'Thông báo bị chặn (cần mở qua HTTPS)');
  };
  $('#pf').onsubmit = e => { e.preventDefault(); const v = $('#path').value.trim(); if (v) go('#/p/' + encodeURIComponent(v)); };
  try {
    const [runners, projects] = await Promise.all([api('/api/runners'), api('/api/projects')]);
    $('#live').innerHTML = runners.length ? `<div class="section"><h3>Đang chạy</h3><span class="count">${runners.length}</span></div>
      <div class="list">${runners.map(r => {
        const st = r.pending ? ['wait', 'Chờ bạn duyệt', 'warn'] : r.busy ? ['busy', 'Đang làm', 'live'] : ['idle', 'Rảnh', ''];
        return `<button class="row" data-r="${r.id}"><span class="dot ${st[0]}"></span><div class="body">
          <div class="t">${esc(r.title || 'Phiên mới')}</div><div class="m">${esc(base(r.cwd))} · ${ago(r.lastActivity)}</div></div>
          <span class="badge ${st[2]}">${st[1]}</span></button>`;
      }).join('')}</div>` : '';
    $('#pc').textContent = projects.length || '';
    $('#projects').innerHTML = projects.length ? projects.map(p => {
      const n = base(p.cwd);
      return `<button class="row" data-p="${esc(p.cwd)}"><span class="tile" style="${tileColor(n)}">${esc(n[0]?.toUpperCase() || '?')}</span>
        <div class="body"><div class="t">${esc(n)}</div><div class="m">${esc(p.cwd)}</div></div><span class="end">${ago(p.lastModified)}</span>${I.chev.replace('<svg', '<svg class="chev"')}</button>`;
    }).join('') : '<div class="empty">Chưa có dự án nào. Nhập đường dẫn thư mục ở trên để bắt đầu.</div>';
    app.querySelectorAll('[data-r]').forEach(b => b.onclick = () => go('#/r/' + b.dataset.r));
    app.querySelectorAll('[data-p]').forEach(b => b.onclick = () => go('#/p/' + encodeURIComponent(b.dataset.p)));
  } catch (e) { fail(e); }
}

// ---------- Project ----------
async function showProject(cwd) {
  closeStream();
  const n = base(cwd);
  app.innerHTML = `
    <div class="top"><button class="ibtn" id="back" aria-label="Quay lại">${I.back}</button>
      <div class="ttl"><b>${esc(n)}</b><small>${esc(cwd)}</small></div></div>
    <div class="scroll"><div class="pad">
      <button class="btn primary block lg" id="new">${I.plus}Phiên mới</button>
      <div class="section"><h3>Phiên trước</h3><span class="count">kể cả từ Claude Desktop</span></div>
      <div class="list" id="sl"><div class="skeleton"></div><div class="skeleton"></div></div>
    </div></div>`;
  $('#back').onclick = () => go('#/');
  $('#new').onclick = () => openRunner({ cwd });
  try {
    const list = await api('/api/sessions?cwd=' + encodeURIComponent(cwd));
    $('#sl').innerHTML = list.length ? list.map(s => `<button class="row" data-s="${s.sessionId}" data-title="${esc(s.title)}">
      <span class="tile" style="background:var(--surface-2);color:var(--text-2)">${I.chat}</span>
      <div class="body"><div class="t wrap">${esc(s.title)}</div>
      <div class="m">${ago(s.lastModified)}${s.gitBranch ? ' · ' + esc(s.gitBranch) : ''}</div></div>
      ${s.runnerId ? '<span class="badge live">Đang mở</span>' : ''}</button>`).join('') : '<div class="empty">Chưa có phiên nào trong thư mục này.</div>';
    app.querySelectorAll('[data-s]').forEach(b => b.onclick = () => openRunner({ cwd, resume: b.dataset.s, title: b.dataset.title }));
  } catch (e) { $('#sl').innerHTML = `<div class="empty" style="color:var(--danger)">${esc(e.message)}</div>`; }
}
async function openRunner(body) {
  try { const r = await api('/api/runners', { body }); go('#/r/' + r.id); }
  catch (e) { fail(e); }
}

// ---------- Chat ----------
const MODES = [['default', 'Hỏi quyền'], ['acceptEdits', 'Tự sửa file'], ['plan', 'Lập kế hoạch'], ['auto', 'Tự động'], ['bypassPermissions', 'Bỏ qua quyền']];
const SUGGESTIONS = ['Tóm tắt dự án này giúp mình', 'Kiểm tra git status và các thay đổi gần đây', 'Tìm và sửa lỗi trong code'];
function closeStream() { if (es) { es.close(); es = null; } current = null; document.querySelector('.scrim')?.remove(); }

function showChat(id) {
  closeStream();
  current = { id, tools: new Map(), streamEl: null, images: [], info: {}, count: 0, lastWho: null };
  app.innerHTML = `
    <div class="top"><button class="ibtn" id="back" aria-label="Quay lại">${I.back}</button>
      <div class="ttl"><b id="title">…</b><small id="subt"></small></div>
      <button class="ibtn" id="close" aria-label="Đóng phiên">${I.close}</button></div>
    <div class="scroll" id="sc"><div class="msgs" id="msgs"></div><div id="typing" class="msgs hidden" style="padding-top:0"><div class="typing"><i></i><i></i><i></i></div></div></div>
    <div class="composer">
      <div class="ctl">
        <span class="pill state" id="state"><span class="dot" id="dot"></span><span id="stateTxt">…</span></span>
        <label class="pill" id="modePill">${I.shield}<span id="modeTxt">Hỏi quyền</span><select id="mode" aria-label="Chế độ quyền">${MODES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        <button class="pill" id="modelBtn">${I.cpu}<span id="modelTxt">Model</span></button>
      </div>
      <div class="thumbs" id="thumbs"></div>
      <div class="box">
        <label class="round attach" aria-label="Đính kèm ảnh">${I.clip}<input type="file" id="file" accept="image/*" multiple hidden></label>
        <textarea id="inp" rows="1" placeholder="Nhắn cho Claude…" enterkeyhint="send"></textarea>
        <button class="round send" id="sendBtn" aria-label="Gửi" disabled>${I.send}</button>
        <button class="round stop hidden" id="stopBtn" aria-label="Dừng">${I.stop}</button>
      </div>
    </div>`;
  $('#back').onclick = () => go('#/');
  $('#close').onclick = () => sheet({
    title: 'Đóng phiên này?', text: 'Tiến trình Claude Code trên máy tính sẽ dừng. Lịch sử vẫn được lưu, bạn có thể mở lại sau.',
    ok: 'Đóng phiên', danger: true,
    onOk: async () => { await api(`/api/runners/${id}`, { method: 'DELETE' }).catch(() => {}); go('#/'); },
  });
  const inp = $('#inp');
  const sync = () => { $('#sendBtn').disabled = !inp.value.trim() && !current.images.length; };
  inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, innerHeight * .38) + 'px'; sync(); };
  inp.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMsg(); } };
  current.sync = sync;
  $('#sendBtn').onclick = sendMsg;
  $('#stopBtn').onclick = () => api(`/api/runners/${id}/interrupt`, { body: {} }).catch(fail);
  $('#mode').onchange = e => {
    const mode = e.target.value;
    setStatus({ permissionMode: mode });
    api(`/api/runners/${id}/mode`, { body: { mode } }).catch(fail);
  };
  $('#modelBtn').onclick = modelSheet;
  $('#file').onchange = async e => {
    for (const f of e.target.files) current.images.push(await shrink(f));
    e.target.value = ''; renderThumbs();
  };
  connect(id);
}

function sheet({ title, text, body = '', ok = 'OK', danger = false, onOk }) {
  const s = document.createElement('div'); s.className = 'scrim';
  s.innerHTML = `<div class="sheet" role="dialog"><div class="grab"></div><h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}${body}
    <div class="acts"><button class="btn" data-x>Huỷ</button><button class="btn ${danger ? 'danger' : 'primary'}" data-ok>${esc(ok)}</button></div></div>`;
  s.onclick = e => { if (e.target === s || e.target.closest('[data-x]')) s.remove(); };
  s.querySelector('[data-ok]').onclick = async () => { if (await onOk?.(s) !== false) s.remove(); };
  document.body.appendChild(s);
  return s;
}
function modelSheet() {
  const cur = current.info?.model || '';
  const runnerId = current.id;
  const apply = model => {
    setStatus({ model });
    api(`/api/runners/${runnerId}/model`, { body: { model } }).then(() => toast(model ? 'Đã đổi sang ' + model : 'Dùng model mặc định')).catch(fail);
  };
  const s = sheet({
    title: 'Chọn model', text: 'Áp dụng cho phiên này. Chạm để chọn, hoặc gõ tên model bất kỳ rồi bấm Dùng.',
    body: `<div class="row2"><label class="field" style="flex:1">${I.search}<input type="text" id="mdl" placeholder="Tìm hoặc gõ tên model…" autocapitalize="off" autocomplete="off" spellcheck="false"></label>
      <button class="ibtn" id="mdlRefresh" aria-label="Tải lại danh sách">${I.refresh}</button></div>
      <div class="mlist" id="mlist"><div class="skeleton"></div><div class="skeleton"></div><div class="skeleton"></div></div>
      <div class="mnote" id="mnote"></div>`,
    ok: 'Dùng',
    onOk: s => { const v = s.querySelector('#mdl').value.trim(); if (!v) { toast('Gõ tên model hoặc chọn trong danh sách'); return false; } apply(v); },
  });
  s.querySelector('[data-x]').textContent = 'Mặc định';
  s.querySelector('[data-x]').onclick = () => { apply(''); s.remove(); };
  const inp = s.querySelector('#mdl'), list = s.querySelector('#mlist'), noteEl = s.querySelector('#mnote');
  let models = [];
  const SRC = { config: 'từ .env', provider: 'provider', 'claude-code': 'Claude Code' };
  const render = () => {
    const q = inp.value.trim().toLowerCase();
    const shown = models.filter(m => !q || m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q)).slice(0, 300);
    list.innerHTML = shown.length ? shown.map(m => `<button class="mrow${m.id === cur ? ' on' : ''}" data-id="${esc(m.id)}">
        <div class="body"><div class="t">${esc(m.name)}</div>${m.name !== m.id ? `<div class="m mono">${esc(m.id)}</div>` : ''}</div>
        <span class="badge${m.source === 'config' ? ' live' : ''}">${esc(m.note || SRC[m.source] || '')}</span>${m.id === cur ? `<span class="ok-ic">${I.check}</span>` : ''}</button>`).join('')
      : `<div class="empty">${q ? 'Không có model khớp. Bấm <b>Dùng</b> để dùng đúng tên vừa gõ.' : 'Không có model nào.'}</div>`;
    list.querySelectorAll('[data-id]').forEach(b => b.onclick = () => { apply(b.dataset.id); s.remove(); });
  };
  const load = async refresh => {
    list.innerHTML = '<div class="skeleton"></div><div class="skeleton"></div>';
    try {
      const r = await api(`/api/models?runner=${encodeURIComponent(runnerId)}${refresh ? '&refresh=1' : ''}`);
      models = r.models || [];
      const nCfg = models.filter(m => m.source === 'config').length;
      noteEl.textContent = r.providerError
        ? `Provider không trả danh sách model (${r.providerError}). ${models.length ? 'Đang hiện model từ cấu hình / Claude Code. ' : ''}Vẫn có thể gõ tên model.`
        : `Provider có ${r.providerCount} model${nCfg ? ` · ${nCfg} model đặt trong .env` : ''}`;
      noteEl.classList.toggle('warn', !!r.providerError);
      render();
    } catch (e) { list.innerHTML = `<div class="empty" style="color:var(--danger)">${esc(e.message)}</div>`; }
  };
  inp.oninput = render;
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); s.querySelector('[data-ok]').click(); } };
  s.querySelector('#mdlRefresh').onclick = () => load(true);
  load(false);
}

function renderThumbs() {
  $('#thumbs').innerHTML = current.images.map((src, i) => `<div><img src="${src}" alt=""><button data-i="${i}" aria-label="Bỏ ảnh">${I.x}</button></div>`).join('');
  $('#thumbs').querySelectorAll('button').forEach(b => b.onclick = () => { current.images.splice(+b.dataset.i, 1); renderThumbs(); });
  current.sync();
}
// thu nhỏ ảnh để gửi nhanh qua mạng di động
function shrink(file) {
  return new Promise(res => {
    const img = new Image(); const url = URL.createObjectURL(file);
    img.onload = () => {
      const k = Math.min(1, 1600 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      res(c.toDataURL('image/jpeg', .85));
    };
    img.src = url;
  });
}

async function sendMsg() {
  const inp = $('#inp'); const text = inp.value.trim();
  if (!text && !current.images.length) return;
  const images = current.images; current.images = []; renderThumbs();
  inp.value = ''; inp.style.height = 'auto'; current.sync();
  try { await api(`/api/runners/${current.id}/send`, { body: { text, images } }); }
  catch (e) { inp.value = text; current.sync(); fail(e); }
}

// Long-polling (chạy được qua Cloudflare Tunnel, Tailscale, LAN — không cần SSE/WebSocket)
function connect(id) {
  const ctrl = new AbortController();
  es = { close: () => ctrl.abort() };
  let lastSeq = 0, first = true, fails = 0;
  const alive = () => current?.id === id && !ctrl.signal.aborted;
  (async () => {
    while (alive()) {
      try {
        const r = await fetch(`/api/runners/${id}/poll?after=${lastSeq}${first ? '&now=1' : ''}`,{ credentials: 'same-origin', cache: 'no-store', signal: ctrl.signal });
        if (!alive()) return;
        if (r.status === 404) { note('Phiên đã đóng trên máy tính.', true); setStatus({ busy: false }); return; }
        if (r.status === 401) return showLogin();
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const data = await r.json();
        if (fails) { fails = 0; setConn(true); }
        setStatus(data.info);
        for (const ev of data.events) { if (ev.seq > lastSeq) lastSeq = ev.seq; handle(ev); }
        if (first) { first = false; setTimeout(() => { if (alive() && !current.count) welcome(); }, 150); }
      } catch (e) {
        if (!alive()) return;
        fails++; setConn(false);
        await new Promise(res => setTimeout(res, Math.min(8000, 800 * fails)));
      }
    }
  })();
}
function setConn(ok) {
  const s = $('#stateTxt'); if (!s) return;
  if (!ok) { $('#dot').className = 'dot wait'; s.textContent = 'Mất kết nối, đang thử lại…'; }
  else setStatus({});
}

function welcome() {
  if ($('#welcome') || current.count) return;
  add(`<div class="welcome" id="welcome"><div class="mark lg">${I.spark}</div><h2>Bắt đầu nào</h2>
    <p>Claude đang làm việc trong <b>${esc(base(current.info.cwd || ''))}</b></p>
    <div class="sugg">${SUGGESTIONS.map(s => `<button>${esc(s)}</button>`).join('')}</div></div>`, true);
  $('#welcome').querySelectorAll('button').forEach(b => b.onclick = () => { const i = $('#inp'); i.value = b.textContent; i.focus(); i.oninput(); });
}

function scrollEnd(force) {
  const m = $('#sc'); if (!m) return;
  if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 260) requestAnimationFrame(() => m.scrollTop = m.scrollHeight);
}
function add(html, isMeta) {
  const m = $('#msgs');
  if (!isMeta) { $('#welcome')?.remove(); current.count++; }
  m.insertAdjacentHTML('beforeend', html); scrollEnd(); return m.lastElementChild;
}
function note(text, err) { add(`<div class="note${err ? ' err' : ''}"><span>${esc(text)}</span></div>`, true); }
function claudeHeader(h) {
  if (current.lastWho === 'claude') return;
  current.lastWho = 'claude';
  add(`<div class="who${h}"><span class="mark sm">${I.spark}</span>Claude</div>`);
}
function setStatus(info) {
  Object.assign(current.info, info);
  const i = current.info;
  $('#title').textContent = i.title || 'Phiên mới';
  $('#subt').textContent = i.cwd ? base(i.cwd) + (i.model ? ' · ' + i.model : '') : '';
  const mode = i.permissionMode || 'default';
  $('#mode').value = mode;
  $('#modeTxt').textContent = (MODES.find(m => m[0] === mode) || MODES[0])[1];
  $('#modePill').classList.toggle('danger', mode === 'bypassPermissions');
  $('#modelTxt').textContent = i.model || 'Model';
  $('#dot').className = 'dot ' + (i.busy ? 'busy' : 'idle');
  $('#stateTxt').textContent = i.busy ? 'Đang làm' : 'Sẵn sàng';
  $('#sendBtn').classList.toggle('hidden', !!i.busy);
  $('#stopBtn').classList.toggle('hidden', !i.busy);
  $('#typing').classList.toggle('hidden', !i.busy || !!current.streamEl || document.querySelector('.perm'));
  if (i.busy) scrollEnd();
}
function toolArg(inputStr) {
  let inp = {}; try { inp = JSON.parse(inputStr); } catch {}
  const pick = inp.command || inp.file_path || inp.notebook_path || inp.path || inp.pattern || inp.url || inp.query || inp.description || inp.prompt || '';
  return String(pick).split('\n')[0].slice(0, 140);
}
function endStream() { current.streamEl?.remove(); current.streamEl = null; }

function handle(ev) {
  const h = ev.history ? ' history' : '';
  switch (ev.kind) {
    case 'status': if (!ev.busy) endStream(); setStatus({ busy: ev.busy }); break;
    case 'session': setStatus({ sessionId: ev.sessionId }); break;
    case 'user':
      if (!current.info.title) setStatus({ title: ev.text.slice(0, 80) });
      current.lastWho = 'user';
      add(`<div class="turn-user${h}"><div class="bubble">${esc(ev.text)}</div></div>`); scrollEnd(true); break;
    case 'delta':
      if (!current.streamEl) { claudeHeader(''); current.streamEl = add('<div class="prose streaming"></div>'); $('#typing').classList.add('hidden'); }
      current.streamEl.textContent += ev.text; scrollEnd(); break;
    case 'assistant':
      endStream(); claudeHeader(h);
      add(`<div class="prose${h}">${md(ev.text)}</div>`); break;
    case 'thinking':
      claudeHeader(h);
      add(`<details class="think${h}"><summary>${I.brain.replace('<svg', '<svg width="14" height="14"')}Suy nghĩ</summary><div>${esc(ev.text)}</div></details>`); break;
    case 'tool_use': {
      endStream(); claudeHeader(h);
      const ic = I[TOOL_ICON[ev.name] || (ev.name.startsWith('mcp__') ? 'globe' : 'tool')];
      const el = add(`<details class="tool${h}"><summary><span class="ti">${ic}</span><span class="tn">${esc(ev.name.replace(/^mcp__/, ''))}</span>
        <span class="ta">${esc(toolArg(ev.input))}</span><span class="ts"><span class="spin"></span></span></summary>
        <div class="tb"><div class="lbl">Đầu vào</div><pre>${esc(ev.input)}</pre><div class="out"></div></div></details>`);
      current.tools.set(ev.id, el); break;
    }
    case 'tool_result': {
      const el = current.tools.get(ev.id);
      if (!el) break;
      el.classList.add(ev.isError ? 'err' : 'ok');
      el.querySelector('.ts').innerHTML = ev.isError ? I.x : I.check;
      el.querySelector('.out').innerHTML = `<div class="lbl">Kết quả</div><pre>${esc(ev.text || '(trống)')}</pre>`; break;
    }
    case 'result': {
      const bits = [ev.isError ? (ev.subtype && ev.subtype !== 'success' ? 'Dừng giữa chừng' : 'Có lỗi') : 'Xong'];
      if (ev.durationMs) bits.push((ev.durationMs / 1000).toFixed(1) + 's');
      if (ev.cost) bits.push('$' + ev.cost.toFixed(4));
      add(`<div class="done${ev.isError ? ' bad' : ''}">${bits.join(' · ')}</div>`, true);
      current.lastWho = null;
      if (!ev.history) notify('Claude đã xong', current.info.title || ''); break;
    }
    case 'init': setStatus({ model: ev.model }); break;
    case 'permission': renderPermission(ev); $('#typing').classList.add('hidden'); if (!ev.history) notify('Claude cần bạn duyệt', ev.tool); break;
    case 'permission_done': {
      const el = document.getElementById('perm-' + ev.reqId);
      if (el) el.outerHTML = `<div class="note"><span>${esc(el.dataset.tool)} · ${esc(ev.label)}</span></div>`;
      if (current.info.busy && !document.querySelector('.perm')) $('#typing').classList.remove('hidden');
      break;
    }
    case 'system': note(ev.text); break;
    case 'error': note(ev.text, true); break;
  }
}

function renderPermission(ev) {
  const id = 'perm-' + ev.reqId;
  if (document.getElementById(id)) return;
  const answer = body => api(`/api/runners/${current.id}/permission`, { body: { reqId: ev.reqId, ...body } }).catch(fail);

  if (ev.tool === 'AskUserQuestion') {
    const qs = ev.input.questions || [];
    const el = add(`<div class="perm" id="${id}" data-tool="Câu hỏi"><div class="ph">${I.help}Claude muốn hỏi bạn</div><div class="pb">${qs.map((q, qi) => `
      <div class="q"><b>${esc(q.question)}${q.multiSelect ? ' <span class="muted" style="font-weight:400">(chọn nhiều)</span>' : ''}</b>
      ${q.options.map((o, oi) => `<button class="opt" data-q="${qi}" data-o="${oi}">${esc(o.label)}<small>${esc(o.description || '')}</small></button>`).join('')}
      <input type="text" data-other="${qi}" placeholder="Câu trả lời khác…"></div>`).join('')}
      <div class="acts"><button class="btn" data-a="deny">Bỏ qua</button><button class="btn primary" data-a="send">Gửi trả lời</button></div></div></div>`);
    const sel = qs.map(() => new Set());
    el.querySelectorAll('.opt').forEach(b => b.onclick = () => {
      const qi = +b.dataset.q, oi = +b.dataset.o;
      if (!qs[qi].multiSelect) { sel[qi].clear(); el.querySelectorAll(`.opt[data-q="${qi}"]`).forEach(x => x.classList.remove('sel')); }
      sel[qi].has(oi) ? (sel[qi].delete(oi), b.classList.remove('sel')) : (sel[qi].add(oi), b.classList.add('sel'));
    });
    el.querySelector('[data-a=send]').onclick = () => {
      const answers = {};
      qs.forEach((q, qi) => {
        const other = el.querySelector(`[data-other="${qi}"]`).value.trim();
        const picked = [...sel[qi]].map(oi => q.options[oi].label);
        if (other) picked.push(other);
        answers[q.question] = picked.join(', ');
      });
      answer({ decision: 'allow', answers });
    };
    el.querySelector('[data-a=deny]').onclick = () => answer({ decision: 'deny', message: 'Người dùng bỏ qua câu hỏi' });
    scrollEnd(true);
    return;
  }

  const isPlan = ev.tool === 'ExitPlanMode';
  const bodyHtml = isPlan ? `<div class="prose">${md(ev.input.plan || '')}</div>` : `<pre>${esc(ev.input)}</pre>`;
  const el = add(`<div class="perm" id="${id}" data-tool="${esc(isPlan ? 'Kế hoạch' : ev.tool)}">
    <div class="ph">${isPlan ? I.plan + 'Duyệt kế hoạch' : I.shield + 'Cho phép ' + esc(ev.tool.replace(/^mcp__/, '')) + '?'}</div>
    <div class="pb">${ev.reason ? `<p class="reason">${esc(ev.reason)}</p>` : ''}${bodyHtml}
    <div class="acts">
      <button class="btn danger" data-a="deny">${I.x}Từ chối</button>
      <button class="btn ok" data-a="allow">${I.check}${isPlan ? 'Duyệt' : 'Cho phép'}</button>
      ${ev.canAlways ? '<button class="btn wide" data-a="always">Luôn cho phép trong phiên này</button>' : ''}
    </div>
    <input type="text" data-msg placeholder="Hoặc nhắn Claude làm cách khác…"></div></div>`);
  el.querySelector('[data-a=allow]').onclick = () => answer({ decision: 'allow' });
  el.querySelector('[data-a=always]')?.addEventListener('click', () => answer({ decision: 'always' }));
  el.querySelector('[data-a=deny]').onclick = () => {
    const msg = el.querySelector('[data-msg]').value.trim();
    answer({ decision: 'deny', message: msg || 'Người dùng từ chối', interrupt: !msg });
  };
  scrollEnd(true);
}

// ---------- Router ----------
function go(h) { if (location.hash === h) route(); else location.hash = h; }
function route() {
  if (/#t=/.test(location.hash)) return boot();
  if (!ME) return;
  const h = location.hash;
  let m;
  if ((m = /^#\/r\/([\w-]+)/.exec(h))) return showChat(m[1]);
  if ((m = /^#\/p\/(.+)/.exec(h))) return showProject(decodeURIComponent(m[1]));
  showHome();
}
window.addEventListener('hashchange', route);

async function boot() {
  const t = /#t=([\w-]+)/.exec(location.hash);
  if (t) { history.replaceState(null, '', '/#/'); return doLogin(t[1]); }
  try { ME = await api('/api/me'); route(); } catch (e) { if (e.message !== 'auth') showLogin(e.message); }
}
boot();
