// =====================================================================
// emaus_notif.js — SINO de notificações do Emaús (three.js) + tela de não lidas + envio (só editor).
// Usa as globais do emaus.html: rpc, sess, modal, e window.Emaus (go/me/forbidden/relogin).
// Banco: emaus_notificacoes.sql (o servidor guarda 3 dias; o aparelho guarda 15 dias no localStorage).
// =====================================================================

const q = (s) => document.querySelector(s);
const H = () => window.Emaus || {};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => { try { return H().me().id; } catch (_) { return null; } };

const KEY = 'emaus.nt';
const KEEP_MS = 15 * 86400000;                 // no aparelho: 15 dias
const SYNC_MS = 5 * 60000;                     // consulta a cada 5 min enquanto o app está aberto

/* ---------- estado salvo no aparelho ---------- */
const blank = () => ({ u: uid(), items: [], since: 0 });
function load() {
  const u = uid();
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (o && u && o.u === u && Array.isArray(o.items)) { o.since = +o.since || 0; return o; }
  } catch (_) {}
  return blank();
}
function save() {
  if (!N.u) return;
  const lim = Date.now() - KEEP_MS;
  N.items = N.items.filter((i) => i.at > lim).sort((a, b) => b.at - a.at);
  for (;;) {
    try { localStorage.setItem(KEY, JSON.stringify(N)); return; }
    catch (_) { if (N.items.length <= 1) return; N.items.pop(); }     // sem espaço: solta a mais antiga
  }
}
let N = blank();
const unread = () => N.items.filter((i) => !i.r).length;

const isEditor = () => { try { const o = JSON.parse(localStorage.getItem('emaus.role') || 'null'); return !!(o && o.u === uid() && o.e); } catch (_) { return false; } };
async function refreshRole() {
  const s = sess(); if (!s || !navigator.onLine) return;
  try {
    const r = await rpc('emaus_me', { p_id: s.id, p_token: s.token });
    if (r && r.ok) localStorage.setItem('emaus.role', JSON.stringify({ u: s.id, e: !!r.editor }));
  } catch (_) {}
}

/* ---------- busca o que é novo ---------- */
let syncing = false;
async function sync() {
  const s = sess();
  if (!s || syncing || !navigator.onLine) return;
  if (N.u !== s.id) N = load();
  syncing = true;
  try {
    const r = await rpc('emaus_notif_list', { p_id: s.id, p_token: s.token, p_since: N.since || 0 });
    if (!r || !r.ok) return;
    const have = new Set(N.items.map((i) => i.id));
    let add = 0;
    for (const it of r.items || []) {
      N.since = Math.max(N.since, +it.at || 0);
      if (have.has(it.id)) continue;
      N.items.push({ id: it.id, t: String(it.title || ''), b: String(it.body || ''), u: String(it.url || ''), at: +it.at || Date.now(), r: 0 });
      add++;
    }
    save(); paint();
    if (add) { ring(1); if (q('#ntf').classList.contains('open')) render(); }
  } catch (e) {
    if (H().forbidden && H().forbidden(e)) H().relogin();
  } finally { syncing = false; }
}

/* ---------- badge ---------- */
let lastN = -1;
function paint() {
  const n = unread(), b = q('#bellN'), btn = q('#bell');
  if (!b || !btn) return;
  b.hidden = n === 0;
  b.textContent = n > 99 ? '99+' : String(n);
  btn.setAttribute('aria-label', n ? 'Notificações: ' + n + (n === 1 ? ' não lida' : ' não lidas') : 'Notificações');
  btn.classList.toggle('has', n > 0);
  if (n > lastN && n > 0) { b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
  lastN = n;
}

/* =====================================================================
   SINO 3D (three.js) — balança quando há notificação nova; sem WebGL cai num SVG animado por CSS
   ===================================================================== */
const B = { T: null, r: null, scene: null, cam: null, swing: null, clap: null, raf: 0, last: 0, e: 0, t0: performance.now(), ok: false };
const FALLBACK = '<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M48 26a16 16 0 10-32 0c0 18-8 23-8 23h48s-8-5-8-23"/><path d="M27 56a6 6 0 0010 0"/></svg>';
const bellActive = () => !document.hidden && document.body.classList.contains('onhome') && q('#hello') && !q('#hello').hidden;

async function initBell() {
  const host = q('#bellCv');
  if (!host || B.ok) return;
  let T, RE = null;
  try { T = await import('three'); } catch (_) { host.innerHTML = FALLBACK; return; }
  try { RE = (await import('three/addons/environments/RoomEnvironment.js')).RoomEnvironment; } catch (_) {}
  try {
    const cv = document.createElement('canvas');
    const r = new T.WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: 'low-power' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    r.setSize(36, 36, false);
    r.setClearColor(0x000000, 0);
    const scene = new T.Scene();
    if (RE) { const pm = new T.PMREMGenerator(r); scene.environment = pm.fromScene(new RE(), 0.04).texture; }
    scene.add(new T.AmbientLight(0xffffff, RE ? 0.25 : 0.7));
    const key = new T.DirectionalLight(0xfff0c8, RE ? 1.1 : 1.8); key.position.set(2, 3, 4); scene.add(key);
    const cam = new T.PerspectiveCamera(30, 1, 0.1, 50);
    cam.position.set(0, -0.85, 6.6); cam.lookAt(0, -0.85, 0);

    const gold = new T.MeshStandardMaterial({ color: 0xe8bd52, metalness: 0.92, roughness: 0.26, side: T.DoubleSide, envMapIntensity: 1.2 });
    const pts = [[0.001, 0], [0.14, -0.02], [0.27, -0.12], [0.42, -0.36], [0.52, -0.64], [0.6, -0.98], [0.76, -1.32], [0.96, -1.56],
                 [1.06, -1.68], [1.08, -1.78], [1.0, -1.8], [0.88, -1.7]].map(([x, y]) => new T.Vector2(x, y));
    const swing = new T.Group();                                   // pivô no topo do sino
    swing.add(new T.Mesh(new T.LatheGeometry(pts, 40), gold));
    const ring = new T.Mesh(new T.TorusGeometry(0.17, 0.055, 10, 20), gold); ring.position.y = 0.14; swing.add(ring);
    const clap = new T.Group(); clap.position.set(0, -1.62, 0);    // badalo pendurado por dentro
    const ball = new T.Mesh(new T.SphereGeometry(0.25, 20, 16), new T.MeshStandardMaterial({ color: 0xb98a2a, metalness: 0.85, roughness: 0.35 }));
    ball.position.y = -0.38; clap.add(ball); swing.add(clap);
    scene.add(swing);

    B.T = T; B.r = r; B.scene = scene; B.cam = cam; B.swing = swing; B.clap = clap; B.ok = true;
    host.innerHTML = ''; host.append(cv);
    kick();
  } catch (_) { host.innerHTML = FALLBACK; }
}

function frame(now) {
  B.raf = 0;
  if (!B.ok || !bellActive()) return;
  const dt = Math.min(0.1, (now - (B.last || now)) / 1000);
  const loud = B.e > 0.03;
  if (!loud && now - B.last < 33) { B.raf = requestAnimationFrame(frame); return; }      // parado: ~30 fps
  B.last = now;
  B.e *= Math.pow(0.5, dt / 1.1);                                                       // a energia cai pela metade a cada ~1,1 s
  const t = (now - B.t0) / 1000, amp = B.e * 0.42 + (unread() ? 0.035 : 0.012);
  B.swing.rotation.z = amp * Math.sin(t * 11);
  B.swing.rotation.y = 0.38 * Math.sin(t * 1.3);                                        // giro lento: mostra o 3D
  B.clap.rotation.z = -amp * 1.5 * Math.sin(t * 11 - 1.0);
  B.r.render(B.scene, B.cam);
  B.raf = requestAnimationFrame(frame);
}
function kick() { if (B.ok && !B.raf && bellActive()) B.raf = requestAnimationFrame(frame); }

let ringT = 0;
function ring(e) {
  const btn = q('#bell'); if (!btn) return;
  B.e = Math.max(B.e, e == null ? 1 : e);
  btn.classList.remove('ring'); void btn.offsetWidth; btn.classList.add('ring');          // animação do SVG reserva
  kick();
}
/* enquanto houver não lida, o sino volta a balançar de tempos em tempos */
function reminder() { clearInterval(ringT); ringT = setInterval(() => { if (unread() && bellActive()) ring(0.6); }, 9000); }
new MutationObserver(kick).observe(document.body, { attributes: true, attributeFilter: ['class'] });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { kick(); sync(); } });

/* =====================================================================
   TELA: notificações não lidas
   ===================================================================== */
const fmt = (at) => new Date(at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hashOf = (u) => { const m = /#([a-z0-9-]+)$/.exec(u || ''); return m ? m[1] : ''; };
const card = (i) => `<button class="nt${i.r ? ' rd' : ''}" data-id="${esc(i.id)}"><span class="ntd"></span><span class="ntx"><span class="ntt">${esc(i.t)}</span><span class="ntb">${esc(i.b)}</span><span class="ntm">${fmt(i.at)}</span></span></button>`;
const SVG_BELL = '<svg viewBox="0 0 64 64"><path d="M48 26a16 16 0 10-32 0c0 18-8 23-8 23h48s-8-5-8-23"/><path d="M27 56a6 6 0 0010 0"/></svg>';
let showOld = false;
function render() {
  const un = N.items.filter((i) => !i.r), old = N.items.filter((i) => i.r);
  q('#ntfSub').textContent = un.length ? un.length + (un.length === 1 ? ' não lida' : ' não lidas') : 'Tudo em dia';
  q('#ntfList').innerHTML = un.length ? un.map(card).join('') : `<div class="ntempty">${SVG_BELL}<span>Nenhuma notificação nova.</span></div>`;
  const ob = q('#ntfOld'), ol = q('#ntfOldList');
  ob.hidden = !old.length;
  ob.textContent = showOld ? 'Ocultar anteriores' : 'Ver anteriores (' + old.length + ')';
  ol.hidden = !old.length || !showOld;
  ol.innerHTML = showOld ? old.map(card).join('') : '';
}
function openScreen() {
  N = load(); showOld = false; render();
  q('#ntfEd').hidden = !isEditor();
  q('#ntf').classList.add('open'); q('#ntf').scrollTop = 0;
  sync(); refreshRole().then(() => { q('#ntfEd').hidden = !isEditor(); });
}
function closeScreen() {
  if (!q('#ntf').classList.contains('open')) return;
  N.items.forEach((i) => { i.r = 1; }); save();          // ao fechar, o que estava na lista vira "lida"
  q('#ntf').classList.remove('open'); paint();
}
q('#bell').addEventListener('click', openScreen);
q('#ntfClose').addEventListener('click', closeScreen);
q('#ntfOld').addEventListener('click', () => { showOld = !showOld; render(); });

/* fecha a tela e só então navega (o "voltar" do aparelho fecha janelas por popstate: espera isso terminar) */
function leaveThen(fn) {
  let done = false;
  const go = () => { if (done) return; done = true; removeEventListener('popstate', go); setTimeout(fn, 0); };
  addEventListener('popstate', go); setTimeout(go, 400);
  closeScreen();
}
q('#ntf').addEventListener('click', (e) => {
  const b = e.target.closest('.nt'); if (!b) return;
  const it = N.items.find((i) => i.id === b.dataset.id), h = it && hashOf(it.u);
  if (!h) return;
  leaveThen(() => { if (location.hash.replace(/^#/, '') !== h && H().go) H().go(h); });
});

/* =====================================================================
   ENVIAR NOTIFICAÇÃO (só editor)
   ===================================================================== */
const sT = q('#nsTitle'), sB = q('#nsBody');
const sUpd = () => { q('#nsCnt').textContent = sB.value.length + '/160'; q('#nsSend').disabled = !sT.value.trim() || !sB.value.trim(); };
sT.addEventListener('input', sUpd); sB.addEventListener('input', sUpd);
q('#ntfNew').addEventListener('click', () => {
  sT.value = ''; sB.value = ''; q('#nsErr').textContent = ''; sUpd();
  q('#ntfSend').classList.add('open'); setTimeout(() => sT.focus(), 200);
});
q('#nsX').onclick = () => q('#ntfSend').classList.remove('open');
q('#nsNo').onclick = () => q('#nsX').click();
q('#nsSend').addEventListener('click', async () => {
  const t = sT.value.trim(), b = sB.value.trim(); if (!t || !b) return;
  if (!navigator.onLine) { q('#nsErr').textContent = 'Sem internet. Conecte-se para enviar.'; return; }
  const s = sess(), btn = q('#nsSend'); btn.classList.add('busy'); q('#nsErr').textContent = '';
  try {
    const r = await rpc('emaus_notif_send', { p_id: s.id, p_token: s.token, p_title: t, p_body: b });
    btn.classList.remove('busy');
    if (r && r.status === 'wait') { q('#nsErr').textContent = 'Aguarde alguns segundos antes de enviar outra.'; return; }
    if (!r || r.status !== 'ok') { q('#nsErr').textContent = 'Não foi possível enviar agora.'; return; }
    q('#nsX').click();
    modal('Notificação enviada!', 'Todos os irmãos com o app receberão o aviso.', [['Ok', 1]], 'ok');
    sync();
  } catch (err) {
    btn.classList.remove('busy');
    if (H().forbidden && H().forbidden(err)) { q('#nsErr').textContent = 'Só editores podem enviar notificações.'; return; }
    q('#nsErr').textContent = 'Não foi possível enviar agora. Tente de novo.';
  }
});

/* ---------- partida ---------- */
let started = false;
function start() {
  N = load(); paint();
  if (started) { sync(); return; }
  started = true;
  initBell(); reminder(); refreshRole();
  sync().then(() => { if (unread()) ring(0.8); });
  setInterval(() => { if (!document.hidden) sync(); }, SYNC_MS);
  addEventListener('online', sync);
}

const pend = (window.EmausNotif && window.EmausNotif.q) || [];
window.EmausNotif = { start, sync, open: openScreen };
pend.forEach(([fn, a]) => { try { window.EmausNotif[fn](...a); } catch (e) { console.warn('EmausNotif', fn, e); } });
