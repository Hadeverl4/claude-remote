'use strict';
const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const app = $('#app');
let ME = null, es = null, current = null;

async function api(path, opts = {}) {
  const r = await fetch(path, { credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-Claude-Remote': '1' }, ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined, method: opts.method || (opts.body ? 'POST' : 'GET') });
  if (r.status === 401 && path !== '/api/login') { showLogin(); throw new Error('auth'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || r.statusText);
  return j;
}
function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 60) return 'vừa xong'; if (s < 3600) return Math.floor(s / 60) + ' phút trước';
  if (s < 86400) return Math.floor(s / 3600) + ' giờ trước'; return Math.floor(s / 86400) + ' ngày trước';
}
const base = p => p.split(/[\\/]/).filter(Boolean).pop() || p;

// ---------- Markdown tối giản, an toàn ----------
function md(src) {
  const blocks = [];
  src = src.replace(/```([\w+-]*)\n?([\s\S]*?)```/g, (_, l, code) => { blocks.push(`<pre><code>${esc(code.replace(/\n$/, ''))}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  const inline = t => esc(t)
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
    .replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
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
    if (swReg) swReg.showNotification(title, { body, tag: 'claude-remote', renotify: true });
    else try { new Notification(title, { body }); } catch {}
  }
}

// ---------- Login ----------
function showLogin(err) {
  closeStream();
  app.innerHTML = `<div class="login">
    <h2>Claude Remote</h2>
    <p class="muted">Nhập ACCESS_TOKEN (trong file .env trên máy tính).</p>
    <form id="lf"><input type="password" id="tok" placeholder="Access token" autocomplete="current-password">
    <div style="height:10px"></div><button class="btn primary" style="width:100%">Đăng nhập</button></form>
    <p class="sys error">${esc(err || '')}</p></div>`;
  $('#lf').onsubmit = async e => { e.preventDefault(); await doLogin($('#tok').value.trim()); };
}
async function doLogin(token) {
  try { await api('/api/login', { body: { token } }); location.hash = '#/'; boot(); }
  catch (e) { showLogin(e.message); }
}

// ---------- Home ----------
async function showHome() {
  closeStream();
  app.innerHTML = `<header><h1>Claude Remote<span class="sub">${esc(ME.baseUrl)}${ME.defaultModel ? ' · ' + esc(ME.defaultModel) : ''}</span></h1>
    <button class="iconbtn" id="bell" title="Bật thông báo">🔔</button><button class="iconbtn" id="rf">⟳</button></header>
    <main><div id="live"></div>
    <div class="sect">Mở thư mục</div>
    <form class="row" id="pf"><input type="text" id="path" placeholder="C:\\đường\\dẫn\\dự-án" value="${esc(ME.defaultCwd)}"><button class="btn primary">Mở</button></form>
    <div class="sect">Dự án gần đây</div><div class="list" id="projects"><p class="muted">Đang tải…</p></div></main>`;
  $('#rf').onclick = showHome;
  $('#bell').onclick = async () => { if (window.Notification) { const p = await Notification.requestPermission(); alert(p === 'granted' ? 'Đã bật thông báo' : 'Thông báo bị chặn (cần HTTPS, ví dụ qua Tailscale)'); } };
  $('#pf').onsubmit = e => { e.preventDefault(); go('#/p/' + encodeURIComponent($('#path').value.trim())); };
  const [runners, projects] = await Promise.all([api('/api/runners'), api('/api/projects')]);
  $('#live').innerHTML = runners.length ? `<div class="sect">Đang chạy</div><div class="list">${runners.map(r => `
    <button class="item" data-r="${r.id}"><div class="t"><span class="dot ${r.pending ? 'wait' : r.busy ? 'busy' : ''}"></span>${esc(r.title || '(phiên mới)')}</div>
    <div class="m">${esc(base(r.cwd))} · ${r.pending ? 'chờ duyệt quyền' : r.busy ? 'đang làm' : 'rảnh'} · ${ago(r.lastActivity)}</div></button>`).join('')}</div>` : '';
  $('#projects').innerHTML = projects.length ? projects.map(p => `<button class="item" data-p="${esc(p.cwd)}"><div class="t">${esc(base(p.cwd))}</div><div class="m">${esc(p.cwd)} · ${ago(p.lastModified)}</div></button>`).join('') : '<p class="muted">Chưa có phiên nào.</p>';
  app.querySelectorAll('[data-r]').forEach(b => b.onclick = () => go('#/r/' + b.dataset.r));
  app.querySelectorAll('[data-p]').forEach(b => b.onclick = () => go('#/p/' + encodeURIComponent(b.dataset.p)));
}

// ---------- Project: danh sách phiên ----------
async function showProject(cwd) {
  closeStream();
  app.innerHTML = `<header><button class="iconbtn" id="back">←</button><h1>${esc(base(cwd))}<span class="sub">${esc(cwd)}</span></h1></header>
    <main><button class="btn primary" id="new" style="width:100%">+ Phiên mới trong thư mục này</button>
    <div class="sect">Phiên trước (cả từ Claude Desktop)</div><div class="list" id="sl"><p class="muted">Đang tải…</p></div></main>`;
  $('#back').onclick = () => go('#/');
  $('#new').onclick = () => openRunner({ cwd });
  try {
    const list = await api('/api/sessions?cwd=' + encodeURIComponent(cwd));
    $('#sl').innerHTML = list.length ? list.map(s => `<button class="item" data-s="${s.sessionId}" data-title="${esc(s.title)}">
      <div class="t">${s.runnerId ? '<span class="dot busy"></span>' : ''}${esc(s.title)}</div><div class="m">${ago(s.lastModified)}${s.gitBranch ? ' · ' + esc(s.gitBranch) : ''}</div></button>`).join('') : '<p class="muted">Chưa có phiên nào.</p>';
    app.querySelectorAll('[data-s]').forEach(b => b.onclick = () => openRunner({ cwd, resume: b.dataset.s, title: b.dataset.title }));
  } catch (e) { $('#sl').innerHTML = `<p class="sys error">${esc(e.message)}</p>`; }
}
async function openRunner(body) {
  try { const r = await api('/api/runners', { body }); go('#/r/' + r.id); }
  catch (e) { alert(e.message); }
}

// ---------- Chat ----------
const MODES = [['default', 'Hỏi quyền'], ['acceptEdits', 'Tự sửa file'], ['plan', 'Lập kế hoạch'], ['auto', 'Tự động'], ['bypassPermissions', 'Bỏ qua quyền ⚠']];
function closeStream() { if (es) { es.close(); es = null; } current = null; }

function showChat(id) {
  closeStream();
  current = { id, tools: new Map(), streamEl: null, images: [], info: null };
  app.innerHTML = `<header><button class="iconbtn" id="back">←</button><h1 id="title">…<span class="sub" id="subt"></span></h1>
    <button class="iconbtn" id="close" title="Đóng phiên">✕</button></header>
    <main id="msgs"></main>
    <footer>
      <div class="bar"><span class="dot" id="dot"></span><span id="state" class="muted">…</span><span style="flex:1"></span>
        <select id="mode">${MODES.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select>
        <button class="btn" id="modelBtn" style="padding:5px 8px;font-size:13px">Model</button></div>
      <div class="thumbs" id="thumbs"></div>
      <div class="row"><label class="btn" style="padding:9px 11px">📎<input type="file" id="file" accept="image/*" multiple hidden></label>
        <textarea id="inp" rows="1" placeholder="Nhắn Claude…"></textarea>
        <button class="btn primary" id="sendBtn">Gửi</button><button class="btn danger hidden" id="stopBtn">Dừng</button></div>
    </footer>`;
  $('#back').onclick = () => history.length > 1 ? history.back() : go('#/');
  $('#close').onclick = async () => { if (confirm('Đóng phiên này trên máy tính? (lịch sử vẫn được lưu, có thể mở lại)')) { await api(`/api/runners/${id}`, { method: 'DELETE' }).catch(() => {}); go('#/'); } };
  const inp = $('#inp');
  inp.oninput = () => { inp.style.height = 'auto'; inp.style.height = Math.min(inp.scrollHeight, innerHeight * .4) + 'px'; };
  inp.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); sendMsg(); } };
  $('#sendBtn').onclick = sendMsg;
  $('#stopBtn').onclick = () => api(`/api/runners/${id}/interrupt`, { body: {} }).catch(e => alert(e.message));
  $('#mode').onchange = e => api(`/api/runners/${id}/mode`, { body: { mode: e.target.value } }).catch(e => alert(e.message));
  $('#modelBtn').onclick = () => {
    const hint = ME.models.length ? '\nGợi ý: ' + ME.models.join(', ') : '';
    const m = prompt('Model cho phiên này (để trống = mặc định)' + hint, current.info?.model || '');
    if (m !== null) api(`/api/runners/${id}/model`, { body: { model: m.trim() } }).catch(e => alert(e.message));
  };
  $('#file').onchange = async e => {
    for (const f of e.target.files) current.images.push(await shrink(f));
    e.target.value = ''; renderThumbs();
  };
  connect(id);
}

function renderThumbs() {
  $('#thumbs').innerHTML = current.images.map((src, i) => `<img src="${src}" data-i="${i}" title="Chạm để bỏ">`).join('');
  $('#thumbs').querySelectorAll('img').forEach(im => im.onclick = () => { current.images.splice(+im.dataset.i, 1); renderThumbs(); });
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
  inp.value = ''; inp.style.height = 'auto';
  try { await api(`/api/runners/${current.id}/send`, { body: { text, images } }); }
  catch (e) { inp.value = text; alert(e.message); }
}

function connect(id) {
  let lastSeq = 0, first = true;
  const open = () => {
    es = new EventSource(`/api/runners/${id}/events?after=${lastSeq}`);
    es.onmessage = e => {
      const ev = JSON.parse(e.data);
      if (ev.seq) lastSeq = ev.seq;
      if (current?.id !== id) return;
      handle(ev);
    };
    es.onerror = () => {
      if (current?.id !== id) return;
      es.close();
      fetch(`/api/runners/${id}`, { credentials: 'same-origin' }).then(r => {
        if (r.status === 404) { $('#msgs').insertAdjacentHTML('beforeend', '<p class="sys error">Phiên đã đóng trên máy tính.</p>'); return; }
        if (r.status === 401) return showLogin();
        setTimeout(() => current?.id === id && open(), 1500);
      }).catch(() => setTimeout(() => current?.id === id && open(), 3000));
    };
  };
  open();
}

function scrollEnd(force) {
  const m = $('#msgs'); if (!m) return;
  if (force || m.scrollHeight - m.scrollTop - m.clientHeight < 250) requestAnimationFrame(() => m.scrollTop = m.scrollHeight);
}
function add(html) { const m = $('#msgs'); m.insertAdjacentHTML('beforeend', html); scrollEnd(); return m.lastElementChild; }
function setStatus(info) {
  current.info = { ...current.info, ...info };
  const i = current.info;
  $('#title').firstChild.textContent = i.title || '(phiên mới)';
  $('#subt').textContent = i.cwd || '';
  $('#mode').value = i.permissionMode || 'default';
  $('#dot').className = 'dot' + (i.busy ? ' busy' : '');
  $('#state').textContent = i.busy ? 'Claude đang làm…' : 'Sẵn sàng';
  $('#sendBtn').classList.toggle('hidden', !!i.busy);
  $('#stopBtn').classList.toggle('hidden', !i.busy);
}
function toolSummary(name, inputStr) {
  let inp = {}; try { inp = JSON.parse(inputStr); } catch {}
  const pick = inp.command || inp.file_path || inp.path || inp.pattern || inp.url || inp.query || inp.description || inp.prompt || '';
  return `<b>${esc(name)}</b> <span class="muted">${esc(String(pick).split('\n')[0].slice(0, 120))}</span>`;
}

function handle(ev) {
  const h = ev.history ? ' history' : '';
  switch (ev.kind) {
    case 'hello': setStatus(ev.info); break;
    case 'status': setStatus({ busy: ev.busy }); if (!ev.busy) { current.streamEl?.remove(); current.streamEl = null; } break;
    case 'session': setStatus({ sessionId: ev.sessionId }); break;
    case 'user':
      if (!current.info.title) setStatus({ title: ev.text.slice(0, 80) });
      add(`<div class="msg user${h}">${esc(ev.text)}</div>`); scrollEnd(true); break;
    case 'delta':
      if (!current.streamEl) current.streamEl = add('<div class="msg assistant streaming"></div>');
      current.streamEl.textContent += ev.text; scrollEnd(); break;
    case 'assistant':
      current.streamEl?.remove(); current.streamEl = null;
      add(`<div class="msg assistant${h}">${md(ev.text)}</div>`); break;
    case 'thinking': add(`<details class="msg thinking${h}"><summary>💭 Suy nghĩ</summary>${esc(ev.text)}</details>`); break;
    case 'tool_use': {
      current.streamEl?.remove(); current.streamEl = null;
      const el = add(`<details class="tool${h}"><summary><span class="st">⋯</span> ${toolSummary(ev.name, ev.input)}</summary>
        <div class="body"><div class="lbl">Đầu vào</div><pre>${esc(ev.input)}</pre><div class="out"></div></div></details>`);
      current.tools.set(ev.id, el); break;
    }
    case 'tool_result': {
      const el = current.tools.get(ev.id);
      if (!el) break;
      el.querySelector('.st').outerHTML = ev.isError ? '<span class="err-mark">✗</span>' : '<span class="ok-mark">✓</span>';
      if (ev.isError) el.classList.add('err');
      el.querySelector('.out').innerHTML = `<div class="lbl">Kết quả</div><pre>${esc(ev.text || '(trống)')}</pre>`; break;
    }
    case 'result': {
      const bits = [ev.isError ? `⚠ Lỗi${ev.subtype && ev.subtype !== 'success' ? ' (' + esc(ev.subtype) + ')' : ''}` : '✓ Xong'];
      if (ev.durationMs) bits.push((ev.durationMs / 1000).toFixed(1) + 's');
      if (ev.turns) bits.push(ev.turns + ' lượt');
      if (ev.cost) bits.push('$' + ev.cost.toFixed(4));
      add(`<div class="result">${bits.join(' · ')}${ev.errors?.length ? '<br>' + esc(ev.errors.join('; ')) : ''}</div>`);
      if (!ev.history) notify('Claude đã xong', current.info.title || ''); break;
    }
    case 'init':
      if (current.lastInit !== ev.model) add(`<p class="sys">Model: ${esc(ev.model)} · Claude Code ${esc(ev.version)}</p>`);
      current.lastInit = ev.model; setStatus({ model: ev.model }); break;
    case 'permission': renderPermission(ev); if (!ev.history) notify('Claude cần bạn duyệt', ev.tool); break;
    case 'permission_done': {
      const el = document.getElementById('perm-' + ev.reqId);
      if (el) el.outerHTML = `<p class="sys">🔐 ${esc(el.dataset.tool)} — ${esc(ev.label)}</p>`;
      break;
    }
    case 'system': add(`<p class="sys">${esc(ev.text)}</p>`); break;
    case 'error': add(`<p class="sys error">${esc(ev.text)}</p>`); break;
  }
}

function renderPermission(ev) {
  const id = 'perm-' + ev.reqId;
  if (document.getElementById(id)) return;
  const answer = body => api(`/api/runners/${current.id}/permission`, { body: { reqId: ev.reqId, ...body } }).catch(e => alert(e.message));

  if (ev.tool === 'AskUserQuestion') {
    const qs = ev.input.questions || [];
    const el = add(`<div class="card perm" id="${id}" data-tool="Câu hỏi"><h3>❓ Claude hỏi</h3>${qs.map((q, qi) => `
      <div style="margin-top:8px"><b>${esc(q.question)}</b>${q.multiSelect ? ' <span class="muted">(chọn nhiều)</span>' : ''}
      ${q.options.map((o, oi) => `<button class="opt" data-q="${qi}" data-o="${oi}">${esc(o.label)}<small>${esc(o.description || '')}</small></button>`).join('')}
      <input type="text" data-other="${qi}" placeholder="Khác…"></div>`).join('')}
      <div class="acts"><button class="btn primary" data-a="send">Gửi trả lời</button><button class="btn" data-a="deny">Bỏ qua</button></div></div>`);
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
    return;
  }

  const isPlan = ev.tool === 'ExitPlanMode';
  const bodyHtml = isPlan ? `<div class="msg assistant">${md(ev.input.plan || '')}</div>` : `<pre>${esc(ev.input)}</pre>`;
  const el = add(`<div class="card perm" id="${id}" data-tool="${esc(ev.tool)}">
    <h3>${isPlan ? '📋 Duyệt kế hoạch' : '🔐 Cho phép ' + esc(ev.tool) + '?'}</h3>
    ${ev.reason ? `<p class="muted">${esc(ev.reason)}</p>` : ''}${bodyHtml}
    <div class="acts"><button class="btn ok" data-a="allow">${isPlan ? 'Duyệt' : 'Cho phép'}</button>
    ${ev.canAlways ? '<button class="btn" data-a="always">Luôn cho phép</button>' : ''}
    <button class="btn danger" data-a="deny">Từ chối</button></div>
    <input type="text" data-msg placeholder="Lý do / hướng dẫn khác (khi từ chối)" style="margin-top:8px"></div>`);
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
