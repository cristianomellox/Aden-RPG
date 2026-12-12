// =====================================================================
// emaus_cineminha.js — CINEMINHA EMAÚS: assistir YouTube juntos (estilo Rave) + chat de texto.
//
// ECONOMIA (Supabase + Ably):
//  • Supabase: UMA linha (emaus_cinema) com o id do vídeo. 1 RPC pequena ao abrir (no máx. a cada 5 min) e 1 quando o editor troca.
//    Play/pause/posição e chat NUNCA passam pelo banco.
//  • WebRTC: malha P2P de RTCDataChannel (só dados, sem áudio/vídeo). Chat, play/pause/seek, estado para quem entra e
//    correção de atraso viajam direto entre os aparelhos. Sinalização sem "trickle" (1 offer + 1 answer por par).
//  • Ably: só (1) um "hello" de quem entra, (2) a sinalização, enviada à CAIXA DE ENTRADA do destinatário (emaus:cine:u:<id>),
//    e não a todos, (3) um aviso de vídeo novo e (4) um plano B por caixa de entrada para quem não conseguiu P2P.
//    A conexão Ably só existe enquanto o Cineminha está aberto.
//  • Segurança do vídeo: o aviso "vídeo novo" só manda reler o servidor; o id que vale é sempre o do banco.
// Usa as globais do emaus.html: rpc, sess, modal, e window.Emaus (esc/avHTML/avOf/forbidden/relogin).
// SESSÃO: só começa quando o editor coloca o link. O servidor guarda o horário de início (agora + 5 min) e todos fazem a contagem
//  regressiva (three.js) pelo relógio do servidor; ao zerar, todos tocam do 0:00. Depois só o HOST (editor) controla play/pause/seek:
//  os convidados seguem a posição dele via WebRTC (correção a cada 5 s). Se o host sai, o vídeo segue rodando de onde estava.
// PROGRAMAR: o editor pode agendar o filme (título, imagem opcional, sinopse, data/hora). Até 5 min antes aparece o "em cartaz"
//  (imagem 16:9 + contagem D/H/M + sinopse, em three.js) com o chat menor; nos últimos 5 min volta à tela normal (contagem → filme).
// Banco: emaus_cineminha.sql. Rota: #cineminha.
// =====================================================================
const q = (s) => document.querySelector(s);
const H = () => window.Emaus || {};
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ABLY_KEY = '5kVVVQ.Gn1VBA:lN3zK-KKFTZOWm3iBe3FfbPmtwb-oxsMTco_W0A-AZw';   // a mesma das Tavernas
const ABLY_SRC = 'https://cdn.ably.com/lib/ably.min-2.js';
const CH_MAIN = 'emaus:cine';
const inboxOf = (id) => 'emaus:cine:u:' + id;
const ICE = [{ urls: 'stun:stun.l.google.com:19302' }, { urls: 'stun:stun1.l.google.com:19302' }];
const MAX_PEERS = 12;
const CKEY = 'emaus.cine';

const uid = () => { try { return H().me().id; } catch (_) { return null; } };
const roleGet = () => { try { const o = JSON.parse(localStorage.getItem('emaus.role') || 'null'); return !!(o && o.u === uid() && o.e); } catch (_) { return false; } };
const roleSet = (e) => { try { localStorage.setItem('emaus.role', JSON.stringify({ u: uid(), e: !!e })); } catch (_) {} };
const args = (extra) => { const s = sess(); return Object.assign({ p_id: s.id, p_token: s.token }, extra); };
const onForbidden = (e) => { if (H().forbidden && H().forbidden(e)) { H().relogin(); return true; } return false; };
const fmtT = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
function ytId(s) {
  s = String(s || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (_) { return null; }
  const h = u.hostname.replace(/^(www\.|m\.|music\.)/, ''); let id = null;
  if (h === 'youtu.be') id = u.pathname.split('/')[1];
  else if (h === 'youtube.com' || h === 'youtube-nocookie.com') {
    if (u.pathname.startsWith('/watch')) id = u.searchParams.get('v');
    else { const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/); if (m) id = m[1]; }
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/* Google Drive: guardamos "gd:<id do arquivo>" no mesmo campo do vídeo (o YouTube continua sendo só os 11 caracteres) */
const isGd = (v) => typeof v === 'string' && /^(gd|db):/.test(v);          // vídeo de arquivo (Drive ou Dropbox), em vez de YouTube
function gdId(s) {
  s = String(s || '').trim();
  if (/^[A-Za-z0-9_-]{25,80}$/.test(s)) return 'gd:' + s;
  let u; try { u = new URL(/^https?:\/\//i.test(s) ? s : 'https://' + s); } catch (_) { return null; }
  if (!/^(?:drive|docs)\.google\.com$|^drive\.usercontent\.google\.com$/.test(u.hostname)) return null;
  const m = u.pathname.match(/\/file\/d\/([A-Za-z0-9_-]{15,80})/), id = m ? m[1] : u.searchParams.get('id');
  return id && /^[A-Za-z0-9_-]{15,80}$/.test(id) ? 'gd:' + id : null;
}
const fileItems = (v) => String(v || '').split(' ').filter(Boolean).map((x) => x.slice(0, 3) === 'gd:' ? { k: 'gd', id: x.slice(3) } : x.slice(0, 3) === 'db:' ? { k: 'db', path: x.slice(3) } : null).filter(Boolean);
const itemLink = (it) => it.k === 'gd' ? 'https://drive.google.com/file/d/' + it.id + '/view' : 'https://www.dropbox.com/' + it.path;
function dbId(s) {            // link compartilhado do Dropbox → "db:scl/fi/<id>/<nome>?rlkey=<chave>" (o app troca dl=0 por raw=1 na hora de tocar)
  let u; try { u = new URL(/^https?:\/\//i.test(String(s).trim()) ? String(s).trim() : 'https://' + String(s).trim()); } catch (_) { return null; }
  if (!/^(?:www\.)?dropbox\.com$/.test(u.hostname) || !/^\/(?:scl\/fi|s)\/[A-Za-z0-9_-]+\/[^/]+$/.test(u.pathname)) return null;
  const rk = u.searchParams.get('rlkey'), out = 'db:' + u.pathname.slice(1).replace(/[()']/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase()) + (rk && /^[A-Za-z0-9_-]{6,60}$/.test(rk) ? '?rlkey=' + rk : '');
  return /^db:[A-Za-z0-9_./%?=&-]{8,255}$/.test(out) ? out : null;
}
function parseSrc(raw) {              // YouTube (1 link) ou 1 a 6 cópias do MESMO filme no Drive/Dropbox (um link por cópia; cada cópia tem a sua cota)
  raw = String(raw || '').trim(); if (!raw) return '';
  const y = ytId(raw); if (y) return y;
  let toks = raw.match(/https?:\/\/[^\s,;]+?(?=https?:\/\/|[\s,;]|$)/gi);
  if (!toks) toks = raw.split(/[\s,;]+/).filter(Boolean);
  const ids = [];
  for (const t of toks) { const g = gdId(t) || dbId(t); if (!g) return null; if (ids.indexOf(g) < 0) ids.push(g); }
  return ids.length && ids.length <= 6 ? ids.join(' ') : null;
}

/* ---------- ícones ---------- */
const I = {
  play: '<svg class="i-play" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
};

/* ---------- estado ---------- */
let active = false, me = { id: null, name: '', a: null };
const okAv = (u) => { try { return typeof u === 'string' && u.length < 400 && !!(H().avOk && H().avOk(u)); } catch (_) { return false; } };   // só imagens do nosso Cloudinary (nada de URL externa vinda de outro aparelho)
const avUrl = (id) => (id === me.id ? me.a : (roster[id] && roster[id].a)) || (H().avOf ? H().avOf(id) : null);
const cTxt = (v, n) => String(v == null ? '' : v).slice(0, n);
let C = { video: null, ver: 0, start: 0, off: 0, hosts: [], at: 0, sch: false, title: '', img: '', syn: '' };       // sessão atual (cache no aparelho)
try { const o = JSON.parse(localStorage.getItem(CKEY) || 'null'); if (o && typeof o === 'object') C = { video: o.video || null, ver: +o.ver || 0, start: +o.start || 0, off: +o.off || 0, hosts: Array.isArray(o.hosts) ? o.hosts : [], at: +o.at || 0, sch: !!(o.sch && o.video), title: cTxt(o.title, 80), img: okAv(o.img) ? o.img : '', syn: cTxt(o.syn, 600) }; } catch (_) {}
const AG_MS = 300000;                                          // nos últimos 5 min o "em cartaz" some e entra a contagem regressiva
const inAgenda = () => !!(C.video && C.sch && C.start - sNow() > AG_MS);
const sNow = () => Date.now() + C.off;                     // relógio do servidor
const isHost = (id) => C.hosts.indexOf(id) >= 0;
const parseC = (r, t0) => ({ video: r.video || null, ver: +r.ver || 0, start: +r.start || 0, off: (+r.now || Date.now()) - Math.round((t0 + Date.now()) / 2), hosts: Array.isArray(r.hosts) ? r.hosts : [], at: Date.now(), sch: !!(r.sch && r.video), title: cTxt(r.title, 80), img: okAv(r.img) ? r.img : '', syn: cTxt(r.syn, 600) });
const saveC = () => { try { localStorage.setItem(CKEY, JSON.stringify(C)); } catch (_) {} };

/* =====================================================================
   REDE: Ably (hello + caixas de entrada) + WebRTC DataChannel
   ===================================================================== */
let ably = null, chMain = null, chIn = null, ablyP = null, firstConn = true;
const peers = {};            // id -> { id, pc, dc, open, rtt }
const roster = {};           // id -> { n, ts }   (quem está no Cineminha)
const seen = new Set();      // ids de chat já exibidos (evita duplicar P2P + Ably)
let gotSt = false, hbT = 0, pend = null, refBusy = false;

function loadAbly() {
  if (window.Ably) return Promise.resolve();
  if (ablyP) return ablyP;
  ablyP = new Promise((ok, ko) => {
    const s = document.createElement('script'); s.src = ABLY_SRC; s.onload = ok;
    s.onerror = () => { ablyP = null; ko(new Error('ably')); };
    document.head.append(s);
  });
  return ablyP;
}
function pubTo(id, ev, data) {            // mensagem só para a caixa de entrada de UMA pessoa (devolve false se não há conexão)
  if (!ably || ably.connection.state !== 'connected') return false;
  try {
    const name = inboxOf(id), ch = ably.channels.get(name);
    ch.publish(ev, data).then(() => { try { ch.detach().then(() => ably && ably.channels.release(name)).catch(() => {}); } catch (_) {} }).catch(() => {});
    return true;
  } catch (_) { return false; }
}
function pubMany(id, ev, arr) {          // vários pedaços para a caixa de entrada de UMA pessoa (abre o canal uma vez)
  if (!ably || ably.connection.state !== 'connected') return false;
  try {
    const name = inboxOf(id), ch = ably.channels.get(name);
    Promise.all(arr.map((d) => ch.publish(ev, d))).then(() => { try { ch.detach().then(() => ably && ably.channels.release(name)).catch(() => {}); } catch (_) {} }).catch(() => {});
    return true;
  } catch (_) { return false; }
}
async function connect() {
  if (ably || !active) return;
  try { await loadAbly(); } catch (_) { paintSub(); return; }
  if (!active || ably) return;
  ably = new window.Ably.Realtime({ key: ABLY_KEY, clientId: me.id, echoMessages: false });
  ably.connection.on('connected', () => { if (active) setupChannels(); });
  ably.connection.on('failed', paintSub);
  ably.connection.on('disconnected', paintSub);
}
async function setupChannels() {
  if (!chMain) {
    chMain = ably.channels.get(CH_MAIN);
    chIn = ably.channels.get(inboxOf(me.id));
    chIn.subscribe('offer', (m) => onOffer(m.clientId, m.data));
    chIn.subscribe('answer', (m) => onAnswer(m.clientId, m.data));
    chIn.subscribe('msg', (m) => { const d = m.data && m.data.m; if (d) onData(m.clientId, d, null); });
    chMain.subscribe('hello', (m) => onHello(m.clientId, m.data && m.data.n, m.data && m.data.a, m.data && m.data.c));
    chMain.subscribe('bye', (m) => onBye(m.clientId));
    chMain.subscribe('video', (m) => onVid(m.data && m.data.ver));       // só manda reler o servidor: quem vale é o banco
  }
  try { await Promise.all([chMain.attach(), chIn.attach()]); } catch (_) { return; }
  if (!active) return;
  chMain.publish('hello', { n: me.name, a: me.a, c: CAP }).catch(() => {});
  firstConn = false;
  paintSub();
}
const toldAt = {}, whoAt = {};
function tellMe(id) {            // me apresento a quem acabou de chegar (P2P se houver; senão pela caixa de entrada do Ably)
  const n = Date.now(); if (n - (toldAt[id] || 0) < 8000) return; toldAt[id] = n;
  sendTo(id, { t: 'me', n: me.name, a: me.a, c: CAP });
}
function askWho(id) {            // recebi algo de alguém que não conheço (ainda sem nome): peço que se apresente
  const n = Date.now(); if (n - (whoAt[id] || 0) < 8000) return; whoAt[id] = n;
  sendTo(id, { t: 'who' });
}
let helloT = 0;
function rehello() {            // lista vazia ao abrir o @: avisa a sala de novo e todos respondem quem são
  const n = Date.now(); if (n - helloT < 10000 || !chMain || !ably || ably.connection.state !== 'connected') return; helloT = n;
  chMain.publish('hello', { n: me.name, a: me.a, c: CAP }).catch(() => {});
}
const CAP = 2;                                   // 2 = entende mensagens de áudio (apps antigos não mandam este campo)
function onHello(id, name, av, cap) {
  if (!id || id === me.id || !active) return;
  const isNew = !roster[id], prevA = roster[id] && roster[id].a;
  roster[id] = { n: String(name || '?').slice(0, 30), ts: Date.now(), a: okAv(av) ? av : (roster[id] && roster[id].a) || null, c: +cap || (roster[id] && roster[id].c) || 0 };
  if (roster[id].a && roster[id].a !== prevA) repaintAv(id);
  if (isNew) { sys(roster[id].n + ' entrou no Cineminha'); showToast(roster[id].n, 'entrou no Cineminha', 3200); }   // em tela cheia (chat fechado) aparece o balão
  paintSub(); tellMe(id);
  const p = peers[id];
  if (p && p.open) return;                                  // já conectados
  if (Object.keys(peers).length >= MAX_PEERS) return;       // sala cheia para P2P: essa pessoa usa o plano B (Ably)
  offerTo(id);                                              // quem já estava na sala é quem liga
}
function onBye(id) {
  if (!id || id === me.id) return;
  const n = roster[id] && roster[id].n;
  delete roster[id]; delete toldAt[id]; delete whoAt[id]; dropPeer(id);
  if (n) sys(n + ' saiu');
  paintSub();
}

/* ---- WebRTC ---- */
function gathered(pc) {      // espera a coleta de candidatos (sem "trickle": 1 offer + 1 answer por par, menos mensagens no Ably)
  return new Promise((res) => {
    if (pc.iceGatheringState === 'complete') return res();
    let t = 0;
    const done = () => { clearTimeout(t); pc.removeEventListener('icegatheringstatechange', on); res(); };
    const on = () => { if (pc.iceGatheringState === 'complete') done(); };
    pc.addEventListener('icegatheringstatechange', on);
    t = setTimeout(done, 2500);
  });
}
function dropPeer(id, onlyPc) {
  const p = peers[id]; if (!p || (onlyPc && p.pc !== onlyPc)) return;
  delete peers[id];
  try { p.dc && p.dc.close(); } catch (_) {}
  try { p.pc.close(); } catch (_) {}
}
function mkPeer(id) {
  dropPeer(id);
  const pc = new RTCPeerConnection({ iceServers: ICE });
  const p = { id, pc, dc: null, open: false, rtt: 0 };
  peers[id] = p;
  const dc = pc.createDataChannel('c', { negotiated: true, id: 0 });         // mesmo canal nos dois lados: sem corrida
  p.dc = dc;
  dc.onopen = () => {
    p.open = true;
    try { dc.send(JSON.stringify({ t: 'hi', n: me.name, a: me.a, c: CAP })); dc.send(JSON.stringify({ t: 'ping', s: Date.now() })); if (me.a) dc.send(JSON.stringify({ t: 'av', a: me.a })); } catch (_) {}
    if (!gotSt) { try { dc.send(JSON.stringify({ t: 'st?' })); } catch (_) {} }
    paintSub();
  };
  dc.onclose = () => { p.open = false; setTimeout(() => { if (active && (!peers[id] || !peers[id].open) && roster[id] && roster[id].p2p) { delete roster[id]; paintSub(); } }, 8000); paintSub(); };
  dc.onmessage = (e) => { let d; try { d = JSON.parse(e.data); } catch (_) { return; } onData(id, d, p); };
  pc.onconnectionstatechange = () => {
    const s = pc.connectionState;
    if (s === 'failed' || s === 'closed') dropPeer(id, pc);
    else if (s === 'disconnected') setTimeout(() => { if (peers[id] && peers[id].pc === pc && pc.connectionState === 'disconnected') dropPeer(id, pc); }, 5000);
  };
  return p;
}
async function offerTo(id) {
  try {
    const p = mkPeer(id), pc = p.pc;
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    if (peers[id] !== p) return;
    pubTo(id, 'offer', { d: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  } catch (e) { dropPeer(id); }
}
async function onOffer(from, data) {
  if (!active || !from || from === me.id || !data || !data.d) return;
  const ex = peers[from];
  if (ex && ex.pc.signalingState === 'have-local-offer' && me.id < from) return;     // empate: o menor id mantém a própria oferta
  if (!ex && Object.keys(peers).length >= MAX_PEERS) return;
  try {
    const p = mkPeer(from), pc = p.pc;
    await pc.setRemoteDescription(data.d);
    await pc.setLocalDescription(await pc.createAnswer());
    await gathered(pc);
    if (peers[from] !== p) return;
    pubTo(from, 'answer', { d: { type: pc.localDescription.type, sdp: pc.localDescription.sdp } });
  } catch (e) { dropPeer(from); }
}
async function onAnswer(from, data) {
  const p = peers[from];
  if (!p || !data || !data.d || p.pc.signalingState !== 'have-local-offer') return;
  try { await p.pc.setRemoteDescription(data.d); } catch (_) { dropPeer(from); }
}

/* ---- envio: P2P primeiro; quem não tem canal aberto recebe pela caixa de entrada (Ably) ---- */
function bcast(m, fb) {            // devolve quantos destinos foram alcançados
  const s = JSON.stringify(m), got = new Set(); let n = 0;
  Object.values(peers).forEach((p) => { if (p.open && p.dc.readyState === 'open') { try { p.dc.send(s); got.add(p.id); n++; } catch (_) {} } });
  if (fb !== false) Object.keys(roster).forEach((id) => { if (!got.has(id) && pubTo(id, 'msg', { m })) n++; });
  return n;
}
function sendTo(id, m) {
  const p = peers[id];
  if (p && p.open && p.dc.readyState === 'open') { try { p.dc.send(JSON.stringify(m)); return; } catch (_) {} }
  pubTo(id, 'msg', { m });
}
const latOf = (id) => { const p = peers[id]; return p && p.rtt ? p.rtt / 2000 : 0.25; };

function onData(from, d, p) {
  if (!active || !d || typeof d !== 'object' || from === me.id) return;
  if (!roster[from]) { roster[from] = { n: '?', ts: Date.now() }; askWho(from); }
  roster[from].ts = Date.now();
  switch (d.t) {
    case 'hi': roster[from].c = +d.c || 0; roster[from].n = String(d.n || '?').slice(0, 30); roster[from].p2p = true; if (okAv(d.a)) setAv(from, d.a); repaintAv(from); paintSub(); break;
    case 'who': tellMe(from); break;
    case 'me': {
      const nm = cTxt(d.n, 30) || '?'; roster[from].n = nm; roster[from].c = +d.c || roster[from].c || 0;
      if (okAv(d.a)) setAv(from, d.a);
      document.querySelectorAll('.cnm').forEach((b) => { if (b.dataset.u === from && b.dataset.n === '?') { b.dataset.n = nm; const c = b.querySelector('.cn'); if (c) c.textContent = nm; } });
      repaintAv(from); paintSub(); if (men.open && men.mode === 'men') menUpdate();
      break;
    }
    case 'av': if (okAv(d.a)) { setAv(from, d.a); paintSub(); } break;
    case 'bye': onBye(from); break;
    case 'ping': sendTo(from, { t: 'pong', s: d.s }); break;
    case 'pong': if (p && d.s) p.rtt = Math.min(2000, Date.now() - d.s); break;
    case 'chat': {
      const id = String(d.id || ''); if (!id || seen.has(id)) return;
      seen.add(id); if (seen.size > 300) seen.delete(seen.values().next().value);
      const mn = Array.isArray(d.mn) ? d.mn.slice(0, 5).filter((m) => Array.isArray(m) && typeof m[1] === 'string').map((m) => [String(m[0]).slice(0, 64), cTxt(m[1], 30)]) : [];
      addMsg(from, roster[from].n, String(d.x || '').slice(0, 300), false, mn);
      break;
    }
    case 'ctl': if (isHost(from)) applyCtl(d, latOf(from)); break;
    case 'st?': if (yt && ytReady && !cdOn && (hostPlayed || isPlaying())) sendTo(from, Object.assign({ t: 'st', v: C.video }, snap())); break;
    case 'st':
      if (gotSt || cdOn) break; gotSt = true;
      if (d.v && d.v !== C.video) { pend = d; refresh(true); } else applyCtl(d, latOf(from));
      break;
    case 'au': rxAu(from, d); break;
    case 'fx': rxFx(from, d); break;
    case 'vid': onVid(d.ver); break;
  }
}

/* =====================================================================
   VÍDEO (servidor) — 1 linha, relida só quando necessário
   ===================================================================== */
let needVer = 0, retryN = 0, pollT = 0, bdT = 0;
function onVid(ver) {                      // aviso de vídeo novo (Ably ou P2P): relê já; se a leitura vier velha, tenta de novo
  ver = +ver || 0;
  if (ver && ver <= C.ver) return;
  if (ver) needVer = Math.max(needVer, ver);
  retryN = 0; refresh(ver ? 0 : 2000, ver);
}
async function refresh(maxAge, minVer) {            // relê o servidor se o que temos for mais velho que maxAge (ms)
  if (!navigator.onLine || !sess() || refBusy) return;
  if (C.at && Date.now() - C.at < maxAge && !(minVer && C.ver < minVer)) return;
  refBusy = true;
  try {
    const t0 = Date.now();
    const r = await Promise.race([rpc('emaus_cine_get', args({})), new Promise((_, ko) => setTimeout(() => ko(new Error('timeout')), 12000))]);
    if (r && r.ok) {
      roleSet(r.editor);
      const pv = C.video, pver = C.ver;
      C = parseC(r, t0); saveC(); paintBadge();
      if (active) {
        paintEditor();
        const changed = C.video !== pv || C.ver !== pver;
        if (changed) { sys(C.video ? (C.sch ? 'Filme em cartaz: ' + C.title : 'Uma nova sessão foi iniciada!') : 'A sessão terminou'); gotSt = false; pend = null; }
        if (changed || !yt) showVideo(changed);
        paintSub();
      }
    }
  } catch (e) { onForbidden(e); }
  finally {
    refBusy = false;
    if (needVer > C.ver && retryN++ < 3) setTimeout(() => refresh(0), 1500);     // o aviso chegou mas a leitura veio antes da mudança (ou falhou)
    else if (needVer <= C.ver) needVer = 0;
  }
}
function paintBadge() {
  const e = q('#avCine'); if (!e) return;
  const on = !!(C.video && sess()); e.hidden = !on;
  clearTimeout(bdT);
  if (!on) return;
  const wait = C.sch ? C.start - sNow() - AG_MS : 0;
  e.textContent = wait > 0 ? 'Em cartaz' : 'Em sessão';
  if (wait > 0) bdT = setTimeout(paintBadge, Math.min(wait + 500, 2147000000));
}

/* =====================================================================
   PLAYER (YouTube IFrame, controles do Emaús; mesma lógica de esconder os controles do YouTube dos outros players)
   ===================================================================== */
let ytLoading = null, yt = null, ytReady = false, tmr = 0, hideT = 0, drag = false, seekT = 0, cur = '';
let full = false, autoFull = false, chatOpen = true, unread = 0, k = 'N', lastLand = null;
let rotDir = 'L'; try { rotDir = localStorage.getItem('emaus.vp.rot') === 'R' ? 'R' : 'L'; } catch (_) {}

/* Chave de API do Google (Drive API, restrita ao seu domínio). Sem chave, tenta o link direto do Drive (menos confiável em arquivos grandes). */
const GD_KEY = 'AIzaSyBv_oGHfVia3g4fKYpAXmiBvt7V-cSWmgo';
class GdPlayer {            // <video> com a mesma interface que o app usa do YT.Player: o resto do código não muda
  constructor(el, vstr, ev) {
    const v = document.createElement('video');
    v.id = 'cnYT'; v.setAttribute('playsinline', ''); v.setAttribute('webkit-playsinline', ''); v.preload = 'auto'; v.controls = false;
    try { v.disablePictureInPicture = true; } catch (_) {}
    el.replaceWith(v);
    this.v = v; this.ev = ev; this.started = false; this.ready = false; this.dead = false; this.last = null; this.si = 0; this.retries = 0; this._resume = null; this._failing = false;
    const its = fileItems(vstr), n = its.length || 1;
    const h = [...String(me.id || '')].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) % n;      // cada pessoa começa por uma cópia (reparte a cota); troca de cópia se falhar
    const prim = [], sec = [];
    its.slice(h).concat(its.slice(0, h)).forEach((it) => {
      if (it.k === 'db') { prim.push('https://www.dropbox.com/' + it.path + (it.path.indexOf('?') > 0 ? '&' : '?') + 'raw=1'); return; }
      const id = it.id, u1 = 'https://drive.usercontent.google.com/download?id=' + id + '&export=download&confirm=t';
      prim.push(GD_KEY ? 'https://www.googleapis.com/drive/v3/files/' + id + '?alt=media&key=' + encodeURIComponent(GD_KEY) : u1);   // 1º: a API (todas as cópias); links diretos só como último recurso
      if (GD_KEY) sec.push(u1);
      sec.push('https://drive.google.com/uc?export=download&id=' + id + '&confirm=t', 'https://docs.google.com/uc?export=download&id=' + id + '&confirm=t');
    });
    this.srcs = prim.concat(sec); this.tried = 0;
    const emit = () => { const st = this.getPlayerState(); if (st !== this.last) { this.last = st; try { ev.onStateChange && ev.onStateChange({ data: st }); } catch (_) {} } };
    ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'canplay', 'ended', 'stalled'].forEach((n) => v.addEventListener(n, () => { if (n === 'playing') { this.started = true; this.retries = 0; } emit(); }));
    v.addEventListener('loadedmetadata', () => {
      if (this.dead) return;
      if (this._resume) { const r = this._resume; this._resume = null; try { v.currentTime = r.t; } catch (_) {} if (r.play) this.playVideo(); return; }     // voltou depois de uma queda: retoma do mesmo ponto
      if (this.ready) return;
      this.ready = true; try { ev.onReady && ev.onReady(); } catch (_) {}
    });
    v.addEventListener('error', () => this._err());
    this._load();
  }
  castPrep() {            // a TV busca o arquivo sozinha, sem mandar o site de origem: a chave do Drive é presa ao domínio, então troca para o link direto
    if (!/googleapis/.test(this.srcs[this.si] || '')) return Promise.resolve(false);
    const j = this.srcs.findIndex((u) => /drive\.usercontent|drive\.google|docs\.google/.test(u)); if (j < 0) return Promise.resolve(false);
    const v = this.v;
    return new Promise((ok) => {
      this._resume = { t: v.currentTime || 0, play: this.last === 1 || this.last === 3 }; this.si = j; this._load();
      const to = setTimeout(() => ok(true), 4000);
      v.addEventListener('loadedmetadata', () => { clearTimeout(to); ok(true); }, { once: true });
    });
  }
  _load() { this.v.src = this.srcs[this.si]; try { this.v.load(); } catch (_) {} }
  _err() {
    if (this.dead || this._failing) return;
    const v = this.v;
    if (!this.ready) {                                                                              // falhou na partida: tenta a próxima cópia/fonte
      this.tried++;
      if (this.tried < this.srcs.length) { this.si = (this.si + 1) % this.srcs.length; this._load(); return; }
    } else if (this.retries < 6) {                                                                  // caiu no meio do filme: recarrega e volta ao mesmo ponto
      this.retries++;
      this._resume = { t: v.currentTime || 0, play: this.last === 1 || this.last === 3 };
      if (this.retries > 1) this.si = (this.si + 1) % this.srcs.length;                             // 1ª vez a mesma fonte (queda de rede); depois troca de cópia
      setTimeout(() => { if (!this.dead) this._load(); }, Math.min(12000, 1500 * this.retries));
      return;
    }
    this._failing = true;
    const ce = v.error ? v.error.code : 0, base = (/googleapis/.test(this.srcs[this.si] || '') ? 'API' : /dropbox/.test(this.srcs[this.si] || '') ? 'Dropbox' : 'link direto') + ', fonte ' + (this.si + 1) + '/' + this.srcs.length + ', código ' + ce;
    this._probe().then((info) => { if (!this.dead) { try { this.ev.onError && this.ev.onError({ data: 'gd', diag: base, info }); } catch (_) {} } });
  }
  async _probe() {            // pergunta à API do Drive o motivo real da falha (ela libera CORS) e traduz
    if (!GD_KEY) return '';
    try {
      const ctl = new AbortController(), to = setTimeout(() => ctl.abort(), 6000);
      const r = await fetch(this.srcs[0], { headers: { Range: 'bytes=0-1' }, signal: ctl.signal }); clearTimeout(to);
      if (r.ok) return 'a API respondeu normalmente agora; pode ter sido uma queda de conexão, tente de novo';
      let reason = ''; try { const j = await r.json(); reason = (j.error && j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || (j.error && j.error.status) || ''; } catch (_) {}
      const tag = ' (HTTP ' + r.status + (reason ? ', ' + reason : '') + ')';
      if (/quota|ratelimit|dailylimit/i.test(reason)) return 'o Google limitou os downloads deste arquivo por um tempo (cota do Drive)' + tag;
      if (/referer|referrer/i.test(reason)) return 'a chave de API está bloqueada pela restrição de site' + tag;
      if (/accessnotconfigured|service_disabled|disabled/i.test(reason)) return 'a Google Drive API não está ativada neste projeto' + tag;
      if (r.status === 404) return 'arquivo não encontrado ou não está público' + tag;
      if (r.status === 403) return 'o Google negou o download deste arquivo' + tag;
      return 'resposta inesperada da API' + tag;
    } catch (_) { return 'sem resposta da API do Google (conexão?)'; }
  }
  playVideo() { const r = this.v.play(); if (r && r.catch) r.catch(() => {}); }
  pauseVideo() { this.v.pause(); }
  seekTo(t) { try { this.v.currentTime = Math.max(0, +t || 0); } catch (_) {} }
  getCurrentTime() { return this.v.currentTime || 0; }
  getDuration() { const d = this.v.duration; return isFinite(d) ? d : 0; }
  getPlayerState() { const v = this.v; if (v.ended) return 0; if (!v.paused) return v.readyState >= 3 && !v.seeking ? 1 : 3; return this.started ? 2 : (v.readyState >= 1 ? 5 : -1); }
  mute() { this.v.muted = true; } unMute() { this.v.muted = false; } isMuted() { return !!this.v.muted; }
  setVolume(n) { try { this.v.volume = Math.max(0, Math.min(1, n / 100)); } catch (_) {} }
  getVolume() { return Math.round((this.v.volume || 0) * 100); }
  setPlaybackRate(r) { this.v.playbackRate = r; } getPlaybackRate() { return this.v.playbackRate || 1; }
  getAvailablePlaybackRates() { return [0.75, 1, 1.25, 1.5, 2]; }
  getVideoLoadedFraction() { const v = this.v, d = this.getDuration(); if (!d) return 0; const t = v.currentTime; for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= t + .5 && v.buffered.end(i) >= t) return v.buffered.end(i) / d; return 0; }
  destroy() { this.dead = true; try { this.v.pause(); this.v.removeAttribute('src'); this.v.load(); this.v.remove(); } catch (_) {} }
}

const TPL = `
<div class="vp cn chat" id="cnVp">
  <div class="cnpl" id="cnPl">
    <div id="cnYT"></div>
    <div class="vpclick"></div>
    <div class="vptop"><button class="cnX" aria-label="Sair da tela cheia"><svg viewBox="0 0 24 24"><path d="M19 12H5"/><polyline points="12 5 5 12 12 19"/></svg></button><span>Cineminha Emaús</span></div>
    <button class="vpbig cnCenter" aria-label="Reproduzir ou pausar">${I.play}${I.pause}</button>
    <div class="vpspin"></div>
    <div class="cnendw"><button type="button" class="btn cnEnd">Finalizar sessão</button></div>
    <div class="vpsw cnsw"><button type="button">Toque para ativar o som</button></div>
    <div class="vpsw cnjoin"><button type="button">Toque para entrar na sessão</button></div>
    <div class="vperr cnerr"></div>
    <div class="vpbar">
      <div class="vpprog cnProg" aria-label="Posição do vídeo"><div class="vptrack"></div><div class="vpbuf cnBuf"></div><div class="vpfill cnFill"></div><div class="vpthumb cnThumb"></div></div>
      <div class="vpctl">
        <button class="vpps cnPlay" aria-label="Reproduzir ou pausar">${I.play}${I.pause}</button>
        <button class="cnBack" aria-label="Voltar 10 segundos"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/></svg></button>
        <button class="cnFwd" aria-label="Avançar 10 segundos"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 11-9-9 9 9 0 016.4 2.6L21 8"/><path d="M21 3v5h-5"/></svg></button>
        <span class="vptime cnTime">0:00 / 0:00</span>
        <button class="vpmu cnMute" aria-label="Silenciar"><svg class="i-on" viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13"/></svg><svg class="i-off" viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM16 9l5 6M21 9l-5 6"/></svg></button>
        <button class="vpsp cnSpd" aria-label="Velocidade">1x</button>
        <button class="cnCast" aria-label="Transmitir para a TV"><svg viewBox="0 0 24 24"><path d="M2 16.1A5 5 0 015.9 20M2 12.05A9 9 0 019.95 20M2 8V6a2 2 0 012-2h16a2 2 0 012 2v12a2 2 0 01-2 2h-6"/><line x1="2" y1="20" x2="2.01" y2="20"/></svg></button>
        <button class="vprot cnRot" aria-label="Girar a tela" hidden><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.3-5.7L20 8M20 3v5h-5"/></svg></button>
        <button class="vpfs cnFs" aria-label="Tela cheia"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
      </div>
    </div>
  </div>
  <div class="cnfc"><div class="cnfh"><b>Chat ao vivo</b><button class="cnfx" aria-label="Fechar o chat"><svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div><div class="cnfb" id="cnFb"></div></div>
  <div class="cntoast" id="cnToast" hidden></div>
  <button class="cnfo" id="cnFo" aria-label="Abrir o chat"><svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 01-11.6 7.1L4 20l1.1-4.3A8 8 0 1121 12z"/></svg><i class="cnbadge"></i></button>
</div>`;

const vpEl = () => q('#cnVp');
const P = (s) => { const v = vpEl(); return v ? v.querySelector(s) : null; };
const pos = () => { try { return yt && yt.getCurrentTime ? yt.getCurrentTime() || 0 : 0; } catch (_) { return 0; } };
const isPlaying = () => { try { const s = yt.getPlayerState(); return s === 1 || s === 3; } catch (_) { return false; } };
const rate = () => { try { return yt.getPlaybackRate() || 1; } catch (_) { return 1; } };
const snap = () => ({ p: isPlaying() ? 1 : 0, pos: pos(), r: rate() });

function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytLoading) return ytLoading;
  ytLoading = new Promise((ok, ko) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { try { prev && prev(); } catch (_) {} ok(); };
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytLoading = null; ko(new Error('yt')); };
    document.head.append(s);
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytLoading = null; ko(new Error('timeout')); } }, 15000);
  });
  return ytLoading;
}
function fit() {        // iframe MAIOR que a área do vídeo: título e controles do YouTube caem fora da parte visível
  const pl = q('#cnPl'), f = pl && pl.querySelector('iframe'); if (!f) return;
  const W = pl.clientWidth, Hh = pl.clientHeight; if (!W || !Hh) return;
  const vw = Math.min(W, Hh * 16 / 9);
  f.style.cssText = 'position:absolute;border:0;display:block;left:' + ((W - vw) / 2) + 'px;top:-90px;width:' + vw + 'px;height:' + (Hh + 180) + 'px';
}
function showBar() { const v = vpEl(); if (!v) return; v.classList.remove('hide'); clearTimeout(hideT); hideT = setTimeout(() => { const x = vpEl(); x && x.classList.add('hide'); }, 5800); }
function tick() {
  if (!yt || !ytReady || !yt.getCurrentTime || !vpEl()) return;
  const c = pos(), dur = yt.getDuration() || 0, shown = drag ? seekT : c, pct = dur ? Math.min(100, shown / dur * 100) : 0;
  P('.cnFill').style.width = pct + '%'; P('.cnThumb').style.left = pct + '%';
  P('.cnBuf').style.width = Math.min(100, (yt.getVideoLoadedFraction ? yt.getVideoLoadedFraction() : 0) * 100) + '%';
  P('.cnTime').textContent = fmtT(shown) + ' / ' + fmtT(dur);
  P('.cnMute').classList.toggle('off', !!yt.isMuted());
}
function playMuteFallback() {            // o navegador não deixou tocar com som? toca mudo e oferece ativar o som
  setTimeout(() => {
    if (!yt || !ytReady) return;
    const st = yt.getPlayerState();
    if (st !== 1 && st !== 3) {
      yt.mute(); yt.playVideo(); const sw = P('.cnsw'); sw && sw.classList.add('on');
      setTimeout(() => {                       // nem mudo tocou (navegador bloqueou): pede um toque para entrar na sessão
        if (!yt || !ytReady || cdOn) return;
        const s2 = yt.getPlayerState();
        if (s2 !== 1 && s2 !== 3) { const j = P('.cnjoin'); j && j.classList.add('on'); }
      }, 1400);
    }
  }, 1300);
}
function doPlay() { yt.playVideo(); playMuteFallback(); }
function setSpd(r) { const b = P('.cnSpd'); if (b) b.textContent = r + 'x'; }

/* aplica o que veio de outra pessoa (play/pause/seek/velocidade) */
function applyCtl(m, lat) {
  if (cdOn) return;                                        // durante a contagem ninguém mexe no vídeo
  if (!yt || !ytReady) { pend = m; return; }
  const t = (+m.pos || 0) + (m.p ? lat : 0), c = pos();
  if (m.hb) {                                              // correção periódica: só mexe se o atraso for grande
    if (Math.abs(c - t) > (isGd(C.video) ? 3 : 1.5)) yt.seekTo(t, true);          // vídeo de arquivo: cada seek refaz o pedido ao servidor, então tolera um pouco mais
    if (m.r && rate() !== m.r) { try { yt.setPlaybackRate(m.r); setSpd(m.r); } catch (_) {} }
    if (!!m.p !== isPlaying()) { if (m.p) doPlay(); else yt.pauseVideo(); }
    return;
  }
  if (Math.abs(c - t) > 1) yt.seekTo(t, true);
  if (m.r && rate() !== m.r) { try { yt.setPlaybackRate(m.r); setSpd(m.r); } catch (_) {} }
  if (m.p) doPlay(); else yt.pauseVideo();
}
/* ações locais: aplicam aqui e avisam todo mundo */
const say = (o) => bcast(Object.assign({ t: 'ctl' }, o));
function toggle() {
  if (!yt || !ytReady || cdOn || !roleGet()) return;
  const s = yt.getPlayerState();
  if (s === 1 || s === 3) { yt.pauseVideo(); say({ p: 0, pos: pos(), r: rate() }); }
  else { if (s === 0) yt.seekTo(0, true); doPlay(); say({ p: 1, pos: s === 0 ? 0 : pos(), r: rate() }); }
  showBar();
}
function seekBy(d) { if (!yt || !ytReady || cdOn || !roleGet()) return; const t = Math.max(0, pos() + d); yt.seekTo(t, true); say({ p: isPlaying() ? 1 : 0, pos: t, r: rate() }); showBar(); }

function startWatch() {              // convidado: se não há editor na sala e o vídeo está parado depois do início, segue sozinho até o fim
  clearInterval(wdT);
  wdT = setInterval(() => {
    if (!active || !yt || !ytReady || cdOn || roleGet() || !C.start || sNow() < C.start + 3000) { nohostN = 0; return; }
    if (Object.keys(roster).some(isHost)) { nohostN = 0; return; }
    let st = -2; try { st = yt.getPlayerState(); } catch (_) {}
    if (st === 0 || st === 1 || st === 3) { nohostN = 0; return; }       // acabou, tocando ou carregando: nada a fazer
    if (++nohostN < 3) return;                                           // ~15 s parado e sem editor
    nohostN = 0;
    try {
      if (st === -1 || st === 5) { const t = (sNow() - C.start) / 1000, dur = yt.getDuration() || 0; if (t > 0 && (!dur || t < dur - 1)) yt.seekTo(t, true); }
      doPlay();
    } catch (_) {}
  }, 5000);
}
function startHeartbeat() {   // só o HOST manda a posição (P2P, sem custo): todos assistem do mesmo ponto
  clearInterval(hbT);
  hbT = setInterval(() => {
    if (!active || !yt || !ytReady || cdOn || !gotSt || !roleGet() || !hostPlayed) return;
    bcast({ t: 'ctl', hb: 1, p: isPlaying() ? 1 : 0, pos: pos(), r: rate() }, false);
  }, 5000);
}


/* ---- início da sessão ---- */
function beginSession() {            // sessão já está valendo (contagem acabou ou já tinha acabado): pega a posição do host/grupo
  if (pend) { const m = pend; pend = null; gotSt = true; applyCtl(m, 0.25); return; }
  Object.values(peers).forEach((p) => { if (p.open) { try { p.dc.send(JSON.stringify({ t: 'st?' })); } catch (_) {} } });
  const id = cur;
  setTimeout(() => {                 // ninguém respondeu (host fora?): segue o relógio da sessão, como se tivesse continuado rodando
    if (!active || !yt || !ytReady || gotSt || cdOn || cur !== id) return;
    gotSt = true;
    const t = (sNow() - C.start) / 1000, dur = yt.getDuration() || 0;
    if (C.start && t > 0 && (!dur || t < dur - 1)) { yt.seekTo(t, true); doPlay(); }
  }, 2500);
}
function startPlay() {               // 0:00 da sessão: todos começam juntos
  gotSt = true;
  if (!yt || !ytReady) return;
  yt.seekTo(0, true); doPlay(); showBar();
}

/* ---- contagem regressiva em three.js ---- */
let hostPlayed = false, nohostN = 0, wdT = 0;
let cd = null, cdOn = false;
const fmtCd = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
function stopCountdown() {
  if (!cd) { cdOn = false; return; }
  clearInterval(cd.iv); cancelAnimationFrame(cd.raf);
  try { cd.ro && cd.ro.disconnect(); } catch (_) {}
  try { cd.r && cd.r.dispose(); } catch (_) {}
  cd.el.remove(); cd = null; cdOn = false;
  const v = vpEl(); if (v) v.classList.remove('cdon');
}
function endCountdown() { stopCountdown(); if (ytReady) startPlay(); }      // player ainda carregando? o onReady chama beginSession, que segue o relógio da sessão (não depende do editor)
async function startCountdown() {
  stopCountdown();
  const pl = q('#cnPl'), v = vpEl(); if (!pl || !v) return;
  const o = { el: document.createElement('div'), iv: 0, raf: 0, r: null, ro: null };
  o.el.className = 'cncd'; pl.appendChild(o.el); cd = o; cdOn = true; v.classList.add('cdon');
  o.iv = setInterval(() => { if (C.start - sNow() <= 0) endCountdown(); }, 250);
  let T = null; try { T = await import('three'); } catch (_) {}
  if (cd !== o) return;
  let ok = false;
  if (T) { try { ok = buildCdScene(T, o); } catch (_) { ok = false; } }
  if (!ok) {                          // sem WebGL: mesmo texto em HTML
    o.el.innerHTML = '<div class="cnfb2"><span>A sessão começa em:</span><b></b></div>';
    const b = o.el.querySelector('b'), up = () => { b.textContent = fmtCd(C.start - sNow()); }; up(); o.raf = 0;
    const iv2 = setInterval(() => { if (cd !== o) clearInterval(iv2); else up(); }, 250);
  }
}
function buildCdScene(T, o) {
  const r = new T.WebGLRenderer({ alpha: true, antialias: true });
  r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.setClearColor(0, 0);
  r.domElement.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block';
  o.el.appendChild(r.domElement); o.r = r;
  const sc = new T.Scene(), cam = new T.PerspectiveCamera(40, 1, .1, 60), grp = new T.Group(); sc.add(grp);
  const cv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const gold = (x, h) => { const g = x.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#fff3c4'); g.addColorStop(.5, '#f0d58a'); g.addColorStop(1, '#b8892e'); return g; };
  const tex = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; };
  const plane = (w, h, t) => new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false }));
  /* título */
  const lc = cv(1024, 170), lx = lc.getContext('2d');
  lx.textAlign = 'center'; lx.textBaseline = 'middle'; lx.font = '700 90px Palatino,"Palatino Linotype",Georgia,serif';
  lx.shadowColor = 'rgba(255,200,80,.75)'; lx.shadowBlur = 26; lx.fillStyle = gold(lx, 170); lx.fillText('A sessão começa em:', 512, 88);
  const label = plane(4.8, .8, tex(lc)); label.position.y = 1.2; grp.add(label);
  /* cronômetro */
  const tc = cv(1024, 380), tx = tc.getContext('2d'), tt = tex(tc);
  const timer = plane(4.4, 1.63, tt); timer.position.y = -.1; grp.add(timer);
  let last = '', pulse = 0;
  const draw = (txt) => {
    tx.clearRect(0, 0, 1024, 380); tx.textAlign = 'center'; tx.textBaseline = 'middle';
    tx.font = '700 300px Palatino,"Palatino Linotype",Georgia,serif'; tx.lineJoin = 'round'; tx.lineWidth = 16; tx.strokeStyle = 'rgba(55,32,4,.9)'; tx.strokeText(txt, 512, 200);
    tx.shadowColor = 'rgba(255,190,60,.85)'; tx.shadowBlur = 38; tx.fillStyle = gold(tx, 380); tx.fillText(txt, 512, 200); tx.shadowBlur = 0; tt.needsUpdate = true;
  };
  /* barra de progresso */
  const total = Math.max(1, C.start - (C.start - 300000)), barW = 4.4;
  const track = new T.Mesh(new T.PlaneGeometry(barW, .06), new T.MeshBasicMaterial({ color: 0x3a2c10, transparent: true, opacity: .8 })); track.position.y = -1.3;
  const fg = new T.PlaneGeometry(barW, .06); fg.translate(barW / 2, 0, 0);
  const fill = new T.Mesh(fg, new T.MeshBasicMaterial({ color: 0xf0d58a, toneMapped: false })); fill.position.set(-barW / 2, -1.3, .01);
  grp.add(track, fill);
  /* brilho de fundo + partículas douradas */
  const gc = cv(128, 128), gx = gc.getContext('2d'), gg = gx.createRadialGradient(64, 64, 0, 64, 64, 64);
  gg.addColorStop(0, 'rgba(255,214,110,.45)'); gg.addColorStop(.55, 'rgba(217,180,90,.12)'); gg.addColorStop(1, 'rgba(217,180,90,0)'); gx.fillStyle = gg; gx.fillRect(0, 0, 128, 128);
  const glow = new T.Sprite(new T.SpriteMaterial({ map: tex(gc), transparent: true, depthWrite: false, toneMapped: false, blending: T.AdditiveBlending }));
  glow.scale.set(9, 5.4, 1); glow.position.z = -1.5; grp.add(glow);
  const N = 110, pp = new Float32Array(N * 3), sp = new Float32Array(N);
  for (let i = 0; i < N; i++) { pp[i * 3] = (Math.random() - .5) * 8; pp[i * 3 + 1] = (Math.random() - .5) * 4.6; pp[i * 3 + 2] = -1 + Math.random() * 2; sp[i] = .12 + Math.random() * .3; }
  const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.BufferAttribute(pp, 3));
  const pts = new T.Points(pg, new T.PointsMaterial({ color: 0xf0d58a, size: .07, transparent: true, opacity: .85, depthWrite: false, blending: T.AdditiveBlending, toneMapped: false }));
  grp.add(pts);
  const size = () => {
    const w = o.el.clientWidth || 320, h = o.el.clientHeight || 180, asp = w / h;
    r.setSize(w, h, false); cam.aspect = asp; cam.position.z = Math.max(4.9, 7.2 / asp); cam.updateProjectionMatrix();
  };
  size(); try { o.ro = new ResizeObserver(size); o.ro.observe(o.el); } catch (_) { addEventListener('resize', size); }
  const t0 = performance.now(); let lastT = t0;
  const frameF = (now) => {
    o.raf = requestAnimationFrame(frameF);
    if (document.hidden) return;
    const t = (now - t0) / 1000, dt = Math.min(.1, (now - lastT) / 1000); lastT = now;
    const rem = C.start - sNow(), txt = fmtCd(rem);
    if (txt !== last) { last = txt; draw(txt); pulse = 1; }
    pulse = Math.max(0, pulse - dt * 3); timer.scale.setScalar(1 + .06 * pulse);
    fill.scale.x = Math.max(.001, Math.min(1, 1 - rem / 300000));
    grp.rotation.y = Math.sin(t * .7) * .22; grp.rotation.x = Math.sin(t * .5) * .05;
    const a = pg.attributes.position;
    for (let i = 0; i < N; i++) { let y = a.getY(i) + sp[i] * dt; if (y > 2.4) y = -2.4; a.setY(i, y); }
    a.needsUpdate = true;
    r.render(sc, cam);
  };
  o.raf = requestAnimationFrame(frameF);
  return true;
}

/* ---- tela cheia: em retrato gira 90° por CSS; com o aparelho realmente em paisagem não gira ---- */
function isLand() {
  try { if (screen.orientation && screen.orientation.type) return screen.orientation.type.indexOf('landscape') === 0; } catch (_) {}
  if (typeof window.orientation === 'number') return Math.abs(window.orientation) === 90;
  return matchMedia('(orientation:landscape)').matches;
}
function moveChat(toFs) {
  const c = q('#cnChat'); if (!c) return;
  const dst = toFs ? q('#cnFb') : q('#cnChatHome');
  if (dst && c.parentNode !== dst) dst.appendChild(c);
}
function frame() {
  const root = q('#cineminha'), v = vpEl();
  if (root) root.classList.toggle('cfull', full && active);
  if (!v) return;
  v.classList.toggle('chat', chatOpen);
  if (!full || chatOpen) hideToast();
  moveChat(full);
  const rot = P('.cnRot');
  if (!full) { v.classList.remove('full'); v.style.cssText = ''; k = 'N'; if (rot) rot.hidden = true; setTimeout(fit, 0); setTimeout(scrollEnd, 30); paintFo(); return; }
  const w = innerWidth, h = innerHeight; v.classList.add('full');
  if (isLand()) { k = 'N'; v.style.cssText = 'width:' + w + 'px;height:' + h + 'px;transform:none'; }
  else if (rotDir === 'L') { k = 'L'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateX(' + w + 'px) rotate(90deg)'; }
  else { k = 'R'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateY(' + h + 'px) rotate(-90deg)'; }
  if (rot) rot.hidden = k === 'N';
  setTimeout(fit, 0); setTimeout(scrollEnd, 30); paintFo();
}
function exitFull() {
  if (!full) return false;
  full = false; autoFull = false; frame(); showBar(); return true;
}
function enterFull(auto) { full = true; autoFull = !!auto; chatOpen = true; unread = 0; frame(); showBar(); }
function onRes() { if (active) frame(); }
function onOri() {            // girou o celular de verdade: paisagem abre a tela cheia, retrato volta (se foi o giro que abriu)
  setTimeout(() => {
    if (!active || !yt) return;
    const land = isLand(); if (land === lastLand) return; lastLand = land;
    if (land && !full) enterFull(true);
    else if (!land && full && autoFull) { full = false; autoFull = false; frame(); }
    else frame();
  }, 140);
}
/* app travado em retrato (sem evento de orientação): o giroscópio avisa que o aparelho está deitado */
let gyT = 0;
function onGyro(e) {
  if (!active || !yt || e.gamma == null || e.beta == null) return;
  if (isLand()) return;                                    // o sistema já gira sozinho: o onOri cuida
  const flat = Math.abs(e.gamma) > 62 && Math.abs(e.beta) < 40, up = Math.abs(e.beta) > 58 && Math.abs(e.gamma) < 35;
  clearTimeout(gyT);
  if (flat && !full) gyT = setTimeout(() => { if (active && !full && vpEl()) enterFull(true); }, 700);
  else if (up && full && autoFull) gyT = setTimeout(() => { if (active && full && autoFull) { full = false; autoFull = false; frame(); } }, 700);
}

/* ---- montar / desmontar ---- */
function killPlayer() {
  stopCountdown(); clearInterval(tmr); clearTimeout(hideT);
  try { if (yt && yt.destroy) yt.destroy(); } catch (_) {}
  yt = null; ytReady = false;
}
function unmount() {
  stopAgenda(); moveChat(false); killPlayer();
  const h = q('#cnHost'); if (h) h.innerHTML = '';
  const root = q('#cineminha'); if (root) root.classList.remove('cfull');
}
function playerErr(msg, id) {
  const e = P('.cnerr'); if (!e) return;
  const g = isGd(id), it = g ? fileItems(id)[0] : null;
  const href = !id ? '' : g ? (it ? itemLink(it) : '') : 'https://www.youtube.com/watch?v=' + id;
  e.innerHTML = '<span>' + esc(msg) + '</span>' + (href ? '<a target="_blank" rel="noopener" href="' + esc(href) + '">' + (g ? (it && it.k === 'db' ? 'Abrir no Dropbox' : 'Abrir no Google Drive') : 'Abrir no YouTube') + '</a>' : '');
  if (g) { const b = document.createElement('button'); b.type = 'button'; b.className = 'cnretry'; b.textContent = 'Tentar de novo'; b.onclick = () => showVideo(true); e.appendChild(b); }
  e.classList.add('on'); vpEl().classList.remove('playing', 'buf');
}
async function mount(id) {
  unmount(); cur = id; hostPlayed = false; nohostN = 0;
  const host = q('#cnHost'); if (!host) return;
  host.innerHTML = TPL;
  const v = vpEl(); v.classList.toggle('chat', chatOpen); v.classList.toggle('guest', !roleGet());
  wire(v); frame(); showBar();
  if (C.start - sNow() > 1000) { startCountdown(); askSound(); } else cinePing();     // entrou depois do início: também conta
  const evs = {
      onReady: () => {
        if (!active || cur !== id) return;
        ytReady = true; fit(); clearInterval(tmr); tmr = setInterval(tick, 250); tick(); startHeartbeat(); startWatch();
        if (!cdOn) beginSession();
      },
      onStateChange: (e) => {
        const s = e.data, x = vpEl(); if (!x) return;
        fit(); x.classList.toggle('playing', s === 1); x.classList.toggle('buf', s === 3); x.classList.toggle('ended', s === 0 && !cdOn);
        if (s === 1) { hostPlayed = true; showBar(); const sw = P('.cnsw'); sw && sw.classList.remove('on'); const j = P('.cnjoin'); j && j.classList.remove('on'); }
        if (s === 2 || s === 0) { x.classList.remove('hide'); clearTimeout(hideT); }
        tick();
      },
      onError: (e) => playerErr(isGd(id) ? (() => { const its = fileItems(id), dbx = its.every((i) => i.k === 'db'), svc = dbx ? 'Dropbox' : its.every((i) => i.k === 'gd') ? 'Google Drive' : 'Drive/Dropbox'; return (e && e.info ? 'Não foi possível reproduzir este vídeo do ' + svc + ': ' + e.info + '.' : 'Não foi possível reproduzir este vídeo do ' + svc + '. ' + (dbx ? 'Confira se o link é público (qualquer pessoa com o link) e se o limite diário de 20 GB do Dropbox não foi atingido.' : 'Confira se o link é público e se o vídeo é MP4 (H.264 + AAC).') + (GD_KEY || dbx ? '' : ' Sem a chave de API do Google, o link direto do Drive é instável.')) + (e && e.diag ? ' [' + e.diag + ']' : ''); })() : e && (e.data === 101 || e.data === 150) ? 'O dono do vídeo não permite exibi-lo fora do YouTube.' : 'Não foi possível reproduzir este vídeo agora.', id),
  };
  if (isGd(id)) {                     // vídeo do Google Drive: <video> próprio, mesma lógica de sincronia
    if (!active || cur !== id || !vpEl()) return;
    yt = new GdPlayer(q('#cnYT'), id, evs); fit();
    try { const rp = yt.v.remote; if (rp && rp.addEventListener) ['connecting', 'connect', 'disconnect'].forEach((n) => rp.addEventListener(n, paintCast)); } catch (_) {}
    paintCast();
    return;
  }
  try { await loadYT(); } catch (_) { return playerErr('Não foi possível carregar o player do YouTube. Verifique sua conexão.'); }
  if (!active || cur !== id || !vpEl()) return;
  yt = new window.YT.Player('cnYT', {
    host: 'https://www.youtube-nocookie.com', videoId: id, width: '100%', height: '100%',
    playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, playsinline: 1, cc_load_policy: 0, origin: location.origin },
    events: evs,
  });
}
function joinNow() {      // o toque libera o autoplay: entra no ponto em que a sessão está
  cinePing();
  if (!yt || !ytReady) return;
  const t = C.start ? Math.max(0, (sNow() - C.start) / 1000) : 0;
  yt.unMute(); yt.setVolume(100); yt.seekTo(t, true); yt.playVideo();
  const a = P('.cnjoin'), b = P('.cnsw'); a && a.classList.remove('on'); b && b.classList.remove('on'); showBar();
}
function paintCast() {
  const b = P('.cnCast'); if (!b) return;
  let on = false; try { on = !!(yt instanceof GdPlayer && yt.v.remote && yt.v.remote.state === 'connected'); } catch (_) {}
  b.classList.toggle('on', on);
}
function castHelp(kind) {
  const MSG = {
    yt: 'O YouTube não deixa o site mandar o vídeo direto para a TV. No Chrome, toque em ⋮ → Transmitir… e escolha a TV (no Android, também vale "Transmitir tela"). Filmes do Dropbox e do Drive transmitem direto por este botão.',
    nosupport: 'Este navegador não deixa transmitir por aqui. Use o Chrome (Android ou computador) ou o AirPlay do Safari, ou transmita a tela/aba pelo menu do navegador.',
    nodev: 'Nenhuma TV encontrada. Ligue a TV ou o Chromecast e conecte o celular na mesma rede Wi-Fi.',
    again: 'Pronto, o vídeo foi preparado para a TV. Toque em Transmitir de novo para escolher o aparelho.'
  };
  fxCss();
  const rot = full && k !== 'N', W0 = innerWidth, H0 = innerHeight, W = rot ? H0 : W0, H = rot ? W0 : H0;
  const el = document.createElement('div'); el.className = 'cntvd';
  el.style.cssText = 'width:' + W + 'px;height:' + H + 'px;' + (rot ? (k === 'L' ? 'transform:translateX(' + W0 + 'px) rotate(90deg)' : 'transform:translateY(' + H0 + 'px) rotate(-90deg)') : '');
  el.innerHTML = '<div class="cntvb"><b>Transmitir para a TV</b><p></p><button type="button">Entendi</button></div>';
  el.querySelector('p').textContent = MSG[kind] || MSG.nosupport;
  el.querySelector('button').onclick = () => el.remove(); el.onclick = (e) => { if (e.target === el) el.remove(); };
  document.body.appendChild(el);
}
async function castTv() {          // só o player de arquivo (Drive/Dropbox) é um <video> de verdade e pode ir para a TV; play/pause/posição seguem a sincronia normal
  if (!(yt instanceof GdPlayer)) return castHelp('yt');
  const g = yt.v, rp = g.remote;
  if (!(rp && rp.prompt) && !g.webkitShowPlaybackTargetPicker) return castHelp('nosupport');
  let sw = false; try { sw = await yt.castPrep(); } catch (_) {}
  try { if (rp && rp.prompt) await rp.prompt(); else g.webkitShowPlaybackTargetPicker(); }
  catch (e) {
    const n = e && e.name;
    if (n === 'NotFoundError') castHelp('nodev'); else if (n === 'NotSupportedError') castHelp('nosupport'); else if (n === 'NotAllowedError' && sw) castHelp('again');
  }
}
function wire(v) {
  const $ = (s) => v.querySelector(s);
  $('.cnCenter').onclick = toggle; $('.cnPlay').onclick = toggle;
  $('.cnEnd').onclick = endSession;
  let lastPT = 'touch';
  $('.vpclick').addEventListener('pointerdown', (e) => { lastPT = e.pointerType; });
  $('.vpclick').addEventListener('click', () => {
    if (lastPT !== 'mouse' && !v.classList.contains('hide') && v.classList.contains('playing')) { v.classList.add('hide'); clearTimeout(hideT); } else showBar();
  });
  v.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showBar(); });
  $('.cnBack').onclick = () => seekBy(-10); $('.cnFwd').onclick = () => seekBy(10);
  $('.cnMute').onclick = () => { if (!yt || !ytReady) return; if (yt.isMuted()) { yt.unMute(); yt.setVolume(100); $('.cnsw').classList.remove('on'); } else yt.mute(); tick(); showBar(); };
  $('.cnjoin button').onclick = joinNow;
  $('.cnsw button').onclick = () => { if (yt) { yt.unMute(); yt.setVolume(100); } $('.cnsw').classList.remove('on'); tick(); };
  $('.cnSpd').onclick = () => {
    if (!yt || !ytReady || !roleGet()) return;
    const av = (yt.getAvailablePlaybackRates && yt.getAvailablePlaybackRates()) || [1], seq = [1, 1.25, 1.5, 2, 0.75].filter((x) => av.includes(x));
    const nx = seq[(seq.indexOf(rate()) + 1) % seq.length] || 1;
    yt.setPlaybackRate(nx); setSpd(nx); say({ p: isPlaying() ? 1 : 0, pos: pos(), r: nx }); showBar();
  };
  $('.cnFs').onclick = () => { if (full) exitFull(); else enterFull(false); };
  $('.cnX').onclick = () => exitFull();                          // a setinha volta para o player em pé (não sai da tela)
  $('.cnCast').onclick = castTv;
  $('.cnRot').onclick = () => { rotDir = rotDir === 'L' ? 'R' : 'L'; try { localStorage.setItem('emaus.vp.rot', rotDir); } catch (_) {} frame(); showBar(); };
  $('.cnfx').onclick = () => { chatOpen = false; frame(); showBar(); };
  $('.cnfo').onclick = () => { chatOpen = true; unread = 0; hideToast(); frame(); };
  $('#cnToast').onclick = () => { chatOpen = true; unread = 0; hideToast(); frame(); setTimeout(scrollEnd, 60); };
  const prog = $('.cnProg');
  const seekFrac = (e) => {
    const r = prog.getBoundingClientRect();
    const f = full && k === 'L' ? (e.clientY - r.top) / r.height : full && k === 'R' ? (r.bottom - e.clientY) / r.height : (e.clientX - r.left) / r.width;
    return Math.max(0, Math.min(1, f));
  };
  prog.addEventListener('pointerdown', (e) => { if (!yt || !ytReady || !roleGet() || cdOn) return; drag = true; try { prog.setPointerCapture(e.pointerId); } catch (_) {} seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); e.preventDefault(); });
  prog.addEventListener('pointermove', (e) => { if (!drag || !yt) return; seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); });
  const seekEnd = () => { if (!drag) return; drag = false; if (yt) { yt.seekTo(seekT, true); say({ p: isPlaying() ? 1 : 0, pos: seekT, r: rate() }); } tick(); };
  prog.addEventListener('pointerup', seekEnd); prog.addEventListener('pointercancel', seekEnd);
  try { new ResizeObserver(() => fit()).observe($('#cnPl')); } catch (_) {}
}
function showVideo(remount) {
  const empty = q('#cnEmpty'), host = q('#cnHost');
  if (!active) return;
  if (!C.video) { unmount(); if (empty) empty.hidden = false; if (host) host.hidden = true; paintEditor(); return; }
  if (inAgenda()) {                     // filme programado e ainda longe: "em cartaz" (sem player, sem contagem)
    if (remount || !ag || ag.ver !== C.ver) { unmount(); cur = ''; showAgenda(); }
    paintEditor(); return;
  }
  if (empty) empty.hidden = true; if (host) host.hidden = false;
  if (remount || cur !== C.video || !yt) mount(C.video);
  paintEditor();
}

/* =====================================================================
   EM CARTAZ (filme programado) — three.js: imagem 16:9 com a contagem D/H/M no topo e a sinopse embaixo.
   Só o cronômetro se mexe (pulso ao mudar o minuto + brilho suave). Nos últimos 5 min (agTick) entra a contagem regressiva normal.
   ===================================================================== */
let ag = null;
const fmtAg = (ms) => { const t = Math.max(0, Math.floor(ms / 1000)); return { d: Math.floor(t / 86400), h: Math.floor(t % 86400 / 3600), m: Math.floor(t % 3600 / 60), s: t % 60 }; };
const agImg = (u, w) => (u && u.indexOf('/upload/') > 0 ? u.replace('/upload/', '/upload/c_fill,ar_16:9,w_' + w + ',q_auto,f_auto/') : u);
function wrapLines(x, text, maxW) {
  const out = [];
  String(text || '').split(/\n/).forEach((par) => {
    const words = par.split(/\s+/).filter(Boolean); if (!words.length) { if (out.length) out.push(''); return; }
    let line = '';
    words.forEach((w) => { const t = line ? line + ' ' + w : w; if (line && x.measureText(t).width > maxW) { out.push(line); line = w; } else line = t; });
    out.push(line);
  });
  return out;
}
function stopAgenda() {
  const o = ag; ag = null;
  if (o) {
    clearInterval(o.iv); cancelAnimationFrame(o.raf); clearTimeout(o.rz);
    try { o.ro && o.ro.disconnect(); } catch (_) {}
    try { o.sc && o.sc.traverse((n) => { if (n.geometry) n.geometry.dispose(); if (n.material) { n.material.map && n.material.map.dispose(); n.material.dispose(); } }); } catch (_) {}
    try { o.r && o.r.dispose(); } catch (_) {}
    o.el.innerHTML = '';
  }
  const el = q('#cnAg'); if (el) el.hidden = true;
  const w = q('.cnwrap'); if (w) w.classList.remove('ag');
}
function agTick() {
  if (!ag) return;
  if (!active || !inAgenda()) { showVideo(true); return; }          // faltam 5 min: volta à interface normal
  if (ag.upd) ag.upd();
}
async function showAgenda() {
  const el = q('#cnAg'), host = q('#cnHost'), empty = q('#cnEmpty'), w = q('.cnwrap'); if (!el || !w) return;
  const o = { el, ver: C.ver, w: 0, iv: 0, raf: 0, rz: 0, r: null, ro: null, sc: null, upd: null }; ag = o;
  el.hidden = false; el.innerHTML = ''; w.classList.add('ag');
  if (host) host.hidden = true; if (empty) empty.hidden = true;
  o.iv = setInterval(agTick, 1000);
  let T = null; try { T = await import('three'); } catch (_) {}
  if (ag !== o) return;
  let ok = false;
  if (T) { try { ok = buildAgScene(T, o); } catch (_) { ok = false; if (o.r) { try { o.r.dispose(); } catch (_) {} o.r = null; } el.innerHTML = ''; } }
  if (!ok) buildAgFallback(o);
  o.w = el.clientWidth;
  try { o.ro = new ResizeObserver(() => { clearTimeout(o.rz); o.rz = setTimeout(() => { if (ag === o && Math.abs(el.clientWidth - o.w) > 8) { stopAgenda(); showAgenda(); } }, 250); }); o.ro.observe(el); } catch (_) {}
  setTimeout(scrollEnd, 30);
}
function buildAgFallback(o) {        // sem WebGL: o mesmo conteúdo em HTML
  const fmt = () => { const p = fmtAg(C.start - sNow()); return p.d + 'D ' + p.h + 'H ' + String(p.m).padStart(2, '0') + 'M ' + String(p.s).padStart(2, '0') + 'S'; };
  o.el.innerHTML = '<div class="agfb"><div class="agim">' + (C.img ? '<img alt="" src="' + esc(agImg(C.img, 960)) + '">' : '') + '<div class="agtm"><small>ESTREIA EM</small><b></b></div></div><div class="agtx"><h3>' + esc(C.title) + '</h3><p>' + esc(C.syn) + '</p></div></div>';
  const b = o.el.querySelector('.agtm b'); o.upd = () => { b.textContent = fmt(); }; o.upd();
}
function buildAgScene(T, o) {
  const el = o.el, W = Math.max(240, Math.min(760, el.clientWidth || 340)), S = Math.min(devicePixelRatio || 1, 2);
  const SERIF = 'Palatino,"Palatino Linotype",Georgia,serif', SANS = 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  const pad = 18, imgH = Math.round(W * 9 / 16), kk = Math.min(1, W / 420), TB = 88;        // TB = faixa do cronômetro, ACIMA da imagem
  const mc = document.createElement('canvas').getContext('2d');
  mc.font = '700 22px ' + SERIF; const tl = wrapLines(mc, C.title, W - pad * 2);
  mc.font = '400 15px ' + SANS; const sl = wrapLines(mc, C.syn, W - pad * 2);
  const tH = pad + tl.length * 28 + (sl.length ? 10 : 0) + sl.length * 22 + pad, H = TB + imgH + tH;
  const r = new T.WebGLRenderer({ antialias: true, alpha: true });
  r.setPixelRatio(S); r.setSize(W, H); r.setClearColor(0x0a0a10, 1);
  r.domElement.style.cssText = 'display:block;width:100%;height:auto';
  el.appendChild(r.domElement); o.r = r;
  const sc = new T.Scene(), cam = new T.OrthographicCamera(0, W, H, 0, -10, 10); o.sc = sc;
  const cv = (w, h) => { const c = document.createElement('canvas'); c.width = Math.round(w * S); c.height = Math.round(h * S); const x = c.getContext('2d'); x.scale(S, S); return [c, x]; };
  const tex = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; };
  const plane = (w, h, t, z, add) => { const m = new T.Mesh(new T.PlaneGeometry(w, h), new T.MeshBasicMaterial({ map: t, transparent: true, toneMapped: false, depthWrite: false, blending: add ? T.AdditiveBlending : T.NormalBlending })); m.position.z = z; sc.add(m); return m; };
  const put = (m, x, top, w, h) => m.position.set(x + w / 2, H - top - h / 2, m.position.z);
  /* fundo: faixa do cronômetro (em cima) e área do texto (embaixo); a imagem fica no meio */
  { const [c, x] = cv(W, H);
    const g1 = x.createLinearGradient(0, 0, 0, TB); g1.addColorStop(0, '#0a0a10'); g1.addColorStop(1, '#1a1424'); x.fillStyle = g1; x.fillRect(0, 0, W, TB);
    const g2 = x.createLinearGradient(0, TB + imgH, 0, H); g2.addColorStop(0, '#1c1626'); g2.addColorStop(1, '#0b0a11'); x.fillStyle = g2; x.fillRect(0, TB + imgH, W, tH);
    x.fillStyle = 'rgba(217,180,90,.5)'; x.fillRect(0, TB + imgH, W, 1);
    put(plane(W, H, tex(c), -5), 0, 0, W, H); }
  /* pôster 16:9 (imagem cortada em "cover", seja qual for o tamanho dela) */
  const [pc, px] = cv(W, imgH), pt = tex(pc);
  const drawPoster = (im) => {
    px.clearRect(0, 0, W, imgH);
    if (im === false) { /* reserva em HTML: a imagem fica atrás do canvas */ }
    else if (im) { const k = Math.max(W / im.naturalWidth, imgH / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k; px.drawImage(im, (W - w) / 2, (imgH - h) / 2, w, h); }
    else {
      const g = px.createRadialGradient(W / 2, imgH / 2, 0, W / 2, imgH / 2, W * .6); g.addColorStop(0, '#4a3512'); g.addColorStop(1, '#0d0b12'); px.fillStyle = g; px.fillRect(0, 0, W, imgH);
      const R = imgH * .2, rr = R * .45; px.save(); px.translate(W / 2, imgH * .55); px.beginPath();
      for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, d = i % 2 ? rr : R; px[i ? 'lineTo' : 'moveTo'](Math.cos(a) * d, Math.sin(a) * d); }
      px.closePath(); px.fillStyle = 'rgba(240,213,138,.85)'; px.shadowColor = 'rgba(255,190,60,.8)'; px.shadowBlur = 24; px.fill(); px.restore();
    }
    pt.needsUpdate = true;
  };
  drawPoster(null);
  put(plane(W, imgH, pt, -4), 0, TB, W, imgH);
  /* efeito nas bordas da imagem (shader): fio dourado, brilho interno, luz que gira e faíscas */
  const fx = new T.Mesh(new T.PlaneGeometry(W, imgH), new T.ShaderMaterial({
    transparent: true, depthWrite: false, blending: T.AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uRes: { value: new T.Vector2(W, imgH) } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: [
      'uniform float uTime; uniform vec2 uRes; varying vec2 vUv;',
      'float hash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }',
      'void main(){',
      '  vec2 p = vUv * uRes;',
      '  float d = min(min(p.x, uRes.x - p.x), min(p.y, uRes.y - p.y));',
      '  float line = smoothstep(2.0, 0.0, abs(d - 2.5));',
      '  float glow = exp(-d / 11.0);',
      '  vec2 c = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);',
      '  float a = atan(c.y, c.x);',
      '  float sw = pow(max(0.0, cos(a - uTime * 1.1)), 10.0) + 0.55 * pow(max(0.0, cos(a - uTime * 1.1 + 3.14159)), 14.0);',
      '  float sp = step(0.987, hash(floor(p / 5.0) + floor(uTime * 9.0))) * exp(-d / 5.0);',
      '  float al = line * (0.5 + 0.9 * sw) + glow * (0.16 + 0.6 * sw) + sp * 0.9;',
      '  gl_FragColor = vec4(vec3(1.0, 0.82, 0.42), clamp(al, 0.0, 1.0));',
      '}'].join('\n'),
  }));
  fx.position.z = -3.5; sc.add(fx); put(fx, 0, TB, W, imgH);
  if (C.img && okAv(C.img)) {
    /* a capa pode falhar a carregar (rede do celular, CORS, cache): tenta a versão 16:9 do Cloudinary, depois a original, repete algumas vezes
       e, por último, mostra a imagem por HTML comum (atrás do canvas) */
    const urls = [agImg(C.img, 960), C.img + (C.img.indexOf('?') > 0 ? '&' : '?') + '_a=cn']; let round = 0;
    const htmlPoster = () => {
      if (ag !== o) return;
      const im = document.createElement('img'); im.alt = ''; im.src = urls[0];
      im.onerror = () => { im.onerror = null; im.src = C.img; };
      im.style.cssText = 'position:absolute;left:0;top:' + (TB / H * 100) + '%;width:100%;aspect-ratio:16/9;object-fit:cover;z-index:0';
      el.insertBefore(im, el.firstChild); r.domElement.style.cssText += ';position:relative;z-index:1';
      r.setClearColor(0x0a0a10, 0); drawPoster(false);
    };
    const tryLoad = (i) => {
      if (ag !== o) return;
      if (i >= urls.length) { if (++round < 3) setTimeout(() => tryLoad(0), 2500 * round); else htmlPoster(); return; }
      const im = new Image(); im.crossOrigin = 'anonymous';
      im.onload = () => { if (ag === o) drawPoster(im); };
      im.onerror = () => tryLoad(i + 1);
      im.src = urls[i];
    };
    tryLoad(0);
  }
  /* brilho atrás do cronômetro */
  const [gc, gx] = cv(256, 64); { const g = gx.createRadialGradient(128, 32, 0, 128, 32, 128); g.addColorStop(0, 'rgba(255,205,100,.5)'); g.addColorStop(1, 'rgba(255,205,100,0)'); gx.save(); gx.scale(1, .5); gx.fillStyle = g; gx.fillRect(0, 0, 256, 128); gx.restore(); }
  const glow = plane(W * .85, TB * 1.5, tex(gc), -3, true); put(glow, W * .075, TB * .5 - TB * .75, W * .85, TB * 1.5);
  /* cronômetro  XD XH XM XS (em tempo real) */
  const [tc, tx] = cv(W, TB), tt = tex(tc);
  const drawTimer = (p) => {
    tx.clearRect(0, 0, W, TB); tx.textBaseline = 'alphabetic'; tx.textAlign = 'center';
    tx.font = '700 ' + Math.round(11 * Math.max(.85, kk)) + 'px ' + SANS; tx.fillStyle = 'rgba(240,213,138,.85)'; try { tx.letterSpacing = '3px'; } catch (_) {}
    tx.fillText('ESTREIA EM', W / 2, 16); try { tx.letterSpacing = '0px'; } catch (_) {}
    const parts = [[String(p.d), 'D'], [String(p.h), 'H'], [String(p.m).padStart(2, '0'), 'M'], [String(p.s).padStart(2, '0'), 'S']];
    let nfs = 40 * kk, ufs = 18 * kk, gap = 13 * kk, seg, total;
    for (let i = 0; i < 8; i++) {                       // encolhe até caber na largura
      const nf = '700 ' + Math.round(nfs) + 'px ' + SERIF, uf = '700 ' + Math.round(ufs) + 'px ' + SERIF;
      seg = parts.map(([n, u]) => { tx.font = nf; const nw = tx.measureText(n).width; tx.font = uf; const uw = tx.measureText(u).width; return { n, u, nw, w: nw + 3 + uw }; });
      total = seg.reduce((a, b) => a + b.w, 0) + gap * 3;
      if (total <= W - 24) break; nfs *= .9; ufs *= .9; gap *= .9;
    }
    const nf = '700 ' + Math.round(nfs) + 'px ' + SERIF, uf = '700 ' + Math.round(ufs) + 'px ' + SERIF, base = 26 + nfs;
    let x0 = (W - total) / 2;
    const gg = tx.createLinearGradient(0, base - nfs, 0, base); gg.addColorStop(0, '#fff3c4'); gg.addColorStop(.5, '#f0d58a'); gg.addColorStop(1, '#b8892e');
    tx.textAlign = 'left';
    seg.forEach((g) => {
      tx.font = nf; tx.lineJoin = 'round'; tx.lineWidth = 6; tx.strokeStyle = 'rgba(40,24,4,.85)'; tx.strokeText(g.n, x0, base);
      tx.shadowColor = 'rgba(255,190,60,.7)'; tx.shadowBlur = 14; tx.fillStyle = gg; tx.fillText(g.n, x0, base); tx.shadowBlur = 0;
      tx.font = uf; tx.fillStyle = '#f0d58a'; tx.fillText(g.u, x0 + g.nw + 3, base);
      x0 += g.w + gap;
    });
    tt.needsUpdate = true;
  };
  const timer = plane(W, TB, tt, -2); put(timer, 0, 0, W, TB);
  /* título + sinopse */
  { const [c, x] = cv(W, tH); x.textBaseline = 'alphabetic';
    x.font = '700 22px ' + SERIF; x.fillStyle = '#f0d58a'; tl.forEach((l, i) => x.fillText(l, pad, pad + 20 + i * 28));
    x.font = '400 15px ' + SANS; x.fillStyle = '#d9d2c0'; const y0 = pad + tl.length * 28 + 10; sl.forEach((l, i) => x.fillText(l, pad, y0 + 16 + i * 22));
    put(plane(W, tH, tex(c), -3), 0, TB + imgH, W, tH); }
  /* laço: cronômetro (a cada segundo), pulso a cada minuto e o brilho das bordas */
  let lastKey = '', lastMin = '', pulse = 0, lastR = 0; const t0 = performance.now();
  const frameF = (now) => {
    o.raf = requestAnimationFrame(frameF);
    if (document.hidden || now - lastR < 33) return;
    const dt = Math.min(.1, (now - lastR) / 1000); lastR = now;
    const p = fmtAg(C.start - sNow()), mk = p.d + '/' + p.h + '/' + p.m, key = mk + '/' + p.s;
    if (key !== lastKey) { lastKey = key; if (mk !== lastMin) { pulse = lastMin ? 1 : 0; lastMin = mk; } drawTimer(p); }
    pulse = Math.max(0, pulse - dt * 2.5); timer.scale.setScalar(1 + .06 * pulse);
    glow.material.opacity = .6 + .3 * Math.sin((now - t0) / 900);
    fx.material.uniforms.uTime.value = (now - t0) / 1000;
    r.render(sc, cam);
  };
  o.raf = requestAnimationFrame(frameF);
  return true;
}

/* =====================================================================
   CHAT
   ===================================================================== */
let lastSend = 0, seq = 0;
const msgsEl = () => q('#cnMsgs');
function scrollEnd() { const m = msgsEl(); if (m) m.scrollTop = m.scrollHeight; }
function push(node) {
  const m = msgsEl(); if (!m) return;
  const near = m.scrollHeight - m.scrollTop - m.clientHeight < 90;
  m.appendChild(node);
  while (m.children.length > 150) { const f = m.firstChild; if (f && f._url) { try { URL.revokeObjectURL(f._url); } catch (_) {} } m.removeChild(f); }
  if (near || node.classList.contains('me')) m.scrollTop = m.scrollHeight;
}
function addMsg(id, name, text, mine, mn) {
  const n = document.createElement('div');
  n.className = 'cnm' + (mine ? ' me' : '');
  n.dataset.u = id; n.dataset.n = name;
  const url = avUrl(id);
  n.innerHTML = '<span class="cav">' + (H().avHTML ? H().avHTML(name, url, 60) : '') + '</span><div class="cb"><div class="cn">' + esc(name) + '</div><div class="ct2">' + fmtMen(text, mn) + '</div></div>';
  if (!mine && mn && mn.some((m) => m[0] === me.id)) n.classList.add('cnmine');
  push(n);
  n._ret = true;
  if (!mine && full && !chatOpen) { unread++; paintFo(); showToast(name, text); }
  return n;
}
let toastT = 0, toastQ = [], toastOn = false;
function hideToast() { clearTimeout(toastT); toastQ = []; toastOn = false; const t = q('#cnToast'); if (t) { t.hidden = true; t.classList.remove('in', 'out'); } }
function showToast(name, text, ms) {          // balão de 200px que desliza da direita (mensagens e quem entra); toque abre o chat
  const t = q('#cnToast'); if (!t || !full || chatOpen) return;
  if (toastOn) { if (toastQ.length < 4) toastQ.push([name, text, ms]); return; }      // um de cada vez
  toastOn = true;
  t.innerHTML = '<b>' + esc(name) + '</b><span>' + esc(text) + '</span>';
  t.hidden = false; t.classList.remove('in', 'out'); void t.offsetWidth; t.classList.add('in');
  clearTimeout(toastT);
  toastT = setTimeout(() => {
    t.classList.remove('in'); t.classList.add('out');
    toastT = setTimeout(() => { t.hidden = true; toastOn = false; const nx = toastQ.shift(); if (nx) showToast(nx[0], nx[1], nx[2]); }, 320);
  }, ms || 4500);
}
/* =====================================================================
   MENSAGEM DE ÁUDIO (até 60 s): o microfone aparece no lugar do aviãozinho quando o campo está vazio.
   Gravação local (MediaRecorder, Opus ~16 kbps) → pedaços de 15 KB por WebRTC (P2P, sem custo) ou, para quem não tem P2P, pela caixa de entrada do Ably.
   Chega como balão com botão de tocar: ninguém ouve sem querer. Durante a gravação o vídeo é silenciado (não vaza o som do filme); ao tocar um áudio, o filme abaixa.
   ===================================================================== */
const AU_MAX = 60, AU_PART = 15000;
let rec = null, auCur = null, duckVol = null, pressing = false; const AUX = {}, warnAu = new Set();
const blobB64 = (b) => new Promise((ok, ko) => { const f = new FileReader(); f.onload = () => ok(String(f.result).split(',')[1] || ''); f.onerror = ko; f.readAsDataURL(b); });
function paintSendBtn() {
  const bar = q('#cnInBar'), inp = q('#cnIn'), b = q('#cnSend'); if (!bar || !inp || !b) return;
  const mic = !inp.value.trim(); bar.classList.toggle('mic', mic); b.setAttribute('aria-label', mic ? 'Gravar áudio' : 'Enviar');
}
function duckVideo(on, r) {          // gravando: silencia o vídeo neste aparelho
  try {
    if (on) { if (yt && ytReady && !yt.isMuted()) { yt.mute(); r.duck = true; } }
    else if (r.duck) { r.duck = false; if (yt && ytReady) yt.unMute(); }
  } catch (_) {}
}
function duckPlay(on) {              // tocando um áudio: filme baixinho
  try {
    if (on) { if (yt && ytReady && !yt.isMuted() && duckVol == null) { duckVol = yt.getVolume(); yt.setVolume(15); } }
    else if (duckVol != null) { if (yt && ytReady) yt.setVolume(duckVol); duckVol = null; }
  } catch (_) {}
}
function recUI(on) { const b = q('#cnInBar'), r = q('#cnRec'); if (b) { b.classList.toggle('rec', on); if (!on) b.classList.remove('slid'); } if (r) r.hidden = !on; }
let press = null;
function paintRec(r) {
  const t = q('#cnRecT'), b = q('#cnInBar'); if (!t) return;
  const slid = !!(press && press.slid && r.hold);
  t.textContent = fmtT((Date.now() - r.t0) / 1000) + (r.hold ? (slid ? ' · solte para cancelar' : ' · solte para enviar') : ' / ' + fmtT(AU_MAX));
  if (b) b.classList.toggle('slid', slid);
}
async function startRec() {
  if (rec || !active) return;
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) { sys('Este navegador não consegue gravar áudio.'); return; }
  const r = rec = { starting: true };
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } }); }
  catch (_) { if (rec === r) rec = null; sys('Permita o uso do microfone para enviar áudios.'); return; }
  if (!active || rec !== r) { stream.getTracks().forEach((t) => t.stop()); return; }
  const types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
  const mime = types.find((t) => { try { return MediaRecorder.isTypeSupported(t); } catch (_) { return false; } }) || '';
  let mr;
  try { mr = new MediaRecorder(stream, Object.assign({ audioBitsPerSecond: 16000 }, mime ? { mimeType: mime } : {})); }
  catch (_) { stream.getTracks().forEach((t) => t.stop()); rec = null; sys('Não foi possível iniciar a gravação.'); return; }
  Object.assign(r, { starting: false, mr, stream, chunks: [], t0: Date.now(), cancel: false, duck: false, iv: 0, hold: pressing, mime: mr.mimeType || mime || 'audio/webm' });
  mr.ondataavailable = (e) => { if (e.data && e.data.size) r.chunks.push(e.data); };
  mr.onstop = () => finishRec(r);
  duckVideo(true, r);
  try { mr.start(1000); } catch (_) { finishRec(r); return; }
  recUI(true); paintRec(r);
  try { if (navigator.vibrate) navigator.vibrate(12); } catch (_) {}
  r.iv = setInterval(() => { paintRec(r); if ((Date.now() - r.t0) / 1000 >= AU_MAX) stopRec(false); }, 200);
}
function stopRec(cancel) {
  const r = rec; if (!r) return;
  if (r.starting) { rec = null; return; }
  r.cancel = !!cancel; clearInterval(r.iv); recUI(false);
  try { if (r.mr.state !== 'inactive') r.mr.stop(); else finishRec(r); } catch (_) { finishRec(r); }
}
function finishRec(r) {
  clearInterval(r.iv);
  try { r.stream.getTracks().forEach((t) => t.stop()); } catch (_) {}
  duckVideo(false, r);
  if (rec === r) rec = null;
  recUI(false);
  if (r.cancel || !r.chunks.length) return;
  const dur = (Date.now() - r.t0) / 1000;
  if (dur < 0.7) return;                                         // toque sem querer
  sendAudio(new Blob(r.chunks, { type: String(r.mime).split(';')[0] }), Math.min(AU_MAX, Math.max(1, Math.round(dur))));
}
async function sendAudio(blob, dur) {
  if (blob.size > 600000) { sys('O áudio ficou grande demais para enviar. Grave um mais curto.'); return; }
  let b64; try { b64 = await blobB64(blob); } catch (_) { sys('Não foi possível preparar o áudio.'); return; }
  if (!active) return;
  const id = me.id.slice(0, 8) + Date.now().toString(36) + (seq++), n = Math.ceil(b64.length / AU_PART);
  const parts = [{ t: 'au', k: 'h', id, n, dur, mime: blob.type || 'audio/webm' }];
  for (let i = 0; i < n; i++) parts.push({ t: 'au', k: 'c', id, i, d: b64.slice(i * AU_PART, (i + 1) * AU_PART) });
  const node = addAudio(me.id, me.name, URL.createObjectURL(blob), dur, true);
  deliverAu(node, parts);
  const old = Object.keys(roster).filter((x) => roster[x].n && roster[x].n !== '?' && (roster[x].c || 0) < CAP && !warnAu.has(x));
  if (old.length) { old.forEach((x) => warnAu.add(x)); sys(old.map((x) => roster[x].n).join(', ') + ' ainda está com a versão antiga do app e não recebe áudios. Peça para fechar o app por completo e abrir de novo.'); }
}
function sendParts(parts) {          // P2P para quem tem canal; os demais pela caixa de entrada do Ably (uma vez só por pessoa)
  const got = new Set(); let n = 0;
  Object.values(peers).forEach((p) => { if (p.open && p.dc.readyState === 'open') { try { parts.forEach((m) => p.dc.send(JSON.stringify(m))); got.add(p.id); n++; } catch (_) {} } });
  Object.keys(roster).forEach((id) => { if (!got.has(id) && pubMany(id, 'msg', parts.map((m) => ({ m })))) n++; });
  return n;
}
function deliverAu(node, parts) {
  const others = Object.keys(roster).length > 0;
  const ok = navigator.onLine && (sendParts(parts) > 0 || !others);
  const b = node.querySelector('.cb'); let f = node.querySelector('.cnfl');
  if (ok) { node.classList.remove('fail'); if (f) f.remove(); return; }
  node.classList.add('fail');
  if (!f) { f = document.createElement('button'); f.type = 'button'; f.className = 'cnfl'; f.textContent = 'Não enviado · toque para reenviar'; b.appendChild(f); }
  f.onclick = () => deliverAu(node, parts);
}
function rxAu(from, d) {             // recebe o cabeçalho e os pedaços; ao completar vira um balão
  const id = String(d.id || '').slice(0, 40); if (!id) return;
  const key = from + ':' + id;
  if (d.k === 'h') {
    if (seen.has('au' + key) || AUX[key] || Object.keys(AUX).length >= 6) return;
    const n = d.n | 0, dur = +d.dur || 0, mime = String(d.mime || '');
    if (n < 1 || n > 60 || dur <= 0 || dur > AU_MAX + 2 || !/^audio\/(webm|mp4|ogg|mpeg|aac|x-m4a)$/i.test(mime)) return;
    AUX[key] = { n, dur, mime, parts: [], got: 0 };
    setTimeout(() => { delete AUX[key]; }, 90000);
  } else if (d.k === 'c') {
    const a = AUX[key]; if (!a) return;
    const i = d.i | 0; if (i < 0 || i >= a.n || a.parts[i] || typeof d.d !== 'string' || d.d.length > AU_PART + 8) return;
    a.parts[i] = d.d; a.got++;
    if (a.got < a.n) return;
    delete AUX[key]; seen.add('au' + key);
    try {
      const bin = atob(a.parts.join('')), u8 = new Uint8Array(bin.length);
      for (let j = 0; j < bin.length; j++) u8[j] = bin.charCodeAt(j);
      if (u8.length > 700000) return;
      addAudio(from, (roster[from] && roster[from].n) || '?', URL.createObjectURL(new Blob([u8], { type: a.mime })), a.dur, false);
    } catch (_) {}
  }
}
function addAudio(id, name, url, dur, mine) {
  const n = document.createElement('div');
  n.className = 'cnm' + (mine ? ' me' : '');
  n.dataset.u = id; n.dataset.n = name; n._url = url;
  n.innerHTML = '<span class="cav">' + (H().avHTML ? H().avHTML(name, avUrl(id), 60) : '') + '</span><div class="cb"><div class="cn">' + esc(name) + '</div><div class="ct2 cnau"><button type="button" class="cnap" aria-label="Tocar áudio">' + I.play + I.pause + '</button><span class="caw"><i></i></span><span class="cat">' + fmtT(dur) + '</span></div></div>';
  n.querySelector('.cnap').onclick = () => toggleAu(n, dur, url);
  push(n);
  n._ret = true;
  if (!mine && full && !chatOpen) { unread++; paintFo(); showToast(name, 'Mensagem de áudio · ' + fmtT(dur)); }
  return n;
}
function stopAu() {
  const c = auCur; if (!c) return; auCur = null;
  try { c.a.pause(); } catch (_) {}
  const box = c.n.querySelector('.cnau'), bar = c.n.querySelector('.caw i');
  if (box) box.classList.remove('on'); if (bar) bar.style.width = '0';
  duckPlay(false);
}
function toggleAu(n, dur, url) {
  if (auCur && auCur.n === n) return stopAu();
  stopAu();
  const box = n.querySelector('.cnau'), bar = n.querySelector('.caw i'), a = new Audio(url);
  auCur = { n, a }; box.classList.add('on'); box.classList.remove('err');
  const fail = () => { box.classList.add('err'); if (auCur && auCur.a === a) stopAu(); };
  a.ontimeupdate = () => { bar.style.width = Math.min(100, a.currentTime / dur * 100) + '%'; };
  a.onended = () => { if (auCur && auCur.a === a) stopAu(); };
  a.onerror = fail;
  duckPlay(true);
  const r = a.play(); if (r && r.catch) r.catch(fail);
}
function sys(text) { const n = document.createElement('div'); n.className = 'cns'; n.textContent = text; push(n); }
/* =====================================================================
   MENÇÕES (@) e COMANDOS (/amor, /pipoca, /coke) + animações three.js
   • "@" abre um card com quem está no Cineminha agora (a lista é a própria sala: WebRTC + hello do Ably, sem banco).
   • "/" abre os comandos. Ao enviar um comando, aparece no centro da tela, para TODOS, a animação com os dois avatares.
   • Mensagem de comando = 1 mensagem pequena pelo mesmo caminho do chat (P2P; plano B pelo Ably). Nada passa pelo banco.
   ===================================================================== */
const normS = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const CMDS = [{ c: 'amor', d: 'Enviar amor', e: '❤️', t: 1 }, { c: 'pipoca', d: 'Dar pipoca', e: '🍿', t: 1 }, { c: 'coke', d: 'Dar uma coca', e: '🥤', t: 1 }, { c: 'paulada', d: 'Dar uma paulada', e: '🏏', t: 1 }, { c: 'choro', d: 'Se emocionar', e: '😭' }];
const FX = { amor: { v: 'enviou', w: 'AMOR', e: '❤️', p: 'para' }, pipoca: { v: 'deu', w: 'PIPOCA', e: '🍿', p: 'para' }, coke: { v: 'deu uma', w: 'COCA', e: '🥤', p: 'para' },
  paulada: { v: 'deu uma', w: 'PAULADA', e: '🏏', p: 'em' }, choro: { v: 'se emocionou', w: '', e: '😭', solo: 1 } };
const fxLine = (o) => { const f = FX[o.k]; return f.e + ' ' + o.fn + ' ' + f.v + (f.solo ? '' : ' ' + f.w + ' ' + f.p + ' ' + o.tn); };
const FX_END = /(?=$|[\s.,;:!?)])/;
const mSel = {};                       // nome (normalizado) -> id escolhido no card (desempata nomes iguais)
let lastFx = 0; const fxLast = {};
const menCands = () => Object.keys(roster).filter((id) => roster[id] && roster[id].n && roster[id].n !== '?').map((id) => ({ id, n: roster[id].n })).sort((a, b) => a.n.localeCompare(b.n));
const resolveId = (n, id) => { const s = mSel[normS(n)]; return s && roster[s] && roster[s].n === n ? s : id; };
function findMentions(x) {             // [[id, nome], …] dos "@nome" que estão no texto
  const out = [], got = new Set();
  menCands().sort((a, b) => b.n.length - a.n.length).forEach((c) => {
    if (got.has(c.n)) return;
    if (new RegExp('(^|\\s)@' + escRe(c.n) + FX_END.source, 'i').test(x)) { got.add(c.n); out.push([resolveId(c.n, c.id), c.n]); }
  });
  return out.slice(0, 5);
}
function fmtMen(text, mn) {            // texto seguro (escapado) com "@nome" em negrito azul
  const h = esc(text);
  if (!mn || !mn.length) return h;
  const names = mn.map((m) => escRe(esc(m[1]))).sort((a, b) => b.length - a.length);
  return h.replace(new RegExp('(^|\\s)@(' + names.join('|') + ')' + FX_END.source, 'gi'), (s, a, b) => a + '<b class="cnmn">@' + b + '</b>');
}
const avSm = (u, w) => (u && u.indexOf('/upload/') > 0 ? u.replace('/upload/', '/upload/c_fill,g_face,w_' + w + ',h_' + w + ',q_auto,f_auto/') : u);

/* ---- card de menções / comandos ---- */
let men = { open: false, mode: '', items: [], idx: 0, from: 0 };
function menEl() {
  let el = q('#cnMen'); if (el) return el;
  const host = q('#cnChat'); if (!host) return null;
  if (getComputedStyle(host).position === 'static') host.style.position = 'relative';
  el = document.createElement('div'); el.id = 'cnMen'; el.className = 'cnmen'; host.appendChild(el);
  el.addEventListener('pointerdown', (e) => e.preventDefault());           // não tira o foco do campo (o teclado não fecha)
  el.addEventListener('mousedown', (e) => e.preventDefault());
  el.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button[data-i]'); if (b) menPick(+b.dataset.i); });
  return el;
}
function menClose() { men.open = false; men.items = []; const el = q('#cnMen'); if (el) el.classList.remove('open'); }
function menPaint() {
  const el = menEl(); if (!el) return;
  const bar = q('#cnInBar'); el.style.bottom = ((bar ? bar.offsetHeight : 50) + 8) + 'px';
  if (men.mode === 'cmd') {
    el.innerHTML = men.items.map((c, i) => '<button type="button" data-i="' + i + '" class="' + (i === men.idx ? 'on' : '') + '"><span class="mv">' + c.e + '</span><b>/' + c.c + '</b><small>' + esc(c.d) + '</small></button>').join('');
  } else if (!men.items.length) {
    el.innerHTML = '<div class="mhh">' + (Object.keys(roster).some((id) => roster[id] && roster[id].n === '?') ? 'Carregando quem está no Cineminha…' : 'Ninguém mais está no Cineminha agora.') + '</div>';
  } else {
    el.innerHTML = men.items.map((c, i) => {
      const u = avUrl(c.id), ini = esc((Array.from(c.n)[0] || '?').toUpperCase());
      return '<button type="button" data-i="' + i + '" class="' + (i === men.idx ? 'on' : '') + '"><span class="mv">' + (u && okAv(u) ? '<img alt="" src="' + esc(avSm(u, 64)) + '">' : ini) + '</span><span>' + esc(c.n) + '</span></button>';
    }).join('');
  }
  el.classList.add('open'); men.open = true;
  const on = el.querySelector('button.on'); if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
}
function menUpdate() {
  const inp = q('#cnIn'); if (!inp || !active) return menClose();
  const pos = inp.selectionStart == null ? inp.value.length : inp.selectionStart, left = inp.value.slice(0, pos);
  let items = null, from = 0, mode = '';
  const mc = /^\/([a-z]*)$/i.exec(left);
  if (mc) { mode = 'cmd'; items = CMDS.filter((c) => c.c.indexOf(mc[1].toLowerCase()) === 0); }
  else {
    const at = left.lastIndexOf('@');
    if (at >= 0 && (at === 0 || /\s/.test(left[at - 1]))) {
      const qy = normS(left.slice(at + 1));
      if (qy.length <= 30) {
        Object.keys(roster).forEach((id) => { if (roster[id] && roster[id].n === '?') askWho(id); });
        if (!menCands().length) rehello();
        const all = menCands(), st = all.filter((c) => normS(c.n).indexOf(qy) === 0), inc = all.filter((c) => normS(c.n).indexOf(qy) > 0);
        items = st.concat(inc); mode = 'men'; from = at;
        if (items.length === 1 && normS(items[0].n) === qy) items = null;      // nome já completo: não atrapalha o Enter
        else if (!items.length && (all.length || qy)) items = null;
      }
    }
  }
  if (!items || (mode === 'cmd' && !items.length)) return menClose();
  men.mode = mode; men.items = items; men.from = from; men.idx = 0; menPaint();
}
function menPick(i) {
  const it = men.items[i], inp = q('#cnIn'); if (!it || !inp) return;
  const pos = inp.selectionStart == null ? inp.value.length : inp.selectionStart, left = inp.value.slice(0, pos), right = inp.value.slice(pos).replace(/^\s+/, '');
  let nv;
  if (men.mode === 'cmd') nv = '/' + it.c + (it.t ? ' @' : ' ');        // já deixa o @ para abrir a lista de pessoas
  else { nv = left.slice(0, men.from) + '@' + it.n + ' '; mSel[normS(it.n)] = it.id; }
  inp.value = nv + right;
  try { inp.focus(); inp.setSelectionRange(nv.length, nv.length); } catch (_) {}
  paintSendBtn(); menClose(); menUpdate();           // depois do comando, já abre a lista de pessoas
}

/* ---- enviar / receber comandos ---- */
function runCmd(c, rest, inp, now) {
  const f = FX[c];
  if (!f) { sys('Comando desconhecido. Use /amor, /pipoca, /coke, /paulada @nome ou /choro.'); return; }
  let tgt = null;
  if (!f.solo) {
    menCands().sort((a, b) => b.n.length - a.n.length).some((x) => {
      if (new RegExp('^@' + escRe(x.n) + FX_END.source, 'i').test(rest)) { tgt = { id: resolveId(x.n, x.id), n: x.n }; return true; }
      return false;
    });
    if (!tgt) { sys('Use /' + c + ' @nome (escolha alguém que esteja no Cineminha).'); return; }
  }
  if (now - lastFx < 5000) { sys('Calma! Espere alguns segundos para mandar outro.'); return; }
  lastFx = now; lastSend = now; inp.value = ''; paintSendBtn();
  const id = me.id.slice(0, 8) + now.toString(36) + (seq++); seen.add(id);
  fxStart({ k: c, fn: me.name, fa: me.a, tn: tgt ? tgt.n : '', ta: tgt ? avUrl(tgt.id) : null });
  bcast({ t: 'fx', id, k: c, to: tgt ? tgt.id : '', tn: tgt ? tgt.n : '' });
}
function rxFx(from, d) {
  const id = String(d.id || ''); if (!id || seen.has(id) || !FX[d.k]) return;
  seen.add(id); if (seen.size > 300) seen.delete(seen.values().next().value);
  const now = Date.now(); if (now - (fxLast[from] || 0) < 2500) return; fxLast[from] = now;      // anti-flood
  const to = String(d.to || '').slice(0, 64); if (!to && !FX[d.k].solo) return;
  fxStart({ k: d.k, fn: roster[from].n, fa: avUrl(from), tn: !to ? '' : to === me.id ? me.name : (roster[to] ? roster[to].n : cTxt(d.tn, 30) || '?'), ta: !to ? null : to === me.id ? me.a : avUrl(to) });
}
function fxStart(o) {
  sys(fxLine(o));
  if (fxQ.length < 3) fxQ.push(o);
  if (!fxBusy) fxNext();
}

/* ---- animações (three.js) ---- */
let fxQ = [], fxBusy = false, fxCur = null;
async function fxNext() {
  const o = fxQ.shift(); if (!o) { fxBusy = false; return; }
  fxBusy = true;
  try { await fxPlay(o); } catch (e) { console.warn('fx', e); }
  fxNext();
}
function fxAbort() { fxQ = []; if (fxCur) fxCur.end(); }
function fxCss() {
  if (document.getElementById('cnFxCss')) return;
  const s = document.createElement('style'); s.id = 'cnFxCss';
  s.textContent = '.cnCast.on{color:#f0d58a}.cntvd{position:fixed;left:0;top:0;z-index:9700;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.6);transform-origin:0 0}' +
    '.cntvb{width:min(86%,360px);box-sizing:border-box;padding:18px;border-radius:16px;background:#14141c;border:1px solid rgba(240,213,138,.4);color:#f1ebdc;text-align:center;font:15px/1.5 system-ui,sans-serif}' +
    '.cntvb b{display:block;margin-bottom:8px;color:#f0d58a;font-size:17px}.cntvb p{margin:0 0 14px}.cntvb button{padding:10px 22px;border-radius:999px;border:0;background:linear-gradient(180deg,#ecca78,#c89f48);color:#1a1405;font-weight:700}' +
    '.cnmn{color:#4da3ff;font-weight:800}.cnm.cnmine .cb{box-shadow:inset 3px 0 0 #4da3ff}' +
    '.cnmen{position:absolute;left:8px;right:8px;z-index:40;max-height:216px;overflow-y:auto;background:#14141c;border:1px solid rgba(240,213,138,.4);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.6);padding:4px;display:none;-webkit-overflow-scrolling:touch}' +
    '.cnmen.open{display:block}.cnmen button{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;border:0;border-radius:10px;background:transparent;color:#f3f3f6;font:inherit;font-size:15px;text-align:left;cursor:pointer}' +
    '.cnmen button.on,.cnmen button:active{background:rgba(240,213,138,.16)}.cnmen .mv{width:30px;height:30px;border-radius:50%;overflow:hidden;flex:none;background:#25252f;color:#f0d58a;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:15px}' +
    '.cnmen .mv img{width:100%;height:100%;object-fit:cover;display:block}.cnmen small{margin-left:auto;color:#a9a9b8;font-size:12px}.cnmen .mhh{padding:10px;color:#a9a9b8;font-size:14px}' +
    '.cnfxo{position:fixed;left:0;top:0;z-index:9600;pointer-events:none;overflow:hidden;transform-origin:0 0;opacity:0;transition:opacity .35s ease;background:radial-gradient(ellipse at center,rgba(8,8,14,.62) 0%,rgba(8,8,14,.35) 55%,rgba(8,8,14,0) 100%)}' +
    '.cnfxo.in{opacity:1}.cnfxo canvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block}' +
    '.cnfxav{position:absolute;width:90px;height:90px;border-radius:50%;overflow:hidden;box-sizing:border-box;border:3px solid #f0d58a;background:#1b1b26;color:#f0d58a;font:700 38px/84px Georgia,serif;text-align:center;box-shadow:0 8px 26px rgba(0,0,0,.65),0 0 24px rgba(240,213,138,.45)}' +
    '.cnfxav img{width:100%;height:100%;object-fit:cover;display:block}' +
    '.cnfxt{position:absolute;left:12px;right:12px;text-align:center;color:#fff;font:600 17px/1.3 system-ui,sans-serif;text-shadow:0 2px 10px rgba(0,0,0,.85)}.cnfxt b{color:#f0d58a}.cnfxt em{font-style:normal;font-weight:800;letter-spacing:.04em}' +
    '.cnfxt em.k-amor{color:#ff6b88}.cnfxt em.k-pipoca{color:#ffd45a}.cnfxt em.k-coke{color:#ff5a4f}' +
    '.cnfxface{position:absolute;left:0;top:0;right:0;bottom:0;display:flex;align-items:center;justify-content:center;font-size:54px;line-height:1;opacity:0;color:#fff;-webkit-text-fill-color:#fff;will-change:transform}' +
    '.cnfxe{position:absolute;font-size:84px;line-height:1;animation:cnfxPop 1.1s ease-in-out infinite}@keyframes cnfxPop{0%,100%{transform:translate(-50%,-50%) scale(1)}50%{transform:translate(-50%,-50%) scale(1.2)}}';
  document.head.appendChild(s);
}

/*FXSCENE-BEGIN*/
const FXT = 4.4;                                     // duração total (s)
const fxM = {
  cl: (x, a, b) => Math.max(a == null ? 0 : a, Math.min(b == null ? 1 : b, x)),
  lerp: (a, b, u) => a + (b - a) * u,
  outBack: (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); },
  outElastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -10 * x) * Math.sin((x * 10 - .75) * (2 * Math.PI / 3)) + 1),
  outCubic: (x) => 1 - Math.pow(1 - x, 3),
  inOut: (x) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2),
  outBounce: (x) => { const n = 7.5625, dd = 2.75; if (x < 1 / dd) return n * x * x; if (x < 2 / dd) return n * (x -= 1.5 / dd) * x + .75; if (x < 2.5 / dd) return n * (x -= 2.25 / dd) * x + .9375; return n * (x -= 2.625 / dd) * x + .984375; }
};
function fxBuild(T, kind, d, mkCv, ext) {     // cena em pixels (câmera ortográfica): origem no centro, y para cima; avatares em x = -d e +d
  const cl = fxM.cl, lerp = fxM.lerp, P = [];
  const sc = new T.Scene();
  sc.add(new T.AmbientLight(0xffffff, 1.1));
  const dl = new T.DirectionalLight(0xffffff, 2.6); dl.position.set(-260, 340, 520); sc.add(dl);
  const dl2 = new T.DirectionalLight(0xffd9a0, 1.1); dl2.position.set(300, -120, 300); sc.add(dl2);
  const tex = (c) => { const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; return t; };
  const main = new T.Group(); sc.add(main);
  const add = (o, t0, dur, f) => { o.visible = false; P.push({ o, t0, d: dur, f }); return o; };
  const emo = (ch) => { const c = mkCv(96, 96), x = c.getContext('2d'); x.font = '72px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(ch, 48, 52); return tex(c); };
  const spr = (tx) => { const s = new T.Sprite(new T.SpriteMaterial({ map: tx, transparent: true, depthWrite: false })); sc.add(s); return s; };
  let upd = () => {}, shk = null, hideB = null;

  if (kind === 'amor') {
    const pts = []; for (let i = 0; i < 90; i++) { const a = i / 90 * Math.PI * 2, s = Math.sin(a); pts.push(new T.Vector2(16 * s * s * s, 13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a))); }
    const g = new T.ExtrudeGeometry(new T.Shape(pts), { depth: 5, bevelEnabled: true, bevelThickness: 2.4, bevelSize: 2, bevelSegments: 6, curveSegments: 1 }); g.center();
    const m = new T.Mesh(g, new T.MeshPhysicalMaterial({ color: 0xff2d55, roughness: .28, metalness: .05, clearcoat: 1, clearcoatRoughness: .15, emissive: 0x4a0010 }));
    m.scale.setScalar(3.3); main.add(m);
    const tx = ['❤️', '💖', '💕', '💗'].map(emo);
    for (let i = 0; i < 11; i++) {                     // corações voando do remetente para o alvo
      const s = spr(tx[i % 4]), arc = 18 + (i % 3) * 10;
      add(s, .8 + i * .21, 1.15, (u, o) => { const w = Math.sin(u * Math.PI); o.position.set(lerp(-d + 40, d - 40, u), w * arc - 5, 200); o.scale.setScalar(16 + 12 * w); o.material.opacity = Math.min(1, 4 * w); });
    }
    for (let i = 0; i < 14; i++) {                     // explosão de corações ao surgir
      const s = spr(tx[i % 4]), a = i / 14 * Math.PI * 2 + Math.random(), sp = 90 + Math.random() * 80, sz = 14 + Math.random() * 10;
      add(s, .45, 1.4, (u, o) => { o.position.set(Math.cos(a) * sp * u, Math.sin(a) * sp * u - 50 * u * u, 210); o.scale.setScalar(sz); o.material.rotation = u * 3; o.material.opacity = 1 - u * u; });
    }
    upd = (t) => {
      const e = fxM.outElastic(cl((t - .15) / .85)), beat = 1 + .09 * Math.pow(Math.max(0, Math.sin(t * 8)), 2) * cl(t - 1);
      main.scale.setScalar(Math.max(.0001, e) * beat); main.rotation.y = Math.sin(t * 1.7) * .85; main.rotation.z = Math.sin(t * 2.3) * .07;
    };
  } else if (kind === 'pipoca') {
    const sideC = mkCv(256, 64), sx = sideC.getContext('2d');
    for (let i = 0; i < 8; i++) { sx.fillStyle = i % 2 ? '#ffffff' : '#d62828'; sx.fillRect(i * 32, 0, 32, 64); }
    const side = new T.MeshStandardMaterial({ map: tex(sideC), roughness: .6 }), topM = new T.MeshStandardMaterial({ color: 0xffe9a8, roughness: .9 });
    const bucket = new T.Group();
    bucket.add(new T.Mesh(new T.CylinderGeometry(46, 34, 84, 40, 1), [side, topM, topM]));
    const rim = new T.Mesh(new T.TorusGeometry(46, 4, 10, 40), new T.MeshStandardMaterial({ color: 0xffffff, roughness: .5 })); rim.rotation.x = Math.PI / 2; rim.position.y = 42; bucket.add(rim);
    const cream = new T.MeshStandardMaterial({ color: 0xfff1c9, roughness: .95, flatShading: true }), butter = new T.MeshStandardMaterial({ color: 0xffd45e, roughness: .95, flatShading: true }), kg = new T.IcosahedronGeometry(1, 1);
    const kern = (i) => { const m = new T.Mesh(kg, i % 3 === 0 ? butter : cream), s = 9 + Math.random() * 5; m.scale.set(s * (.85 + Math.random() * .3), s * (.85 + Math.random() * .3), s * (.85 + Math.random() * .3)); m.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6); return m; };
    for (let i = 0; i < 26; i++) { const m = kern(i), r = Math.sqrt(Math.random()) * 36, a = Math.random() * 6.283; m.position.set(Math.cos(a) * r, 46 + (1 - r / 42) * 20 + Math.random() * 6, Math.sin(a) * r); bucket.add(m); }
    bucket.rotation.x = .32; main.add(bucket);
    for (let i = 0; i < 18; i++) {                     // pipocas estourando para cima e caindo
      const m = kern(i + 1); sc.add(m);
      const s0 = m.scale.clone(), vx = (Math.random() - .5) * 150, vy = 190 + Math.random() * 90, sp = (Math.random() - .5) * .25, x0 = (Math.random() - .5) * 60;
      add(m, .55 + i * .14, 1.25, (u, o) => { const tt = u * 1.25; o.position.set(x0 + vx * tt, 70 + vy * tt - 420 * tt * tt, 120); o.rotation.x += .1; o.rotation.z += sp; o.scale.copy(s0).multiplyScalar(1 - Math.pow(u, 6)); });
    }
    upd = (t) => {
      const e = fxM.outElastic(cl((t - .1) / .8));
      main.scale.setScalar(Math.max(.0001, e)); main.scale.y *= 1 + .04 * Math.sin(t * 18) * (t > .6 && t < 3 ? 1 : 0);
      main.position.y = (1 - fxM.outBounce(cl((t - .05) / .75))) * 150;
      bucket.rotation.z = Math.sin(t * 16) * .05 * (t > .5 && t < 3 ? 1 : 0); bucket.rotation.y = Math.sin(t * 1.5) * .4;
    };
  } else if (kind === 'paulada') {
    const R = 45, TH = 1.6, TC = TH + .3, Ix = -R * .8, Iy = R * .05;       // TH = hora da pancada; TC = quando o vidro estoura
    const avc = (ext && ext.avB) || (() => { const c = mkCv(180, 180), x = c.getContext('2d'); x.fillStyle = '#1b1b26'; x.fillRect(0, 0, 180, 180); return c; })();
    const atx = tex(avc);
    const ring = (n, r, jr, ja) => { const a = []; for (let i = 0; i < n; i++) { const an = (i + (Math.random() - .5) * ja) / n * Math.PI * 2, rr = r * (1 + (Math.random() - .5) * jr); a.push([Math.cos(an) * rr, Math.sin(an) * rr]); } return a; };
    const R1 = ring(6, .3 * R, .25, .6), R2 = ring(11, .62 * R, .2, .6), R3 = ring(18, R, 0, .4), tris = [];
    R1.forEach((p, i) => tris.push([[0, 0], p, R1[(i + 1) % R1.length]]));
    const zip = (A, B) => {                                    // costura dois anéis de pontos com triângulos
      let i = 0, j = 0; const na = A.length, nb = B.length;
      while (i < na || j < nb) {
        if (i < na && (j >= nb || (i + 1) / na <= (j + 1) / nb)) { tris.push([A[i], A[(i + 1) % na], B[j % nb]]); i++; }
        else { tris.push([A[i % na], B[j], B[(j + 1) % nb]]); j++; }
      }
    };
    zip(R1, R2); zip(R2, R3);
    const shardMat = new T.MeshBasicMaterial({ map: atx, transparent: true, side: T.DoubleSide, alphaTest: .05 });
    const lineMat = new T.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: .8 });
    const shards = new T.Group(); shards.position.set(d, 0, 20); shards.visible = false; sc.add(shards);
    const SH = tris.map((tr) => {
      const gx = (tr[0][0] + tr[1][0] + tr[2][0]) / 3, gy = (tr[0][1] + tr[1][1] + tr[2][1]) / 3;
      const g = new T.BufferGeometry();
      g.setAttribute('position', new T.Float32BufferAttribute(tr.reduce((a, p) => a.concat([p[0] - gx, p[1] - gy, 0]), []), 3));
      g.setAttribute('uv', new T.Float32BufferAttribute(tr.reduce((a, p) => a.concat([p[0] / (2 * R) + .5, p[1] / (2 * R) + .5]), []), 2));
      const m = new T.Mesh(g, shardMat); m.add(new T.LineLoop(g, lineMat)); m.position.set(gx, gy, 0); shards.add(m);
      const dx = gx - Ix, dy = gy - Iy, len = Math.hypot(dx, dy) || 1, sp = 140 + Math.random() * 300;
      return { m, gx, gy, vx: dx / len * sp + 90, vy: dy / len * sp * .7 + 60 + Math.random() * 120, rx: (Math.random() - .5) * 16, ry: (Math.random() - .5) * 16, rz: (Math.random() - .5) * 12 };
    });
    // taco de baseball (torneado): o pivô fica na ponta do cabo
    const bat = new T.Group();
    const prof = [[0, 0], [3, 0], [7, 2], [7, 5], [4, 8], [3.2, 14], [3.4, 40], [5, 70], [8, 92], [11, 110], [11.6, 140], [10.5, 152], [7, 158], [0, 160]].map((p) => new T.Vector2(p[0], p[1]));
    bat.add(new T.Mesh(new T.LatheGeometry(prof, 28), new T.MeshStandardMaterial({ color: 0xd9a066, roughness: .5, metalness: .05 })));
    const grip = new T.Mesh(new T.CylinderGeometry(3.7, 3.7, 30, 20), new T.MeshStandardMaterial({ color: 0x1c1c1c, roughness: .9 })); grip.position.y = 24; bat.add(grip);
    const stripe = new T.Mesh(new T.CylinderGeometry(11.7, 11.7, 4, 28), new T.MeshStandardMaterial({ color: 0xb3262f, roughness: .6 })); stripe.position.y = 126; bat.add(stripe);
    const xp = d - 45 - 125 * .993 + 4, yp = -12; bat.position.set(xp, yp, 150); bat.scale.setScalar(.0001); sc.add(bat);
    const boom = spr(emo('💥')), ringM = new T.Mesh(new T.RingGeometry(.9, 1, 48), new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: T.DoubleSide, depthWrite: false })); sc.add(ringM);
    add(boom, TH, .5, (u, o) => { o.position.set(d - 40, 0, 260); o.scale.setScalar(40 + 90 * Math.sin(Math.min(1, u * 1.6) * Math.PI / 2)); o.material.opacity = 1 - u * u; o.material.rotation = u * .6; });
    add(ringM, TH, .5, (u, o) => { o.position.set(d - 40, 0, 240); o.scale.setScalar(10 + 120 * u); o.material.opacity = .9 * (1 - u); });
    const sp = emo('✨');
    for (let i = 0; i < 10; i++) { const s = spr(sp), a = Math.random() * 6.283, v = 70 + Math.random() * 110; add(s, TC, 1.1, (u, o) => { o.position.set(d + Math.cos(a) * v * u, Math.sin(a) * v * u - 60 * u * u, 230); o.scale.setScalar(14 + 8 * (1 - u)); o.material.opacity = 1 - u; }); }
    shk = (t) => { const u = t - TH; if (u < 0 || u > .4) return null; const a = 7 * (1 - u / .4); return [Math.sin(u * 140) * a, Math.cos(u * 170) * a * .7]; };
    hideB = (t) => t >= TH;
    upd = (t) => {
      let s = 0, th = .1;
      if (t < .8) { s = 0; }
      else if (t < 1.25) { const u = (t - .8) / .45; s = fxM.outBack(u); th = lerp(.1, 1.15, fxM.outCubic(u)); }          // surge e arma o golpe
      else if (t < 1.38) { s = 1; th = 1.15 + Math.sin(t * 70) * .03; }                                                      // treme antes da pancada
      else if (t < TH) { const u = (t - 1.38) / (TH - 1.38); s = 1; th = lerp(1.15, -1.45, u * u * u); }                      // a pancada
      else if (t < TH + .15) { s = 1; th = lerp(-1.45, -1.25, (t - TH) / .15); }                                             // rebote
      else { const u = (t - TH - .15) / .8; s = 1 - cl((u - .5) / .5); th = -1.25 - u * 1.2; bat.position.set(xp - 30 * u, yp - 200 * u * u, 150); }
      if (t < TH + .15) bat.position.set(xp, yp, 150);
      bat.scale.setScalar(Math.max(.0001, s)); bat.rotation.z = th;
      if (t < TH) { shards.visible = false; return; }
      shards.visible = true;
      SH.forEach((h, i) => {
        if (t < TC) { h.m.position.set(h.gx + Math.sin(t * 90 + i) * 1.2, h.gy + Math.cos(t * 80 + i) * 1.2, 0); return; }     // rachado, tremendo
        const tau = t - TC, u = cl((tau - .9) / .9);
        h.m.position.set(h.gx + h.vx * tau, h.gy + h.vy * tau - 260 * tau * tau, 0);
        h.m.rotation.set(h.rx * tau, h.ry * tau, h.rz * tau); h.m.scale.setScalar(Math.max(.0001, 1 - u));
      });
    };
  } else if (kind === 'choro') {
    const tc = mkCv(48, 64), tx2 = tc.getContext('2d'), tg = tx2.createLinearGradient(0, 0, 0, 64);
    tg.addColorStop(0, '#bfe6ff'); tg.addColorStop(1, '#3a8dde'); tx2.fillStyle = tg; tx2.beginPath(); tx2.moveTo(24, 4); tx2.bezierCurveTo(24, 4, 6, 34, 6, 44); tx2.bezierCurveTo(6, 55, 14, 61, 24, 61); tx2.bezierCurveTo(34, 61, 42, 55, 42, 44); tx2.bezierCurveTo(42, 34, 24, 4, 24, 4); tx2.fill();
    tx2.fillStyle = 'rgba(255,255,255,.55)'; tx2.beginPath(); tx2.ellipse(17, 44, 3, 6, 0, 0, 6.3); tx2.fill();
    const tear = tex(tc);
    for (let i = 0; i < 28; i++) {                                   // lágrimas escorrendo dos dois olhos
      const s = spr(tear), side = i % 2 ? 1 : -1, w = Math.random() * 6;
      add(s, 1.15 + i * .085, .95, (u, o) => { o.position.set(side * (14 + 8 * u + w * u), 2 - (25 * u + 150 * u * u), 130); o.scale.set(9, 12, 1); o.material.opacity = Math.min(1, u * 6) * (1 - Math.pow(u, 5)); });
    }
    const pud = new T.Mesh(new T.CircleGeometry(1, 40), new T.MeshBasicMaterial({ color: 0x6bb7ff, transparent: true, opacity: 0, depthWrite: false })); pud.position.set(0, -80, 10); sc.add(pud);
    upd = (t) => { const u = fxM.outCubic(cl((t - 1.9) / 1.6)); pud.scale.set(10 + 58 * u, 3 + 8 * u, 1); pud.material.opacity = .35 * cl(u * 4); };
  } else {
    const c = mkCv(512, 256), x = c.getContext('2d'), gr = x.createLinearGradient(0, 0, 0, 256);
    gr.addColorStop(0, '#e3202c'); gr.addColorStop(1, '#a90b16'); x.fillStyle = gr; x.fillRect(0, 0, 512, 256);
    x.fillStyle = '#ffffff'; x.beginPath(); x.moveTo(0, 150); x.bezierCurveTo(130, 86, 260, 214, 512, 120); x.lineTo(512, 152); x.bezierCurveTo(260, 248, 130, 130, 0, 196); x.closePath(); x.fill();
    x.fillRect(0, 18, 512, 6); x.fillRect(0, 232, 512, 6);
    x.font = 'italic 800 64px "Trebuchet MS",Arial,sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('COLA', 128, 62); x.fillText('COLA', 384, 62);
    const bodyM = new T.MeshStandardMaterial({ map: tex(c), roughness: .35, metalness: .35 }), sil = new T.MeshStandardMaterial({ color: 0xd8dde4, roughness: .32, metalness: .55 });
    const tilt = new T.Group(), spin = new T.Group(); tilt.add(spin);
    spin.add(new T.Mesh(new T.CylinderGeometry(26, 26, 72, 48, 1, true), bodyM));
    const part = (geo, y) => { const m = new T.Mesh(geo, sil); m.position.y = y; spin.add(m); return m; };
    part(new T.CylinderGeometry(21, 26, 8, 48), 40); part(new T.CylinderGeometry(21, 21, 3, 48), 45.5); part(new T.CylinderGeometry(22, 26, 6, 48), -39);
    const ring = part(new T.TorusGeometry(18.5, 1.4, 8, 40), 47); ring.rotation.x = Math.PI / 2;
    const tab = part(new T.BoxGeometry(14, 1.4, 8), 47.6); tab.position.x = 2;
    tilt.rotation.set(.38, 0, -.2); main.add(tilt);
    const bg = new T.SphereGeometry(1, 10, 8), bub = () => { const b = new T.Mesh(bg, new T.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthWrite: false })); sc.add(b); return b; };
    for (let i = 0; i < 28; i++) {                     // bolhinhas subindo
      const b = bub(), x0 = (Math.random() - .5) * 50, r = 2 + Math.random() * 4, ph = Math.random() * 6;
      add(b, .6 + i * .09, 1.3, (u, o) => { o.position.set(x0 + Math.sin(u * 7 + ph) * 8, 50 + u * (90 + r * 6), 150); o.scale.setScalar(r); o.material.opacity = .85 * (1 - u * u); });
    }
    for (let i = 0; i < 22; i++) {                     // espuma ao abrir
      const b = bub(), a = Math.PI / 2 + (Math.random() - .5) * 1.6, sp = 120 + Math.random() * 140, r = 2 + Math.random() * 3.5;
      add(b, .45, .9, (u, o) => { o.position.set(Math.cos(a) * sp * u, 48 + Math.sin(a) * sp * u - 80 * u * u, 160); o.scale.setScalar(r); o.material.opacity = 1 - u; });
    }
    upd = (t) => {
      main.scale.setScalar(Math.max(.0001, fxM.outElastic(cl((t - .1) / .8)))); main.position.y = (1 - fxM.outBounce(cl((t - .05) / .75))) * 150;
      spin.rotation.y = t * 2.6; tilt.rotation.z = -.2 + Math.sin(t * 3) * .05;
    };
  }
  return {
    sc, shk, hideB,
    upd(t) {
      upd(t);
      const u2 = cl((t - 3.1) / .6), e2 = fxM.inOut(u2);          // no fim, o objeto voa até o avatar do alvo
      main.position.x = lerp(0, d, e2); main.position.y += Math.sin(u2 * Math.PI) * 30; main.scale.multiplyScalar(1 - .75 * e2); main.visible = u2 < 1;
      P.forEach((p) => { const u = (t - p.t0) / p.d; if (u < 0 || u > 1) { p.o.visible = false; return; } p.o.visible = true; p.f(u, p.o, t); });
    }
  };
}
/*FXSCENE-END*/

function avCanvas(url, name) {            // avatar redondo (foto + aro dourado) desenhado num canvas, para virar textura
  const c = document.createElement('canvas'); c.width = c.height = 180; const x = c.getContext('2d');
  const base = () => { x.clearRect(0, 0, 180, 180); x.fillStyle = '#1b1b26'; x.beginPath(); x.arc(90, 90, 90, 0, 7); x.fill(); };
  const aro = () => { x.strokeStyle = '#f0d58a'; x.lineWidth = 6; x.beginPath(); x.arc(90, 90, 87, 0, 7); x.stroke(); };
  const letra = () => { base(); x.fillStyle = '#f0d58a'; x.font = '700 76px Georgia,serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText((Array.from(name || '?')[0] || '?').toUpperCase(), 90, 94); aro(); return c; };
  if (!url || !okAv(url)) return Promise.resolve(letra());
  return new Promise((ok) => {
    let fim = false; const end = (v) => { if (!fim) { fim = true; ok(v); } };
    const im = new Image(); im.crossOrigin = 'anonymous';
    im.onload = () => { try { base(); x.save(); x.beginPath(); x.arc(90, 90, 90, 0, 7); x.clip(); x.drawImage(im, 0, 0, 180, 180); x.restore(); aro(); end(c); } catch (_) { end(letra()); } };
    im.onerror = () => end(letra()); setTimeout(() => end(letra()), 2500);
    im.src = avSm(url, 180);
  });
}
async function fxPlay(o) {
  if (document.visibilityState !== 'visible') return;
  fxCss();
  const rot = full && k !== 'N', W0 = innerWidth, H0 = innerHeight, W = rot ? H0 : W0, H = rot ? W0 : H0;
  const f = FX[o.k], cx = W / 2, cy = H / 2, d = Math.max(70, Math.min(125, W / 2 - 57));
  const el = document.createElement('div'); el.className = 'cnfxo';
  el.style.cssText = 'width:' + W + 'px;height:' + H + 'px;' + (rot ? (k === 'L' ? 'transform:translateX(' + W0 + 'px) rotate(90deg)' : 'transform:translateY(' + H0 + 'px) rotate(-90deg)') : '');
  const mkAv = (name, url, x) => {
    const a = document.createElement('div'); a.className = 'cnfxav'; a.style.left = (x - 45) + 'px'; a.style.top = (cy - 45) + 'px';
    if (url && okAv(url)) { const im = new Image(); im.alt = ''; im.decoding = 'async'; im.src = avSm(url, 180); a.appendChild(im); } else a.textContent = (Array.from(name || '?')[0] || '?').toUpperCase();
    return a;
  };
  const solo = !!f.solo, avA = mkAv(o.fn, o.fa, solo ? cx : cx - d), avB = solo ? null : mkAv(o.tn, o.ta, cx + d);
  let face = null;                                       // /choro: o emoji vive dentro do círculo (o canvas fica atrás do avatar, que é opaco)
  if (solo) { face = document.createElement('div'); face.className = 'cnfxface'; face.textContent = f.e; avA.appendChild(face); }
  const tx = document.createElement('div'); tx.className = 'cnfxt'; tx.style.bottom = (H - (cy - 59)) + 'px';
  const b1 = document.createElement('b'), b2 = document.createElement('b'), em = document.createElement('em');
  b1.textContent = o.fn; b2.textContent = o.tn; em.className = 'k-' + o.k; em.textContent = f.w;
  if (solo) tx.append(b1, ' ' + f.v); else tx.append(b1, ' ' + f.v + ' ', em, ' ' + f.p + ' ', b2);
  const mkCv = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const ext = {}; if (o.k === 'paulada') ext.avB = await avCanvas(o.ta, o.tn);          // o avatar do alvo vira textura para estilhaçar
  let T = null; try { T = await import('three'); } catch (_) {}
  if (!active) return;
  let r = null, S = null;
  if (T) {
    try { r = new T.WebGLRenderer({ alpha: true, antialias: true }); S = fxBuild(T, o.k, d, mkCv, ext); }
    catch (e) { console.warn('fx webgl', e); if (r) { try { r.dispose(); } catch (_) {} } r = null; S = null; }
  }
  const cam = r ? new T.OrthographicCamera(-W / 2, W / 2, H / 2, -H / 2, -2000, 2000) : null;
  if (r) { cam.position.z = 800; r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.setSize(W, H, false); r.setClearColor(0, 0); el.appendChild(r.domElement); if (solo) { r.domElement.style.zIndex = 2; avA.style.zIndex = 1; } }   // /choro: lágrimas por cima do avatar
  let fbE = null;
  if (!r && !solo) { fbE = document.createElement('div'); fbE.className = 'cnfxe'; fbE.textContent = f.e; fbE.style.left = cx + 'px'; fbE.style.top = cy + 'px'; if (!solo) el.appendChild(fbE); }   // sem WebGL: emoji animado
  el.append(avA); if (avB) el.append(avB); if (fbE && solo) el.append(fbE); el.append(tx); document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('in'));
  const M = fxM, dom = (t) => {
    const ea = M.outBack(M.cl(t / .55)), eb = M.outBack(M.cl((t - .2) / .55)), pul = 1 + .2 * Math.sin(Math.PI * M.cl((t - 3.55) / .45)), et = M.cl((t - .25) / .45);
    const sk = (S && S.shk && S.shk(t)) || [0, 0];
    avA.style.transform = 'translate(' + (solo ? sk[0] : (1 - ea) * -140 + sk[0]) + 'px,' + sk[1] + 'px) scale(' + (.3 + .7 * ea) + ')'; avA.style.opacity = M.cl(t / .3);
    if (avB) { avB.style.transform = 'translateX(' + ((1 - eb) * 140) + 'px) scale(' + ((.3 + .7 * eb) * pul) + ')'; avB.style.opacity = (S && S.hideB && S.hideB(t)) ? 0 : M.cl((t - .2) / .3); }
    if (solo) {                                                      // /choro: a foto some e entra o emoji chorando
      const w = M.cl((t - .9) / .4), im = avA.firstChild;
      if (im && im.style) im.style.opacity = 1 - w; avA.style.color = 'rgba(240,213,138,' + (1 - w) + ')';
      avA.style.background = 'rgb(' + Math.round(27 + 9 * w) + ',' + Math.round(27 + 23 * w) + ',' + Math.round(38 + 41 * w) + ')';
      const e = M.outElastic(M.cl((t - 1) / .7));                    // emoji: entra com mola e fica soluçando
      face.style.opacity = M.cl((t - .95) / .15);
      face.style.transform = 'translateY(' + (Math.sin(t * 14) * 1.5) + 'px) rotate(' + (Math.sin(t * 9) * 7) + 'deg) scale(' + (Math.max(.0001, e) * (1 + .05 * Math.sin(t * 14))) + ')';
    }
    tx.style.zIndex = 3; tx.style.opacity = et; tx.style.transform = 'translate(' + sk[0] + 'px,' + ((1 - M.outCubic(et)) * -14 + sk[1]) + 'px)';
    if (t > 3.85) el.classList.remove('in');
  };
  return new Promise((done) => {
    const t0 = performance.now(); let raf = 0, over = false, safe = 0;
    const end = () => {
      if (over) return; over = true; cancelAnimationFrame(raf); clearTimeout(safe); fxCur = null;
      try {
        if (S) S.sc.traverse((n) => { if (n.geometry) n.geometry.dispose(); [].concat(n.material || []).forEach((m) => { if (m.map) m.map.dispose(); m.dispose(); }); });
        if (r) { r.dispose(); if (r.forceContextLoss) r.forceContextLoss(); }
      } catch (_) {}
      el.remove(); done();
    };
    safe = setTimeout(end, (FXT + 2.5) * 1000); fxCur = { end };
    const loop = (now) => {
      if (over) return;
      const t = (now - t0) / 1000;
      try { dom(t); if (S) { S.upd(t); r.render(S.sc, cam); } } catch (e) { console.warn('fx frame', e); return end(); }
      if (t >= FXT) return end();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
  });
}

function sendChat() {
  const inp = q('#cnIn'); if (!inp) return;
  const x = inp.value.trim().slice(0, 300), now = Date.now();
  if (!x || now - lastSend < 500) return;
  menClose();
  const cm = /^\/([a-z]+)(?:\s+([\s\S]*))?$/i.exec(x);
  if (cm) { runCmd(cm[1].toLowerCase(), (cm[2] || '').trim(), inp, now); return; }       // comando: não vira balão de chat
  lastSend = now; inp.value = ''; paintSendBtn();
  const id = me.id.slice(0, 8) + now.toString(36) + (seq++);
  seen.add(id);
  const mn = findMentions(x), msg = { t: 'chat', id, x };
  if (mn.length) msg.mn = mn;
  const node = addMsg(me.id, me.name, x, true, mn);
  deliver(node, msg);
}
function deliver(node, m) {        // sem internet (ou ninguém alcançado havendo gente na sala): marca como não enviada e deixa reenviar
  const others = Object.keys(roster).length > 0;
  const ok = navigator.onLine && (bcast(m) > 0 || !others);
  const b = node.querySelector('.cb'); let f = node.querySelector('.cnfl');
  if (ok) { node.classList.remove('fail'); if (f) f.remove(); return; }
  node.classList.add('fail');
  if (!f) { f = document.createElement('button'); f.type = 'button'; f.className = 'cnfl'; f.textContent = 'Não enviada · toque para reenviar'; b.appendChild(f); }
  f.onclick = () => deliver(node, m);
}
function repaintAv(id) {          // a foto chegou depois da mensagem: troca a inicial pela foto nas mensagens já na tela
  const url = avUrl(id); if (!url || !H().avHTML) return;
  document.querySelectorAll('.cnm').forEach((n) => { if (n.dataset.u === id) { const c = n.querySelector('.cav'); if (c && !c.querySelector('img')) c.innerHTML = H().avHTML(n.dataset.n || '?', url, 60); } });
}
function setAv(id, u) {
  if (!id || !okAv(u)) return;
  if (id === me.id) me.a = u; else if (roster[id]) roster[id].a = u; else return;
  repaintAv(id);
}
function paintFo() {
  const b = q('#cnFo'); if (!b) return;
  const bd = b.querySelector('.cnbadge');
  b.classList.toggle('has', unread > 0);
  if (bd) bd.textContent = unread > 99 ? '99+' : String(unread);
}
function paintSub() {
  const n = 1 + Object.keys(roster).length, on = navigator.onLine && ably && ably.connection.state === 'connected';
  const el = q('#cnSub'); if (el) el.textContent = on ? (n === 1 ? 'Só você por aqui' : n + ' assistindo juntos') : 'Conectando…';
  const c = q('#cnWhoN'); if (c) c.textContent = String(n);
  if (q('#cnWho') && q('#cnWho').classList.contains('open')) paintWho();
}
function paintWho() {       // a lista vem da própria sala (hello do Ably + handshake do WebRTC), sem consultar o banco
  const list = q('#cnWhoL'); if (!list) return;
  const rows = [{ id: me.id, n: me.name, me: true }].concat(Object.keys(roster).map((id) => ({ id, n: roster[id].n })));
  rows.sort((x, y) => (isHost(y.id) - isHost(x.id)) || (y.me ? 1 : 0) - (x.me ? 1 : 0) || x.n.localeCompare(y.n));
  list.innerHTML = rows.map((r) => '<div class="cnwr"><span class="cav">' + (H().avHTML ? H().avHTML(r.n, avUrl(r.id), 60) : '') + '</span><span class="cwn">' + esc(r.n) + (r.me ? ' <em>(você)</em>' : '') + '</span>' + (isHost(r.id) ? '<span class="cwh">Host</span>' : '') + '</div>').join('');
}

/* =====================================================================
   EDITOR: definir o vídeo
   ===================================================================== */
function paintEditor() {
  const w = q('#cnEdW'); if (!w) return;
  w.hidden = !roleGet();
  const b = q('#cnEdBtn'); if (b) b.lastChild.textContent = C.video ? 'Nova sessão com outro vídeo' : 'Iniciar sessão';
  const v = vpEl(); if (v) v.classList.toggle('guest', !roleGet());
}
const CLD = 'dbrghqhqy', CLD_PRESET = 'avatars_preset';      // os mesmos do upload de fotos do emaus.html
let imgBlob = null, imgUrl = '', imgPrev = '';
const pad2 = (n) => String(n).padStart(2, '0');
function setProgUI() {
  const on = q('#cnlProg').checked;
  q('#cnlProgBox').hidden = !on;
  q('#cnlHint').textContent = on
    ? 'Cole o link do YouTube, do Google Drive ou do Dropbox (várias cópias do mesmo filme, separadas por espaço, dividem a cota) e preencha os dados do filme. Ele fica em cartaz e, 5 minutos antes do horário, começa a contagem regressiva para todos.'
    : 'Cole o link do YouTube, do Google Drive ou do Dropbox. Para Drive/Dropbox, pode colar várias cópias do mesmo filme (separadas por espaço): cada cópia tem a própria cota. Todos recebem um aviso e uma contagem de 5 minutos antes do vídeo começar. Deixe em branco para encerrar a sessão.';
}
function paintImg() {
  const box = q('#cnlImgP'), src = imgBlob ? imgPrev : imgUrl ? agImg(imgUrl, 480) : '';
  box.style.backgroundImage = src ? 'url("' + src + '")' : ''; box.classList.toggle('has', !!src);
  q('#cnlImgX').hidden = !src; q('#cnlImgB').textContent = src ? 'Trocar imagem' : 'Escolher imagem';
}
async function toBlob16x9(file) {            // recorta em 16:9 (cover) e reduz para 1280×720: upload leve, qualquer tamanho de imagem serve
  const u = URL.createObjectURL(file);
  try {
    const im = await new Promise((ok, ko) => { const i = new Image(); i.onload = () => ok(i); i.onerror = ko; i.src = u; });
    const W = 1280, Hh = 720, c = document.createElement('canvas'); c.width = W; c.height = Hh;
    const x = c.getContext('2d'), k = Math.max(W / im.naturalWidth, Hh / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
    x.fillStyle = '#000'; x.fillRect(0, 0, W, Hh); x.drawImage(im, (W - w) / 2, (Hh - h) / 2, w, h);
    return await new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('blob'))), 'image/jpeg', .86));
  } finally { URL.revokeObjectURL(u); }
}
async function uploadImg(blob) {
  const fd = new FormData(); fd.append('file', new File([blob], 'filme.jpg', { type: 'image/jpeg' })); fd.append('upload_preset', CLD_PRESET);
  const r = await fetch('https://api.cloudinary.com/v1_1/' + CLD + '/upload', { method: 'POST', body: fd });
  if (!r.ok) throw new Error('upload');
  const d = await r.json(); if (!d || !d.secure_url) throw new Error('upload');
  return d.secure_url;
}
function openLink() {
  const sch = !!(C.video && C.sch), d = sch && C.start ? new Date(C.start) : null;
  q('#cnlIn').value = C.video ? (isGd(C.video) ? fileItems(C.video).map(itemLink).join(' ') : 'https://youtu.be/' + C.video) : '';
  q('#cnlProg').checked = sch;
  q('#cnlTitle').value = sch ? C.title : ''; q('#cnlSyn').value = sch ? C.syn : '';
  q('#cnlDay').value = d ? d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) : '';
  q('#cnlTime').value = d ? pad2(d.getHours()) + ':' + pad2(d.getMinutes()) : '';
  if (imgPrev) { try { URL.revokeObjectURL(imgPrev); } catch (_) {} imgPrev = ''; }
  imgBlob = null; imgUrl = sch ? C.img : ''; q('#cnlImgF').value = ''; paintImg();
  setProgUI(); q('#cnlErr').textContent = ''; q('#cnLink').classList.add('open');
}
async function saveLink() {
  const raw = q('#cnlIn').value.trim(), err = q('#cnlErr'), btn = q('#cnlYes');
  const id = raw ? parseSrc(raw) : '';
  if (raw && !id) { err.textContent = /\/folders\/|\/scl\/fo\//.test(raw) ? 'Esse é o link de uma pasta. Cole o link do arquivo de vídeo (botão direito → Compartilhar → Copiar link).' : 'Cole um link válido do YouTube, do Google Drive ou do Dropbox (até 6 cópias do mesmo filme, separadas por espaço).'; return; }
  if (!navigator.onLine) { err.textContent = 'Sem internet. Conecte-se para salvar o vídeo.'; return; }
  const prog = !!id && q('#cnlProg').checked;
  let extra = { p_video: id };
  if (prog) {
    const title = q('#cnlTitle').value.trim(), syn = q('#cnlSyn').value.trim(), day = q('#cnlDay').value, tm = q('#cnlTime').value;
    if (!title) { err.textContent = 'Informe o título do filme.'; return; }
    if (!day || !tm) { err.textContent = 'Informe a data e a hora da sessão.'; return; }
    const at = new Date(day + 'T' + tm);
    if (isNaN(at.getTime())) { err.textContent = 'Data ou hora inválida.'; return; }
    if (at.getTime() - sNow() < 6 * 60000) { err.textContent = 'Programe para daqui a mais de 5 minutos. Para começar agora, desmarque “Programar”.'; return; }
    extra = { p_video: id, p_title: title, p_syn: syn, p_img: imgUrl || '', p_at: at.toISOString() };
  }
  btn.classList.add('busy'); err.textContent = '';
  try {
    if (prog && imgBlob) {
      try { extra.p_img = await uploadImg(imgBlob); }
      catch (_) { btn.classList.remove('busy'); err.textContent = 'Não foi possível enviar a imagem. Tente outra ou salve sem imagem.'; return; }
    }
    const oldImg = C.img, t0 = Date.now(), r = await rpc('emaus_cine_set', args(extra));
    btn.classList.remove('busy');
    if (r && r.ok) {
      C = parseC(r, t0); if (oldImg && oldImg !== C.img) delImg(); saveC(); paintBadge();
      gotSt = false; pend = null;
      q('#cnlX').click();
      showVideo(true);
      sys(C.video ? (C.sch ? 'Filme programado: ' + C.title + '.' : 'Sessão iniciada! O vídeo começa em 5 minutos.') : 'Você encerrou a sessão');
      bcast({ t: 'vid', ver: C.ver });                                      // quem tem P2P recebe direto…
      if (chMain) chMain.publish('video', { ver: C.ver }).catch(() => {});   // …e uma única mensagem avisa os demais
    }
  } catch (e) {
    btn.classList.remove('busy');
    if (!onForbidden(e)) {
      const m = String(e && e.message); console.error('cine_set', e);
      err.textContent = /forbidden|42501/i.test(m) ? 'Só editores podem escolher o vídeo.' : /invalid time/i.test(m) ? 'Escolha uma data e hora futuras.' : /invalid title/i.test(m) ? 'Informe o título do filme.' : 'Não foi possível salvar agora. [' + m.slice(0, 160) + ']';
    }
  }
}

async function delImg() {          // a imagem antiga já foi para a emaus_trash (no emaus_cine_set); a Edge Function existente apaga do Cloudinary
  if (typeof SB === 'undefined' || typeof SBH === 'undefined') return;
  const s = sess(); if (!s) return;
  try { await fetch(SB + '/functions/v1/delete-cloudinary-image', { method: 'POST', headers: SBH, body: JSON.stringify({ emaus: { id: s.id, token: s.token } }) }); } catch (_) {}
}
async function endSession() {          // fim do filme: encerra a sessão para todos e apaga a imagem
  const b = P('.cnEnd'); if (!b || !roleGet() || !navigator.onLine) return;
  b.classList.add('busy'); const old = C.img;
  try {
    const t0 = Date.now(), r = await rpc('emaus_cine_set', args({ p_video: '' }));
    if (r && r.ok) {
      C = parseC(r, t0); saveC(); paintBadge();
      gotSt = false; pend = null;
      showVideo(true);
      sys('Sessão finalizada');
      bcast({ t: 'vid', ver: C.ver });
      if (chMain) chMain.publish('video', { ver: C.ver }).catch(() => {});
      if (old) delImg();
    }
  } catch (e) { onForbidden(e); }
  finally { b.classList.remove('busy'); }
}

/* =====================================================================
   SOM: o navegador pode bloquear o áudio do vídeo. Ao começar a contagem avisamos e, no \"Entendi\" (um toque do usuário),
   destravamos o áudio (AudioContext + áudio mudo) e deixamos o player com o som liberado.
   ===================================================================== */
let pingVer = -1; try { pingVer = +localStorage.getItem('emaus.cine.ping'); } catch (_) {}
async function cinePing() {      // filme PROGRAMADO: o 1º usuário que entra a partir de 5 min antes do início avisa todo mundo (o banco libera só 1 vez por filme)
  if (!C.sch || !C.video || C.ver === pingVer || !C.start || sNow() < C.start - 300000 || !sess()) return;
  pingVer = C.ver; try { localStorage.setItem('emaus.cine.ping', String(C.ver)); } catch (_) {}     // no máx. 1 chamada por aparelho e por filme
  try { await rpc('emaus_cine_ping', args({})); } catch (_) {}
}
let sndVer = -1; try { sndVer = +sessionStorage.getItem('emaus.cine.snd'); } catch (_) {}
let actx = null;
function unlockAudio() {
  try { const AC = window.AudioContext || window.webkitAudioContext; if (AC) { actx = actx || new AC(); if (actx.state === 'suspended') actx.resume(); const s = actx.createBufferSource(); s.buffer = actx.createBuffer(1, 1, 22050); s.connect(actx.destination); s.start(0); } } catch (_) {}
  try { const a = new Audio('data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA'); a.volume = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
}
function askSound() {
  const m = q('#cnSnd'); if (!m || !active || sndVer === C.ver) return;
  sndVer = C.ver; try { sessionStorage.setItem('emaus.cine.snd', String(C.ver)); } catch (_) {}
  m.classList.add('open');
}
function soundOk() {
  const m = q('#cnSnd'); if (m) m.classList.remove('open');
  unlockAudio(); cinePing();
  if (!yt || !ytReady) return;
  try {
    yt.unMute(); yt.setVolume(100);
    if (cdOn) {                              // ainda na contagem: toca mudo por instantes e volta ao 0:00 (o toque já liberou o player)
      yt.mute(); yt.playVideo();
      setTimeout(() => { try { if (yt && cdOn) { yt.pauseVideo(); yt.seekTo(0, true); } if (yt) { yt.unMute(); yt.setVolume(100); } } catch (_) {} }, 700);
    } else { const j = P('.cnjoin'); if (j && j.classList.contains('on')) joinNow(); }
    tick();
  } catch (_) {}
}

/* =====================================================================
   ABRIR / SAIR
   ===================================================================== */
function open() {
  if (active) return;
  const s = sess(); if (!s) return;
  active = true; me = { id: s.id, name: String(s.name || (H().me() || {}).name || 'Membro').slice(0, 30), a: null };
  const getSelf = (n) => {                              // minha foto: do aparelho; se não tiver, 1 leitura do perfil (fica guardada); tenta mais 2 vezes se falhar
    if (!H().selfAv) return;
    const again = () => { if (n < 2) setTimeout(() => { if (active) getSelf(n + 1); }, 4000); };
    H().selfAv().then((u) => {
      if (!active) return;
      if (!okAv(u)) return again();
      setAv(me.id, u); bcast({ t: 'av', a: u });        // avisa todos (P2P; quem não tem canal recebe pela caixa de entrada)
    }).catch(again);
  };
  getSelf(0);
  gotSt = false; pend = null; unread = 0; chatOpen = true; full = false; autoFull = false; lastLand = isLand();
  const m = msgsEl(); if (m && !m.children.length) sys('Bem-vindo ao Cineminha! Quem estiver aqui assiste junto e conversa em tempo real.');
  paintSub(); paintEditor(); showVideo();
  paintSendBtn(); connect(); refresh(C.video ? 20000 : 2000);
  clearInterval(pollT); pollT = setInterval(() => { if (active && document.visibilityState === 'visible') refresh(60000); }, 90000);     // rede de segurança caso um aviso se perca (1 leitura minúscula)
  if (lastLand && C.video) setTimeout(() => { if (active && vpEl() && !full) enterFull(true); }, 400);
}
function leave() {
  if (!active) return;
  try { bcast({ t: 'bye' }, false); if (chMain && ably && ably.connection.state === 'connected') chMain.publish('bye', {}).catch(() => {}); } catch (_) {}
  active = false; clearInterval(hbT); clearTimeout(gyT); clearInterval(pollT); clearInterval(wdT); needVer = 0; hideToast(); stopRec(true); stopAu(); menClose(); fxAbort(); document.querySelectorAll('.cntvd').forEach((e) => e.remove());
  Object.keys(peers).forEach((id) => dropPeer(id));
  Object.keys(roster).forEach((id) => delete roster[id]);
  const a = ably; ably = null; chMain = null; chIn = null;
  if (a) setTimeout(() => { try { a.close(); } catch (_) {} }, 400);      // dá tempo do "bye" sair
  unmount(); full = false; autoFull = false; cur = '';
  const m = msgsEl(); if (m) m.innerHTML = '';
  const cl = q('#cnLink'); if (cl) cl.classList.remove('open');
  const cw = q('#cnWho'); if (cw) cw.classList.remove('open');
  const sn = q('#cnSnd'); if (sn) sn.classList.remove('open');
}

/* ---------- eventos fixos da página ---------- */
/* botão do chat: com texto, envia (clique); vazio, é o microfone:
   • TOQUE rápido  → começa a gravar; use a lixeira (cancela) ou o botão de enviar
   • SEGURAR       → grava enquanto segura; soltar envia; arrastar para a esquerda e soltar cancela */
const sendBtn = q('#cnSend');
sendBtn.addEventListener('click', () => { if (q('#cnIn').value.trim()) sendChat(); });
sendBtn.addEventListener('contextmenu', (e) => e.preventDefault());
sendBtn.addEventListener('pointerdown', (e) => {
  if (e.button > 0 || q('#cnIn').value.trim()) return;
  e.preventDefault();
  if (rec && !rec.starting) { press = { send: true }; return; }          // já gravando em modo toque: este toque envia
  if (rec) return;
  press = { x: e.clientX, slid: false }; pressing = true;
  try { sendBtn.setPointerCapture(e.pointerId); } catch (_) {}
  startRec();
});
sendBtn.addEventListener('pointermove', (e) => {
  if (!press || press.send || !rec || rec.starting || !rec.hold) return;
  const slid = e.clientX - press.x < -70;
  if (slid !== press.slid) { press.slid = slid; paintRec(rec); }
});
sendBtn.addEventListener('pointerup', () => {
  pressing = false;
  const p = press; press = null; if (!p) return;
  if (p.send) { stopRec(false); return; }
  if (!rec || rec.starting) return;                                      // ainda pedindo permissão: vira modo toque
  if (rec.hold && Date.now() - rec.t0 > 450) stopRec(p.slid);            // segurou: soltar envia (ou cancela se arrastou)
  else { rec.hold = false; paintRec(rec); }                              // toque curto: segue gravando
});
sendBtn.addEventListener('pointercancel', () => {                        // o sistema tomou o toque: não perde o áudio, vira modo toque
  pressing = false; press = null;
  if (rec && !rec.starting) { rec.hold = false; paintRec(rec); }
});
q('#cnIn').addEventListener('input', paintSendBtn);
q('#cnRecX').addEventListener('click', () => stopRec(true));
q('#cnIn').addEventListener('input', menUpdate);
q('#cnIn').addEventListener('click', menUpdate);
q('#cnIn').addEventListener('blur', () => setTimeout(menClose, 150));
q('#cnIn').addEventListener('keydown', (e) => {
  if (men.open && men.items.length && !e.isComposing) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); men.idx = (men.idx + (e.key === 'ArrowDown' ? 1 : -1) + men.items.length) % men.items.length; menPaint(); return; }
    if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); menPick(men.idx); return; }
    if (e.key === 'Escape') { e.preventDefault(); menClose(); return; }
  }
  if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendChat(); }
});
q('#cnEdBtn').addEventListener('click', openLink);
q('#cnWhoB').addEventListener('click', () => { paintWho(); q('#cnWho').classList.add('open'); });
q('#cnWhoX').addEventListener('click', () => q('#cnWho').classList.remove('open'));
q('#cnWhoC').addEventListener('click', () => q('#cnWhoX').click());
q('#cnlNo').addEventListener('click', () => q('#cnlX').click());
q('#cnlX').addEventListener('click', () => q('#cnLink').classList.remove('open'));
q('#cnlYes').addEventListener('click', saveLink);
q('#cnlProg').addEventListener('change', setProgUI);
q('#cnlImgB').addEventListener('click', () => q('#cnlImgF').click());
q('#cnlImgF').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0]; if (!f) return;
  try { const b = await toBlob16x9(f); if (imgPrev) { try { URL.revokeObjectURL(imgPrev); } catch (_) {} } imgBlob = b; imgPrev = URL.createObjectURL(b); imgUrl = ''; q('#cnlErr').textContent = ''; paintImg(); }
  catch (_) { q('#cnlErr').textContent = 'Não foi possível ler essa imagem. Tente outra (JPG ou PNG).'; }
});
q('#cnlImgX').addEventListener('click', () => { imgBlob = null; imgUrl = ''; q('#cnlImgF').value = ''; paintImg(); });
q('#cnSndOk').addEventListener('click', soundOk);
q('#cnlIn').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); saveLink(); } });
addEventListener('online', () => {         // internet voltou: reconecta e relê a sessão na hora (pode ter mudado enquanto estava fora)
  if (!sess()) return;
  if (active && ably && ['disconnected', 'suspended', 'failed', 'closed'].includes(ably.connection.state)) { try { ably.connect(); } catch (_) {} }
  refresh(0);
  paintSub();
});
addEventListener('offline', paintSub);
addEventListener('resize', onRes);
addEventListener('orientationchange', onOri);
try { screen.orientation && screen.orientation.addEventListener('change', onOri); } catch (_) {}
addEventListener('deviceorientation', onGyro, { passive: true });
addEventListener('pagehide', () => { if (active) { try { bcast({ t: 'bye' }, false); chMain && chMain.publish('bye', {}); } catch (_) {} } });
document.addEventListener('visibilitychange', () => {       // voltou do segundo plano: reconecta e se anuncia de novo
  if (document.visibilityState !== 'visible') return;
  if (!active) { if (sess()) refresh(300000); return; }
  if (!ably) return;
  if (['disconnected', 'suspended', 'failed', 'closed'].includes(ably.connection.state)) { try { ably.connect(); } catch (_) {} }
  else if (chMain) chMain.publish('hello', { n: me.name, a: me.a, c: CAP }).catch(() => {});
  refresh(300000);
});

/* ---------- API para o emaus.html (rotas) ---------- */
const pendQ = (window.EmausCine && window.EmausCine.q) || [];
window.EmausCine = { open, leave, exitFull, setRole: roleSet, warm: () => { paintBadge(); if (sess()) refresh(300000); }, poke: () => { if (sess()) refresh(2000); } };
paintBadge(); fxCss();
pendQ.forEach(([fn, a]) => { try { window.EmausCine[fn](...a); } catch (e) { console.warn('EmausCine', fn, e); } });
