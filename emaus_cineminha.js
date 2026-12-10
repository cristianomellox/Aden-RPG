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

/* ---------- ícones ---------- */
const I = {
  play: '<svg class="i-play" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
};

/* ---------- estado ---------- */
let active = false, me = { id: null, name: '', a: null };
const okAv = (u) => { try { return typeof u === 'string' && u.length < 400 && !!(H().avOk && H().avOk(u)); } catch (_) { return false; } };   // só imagens do nosso Cloudinary (nada de URL externa vinda de outro aparelho)
const avUrl = (id) => (id === me.id ? me.a : (roster[id] && roster[id].a)) || (H().avOf ? H().avOf(id) : null);
let C = { video: null, ver: 0, start: 0, off: 0, hosts: [], at: 0 };       // sessão atual (cache no aparelho)
try { const o = JSON.parse(localStorage.getItem(CKEY) || 'null'); if (o && typeof o === 'object') C = { video: o.video || null, ver: +o.ver || 0, start: +o.start || 0, off: +o.off || 0, hosts: Array.isArray(o.hosts) ? o.hosts : [], at: +o.at || 0 }; } catch (_) {}
const sNow = () => Date.now() + C.off;                     // relógio do servidor
const isHost = (id) => C.hosts.indexOf(id) >= 0;
const parseC = (r, t0) => ({ video: r.video || null, ver: +r.ver || 0, start: +r.start || 0, off: (+r.now || Date.now()) - Math.round((t0 + Date.now()) / 2), hosts: Array.isArray(r.hosts) ? r.hosts : [], at: Date.now() });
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
    chMain.subscribe('hello', (m) => onHello(m.clientId, m.data && m.data.n, m.data && m.data.a));
    chMain.subscribe('bye', (m) => onBye(m.clientId));
    chMain.subscribe('video', () => refresh(2000));       // só manda reler o servidor: quem vale é o banco
  }
  try { await Promise.all([chMain.attach(), chIn.attach()]); } catch (_) { return; }
  if (!active) return;
  chMain.publish('hello', { n: me.name, a: me.a }).catch(() => {});
  firstConn = false;
  paintSub();
}
function onHello(id, name, av) {
  if (!id || id === me.id || !active) return;
  const isNew = !roster[id];
  roster[id] = { n: String(name || '?').slice(0, 30), ts: Date.now(), a: okAv(av) ? av : (roster[id] && roster[id].a) || null };
  if (isNew) sys(roster[id].n + ' entrou no Cineminha');
  paintSub();
  const p = peers[id];
  if (p && p.open) return;                                  // já conectados
  if (Object.keys(peers).length >= MAX_PEERS) return;       // sala cheia para P2P: essa pessoa usa o plano B (Ably)
  offerTo(id);                                              // quem já estava na sala é quem liga
}
function onBye(id) {
  if (!id || id === me.id) return;
  const n = roster[id] && roster[id].n;
  delete roster[id]; dropPeer(id);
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
    try { dc.send(JSON.stringify({ t: 'hi', n: me.name, a: me.a })); dc.send(JSON.stringify({ t: 'ping', s: Date.now() })); } catch (_) {}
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
  if (!roster[from]) roster[from] = { n: '?', ts: Date.now() };
  roster[from].ts = Date.now();
  switch (d.t) {
    case 'hi': roster[from].n = String(d.n || '?').slice(0, 30); roster[from].p2p = true; if (okAv(d.a)) roster[from].a = d.a; paintSub(); break;
    case 'av': if (okAv(d.a)) { roster[from].a = d.a; paintSub(); } break;
    case 'bye': onBye(from); break;
    case 'ping': sendTo(from, { t: 'pong', s: d.s }); break;
    case 'pong': if (p && d.s) p.rtt = Math.min(2000, Date.now() - d.s); break;
    case 'chat': {
      const id = String(d.id || ''); if (!id || seen.has(id)) return;
      seen.add(id); if (seen.size > 300) seen.delete(seen.values().next().value);
      addMsg(from, roster[from].n, String(d.x || '').slice(0, 300), false);
      break;
    }
    case 'ctl': if (isHost(from)) applyCtl(d, latOf(from)); break;
    case 'st?': if (yt && ytReady && !cdOn) sendTo(from, Object.assign({ t: 'st', v: C.video }, snap())); break;
    case 'st':
      if (gotSt || cdOn) break; gotSt = true;
      if (d.v && d.v !== C.video) { pend = d; refresh(true); } else applyCtl(d, latOf(from));
      break;
    case 'vid': refresh(2000); break;
  }
}

/* =====================================================================
   VÍDEO (servidor) — 1 linha, relida só quando necessário
   ===================================================================== */
async function refresh(maxAge) {            // relê o servidor se o que temos for mais velho que maxAge (ms)
  if (!navigator.onLine || !sess() || refBusy) return;
  if (C.at && Date.now() - C.at < maxAge) return;
  refBusy = true;
  try {
    const t0 = Date.now(), r = await rpc('emaus_cine_get', args({}));
    if (r && r.ok) {
      roleSet(r.editor);
      const pv = C.video, pver = C.ver;
      C = parseC(r, t0); saveC(); paintBadge();
      if (active) {
        paintEditor();
        const changed = C.video !== pv || C.ver !== pver;
        if (changed) { sys(C.video ? 'Uma nova sessão foi iniciada!' : 'A sessão terminou'); gotSt = false; pend = null; }
        if (changed || !yt) showVideo(changed);
        paintSub();
      }
    }
  } catch (e) { onForbidden(e); }
  finally { refBusy = false; }
}
function paintBadge() { const e = q('#avCine'); if (e) e.hidden = !(C.video && sess()); }

/* =====================================================================
   PLAYER (YouTube IFrame, controles do Emaús; mesma lógica de esconder os controles do YouTube dos outros players)
   ===================================================================== */
let ytLoading = null, yt = null, ytReady = false, tmr = 0, hideT = 0, drag = false, seekT = 0, cur = '';
let full = false, autoFull = false, chatOpen = true, unread = 0, k = 'N', lastLand = null;
let rotDir = 'L'; try { rotDir = localStorage.getItem('emaus.vp.rot') === 'R' ? 'R' : 'L'; } catch (_) {}

const TPL = `
<div class="vp cn chat" id="cnVp">
  <div class="cnpl" id="cnPl">
    <div id="cnYT"></div>
    <div class="vpclick"></div>
    <div class="vptop"><button class="cnX" aria-label="Sair da tela cheia"><svg viewBox="0 0 24 24"><path d="M19 12H5"/><polyline points="12 5 5 12 12 19"/></svg></button><span>Cineminha Emaús</span></div>
    <button class="vpbig cnCenter" aria-label="Reproduzir ou pausar">${I.play}${I.pause}</button>
    <div class="vpspin"></div>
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
    if (Math.abs(c - t) > 1.5) yt.seekTo(t, true);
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

function startHeartbeat() {   // só o HOST manda a posição (P2P, sem custo): todos assistem do mesmo ponto
  clearInterval(hbT);
  hbT = setInterval(() => {
    if (!active || !yt || !ytReady || cdOn || !gotSt || !roleGet()) return;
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
function endCountdown() { stopCountdown(); if (ytReady) startPlay(); else gotSt = true; }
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
  moveChat(false); killPlayer();
  const h = q('#cnHost'); if (h) h.innerHTML = '';
  const root = q('#cineminha'); if (root) root.classList.remove('cfull');
}
function playerErr(msg, id) {
  const e = P('.cnerr'); if (!e) return;
  e.innerHTML = '<span>' + esc(msg) + '</span>' + (id ? '<a target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + esc(id) + '">Abrir no YouTube</a>' : '');
  e.classList.add('on'); vpEl().classList.remove('playing', 'buf');
}
async function mount(id) {
  unmount(); cur = id;
  const host = q('#cnHost'); if (!host) return;
  host.innerHTML = TPL;
  const v = vpEl(); v.classList.toggle('chat', chatOpen); v.classList.toggle('guest', !roleGet());
  wire(v); frame(); showBar();
  if (C.start - sNow() > 1000) startCountdown();
  try { await loadYT(); } catch (_) { return playerErr('Não foi possível carregar o player do YouTube. Verifique sua conexão.'); }
  if (!active || cur !== id || !vpEl()) return;
  yt = new window.YT.Player('cnYT', {
    host: 'https://www.youtube-nocookie.com', videoId: id, width: '100%', height: '100%',
    playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, playsinline: 1, cc_load_policy: 0, origin: location.origin },
    events: {
      onReady: () => {
        if (!active || cur !== id) return;
        ytReady = true; fit(); clearInterval(tmr); tmr = setInterval(tick, 250); tick(); startHeartbeat();
        if (!cdOn) beginSession();
      },
      onStateChange: (e) => {
        const s = e.data, x = vpEl(); if (!x) return;
        fit(); x.classList.toggle('playing', s === 1); x.classList.toggle('buf', s === 3);
        if (s === 1) { showBar(); const sw = P('.cnsw'); sw && sw.classList.remove('on'); const j = P('.cnjoin'); j && j.classList.remove('on'); }
        if (s === 2 || s === 0) { x.classList.remove('hide'); clearTimeout(hideT); }
        tick();
      },
      onError: (e) => playerErr(e && (e.data === 101 || e.data === 150) ? 'O dono do vídeo não permite exibi-lo fora do YouTube.' : 'Não foi possível reproduzir este vídeo agora.', id),
    },
  });
}
function wire(v) {
  const $ = (s) => v.querySelector(s);
  $('.cnCenter').onclick = toggle; $('.cnPlay').onclick = toggle;
  let lastPT = 'touch';
  $('.vpclick').addEventListener('pointerdown', (e) => { lastPT = e.pointerType; });
  $('.vpclick').addEventListener('click', () => {
    if (lastPT !== 'mouse' && !v.classList.contains('hide') && v.classList.contains('playing')) { v.classList.add('hide'); clearTimeout(hideT); } else showBar();
  });
  v.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showBar(); });
  $('.cnBack').onclick = () => seekBy(-10); $('.cnFwd').onclick = () => seekBy(10);
  $('.cnMute').onclick = () => { if (!yt || !ytReady) return; if (yt.isMuted()) { yt.unMute(); yt.setVolume(100); $('.cnsw').classList.remove('on'); } else yt.mute(); tick(); showBar(); };
  $('.cnjoin button').onclick = () => {      // o toque libera o autoplay: entra no ponto em que a sessão está
    if (!yt || !ytReady) return;
    const t = C.start ? Math.max(0, (sNow() - C.start) / 1000) : 0;
    yt.unMute(); yt.setVolume(100); yt.seekTo(t, true); yt.playVideo(); $('.cnjoin').classList.remove('on'); $('.cnsw').classList.remove('on'); showBar();
  };
  $('.cnsw button').onclick = () => { if (yt) { yt.unMute(); yt.setVolume(100); } $('.cnsw').classList.remove('on'); tick(); };
  $('.cnSpd').onclick = () => {
    if (!yt || !ytReady || !roleGet()) return;
    const av = (yt.getAvailablePlaybackRates && yt.getAvailablePlaybackRates()) || [1], seq = [1, 1.25, 1.5, 2, 0.75].filter((x) => av.includes(x));
    const nx = seq[(seq.indexOf(rate()) + 1) % seq.length] || 1;
    yt.setPlaybackRate(nx); setSpd(nx); say({ p: isPlaying() ? 1 : 0, pos: pos(), r: nx }); showBar();
  };
  $('.cnFs').onclick = () => { if (full) exitFull(); else enterFull(false); };
  $('.cnX').onclick = () => exitFull();                          // a setinha volta para o player em pé (não sai da tela)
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
  if (empty) empty.hidden = true; if (host) host.hidden = false;
  if (remount || cur !== C.video || !yt) mount(C.video);
  paintEditor();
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
  while (m.children.length > 150) m.removeChild(m.firstChild);
  if (near || node.classList.contains('me')) m.scrollTop = m.scrollHeight;
}
function addMsg(id, name, text, mine) {
  const n = document.createElement('div');
  n.className = 'cnm' + (mine ? ' me' : '');
  const url = avUrl(id);
  n.innerHTML = '<span class="cav">' + (H().avHTML ? H().avHTML(name, url, 60) : '') + '</span><div class="cb"><div class="cn">' + esc(name) + '</div><div class="ct2">' + esc(text) + '</div></div>';
  push(n);
  n._ret = true;
  if (!mine && full && !chatOpen) { unread++; paintFo(); showToast(name, text); }
  return n;
}
let toastT = 0;
function hideToast() { clearTimeout(toastT); const t = q('#cnToast'); if (t) { t.hidden = true; t.classList.remove('in', 'out'); } }
function showToast(name, text) {          // balão de 200px que desliza da direita; toque abre o chat
  const t = q('#cnToast'); if (!t || !full || chatOpen) return;
  t.innerHTML = '<b>' + esc(name) + '</b><span>' + esc(text) + '</span>';
  t.hidden = false; t.classList.remove('in', 'out'); void t.offsetWidth; t.classList.add('in');
  clearTimeout(toastT);
  toastT = setTimeout(() => { t.classList.remove('in'); t.classList.add('out'); toastT = setTimeout(() => { t.hidden = true; }, 320); }, 4500);
}
function sys(text) { const n = document.createElement('div'); n.className = 'cns'; n.textContent = text; push(n); }
function sendChat() {
  const inp = q('#cnIn'); if (!inp) return;
  const x = inp.value.trim().slice(0, 300), now = Date.now();
  if (!x || now - lastSend < 500) return;
  lastSend = now; inp.value = '';
  const id = me.id.slice(0, 8) + now.toString(36) + (seq++);
  seen.add(id);
  const node = addMsg(me.id, me.name, x, true);
  deliver(node, { t: 'chat', id, x });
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
function openLink() { const i = q('#cnlIn'); i.value = C.video ? 'https://youtu.be/' + C.video : ''; q('#cnlErr').textContent = ''; q('#cnLink').classList.add('open'); }
async function saveLink() {
  const raw = q('#cnlIn').value.trim(), err = q('#cnlErr'), btn = q('#cnlYes');
  const id = raw ? ytId(raw) : '';
  if (raw && !id) { err.textContent = 'Cole um link válido do YouTube (youtube.com/watch?v=… ou youtu.be/…).'; return; }
  if (!navigator.onLine) { err.textContent = 'Sem internet. Conecte-se para salvar o vídeo.'; return; }
  btn.classList.add('busy'); err.textContent = '';
  try {
    const t0 = Date.now(), r = await rpc('emaus_cine_set', args({ p_video: id }));
    btn.classList.remove('busy');
    if (r && r.ok) {
      C = parseC(r, t0); saveC(); paintBadge();
      gotSt = false; pend = null;
      q('#cnlX').click();
      showVideo(true);
      sys(C.video ? 'Sessão iniciada! O vídeo começa em 5 minutos.' : 'Você encerrou a sessão');
      bcast({ t: 'vid' });                                      // quem tem P2P recebe direto…
      if (chMain) chMain.publish('video', { ver: C.ver }).catch(() => {});   // …e uma única mensagem avisa os demais
    }
  } catch (e) {
    btn.classList.remove('busy');
    if (!onForbidden(e)) err.textContent = /forbidden|42501/i.test(String(e && e.message)) ? 'Só editores podem escolher o vídeo.' : 'Não foi possível salvar agora. Tente de novo.';
  }
}

/* =====================================================================
   ABRIR / SAIR
   ===================================================================== */
function open() {
  if (active) return;
  const s = sess(); if (!s) return;
  active = true; me = { id: s.id, name: String(s.name || (H().me() || {}).name || 'Membro').slice(0, 30), a: null };
  if (H().selfAv) H().selfAv().then((u) => {            // minha foto: do aparelho; se não tiver, 1 leitura do perfil (fica guardada)
    if (!active || !okAv(u)) return;
    me.a = u; if (Object.keys(roster).length) bcast({ t: 'av', a: u });
  }).catch(() => {});
  gotSt = false; pend = null; unread = 0; chatOpen = true; full = false; autoFull = false; lastLand = isLand();
  const m = msgsEl(); if (m && !m.children.length) sys('Bem-vindo ao Cineminha! Quem estiver aqui assiste junto e conversa em tempo real.');
  paintSub(); paintEditor(); showVideo();
  connect(); refresh(C.video ? 20000 : 2000);
  if (lastLand && C.video) setTimeout(() => { if (active && vpEl() && !full) enterFull(true); }, 400);
}
function leave() {
  if (!active) return;
  try { bcast({ t: 'bye' }, false); if (chMain && ably && ably.connection.state === 'connected') chMain.publish('bye', {}).catch(() => {}); } catch (_) {}
  active = false; clearInterval(hbT); clearTimeout(gyT);
  Object.keys(peers).forEach((id) => dropPeer(id));
  Object.keys(roster).forEach((id) => delete roster[id]);
  const a = ably; ably = null; chMain = null; chIn = null;
  if (a) setTimeout(() => { try { a.close(); } catch (_) {} }, 400);      // dá tempo do "bye" sair
  unmount(); full = false; autoFull = false; cur = '';
  const m = msgsEl(); if (m) m.innerHTML = '';
  const cl = q('#cnLink'); if (cl) cl.classList.remove('open');
  const cw = q('#cnWho'); if (cw) cw.classList.remove('open');
}

/* ---------- eventos fixos da página ---------- */
q('#cnSend').addEventListener('click', sendChat);
q('#cnIn').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); sendChat(); } });
q('#cnEdBtn').addEventListener('click', openLink);
q('#cnWhoB').addEventListener('click', () => { paintWho(); q('#cnWho').classList.add('open'); });
q('#cnWhoX').addEventListener('click', () => q('#cnWho').classList.remove('open'));
q('#cnWhoC').addEventListener('click', () => q('#cnWhoX').click());
q('#cnlNo').addEventListener('click', () => q('#cnlX').click());
q('#cnlX').addEventListener('click', () => q('#cnLink').classList.remove('open'));
q('#cnlYes').addEventListener('click', saveLink);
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
  else if (chMain) chMain.publish('hello', { n: me.name, a: me.a }).catch(() => {});
  refresh(300000);
});

/* ---------- API para o emaus.html (rotas) ---------- */
const pendQ = (window.EmausCine && window.EmausCine.q) || [];
window.EmausCine = { open, leave, exitFull, setRole: roleSet, warm: () => { paintBadge(); if (sess()) refresh(300000); }, poke: () => { if (sess()) refresh(2000); } };
paintBadge();
pendQ.forEach(([fn, a]) => { try { window.EmausCine[fn](...a); } catch (e) { console.warn('EmausCine', fn, e); } });
