// =====================================================================
// emaus_eventos.js — "Eventos & Evangelismo" (dentro de Reuniões): lista por data, evento com vídeo do YouTube
// (player próprio, NÃO começa sozinho e NÃO abre em tela cheia) + descrição. Só o editor cria, edita, finaliza e apaga.
// FINALIZAR limpa o banco; cada aparelho guarda só os 5 últimos eventos finalizados (localStorage).
// ARQUIVO NO REPOSITÓRIO: ao finalizar, o editor baixa /data/eventos/<id>.json e /data/eventos/index.json (lista). Eventos
// presentes nesse índice ficam para sempre (lidos do repositório, sem egress do Supabase); os sem arquivo seguem a lógica antiga.
// As telas estão no emaus.html (#rnEvLista, #rnEvento, #evForm). Rotas: #reunioes-eventos e #evento-<id>.
// Usa as globais do emaus.html: rpc, sess, modal, e window.Emaus (go/back/sp/forbidden/relogin/me). Banco: emaus_eventos.sql.
// =====================================================================
const q = (s) => document.querySelector(s);
const H = () => window.Emaus || {};
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => { try { return H().me().id; } catch (_) { return null; } };

/* ---------- datas (America/Sao_Paulo) ---------- */
const WD = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const wd = (iso) => WD[new Date(iso + 'T12:00:00Z').getUTCDay()];
const fmtBR = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
const hh = (t) => (t ? String(t).slice(0, 5).replace(':', 'h') : '');
const today = () => H().sp(Date.now()).day;
const diffDays = (a, b) => Math.round((new Date(a + 'T00:00:00Z') - new Date(b + 'T00:00:00Z')) / 86400000);
const whenTxt = (e) => wd(e.day) + ' · ' + fmtBR(e.day) + (e.time ? ' · ' + hh(e.time) : '');
function statusOf(day, fin) {
  if (fin) return { past: true, txt: 'Evento finalizado' };
  const n = diffDays(day, today());
  if (n < 0) return { past: true, txt: 'Esse evento já aconteceu' };
  if (n === 0) return { past: false, txt: 'Acontece hoje' };
  if (n === 1) return { past: false, txt: 'Acontece amanhã' };
  return { past: false, txt: 'Faltam ' + n + ' dias' };
}

/* ---------- ícones (mesmos do player das Reuniões) ---------- */
const I = {
  plus: '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  cam: '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>',
  play: '<svg class="i-play" viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>',
  pause: '<svg class="i-pause" viewBox="0 0 24 24"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>',
};

/* ---------- permissão de editor (mesma chave das Reuniões) ---------- */
const roleGet = () => { try { const o = JSON.parse(localStorage.getItem('emaus.role') || 'null'); return !!(o && o.u === uid() && o.e); } catch (_) { return false; } };
const roleSet = (e) => { try { localStorage.setItem('emaus.role', JSON.stringify({ u: uid(), e: !!e })); } catch (_) {} };

/* ---------- cache no aparelho: lista + até 40 detalhes ---------- */
const KEY = 'emaus.ev';
const KEEP_FIN = 5;                                         // eventos finalizados guardados no aparelho
const blank = () => ({ u: uid(), at: 0, items: [], det: {}, ax: [] });   // ax = índice do repositório (guardado para uso offline)
function load() {
  const u = uid();
  try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && u && o.u === u && Array.isArray(o.items)) { o.det = o.det || {}; o.ax = Array.isArray(o.ax) ? o.ax : []; return o; } } catch (_) {}
  return blank();
}
function save(C) {
  if (!C.u) return;
  const all = Object.keys(C.det);
  all.filter((k) => C.det[k].fin).sort((a, b) => String(C.det[b].d.day).localeCompare(String(C.det[a].d.day))).slice(KEEP_FIN).forEach((k) => delete C.det[k]);   // só os 5 últimos finalizados
  all.filter((k) => C.det[k] && !C.det[k].fin).sort((a, b) => (C.det[b].t || 0) - (C.det[a].t || 0)).slice(40).forEach((k) => delete C.det[k]);

  for (;;) {
    try { localStorage.setItem(KEY, JSON.stringify(C)); return; }
    catch (_) { const k = Object.keys(C.det)[0]; if (!k) return; delete C.det[k]; }
  }
}
let C = blank();
const args = (extra) => { const s = sess(); return Object.assign({ p_id: s.id, p_token: s.token }, extra); };
const onForbidden = (e) => { if (H().forbidden && H().forbidden(e)) { H().relogin(); return true; } return false; };

/* ---------- arquivo no repositório ---------- */
const ARCH_DIR = '/data/eventos/';
const ISO = /^\d{4}-\d{2}-\d{2}$/, UUID = /^[0-9a-f-]{36}$/i;
const AE = {};                                             // id → { t, d } (d = evento ou null); vale só na sessão
let axAt = 0;
async function fetchJSON(url) {
  try { const r = await fetch(url, { cache: 'no-cache' }); if (!r.ok) return null; return await r.json(); }   // revalida (304 barato)
  catch (_) { return null; }                               // HTML no lugar do 404 também cai aqui
}
const axClean = (j) => (j && j.v === 1 && Array.isArray(j.items) ? j.items : [])
  .filter((x) => x && UUID.test(String(x.id)) && ISO.test(String(x.day)) && typeof x.title === 'string' && x.title)
  .map((x) => ({ id: String(x.id), day: x.day, time: x.time || '', title: x.title, video: !!x.video }));
async function loadArchIndex(force) {
  if (!navigator.onLine || (!force && Date.now() - axAt < 300000)) return false;
  const j = await fetchJSON(ARCH_DIR + 'index.json');
  if (!j || j.v !== 1) return false;
  axAt = Date.now(); C.ax = axClean(j); save(C); return true;
}
async function archEvent(id) {
  const m = AE[id];
  if (m && (m.d || Date.now() - m.t < 600000)) return m.d;
  if (!navigator.onLine) return m ? m.d : null;
  const j = await fetchJSON(ARCH_DIR + id + '.json');
  const d = j && j.v === 1 && j.id === id && j.title && ISO.test(String(j.day))
    ? { id, day: j.day, time: j.time || '', title: j.title, video: j.video || '', descr: j.descr || '', fin: true, upd: 0, arch: true } : null;
  AE[id] = { t: Date.now(), d };
  return d;
}
function saveJSON(obj, name, indent) {
  const b = new Blob([JSON.stringify(obj, null, indent || 0)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ---------- telas nativas do emaus.html ---------- */
const OVF = q('#evForm');
let curId = null;

/* =====================================================================
   LISTA
   ===================================================================== */
const sorted = (items) => {
  const t = today(), up = items.filter((e) => e.day >= t), past = items.filter((e) => e.day < t);
  up.sort((a, b) => a.day.localeCompare(b.day) || String(a.time || '').localeCompare(String(b.time || '')));
  past.sort((a, b) => b.day.localeCompare(a.day) || String(b.time || '').localeCompare(String(a.time || '')));
  return up.concat(past);
};
/* itens do servidor + finalizados que só existem neste aparelho (o servidor apaga a linha após 30 dias) */
function listAll() {
  const have = new Set(C.items.map((x) => x.id)), extra = [];
  Object.keys(C.det).forEach((k) => { const c = C.det[k]; if (c.fin && !have.has(k)) extra.push({ id: k, day: c.d.day, time: c.d.time || '', title: c.d.title, video: !!c.d.video, fin: true, upd: c.d.upd }); });
  const axv = {}; C.ax.forEach((x) => { axv[x.id] = x; });
  const base = C.items.map((it) => {
    const c = C.det[it.id];
    if (it.fin && c && c.fin) return Object.assign({}, it, { day: c.d.day, time: c.d.time || '', title: c.d.title, video: !!c.d.video });   // cópia editada no aparelho vale mais que a linha antiga do servidor
    return it.fin && axv[it.id] && axv[it.id].video && !it.video ? Object.assign({}, it, { video: true }) : it;
  });
  const seen = new Set(have); extra.forEach((x) => seen.add(x.id));
  C.ax.forEach((x) => { if (!seen.has(x.id)) extra.push({ id: x.id, day: x.day, time: x.time, title: x.title, video: x.video, fin: true, upd: 0, arch: true }); });   // só existem no repositório
  return base.concat(extra);
}
/* texto da descrição para a busca: cópia do aparelho ou arquivo do repositório (nunca o Supabase) */
const descRaw = (id) => String((C.det[id] && C.det[id].d && C.det[id].d.descr) || (AE[id] && AE[id].d && AE[id].d.descr) || '').replace(/\s+/g, ' ');
let axSearching = false;
async function searchArch() {                              // finalizados sem cópia local: lê o <id>.json do repositório e refaz a busca
  if (axSearching || !navigator.onLine) return;
  const need = listAll().filter((e) => (e.fin || e.arch) && !descRaw(e.id) && !(AE[e.id] && (AE[e.id].d || Date.now() - AE[e.id].t < 600000)));
  if (!need.length) return;
  axSearching = true;
  try { for (let i = 0; i < need.length; i += 6) await Promise.all(need.slice(i, i + 6).map((e) => archEvent(e.id))); }
  catch (_) {} finally { axSearching = false; }
  if (q('#rnEvLista').classList.contains('open') && q('#evSearch').value.trim()) renderList(false);   // agora o AE tem o resultado (ou o 404 lembrado): não repete
}
function renderList(loading) {
  q('#evAddW').hidden = !roleGet();
  const qs = q('#evSearch').value.trim(), toks = norm(qs).split(/\s+/).filter(Boolean);
  const dateHit = (e, t) => { const d = fmtBR(e.day) + ' ' + e.day; return d.includes(t) || d.includes(t.replace(/[.\-]/g, '/')); };
  const hit = (e, t, nd) => dateHit(e, t) || norm(e.title).includes(t) || nd.includes(t);
  const items = [], snips = {};
  sorted(listAll()).forEach((e) => {
    if (!toks.length) return items.push(e);
    const raw = descRaw(e.id), nd = norm(raw);
    if (!toks.every((t) => hit(e, t, nd))) return;
    items.push(e);
    const own = toks.filter((t) => !dateHit(e, t) && !norm(e.title).includes(t));   // termos que só a descrição tem
    if (own.length && nd.length === raw.length) {                                   // trecho em volta do primeiro termo achado
      let at = -1; own.forEach((t) => { const i = nd.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; });
      if (at >= 0) { const a = Math.max(0, at - 45), b = Math.min(raw.length, at + 75); snips[e.id] = (a > 0 ? '…' : '') + raw.slice(a, b).trim() + (b < raw.length ? '…' : ''); }
    }
  });
  if (toks.length) searchArch();
  q('#evItems').innerHTML = items.length ? items.map((e, i) => {
    const st = statusOf(e.day, e.fin), lc = st.past ? '#8d879a' : '#f0d58a';
    const liq = !st.past, t0 = evStart(e), left = t0 - Date.now();
    const lk = liq && left > 0 ? `<span class="rvlk">Começa em ${cdText(parts(left))}</span>` : '';
    return `<button class="rvc ev ${st.past ? 'past' : 'up'}${liq ? ' liq' : ''}" data-id="${esc(e.id)}" data-i="${i}"${liq ? ` data-st="${t0}" data-cat="${e.cat || 0}"` : ''} style="--i:${Math.min(i, 12)};--lc:${lc}${liq ? ';--fill:' + (evFill(t0, e.cat) * 100).toFixed(3) + '%' : ''}">
      ${liq ? '<canvas class="rvcv" aria-hidden="true"></canvas><span class="rvliq" aria-hidden="true"></span>' : ''}
      <span class="rvt"><span class="rvd">${fmtBR(e.day)}</span>${e.time ? `<span class="rvh">${hh(e.time)}</span>` : ''}</span>
      <span class="evt">${esc(e.title)}</span>
      <span class="rvw">${wd(e.day)}</span><span class="rvs">${st.txt}</span>
      ${lk}${e.video ? `<span class="evv">${I.cam}Tem vídeo</span>` : ''}${snips[e.id] ? `<span class="rvsn">${esc(snips[e.id])}</span>` : ''}</button>`;
  }).join('') : `<div class="evempty">${loading ? 'Carregando…' : (toks.length ? 'Nenhum evento encontrado.' : roleGet() ? 'Nenhum evento ainda.<br>Toque em “Adicionar evento” para criar o primeiro.' : 'Nenhum evento por enquanto.<br>Volte em breve!')}</div>`;
  lvAttach();
}
/* ---------- LÍQUIDO nos cards (three.js; o mesmo shader das Reuniões) ----------
   O card de um evento que ainda vai acontecer vai se enchendo (esquerda → direita) até a hora do evento (sem hora: até 00:00 do dia).
   O enchimento começa quando o evento foi criado, mas no máximo 14 dias antes. Sem WebGL, o CSS faz o líquido (.rvliq). */
const spTs = (day, hm) => Date.parse(day + 'T' + (hm || '00:00') + ':00-03:00');        // Brasília = UTC-3 (sem horário de verão)
const EV_WIN = 14 * 86400000;
const evStart = (e) => spTs(e.day, e.time);
const evFill = (st, cat) => { const a = Math.max(+cat || 0, st - EV_WIN); return st <= a ? 1 : Math.max(0, Math.min(1, (Date.now() - a) / (st - a))); };
function parts(ms) {
  const t = Math.max(0, ms), s = Math.floor(t / 1000);
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60, ms: t };
}
const cdText = (p) => p.d + 'D ' + p.h + 'H ' + p.m + 'M' + (p.ms < 60000 ? ' ' + p.s + 'S' : '');   // segundos só no último minuto

const LV = { T: null, r: null, ok: false, tried: false, raf: 0, t0: performance.now(), retry: 0 };
const VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
const FS = `#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec2 vUv;
uniform vec2 uRes; uniform float uT, uFill, uMode, uDpr; uniform vec3 uLc;
float h11(float n){return fract(sin(n*127.1)*43758.5453);}
void main(){
  vec2 p = vec2(vUv.x*uRes.x, (1.-vUv.y)*uRes.y);               // px CSS, origem no canto superior esquerdo
  float k = clamp((p.x/uRes.x*.35 + p.y/uRes.y*.65), 0., 1.);
  vec3 col = mix(vec3(.141,.118,.196), vec3(.039,.039,.063), k);  // mesmo fundo de antes
  col += vec3(1.)*.035*smoothstep(3.,0.,p.y);                     // brilho de borda superior
  if(uMode > 1.5){                                                // ---- bloqueada: líquido translúcido
    float W = uRes.x, fx = uFill*W;
    float amp = min(1., fx/10.) * min(1., (W-fx)/10.);
    float w1 = (sin(p.y*.06 + uT*1.7)*3.2 + sin(p.y*.13 - uT*2.4)*1.6) * amp;
    float w2 = (sin(p.y*.05 - uT*1.2 + 1.7)*4.2 + sin(p.y*.09 + uT*1.9)*1.8) * amp;
    float d1 = fx + w1 - p.x, d2 = fx + 7.*amp + w2 - p.x;
    vec3 gold = vec3(1.,.82,.25);
    float back = smoothstep(-1.2,1.2,d2);                         // onda de trás (mais fraca)
    col = mix(col, gold, back*.10);
    float body = smoothstep(-1.2,1.2,d1);                         // corpo do líquido
    float depth = .13 + .20*exp(-max(d1,0.)/55.);                 // mais denso perto da superfície
    col = mix(col, gold, body*depth);
    col += gold*.55*exp(-abs(d1)/2.2)*step(.5,fx);                // linha de brilho na superfície
    float sh = smoothstep(.0,1., sin(p.x*.02 - uT*.8 + p.y*.015)*.5+.5);
    col += gold*.035*sh*body;                                     // reflexo suave que passeia pelo líquido
    for(int i=0;i<6;i++){                                         // bolhas subindo
      float fi = float(i), sp = .06 + h11(fi)*.08;
      float by = mod(uRes.y + 6. - (uT*sp*uRes.y*1.0 + h11(fi+9.)*uRes.y), uRes.y + 12.) - 3.;
      float bx = fx*(.15 + .75*h11(fi+3.)) + sin(uT + fi)*3.;
      float r = 1.4 + h11(fi+5.)*2.2;
      float bd = length(p - vec2(bx, by)) - r;
      col += gold*.38*smoothstep(1.2,-.2,bd)*step(bx, fx-3.)*(1.-smoothstep(.0,1.,bd+1.));
    }
  } else if(uMode > .5){                                          // ---- hoje / próxima: reflexo dourado discreto
    float sw = sin(p.x*.012 - p.y*.008 - uT*.6)*.5+.5;
    col += uLc*.030*smoothstep(.55,1.,sw);
  }
  float bw = 5.;                                                  // barra lateral + brilho
  col = mix(col, uLc, step(p.x, bw));
  col += uLc*.45*exp(-max(p.x-bw,0.)/12.)*.8;
  gl_FragColor = vec4(col, 1.);
}`;


async function lvInit() {
  if (LV.tried) return LV.ok;
  LV.tried = true;
  try {
    const T = await import('three');
    const r = new T.WebGLRenderer({ alpha: false, antialias: false, powerPreference: 'low-power' });
    r.setClearColor(0x000000, 1);
    LV.T = T; LV.r = r; LV.scene = new T.Scene(); LV.cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    LV.mat = new T.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, depthTest: false, depthWrite: false,
      uniforms: { uRes: { value: new T.Vector2(1, 1) }, uT: { value: 0 }, uFill: { value: 0 }, uMode: { value: 2 }, uDpr: { value: 1 }, uLc: { value: new T.Vector3(0.941, 0.835, 0.541) } },
    });
    LV.scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), LV.mat));
    LV.ok = true;
  } catch (_) { LV.ok = false; }
  return LV.ok;
}
function lvDraw(el, now) {                                 // desenha o card (modo 2 = líquido) no seu canvas
  const cv = el.querySelector('canvas.rvcv'); if (!cv) return;
  const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(w * dpr), Hh = Math.round(h * dpr);
  const u = LV.mat.uniforms;
  if (LV.r.domElement.width !== W || LV.r.domElement.height !== Hh) LV.r.setSize(W, Hh, false);
  if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; }
  u.uRes.value.set(w, h); u.uT.value = (now - LV.t0) / 1000 + (+el.dataset.i || 0) * 1.3; u.uDpr.value = dpr;
  u.uMode.value = 2; u.uFill.value = evFill(+el.dataset.st, el.dataset.cat);
  LV.r.render(LV.scene, LV.cam);
  cv.getContext('2d').drawImage(LV.r.domElement, 0, 0, W, Hh);
}
function lvFrame(now) {
  LV.raf = 0;
  const cards = [...document.querySelectorAll('#evItems .rvc.gl')];
  if (!LV.ok || !cards.length || document.hidden) return;
  if (!cards[0].offsetParent) { if (++LV.retry < 30) LV.raf = requestAnimationFrame(lvFrame); return; }     // tela ainda abrindo: tenta de novo
  if (now - (LV.last || 0) < 30) { LV.raf = requestAnimationFrame(lvFrame); return; }                       // ~30 fps
  LV.last = now;
  for (const c of cards) { const r = c.getBoundingClientRect(); if (r.bottom >= 0 && r.top <= innerHeight) lvDraw(c, now); }   // só os que aparecem na tela
  LV.raf = requestAnimationFrame(lvFrame);
}
function lvKick() { LV.retry = 0; if (LV.ok && !LV.raf) LV.raf = requestAnimationFrame(lvFrame); }
let lvT = 0;
function lvTick() {                                        // contagem regressiva do card (e o líquido em CSS, quando não há WebGL)
  const cards = document.querySelectorAll('#evItems .rvc.liq');
  if (!cards.length) { clearInterval(lvT); lvT = 0; return; }
  if (!q('#rnEvLista').classList.contains('open')) return;
  const now = Date.now();
  cards.forEach((c) => {
    const st = +c.dataset.st, left = st - now, lk = c.querySelector('.rvlk');
    if (lk) { if (left > 0) lk.textContent = 'Começa em ' + cdText(parts(left)); else lk.remove(); }
    if (c.classList.contains('nogl')) c.style.setProperty('--fill', (evFill(st, c.dataset.cat) * 100).toFixed(3) + '%');
  });
}
async function lvAttach() {                                // liga o three.js aos cards recém-desenhados
  const cards = [...document.querySelectorAll('#evItems .rvc.liq')];
  if (!cards.length) return;
  if (!lvT) lvT = setInterval(lvTick, 1000);
  if (!(await lvInit())) { document.querySelectorAll('#evItems .rvc.liq').forEach((c) => c.classList.add('nogl')); return; }   // sem WebGL: o CSS faz o líquido
  document.querySelectorAll('#evItems .rvc.liq').forEach((c) => c.classList.add('gl'));                                       // (a lista pode ter sido redesenhada durante o await)
  lvKick();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) lvKick(); });
addEventListener('resize', lvKick);

let listBusy = false;
async function refreshList(force) {
  if (!sess() || !navigator.onLine || listBusy) return;
  if (!force && Date.now() - C.at < 30000) return;
  listBusy = true;
  try {
    const r = await rpc('emaus_evento_list', args({}));
    if (r && r.ok) {
      roleSet(r.editor);
      C.items = (r.items || []).map((x) => ({ id: x.id, day: x.day, time: x.time || '', title: x.title, video: !!x.video, fin: !!x.fin, upd: +x.upd || 0, cat: +x.cat || 0 }));
      const keep = new Set(C.items.map((x) => x.id));
      Object.keys(C.det).forEach((k) => { if (!keep.has(k) && !C.det[k].fin) delete C.det[k]; });
      C.items.forEach((it) => {            // o editor finalizou: a cópia que o aparelho já tinha passa a ser a única que resta
        const c = C.det[it.id];
        if (it.fin && c && !c.fin) { c.fin = true; c.d.fin = true; c.d.upd = it.upd; }
      });
      C.at = Date.now(); save(C);
      if (q('#rnEvLista').classList.contains('open')) renderList(false);
      warmDetails();
    }
  } catch (e) { onForbidden(e); }
  finally { listBusy = false; }
}
/* guarda no aparelho os próximos eventos (até 5): se o editor finalizar depois, quem já abriu o app com internet fica com o conteúdo */
let warmBusy = false;
async function warmDetails() {
  if (warmBusy) return; warmBusy = true;
  try { for (const e of sorted(C.items).filter((x) => !x.fin && x.day >= today()).slice(0, 5)) { if (!navigator.onLine) break; await getDetail(e.id); } }
  catch (_) {} finally { warmBusy = false; }
}
function openList() {
  q('#evSearch').value = ''; C = load(); renderList(!C.items.length && !C.at); refreshList(true);
  loadArchIndex(false).then((ok) => { if (ok && q('#rnEvLista').classList.contains('open')) renderList(false); });
}
q('#evItems').addEventListener('click', (e) => { const b = e.target.closest('.rvc.ev'); if (b && H().go) H().go('evento-' + b.dataset.id); });
q('#rnEv').addEventListener('click', () => H().go('reunioes-eventos'));
q('#evAdd').addEventListener('click', () => openForm(null));
q('#evSearch').addEventListener('input', () => renderList(false));

/* =====================================================================
   EVENTO (vídeo + descrição)
   ===================================================================== */
const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
async function getDetail(id) {
  const li = C.items.find((x) => x.id === id), c = C.det[id];
  if (c && c.fin) return c.d;                                            // finalizado: só existe a cópia do aparelho
  if (c && li && !li.fin && c.d.upd === li.upd) return c.d;              // já está no aparelho e não mudou
  if (C.ax.some((x) => x.id === id) || (li && li.fin)) { const a = await archEvent(id); if (a) return a; }   // finalizado: o repositório vem antes do Supabase
  if (!navigator.onLine || !sess()) return c ? c.d : null;
  try {
    const r = await rpc('emaus_evento_get', args({ p_ev: id }));
    if (!r || !r.ok) { delete C.det[id]; save(C); return null; }
    const d = { id: r.id, day: r.day, time: r.time || '', title: r.title, video: r.video || '', descr: r.descr || '', fin: !!r.fin, upd: +r.upd || 0 };
    if (d.fin) {                                                         // o servidor já limpou: vale a cópia do aparelho, se houver
      if (c) { const k = Object.assign({}, c.d, { fin: true, upd: d.upd }); C.det[id] = { t: Date.now(), fin: true, d: k }; save(C); return k; }
      const a = await archEvent(id); if (a) return a;                    // a lista estava velha: o arquivo pode existir
      d.noCopy = true; return d;                                         // nunca abriu este evento neste aparelho
    }
    C.det[id] = { t: Date.now(), d }; save(C);
    return d;
  } catch (e) { onForbidden(e); return c ? c.d : null; }
}
function head(d) {
  q('#evTitle').textContent = d ? d.title : 'Evento';
  q('#evWhen').textContent = d ? whenTxt(d) : '\u00a0';
  const chip = q('#evChip');
  if (!d) { chip.hidden = true; return; }
  const st = statusOf(d.day, d.fin); chip.hidden = false; chip.className = 'rmchip' + (st.past ? ' fin' : ''); chip.textContent = st.txt;
}
async function openEvent(id) {
  C = C.u === uid() ? C : load();
  if (!C.items.length && !C.at) C = load();
  curId = id; killPlayer(); head(null);
  q('#evBody').innerHTML = '<div class="evempty">Carregando…</div>';
  const d = await getDetail(id);
  if (curId !== id || !q('#rnEvento').classList.contains('open')) return;
  if (!d) {
    q('#evBody').innerHTML = '<div class="evempty">' + (navigator.onLine ? 'Este evento não existe mais.' : 'Não foi possível abrir este evento agora.<br>Verifique a conexão.') + '</div>';
    return;
  }
  paintEvent(d);
}
const hideMd = () => { const m = q('#md'); if (m) m.hidden = true; };
function paintEvent(d) {
  const ed = roleGet();
  head(d);
  const desc = d.noCopy ? '<div class="evdesc none">Este evento já foi finalizado e o conteúdo não está salvo neste aparelho.</div>'
    : d.descr ? `<div class="evdesc">${linkify(d.descr)}</div>` : '<div class="evdesc none">Este evento ainda não tem descrição.</div>';
  q('#evBody').innerHTML = `
    ${d.video ? '<div class="evpl" id="evPl"></div>' : ''}
    ${desc}
    ${ed ? `<div class="evact"><button class="btn" id="evEdit">Editar</button>${d.arch ? '' : '<button class="btn sec dg" id="evDel">Apagar</button>'}</div>
      ${d.fin ? '' : '<div class="evfin"><button class="btn sec" id="evFin">Finalizar evento</button></div>'}` : ''}
    ${ed && d.arch ? '<div class="evdesc none">Este evento vem do repositório. Para removê-lo, apague os arquivos dele em data/eventos/ (e a linha no index.json).</div>' : ''}`;
  if (d.video) mountPlayer(d.video, d.title);
  if (ed) {
    q('#evEdit').onclick = () => openForm(d);
    if (!d.fin) {
      q('#evFin').onclick = async () => {
        const ok = await modal('Finalizar evento', 'Antes de apagar do servidor, o app vai baixar dois arquivos: “' + d.id + '.json” (o evento) e “index.json” (a lista atualizada). Coloque os dois na pasta data/eventos/ do repositório para o evento ficar disponível para sempre. Deseja continuar?', [['Cancelar', 0, 'sec'], ['Continuar', 1]]);
        if (ok !== 1) return;
        if (!navigator.onLine) return modal('Sem conexão', 'Conecte-se à internet para finalizar o evento.', [['Ok', 1]], 'err');
        modal('Preparando os arquivos…', '', [], 'spin');
        let snap, fresh = null;
        try { snap = await rpc('emaus_evento_get', args({ p_ev: d.id })); fresh = await fetchJSON(ARCH_DIR + 'index.json'); }   // só leitura: nada foi apagado ainda
        catch (e) { hideMd(); if (!onForbidden(e)) modal('Não foi possível finalizar', 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err'); return; }
        hideMd();
        if (!snap || !snap.ok) return modal('Evento não encontrado', 'Este evento não existe mais.', [['Ok', 1]], 'err');
        if (snap.fin) { refreshList(true); return modal('Evento já finalizado', 'Este evento já tinha sido finalizado.', [['Ok', 1]], 'err'); }
        const ev = { v: 1, id: snap.id, day: snap.day, time: snap.time || '', title: snap.title, video: snap.video || '', descr: snap.descr || '' };
        // índice: parte do que está no repositório agora; se não deu para ler, usa o último que o aparelho conhece (sem perder itens)
        const known = (fresh && fresh.v === 1) ? axClean(fresh) : C.ax.slice();
        const entry = { id: ev.id, day: ev.day, time: ev.time, title: ev.title, video: !!ev.video };
        const items = known.filter((x) => x.id !== ev.id).concat(entry)
          .sort((a, b) => a.day.localeCompare(b.day) || String(a.time).localeCompare(String(b.time)));
        const index = { v: 1, items };
        const dl = () => { saveJSON(ev, ev.id + '.json', 1); setTimeout(() => saveJSON(index, 'index.json', 1), 700); };
        dl();
        for (;;) {                                         // só apaga depois que o editor confirmar que guardou os arquivos
          const c = await modal('Arquivos baixados', 'Confira se “' + ev.id + '.json” e “index.json” foram salvos e guarde os dois em data/eventos/ do repositório (substitua o index.json antigo). Só confirme depois disso: ao finalizar, a descrição e o vídeo saem do servidor.', [['Cancelar', 0, 'sec'], ['Baixar de novo', 2, 'sec'], ['Já guardei, finalizar', 1]]);
          if (c === 2) { dl(); continue; }
          if (c !== 1) return;
          break;
        }
        modal('Finalizando…', '', [], 'spin');
        try {
          const r = await rpc('emaus_evento_finish', args({ p_ev: d.id }));
          hideMd();
          if (!r || (r.status !== 'ok' && r.status !== 'finished')) {
            return modal(r && r.status === 'none' ? 'Evento não encontrado' : 'Não foi possível finalizar', r && r.status === 'none' ? 'Este evento não existe mais.' : 'Tente de novo em instantes.', [['Ok', 1]], 'err');
          }
          const fd = r.status === 'ok' ? { id: r.id, day: r.day, time: r.time || '', title: r.title, video: r.video || '', descr: r.descr || '', fin: true, upd: +r.upd || 0 } : Object.assign({}, d, { fin: true });
          C.det[d.id] = { t: Date.now(), fin: true, d: fd };
          const li = C.items.find((x) => x.id === d.id); if (li) { li.fin = true; li.upd = fd.upd; }
          C.ax = items; save(C);
          if (curId === d.id) { killPlayer(); paintEvent(fd); }
          refreshList(true);
          modal('Evento finalizado', 'Os dados saíram do servidor. Faça o commit de ' + d.id + '.json e index.json em data/eventos/ para o conteúdo continuar disponível para todos.', [['Ok', 1]], 'ok');
        } catch (e) {
          hideMd();
          if (!onForbidden(e)) modal('Não foi possível finalizar', 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err');
        }
      };
    }
    if (!d.arch) q('#evDel').onclick = async () => {
      const ok = await modal('Apagar evento', 'Deseja apagar “' + d.title + '”? Isso remove o evento para todos.', [['Cancelar', 0, 'sec'], ['Apagar', 1]]);
      if (ok !== 1) return;
      if (!navigator.onLine) return modal('Sem conexão', 'Conecte-se à internet para apagar o evento.', [['Ok', 1]], 'err');
      try {
        await rpc('emaus_evento_del', args({ p_ev: d.id }));
        delete C.det[d.id]; C.items = C.items.filter((x) => x.id !== d.id); save(C);
        curId = null; killPlayer(); H().back(); refreshList(true);
      } catch (e) { if (!onForbidden(e)) modal('Não foi possível apagar', 'Tente de novo em instantes.', [['Ok', 1]], 'err'); }
    };
  }
}
/* saiu da tela do evento (voltar, rota, notificação…): para o vídeo */
new MutationObserver(() => { if (!q('#rnEvento').classList.contains('open')) { killPlayer(); curId = null; } })
  .observe(q('#rnEvento'), { attributes: true, attributeFilter: ['class'] });

/* =====================================================================
   FORMULÁRIO DO EDITOR
   ===================================================================== */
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
const fT = q('#evfTitle'), fD = q('#evfDay'), fH = q('#evfTime'), fV = q('#evfVid'), fX = q('#evfDesc');
let editing = null, editingD = null;
const cnt = () => { q('#evfCnt').textContent = fX.value.length + '/4000'; };
fX.addEventListener('input', cnt);
/* editor mexeu num evento JÁ FINALIZADO: baixa o evento e o índice atualizados para irem ao repositório */
async function exportEvent(fd) {
  const ev = { v: 1, id: fd.id, day: fd.day, time: fd.time || '', title: fd.title, video: fd.video || '', descr: fd.descr || '' };
  const fresh = await fetchJSON(ARCH_DIR + 'index.json');
  const known = (fresh && fresh.v === 1) ? axClean(fresh) : C.ax.slice();
  const entry = { id: ev.id, day: ev.day, time: ev.time, title: ev.title, video: !!ev.video };
  const items = known.filter((x) => x.id !== ev.id).concat(entry)
    .sort((a, b) => a.day.localeCompare(b.day) || String(a.time).localeCompare(String(b.time)));
  const index = { v: 1, items };
  C.ax = items; save(C);
  const dl = () => { saveJSON(ev, ev.id + '.json', 1); setTimeout(() => saveJSON(index, 'index.json', 1), 700); };
  dl();
  for (;;) {
    const c = await modal('Arquivos baixados', 'O evento foi atualizado neste aparelho. Guarde “' + ev.id + '.json” e “index.json” em data/eventos/ do repositório (substituindo os anteriores) para todos verem a versão nova.', [['Baixar de novo', 2, 'sec'], ['Ok', 1]]);
    if (c === 2) { dl(); continue; }
    break;
  }
}
function openForm(d) {
  if (!roleGet()) return;
  editing = d ? d.id : null; editingD = d || null;
  q('#evfT').textContent = d ? 'Editar evento' : 'Novo evento';
  fT.value = d ? d.title : ''; fD.value = d ? d.day : today(); fH.value = d ? (d.time || '') : '';
  fV.value = d && d.video ? 'https://youtu.be/' + d.video : ''; fX.value = d ? d.descr : '';
  q('#evfErr').textContent = ''; cnt(); OVF.classList.add('open');
  setTimeout(() => fT.focus(), 200);
}
q('#evfX').onclick = () => OVF.classList.remove('open');          // o emaus.html chama este botão ao fechar a janela (voltar do aparelho)
q('#evfNo').onclick = () => q('#evfX').click();
OVF.addEventListener('click', (e) => { if (e.target === OVF) q('#evfX').click(); });
q('#evfOk').addEventListener('click', async () => {
  const err = (m) => { q('#evfErr').textContent = m; };
  const title = fT.value.trim(), day = fD.value, time = fH.value, raw = fV.value.trim(), descr = fX.value.trim();
  if (!title) return err('Escreva o título do evento.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return err('Escolha a data do evento.');
  const vid = raw ? ytId(raw) : '';
  if (raw && !vid) return err('Cole um link válido do YouTube (youtube.com/watch?v=… ou youtu.be/…).');
  if (editing && editingD && editingD.fin) {                // finalizado: não vai ao servidor; fica no aparelho e vira arquivo
    const fd = { id: editing, day, time: time || '', title, video: vid || '', descr, fin: true, upd: editingD.upd || 0 };
    C.det[fd.id] = { t: Date.now(), fin: true, d: fd };
    const li = C.items.find((x) => x.id === fd.id); if (li) { li.day = day; li.time = fd.time; li.title = title; li.video = !!vid; }
    save(C); q('#evfX').click();
    if (curId === fd.id && q('#rnEvento').classList.contains('open')) { killPlayer(); paintEvent(fd); }
    if (q('#rnEvLista').classList.contains('open')) renderList(false);
    await exportEvent(fd);
    return;
  }
  if (!navigator.onLine) return err('Sem internet. Conecte-se para salvar o evento.');
  const b = q('#evfOk'); b.classList.add('busy'); err('');
  try {
    const r = await rpc('emaus_evento_save', args({ p_ev: editing, p_day: day, p_time: time || '', p_title: title, p_video: vid || '', p_descr: descr }));
    b.classList.remove('busy');
    if (!r || r.status !== 'ok') return err(r && r.status === 'none' ? 'Este evento não existe mais.' : r && r.status === 'finished' ? 'Este evento já foi finalizado: não dá mais para editar.' : 'Não foi possível salvar agora.');
    const id = r.id, wasEdit = !!editing;
    q('#evfX').click();
    await refreshList(true);
    delete C.det[id];
    if (wasEdit && curId === id && q('#rnEvento').classList.contains('open')) { killPlayer(); const d = await getDetail(id); if (d && curId === id) paintEvent(d); }
    modal(wasEdit ? 'Evento atualizado!' : 'Evento criado!', wasEdit ? 'As mudanças já estão disponíveis para todos.' : 'O evento já aparece na lista de todos.', [['Ok', 1]], 'ok');
  } catch (e) {
    b.classList.remove('busy');
    if (onForbidden(e)) return;
    err(/forbidden|42501/i.test(String(e && e.message)) ? 'Só editores podem criar ou editar eventos.' : 'Não foi possível salvar agora. Tente de novo.');
  }
});

/* =====================================================================
   PLAYER (YouTube IFrame API + controles do Emaús) — NÃO começa sozinho, NÃO abre em tela cheia
   ===================================================================== */
let ytLoading = null;
function loadYT() {
  if (window.YT && window.YT.Player) return Promise.resolve();
  if (ytLoading) return ytLoading;
  ytLoading = new Promise((ok, ko) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { try { prev && prev(); } catch (_) {} ok(); };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
      s.onerror = () => { ytLoading = null; ko(new Error('yt')); };
      document.head.append(s);
    }
    setTimeout(() => { if (!(window.YT && window.YT.Player)) { ytLoading = null; ko(new Error('timeout')); } }, 15000);
  });
  return ytLoading;
}
const fmtT = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const PLAYER = `
<div class="vp" id="evp">
  <div id="evpYT"></div>
  <div class="vpclick"></div>
  <div class="vptop"><button class="evpX" aria-label="Sair da tela cheia"><svg viewBox="0 0 24 24"><path d="M19 12H5"/><polyline points="12 5 5 12 12 19"/></svg></button><span class="evpTT"></span></div>
  <button class="vpbig evpCenter" aria-label="Reproduzir ou pausar">${I.play}${I.pause}</button>
  <div class="vpspin"></div>
  <div class="vpsw evpsw"><button type="button">Toque para ativar o som</button></div>
  <div class="vperr evperr"></div>
  <div class="vpbar">
    <div class="vpprog evpProg" aria-label="Posição do vídeo"><div class="vptrack"></div><div class="vpbuf evpBuf"></div><div class="vpfill evpFill"></div><div class="vpthumb evpThumb"></div></div>
    <div class="vpctl">
      <button class="vpps evpPlay" aria-label="Reproduzir ou pausar">${I.play}${I.pause}</button>
      <button class="evpBack" aria-label="Voltar 10 segundos"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 109-9 9 9 0 00-6.4 2.6L3 8"/><path d="M3 3v5h5"/></svg></button>
      <button class="evpFwd" aria-label="Avançar 10 segundos"><svg viewBox="0 0 24 24"><path d="M21 12a9 9 0 11-9-9 9 9 0 016.4 2.6L21 8"/><path d="M21 3v5h-5"/></svg></button>
      <span class="vptime evpTime">0:00 / 0:00</span>
      <button class="vpmu evpMute" aria-label="Silenciar"><svg class="i-on" viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM15.5 8.5a5 5 0 010 7M18.5 5.5a9 9 0 010 13"/></svg><svg class="i-off" viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4zM16 9l5 6M21 9l-5 6"/></svg></button>
      <button class="vpsp evpSpd" aria-label="Velocidade">1x</button>
      <button class="vprot evpRot" aria-label="Girar a tela" hidden><svg viewBox="0 0 24 24"><path d="M20 12a8 8 0 11-2.3-5.7L20 8M20 3v5h-5"/></svg></button>
      <button class="vpfs evpFs" aria-label="Tela cheia"><svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg></button>
    </div>
  </div>
</div>`;
let player = null;
function killPlayer() { if (player) { try { player.destroy(); } catch (_) {} player = null; } }
async function mountPlayer(id, title, host, ovEl) {      // host/ovEl opcionais: o Louvor da Noite (Reuniões) reaproveita este player
  killPlayer();
  const hostEl = host || q('#evPl'); if (!hostEl) return;
  const ovr = ovEl || q('#rnEvento');
  hostEl.innerHTML = PLAYER;
  const v = hostEl.querySelector('.vp'), $ = (s) => v.querySelector(s);
  let yt = null, tmr = 0, hideT = 0, drag = false, seekT = 0, full = false, k = 'N', dead = false;
  let rotDir = 'L'; try { rotDir = localStorage.getItem('emaus.vp.rot') === 'R' ? 'R' : 'L'; } catch (_) {}
  $('.evpTT').textContent = title;

  const showBar = () => { v.classList.remove('hide'); clearTimeout(hideT); hideT = setTimeout(() => v.classList.add('hide'), 5800); };   // +3 s: cobre os controles do YouTube
  const fit = () => {          // iframe MAIOR que a janela (sobra em cima e embaixo): título e controles do YouTube caem fora da área visível
    const f = v.querySelector('iframe'); if (!f) return;
    const W = v.clientWidth, H = v.clientHeight; if (!W || !H) return;
    const vw = Math.min(W, H * 16 / 9);
    f.style.cssText = 'position:absolute;border:0;display:block;left:' + ((W - vw) / 2) + 'px;top:-90px;width:' + vw + 'px;height:' + (H + 180) + 'px';
  };
  const frame = () => {                                        // tela cheia: em retrato gira 90° por CSS (igual às Reuniões)
    if (dead) return;
    ovr.classList.toggle('evfull', full);          // tela cheia fica acima de tudo
    setTimeout(fit, 0);
    if (!full) { v.classList.remove('full'); v.style.cssText = ''; k = 'N'; $('.evpRot').hidden = true; return; }
    const w = innerWidth, h = innerHeight; v.classList.add('full');
    if (matchMedia('(orientation:landscape)').matches) { k = 'N'; v.style.cssText = 'width:' + w + 'px;height:' + h + 'px;transform:none'; }
    else if (rotDir === 'L') { k = 'L'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateX(' + w + 'px) rotate(90deg)'; }
    else { k = 'R'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateY(' + h + 'px) rotate(-90deg)'; }
    $('.evpRot').hidden = k === 'N';
  };
  const onRes = () => frame(), onOri = () => setTimeout(frame, 120);
  addEventListener('resize', onRes); addEventListener('orientationchange', onOri);
  const tick = () => {
    if (!yt || !yt.getCurrentTime) return;
    const cur = yt.getCurrentTime() || 0, dur = yt.getDuration() || 0, shown = drag ? seekT : cur, pct = dur ? Math.min(100, shown / dur * 100) : 0;
    $('.evpFill').style.width = pct + '%'; $('.evpThumb').style.left = pct + '%';
    $('.evpBuf').style.width = Math.min(100, (yt.getVideoLoadedFraction ? yt.getVideoLoadedFraction() : 0) * 100) + '%';
    $('.evpTime').textContent = fmtT(shown) + ' / ' + fmtT(dur);
    $('.evpMute').classList.toggle('off', !!yt.isMuted());
  };
  const err = (msg) => {
    const e = $('.evperr');
    e.innerHTML = '<span>' + esc(msg) + '</span><a target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + esc(id) + '">Abrir no YouTube</a>';
    e.classList.add('on'); v.classList.remove('playing', 'buf');
  };
  const toggle = () => {
    if (!yt || !yt.getPlayerState) return;
    const s = yt.getPlayerState();
    if (s === 1 || s === 3) yt.pauseVideo();
    else {
      if (s === 0) yt.seekTo(0, true);
      yt.playVideo();
      setTimeout(() => {                                       // o navegador não deixou tocar com som? toca mudo e oferece ativar o som
        if (!yt || !yt.getPlayerState || dead) return;
        const st = yt.getPlayerState();
        if (st !== 1 && st !== 3) { yt.mute(); yt.playVideo(); $('.evpsw').classList.add('on'); }
      }, 1300);
    }
    showBar();
  };
  $('.evpCenter').onclick = toggle; $('.evpPlay').onclick = toggle;
  let lastPT = 'touch';
  $('.vpclick').addEventListener('pointerdown', (e) => { lastPT = e.pointerType; });
  $('.vpclick').addEventListener('click', () => {
    if (lastPT !== 'mouse' && !v.classList.contains('hide') && v.classList.contains('playing')) { v.classList.add('hide'); clearTimeout(hideT); }
    else showBar();
  });
  v.addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showBar(); });
  $('.evpBack').onclick = () => { if (yt) { yt.seekTo(Math.max(0, yt.getCurrentTime() - 10), true); showBar(); } };
  $('.evpFwd').onclick = () => { if (yt) { yt.seekTo(yt.getCurrentTime() + 10, true); showBar(); } };
  $('.evpMute').onclick = () => { if (!yt) return; if (yt.isMuted()) { yt.unMute(); yt.setVolume(100); $('.evpsw').classList.remove('on'); } else yt.mute(); tick(); showBar(); };
  $('.evpsw button').onclick = () => { if (yt) { yt.unMute(); yt.setVolume(100); } $('.evpsw').classList.remove('on'); tick(); };
  $('.evpSpd').onclick = () => {
    if (!yt) return;
    const av = (yt.getAvailablePlaybackRates && yt.getAvailablePlaybackRates()) || [1], seq = [1, 1.25, 1.5, 2, 0.75].filter((x) => av.includes(x));
    const cur = yt.getPlaybackRate(), nx = seq[(seq.indexOf(cur) + 1) % seq.length] || 1;
    yt.setPlaybackRate(nx); $('.evpSpd').textContent = nx + 'x'; showBar();
  };
  $('.evpFs').onclick = () => { full = !full; frame(); showBar(); };           // a tela cheia só abre se a pessoa pedir
  $('.evpX').onclick = () => { full = false; frame(); showBar(); };
  $('.evpRot').onclick = () => { rotDir = rotDir === 'L' ? 'R' : 'L'; try { localStorage.setItem('emaus.vp.rot', rotDir); } catch (_) {} frame(); showBar(); };
  const prog = $('.evpProg');
  const seekFrac = (e) => {
    const r = prog.getBoundingClientRect();
    const f = full && k === 'L' ? (e.clientY - r.top) / r.height : full && k === 'R' ? (r.bottom - e.clientY) / r.height : (e.clientX - r.left) / r.width;
    return Math.max(0, Math.min(1, f));
  };
  prog.addEventListener('pointerdown', (e) => { if (!yt) return; drag = true; try { prog.setPointerCapture(e.pointerId); } catch (_) {} seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); e.preventDefault(); });
  prog.addEventListener('pointermove', (e) => { if (!drag || !yt) return; seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); });
  const seekEnd = () => { if (!drag) return; drag = false; if (yt) yt.seekTo(seekT, true); tick(); };
  prog.addEventListener('pointerup', seekEnd); prog.addEventListener('pointercancel', seekEnd);

  player = {
    exitFull() { if (!full) return false; full = false; frame(); showBar(); return true; },
    destroy() {
      dead = true; clearInterval(tmr); clearTimeout(hideT);
      removeEventListener('resize', onRes); removeEventListener('orientationchange', onOri);
      try { if (yt && yt.destroy) yt.destroy(); } catch (_) {}
      yt = null; v.className = 'vp'; v.style.cssText = ''; ovr.classList.remove('evfull');
      if (hostEl.isConnected) hostEl.innerHTML = '';
    },
  };
  try { await loadYT(); } catch (_) { return err('Não foi possível carregar o player do YouTube. Verifique sua conexão.'); }
  if (dead) return;
  yt = new window.YT.Player('evpYT', {
    host: 'https://www.youtube-nocookie.com', videoId: id, width: '100%', height: '100%',
    playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, playsinline: 1, cc_load_policy: 0, origin: location.origin },
    events: {
      onReady: () => { if (dead) return; fit(); clearInterval(tmr); tmr = setInterval(tick, 250); tick(); },     // pronto, mas PARADO: só toca quando a pessoa tocar no play
      onStateChange: (e) => {
        const s = e.data;
        fit();
        v.classList.toggle('playing', s === 1); v.classList.toggle('buf', s === 3);
        if (s === 1) { showBar(); $('.evpsw').classList.remove('on'); }
        if (s === 2 || s === 0) { v.classList.remove('hide'); clearTimeout(hideT); }
        tick();
      },
      onError: (e) => err(e && (e.data === 101 || e.data === 150) ? 'O dono do vídeo não permite exibi-lo fora do YouTube.' : 'Não foi possível reproduzir este vídeo agora.'),
    },
  });
}

/* ---------- API ---------- */
const pend = (window.EmausEv && window.EmausEv.q) || [];
window.EmausEv = { openList, openEvent, mountPlayer, killPlayer, exitFull: () => !!(player && player.exitFull && player.exitFull()) };
pend.forEach(([fn, a]) => { try { window.EmausEv[fn](...a); } catch (e) { console.warn('EmausEv', fn, e); } });
