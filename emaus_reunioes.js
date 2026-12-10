// =====================================================================
// emaus_reunioes.js — REUNIÕES do Emaús: lista (Entrar), Tema (PDF → texto), Pedidos de Oração, Louvor da Noite (letra + vídeo), Resumo em Vídeo.
// Usa as globais do emaus.html: $, rpc, sess, modal, LS, e window.Emaus (go/back/esc/avHTML/me/sp/toMin/mc/forbidden/relogin).
// Banco: emaus_reunioes.sql. O PDF NUNCA vai para o servidor: o texto é extraído aqui (pdf.js) e enviado já estruturado.
// ARQUIVO NO REPOSITÓRIO: ao finalizar, o editor baixa /data/reunioes/AAAA-MM-DD.json (tema + vídeo + louvor; SEM pedidos de oração).
// Reuniões passadas leem esse arquivo (estático, sem egress do Supabase); sem arquivo, vale a lógica antiga (cache do aparelho).
// =====================================================================

const q = (s) => document.querySelector(s);
const H = () => window.Emaus || {};
const TIME = '19h30';
const FIRST_DAY = '2026-12-08';                            // o app começou nesta data: nada anterior aparece na lista
const KEEP = 5;                                           // reuniões guardadas no aparelho
const PDFJS = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
const PDFJS_WORKER = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uid = () => { try { return H().me().id; } catch (_) { return null; } };

const SV = {
  eye: '<svg viewBox="0 0 24 24"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>',
  up: '<svg viewBox="0 0 24 24"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>',
  link: '<svg viewBox="0 0 24 24"><path d="M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3a4 4 0 005.7 5.7l1-1"/></svg>',
  play: '<svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>',
  plus: '<svg viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>',
  edit: '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>',
  candle: '<svg viewBox="0 0 64 64"><path d="M32 6c5 7 7 11 7 15a7 7 0 01-14 0c0-4 2-8 7-15zM22 34h20v22H22zM18 56h28"/></svg>',
};

/* ---------- datas (America/Sao_Paulo) ---------- */
const dayAdd = (iso, n) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const fmtBR = (iso) => iso.slice(8, 10) + '/' + iso.slice(5, 7) + '/' + iso.slice(0, 4);
const WD = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
const wd = (iso) => WD[new Date(iso + 'T12:00:00Z').getUTCDay()];
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
function nextMeeting() {
  const h = H(), mc = h.mc(), t = h.sp(Date.now());
  let ahead = (((mc.dow - t.dow) % 7) + 7) % 7;
  if (ahead === 0 && t.min >= h.toMin(mc.end)) ahead = 7;          // hoje já acabou: a próxima é a da semana que vem
  return dayAdd(t.day, ahead);
}
/* A próxima reunião só aparece na lista a partir da SEXTA-feira 00:00 (Brasília) que antecede a terça (dia da reunião − 4). */
const showTs = (day) => Date.parse(dayAdd(day, -4) + 'T00:00:00-03:00');
const notShown = (day) => !ended(day) && Date.now() < showTs(day);
function allMeetingDays() {   // todas as reuniões desde FIRST_DAY até a próxima (usado só na busca)
  const out = []; let d = nextMeeting(); if (notShown(d)) d = dayAdd(d, -7);
  while (d >= FIRST_DAY && out.length < 200) { out.push(d); d = dayAdd(d, -7); }
  return out;
}
function meetingDays() {      // [próxima reunião, e as 4 anteriores]
  let f = nextMeeting(); if (notShown(f)) f = dayAdd(f, -7);      // antes da sexta, a lista começa na última reunião que já passou
  return [0, 1, 2, 3, 4].map((i) => dayAdd(f, -7 * i)).filter((d) => d >= FIRST_DAY);   // até 5; só chega a 5 quando a 5ª for FIRST_DAY
}
function ended(day) {
  const h = H(), t = h.sp(Date.now());
  return day < t.day || (day === t.day && t.min >= h.toMin(h.mc().end));
}

/* ---------- localStorage: no máximo as 5 últimas reuniões ---------- */
const KEY = 'emaus.rn';
const empty = () => ({ theme: null, theme_name: null, video: null, louvor: null, lver: null, pedidos: [] });
/* Louvor da Noite: { title, video (id ou ''), lyrics } — qualquer origem (servidor, aparelho, repositório) passa por aqui */
const normLouvor = (o) => (o && typeof o.lyrics === 'string' && o.lyrics.trim()
  ? { title: String(o.title || '').slice(0, 120), video: /^[A-Za-z0-9_-]{11}$/.test(o.video || '') ? o.video : '', lyrics: o.lyrics.slice(0, 20000) } : null);
function store() {
  const u = uid();
  try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && u && o.u === u && o.m) return o; } catch (_) {}
  return { u, m: {} };
}
function lsPut(o) {
  for (;;) {
    try { localStorage.setItem(KEY, JSON.stringify(o)); return true; }
    catch (_) { const ks = Object.keys(o.m).sort(); if (ks.length <= 1) return false; delete o.m[ks[0]]; }   // sem espaço: solta a mais antiga
  }
}
const lsGet = (day) => store().m[day] || null;
function lsSave(day, d, fin) {
  if (!uid()) return;
  const o = store();
  o.m[day] = { t: Date.now(), fin: !!fin, d };
  Object.keys(o.m).sort().reverse().slice(KEEP).forEach((k) => delete o.m[k]);   // mais antigas que as 5 últimas saem
  lsPut(o);
}
const roleGet = () => { try { const o = JSON.parse(localStorage.getItem('emaus.role') || 'null'); return !!(o && o.u === uid() && o.e); } catch (_) { return false; } };
const roleSet = (e) => { try { localStorage.setItem('emaus.role', JSON.stringify({ u: uid(), e: !!e })); } catch (_) {} };

/* ---------- arquivo no repositório (/data/reunioes/AAAA-MM-DD.json) ---------- */
const ARCH_DIR = '/data/reunioes/';
const ARCH = {};                                           // day → { t, d } (d = conteúdo ou null se não existe); vale só na sessão
async function archGet(day) {
  const m = ARCH[day];
  if (m && (m.d || Date.now() - m.t < 600000)) return m.d;          // achou: guarda na sessão · não achou: não insiste por 10 min
  if (!navigator.onLine) return m ? m.d : null;
  let d = null;
  try {
    const r = await fetch(ARCH_DIR + day + '.json', { cache: 'no-cache' });   // revalida (304 barato): correções no repositório aparecem
    if (r.ok) {
      const j = await r.json();                            // hospedagem que devolve HTML no lugar do 404 cai no catch
      if (j && j.v === 1 && j.day === day && (Array.isArray(j.theme) || /^[A-Za-z0-9_-]{11}$/.test(j.video || '') || normLouvor(j.louvor))) {
        d = { theme: Array.isArray(j.theme) && j.theme.length ? j.theme : null, theme_name: j.theme_name || null, ver: null, video: j.video || null, louvor: normLouvor(j.louvor), lver: null, pedidos: [] };
      }
    }
  } catch (_) {}
  ARCH[day] = { t: Date.now(), d };
  return d;
}
function saveJSON(obj, name) {
  const b = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(b); a.download = name; a.style.display = 'none';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* ---------- estado da reunião aberta ---------- */
const R = { day: null, d: empty(), fin: false, editor: false };
const callArgs = (extra) => { const s = sess(); return Object.assign({ p_id: s.id, p_token: s.token }, extra); };

function merge(day, r) {           // resposta do servidor → aparelho
  roleSet(r.editor);
  const had = lsGet(day);
  if (r.finished) {                // o servidor já limpou tudo: a cópia do aparelho é a única que resta
    const d = had ? Object.assign({}, had.d, { pedidos: [] }) : empty();   // pedidos de reunião finalizada não são mantidos
    lsSave(day, d, true);
    return { d, fin: true };
  }
  const keep = r.theme_same && had && had.d.theme;          // tema não mudou: usa a cópia do aparelho (não baixa de novo)
  const lkeep = r.louvor_same && had && had.d.louvor;       // louvor não mudou: usa a cópia do aparelho
  const d = { theme: keep ? had.d.theme : (r.theme || null), theme_name: r.theme_name || null, ver: r.ver || null, video: r.video || null,
              louvor: lkeep ? had.d.louvor : normLouvor(r.louvor), lver: r.lver || null, pedidos: r.pedidos || [] };
  lsSave(day, d, false);
  return { d, fin: false };
}
async function fetchDay(day) {
  const had = lsGet(day), args = { p_day: day };
  if (had && !had.fin && had.d.theme && had.d.ver) args.p_ver = had.d.ver;      // só baixa o tema se ele mudou
  if (had && !had.fin && had.d.louvor && had.d.lver) args.p_lver = had.d.lver;   // idem para a letra do louvor
  const r = await rpc('emaus_reuniao_get', callArgs(args));
  return merge(day, r || {});
}
const onForbidden = (e) => { if (H().forbidden && H().forbidden(e)) { H().relogin(); return true; } return false; };

/* guarda uma cópia da reunião atual e da última (quem abrir o app com internet fica com o conteúdo, mesmo que o editor finalize depois) */
let warmT = 0;
async function warm() {
  if (!navigator.onLine || !sess() || Date.now() - warmT < 600000) return;
  warmT = Date.now();
  for (const d of meetingDays().slice(0, 2)) {
    const c = lsGet(d); if (c && c.fin) continue;
    if (ended(d) && await archGet(d)) continue;           // já está arquivada no repositório: não gasta o Supabase
    try { await fetchDay(d); } catch (e) { if (onForbidden(e)) return; }
  }
  if (q('#rvList') && !q('#rvSearch').value.trim()) badges();     // o que acabou de chegar do servidor
}

/* ---------- lista "Entrar" ---------- */
function openList() { q('#rvSearch').value = ''; renderList(); warm(); }
/* ---------- bloqueio das reuniões futuras ----------
   A reunião só abre a partir da segunda-feira 00:00 (Brasília) que antecede a terça. Antes disso o card vai se
   enchendo (esquerda → direita) com um líquido translúcido; o preenchimento começa quando a reunião anterior termina. */
const spTs = (day, hm) => Date.parse(day + 'T' + (hm || '00:00') + ':00-03:00');        // Brasília = UTC-3 (sem horário de verão)
const unlockTs = (day) => spTs(dayAdd(day, -1), '00:00');
const startTs = (day) => showTs(day);                  // o líquido começa a encher quando o card aparece (sexta 00:00)
const isLocked = (day) => !ended(day) && Date.now() < unlockTs(day);
const fillOf = (day) => { const a = startTs(day), b = unlockTs(day); return Math.max(0, Math.min(1, (Date.now() - a) / (b - a))); };
function parts(ms) {
  const t = Math.max(0, ms), s = Math.floor(t / 1000);
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60, ms: t };
}
const cdText = (p) => p.d + 'D ' + p.h + 'H ' + p.m + 'M' + (p.ms < 60000 ? ' ' + p.s + 'S' : '');   // segundos só no último minuto

/* ---------- cards em three.js (um renderer compartilhado; cada card tem o seu canvas 2D) ---------- */
const RV = { T: null, r: null, ok: false, tried: false, raf: 0, items: new Map(), t0: performance.now() };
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

async function rvInit() {
  if (RV.tried) return RV.ok;
  RV.tried = true;
  try {
    const T = await import('three');
    const r = new T.WebGLRenderer({ alpha: false, antialias: false, powerPreference: 'low-power' });
    r.setClearColor(0x000000, 1);
    RV.T = T; RV.r = r; RV.scene = new T.Scene(); RV.cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    RV.mat = new T.ShaderMaterial({
      vertexShader: VS, fragmentShader: FS, depthTest: false, depthWrite: false,
      uniforms: { uRes: { value: new T.Vector2(1, 1) }, uT: { value: 0 }, uFill: { value: 0 }, uMode: { value: 0 }, uDpr: { value: 1 }, uLc: { value: new T.Vector3(1, 1, 1) } },
    });
    RV.scene.add(new T.Mesh(new T.PlaneGeometry(2, 2), RV.mat));
    RV.ok = true;
  } catch (_) { RV.ok = false; }
  return RV.ok;
}
const LC = { past: [0.553, 0.529, 0.604], up: [0.941, 0.835, 0.541] };
function rvDraw(el, now) {                                // desenha o card no seu canvas
  const cv = el.querySelector('canvas.rvcv'); if (!cv) return;
  const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2), W = Math.round(w * dpr), Hh = Math.round(h * dpr);
  const u = RV.mat.uniforms, day = el.dataset.day, lock = el.classList.contains('lock');
  if (RV.r.domElement.width !== W || RV.r.domElement.height !== Hh) RV.r.setSize(W, Hh, false);
  if (cv.width !== W || cv.height !== Hh) { cv.width = W; cv.height = Hh; }
  u.uRes.value.set(w, h); u.uT.value = (now - RV.t0) / 1000 + (+el.dataset.i || 0) * 1.3; u.uDpr.value = dpr;
  u.uMode.value = lock ? 2 : el.classList.contains('past') ? 0 : 1;
  u.uFill.value = lock ? fillOf(day) : 0;
  const c = el.classList.contains('past') ? LC.past : LC.up; u.uLc.value.set(c[0], c[1], c[2]);
  RV.r.render(RV.scene, RV.cam);
  const g = cv.getContext('2d'); g.drawImage(RV.r.domElement, 0, 0, W, Hh);
}
function rvFrame(now) {
  RV.raf = 0;
  const cards = [...document.querySelectorAll('#rvList .rvc.gl')];
  if (!RV.ok || !cards.length || document.hidden || !cards[0].offsetParent) return;
  const animated = cards.some((c) => !c.classList.contains('past'));
  if (animated && now - (RV.last || 0) < 30) { RV.raf = requestAnimationFrame(rvFrame); return; }     // ~30 fps
  RV.last = now;
  for (const c of cards) {
    const key = c.clientWidth + 'x' + c.clientHeight;
    if (!c.classList.contains('past')) rvDraw(c, now);
    else if (c.dataset.k !== key) { rvDraw(c, now); c.dataset.k = key; }               // passadas: só redesenha se o tamanho mudou
  }
  if (animated) RV.raf = requestAnimationFrame(rvFrame);
}
function rvKick() { if (RV.ok && !RV.raf) RV.raf = requestAnimationFrame(rvFrame); }
async function rvAttach() {                               // liga o three.js aos cards recém-desenhados
  const cards = [...document.querySelectorAll('#rvList .rvc')]; if (!cards.length) return;
  if (!(await rvInit())) { cards.forEach((c) => c.classList.add('nogl')); return; }     // sem WebGL: o CSS faz o líquido
  cards.forEach((c) => { c.classList.add('gl'); delete c.dataset.k; });
  rvKick();
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) rvKick(); });
addEventListener('resize', () => { document.querySelectorAll('#rvList .rvc').forEach((c) => delete c.dataset.k); rvKick(); });

/* ---------- cronômetro em tempo real ---------- */
let tickT = 0;
function lockTick() {
  const locks = document.querySelectorAll('#rvList .rvc.lock');
  const now = Date.now();
  let unlocked = false;
  locks.forEach((c) => {
    const day = c.dataset.day, left = unlockTs(day) - now;
    if (left <= 0) { unlocked = true; return; }
    const t = c.querySelector('.rvlk'); if (t) t.textContent = 'Disponível para visualização em ' + cdText(parts(left));
    if (c.classList.contains('nogl')) c.style.setProperty('--fill', (fillOf(day) * 100).toFixed(3) + '%');
  });
  if (lockDay) {                                          // janela "ainda não disponível" aberta: atualiza ao vivo
    const m = q('#md');
    if (m && !m.hidden && q('#mdx')) { const left = unlockTs(lockDay) - now; if (left <= 0) { m.hidden = true; lockDay = null; unlocked = true; } else q('#mdx').textContent = lockMsg(lockDay, left); }
    else lockDay = null;
  }
  if (unlocked && !q('#rvSearch').value.trim()) renderList();                      // chegou a hora: o card destrava na hora
  if (!locks.length && !lockDay) { clearInterval(tickT); tickT = 0; }
}
const startTick = () => { if (!tickT) tickT = setInterval(lockTick, 1000); lockTick(); };

let lockDay = null;
function lockMsg(day, left) {
  const p = parts(left), wk = wd(dayAdd(day, -1)).toLowerCase();
  return 'Essa reunião só estará disponível para visualização em ' + p.d + 'D e ' + p.h + 'H' + (p.d === 0 && p.h === 0 ? ' (' + p.m + 'M)' : '') + '. Ela só poderá ser acessada a partir de ' + wk + ' à meia-noite.';
}
function showLock(day) {
  lockDay = day;
  modal('Reunião ainda não disponível', lockMsg(day, unlockTs(day) - Date.now()), [['Ok', 1]]);
  startTick();
}

/* ---------- cards da lista ---------- */
/* "Tem vídeo": resumo em vídeo da reunião (cópia do aparelho ou arquivo do repositório; as outras o warm/badges descobrem) */
const VID_HTML = '<span class="evv"><svg viewBox="0 0 24 24"><polygon points="6 4 20 12 6 20"/></svg>Tem vídeo</span>';
const hasVid = (d) => { const c = lsGet(d), a = ARCH[d]; return !!((c && c.d && c.d.video) || (a && a.d && a.d.video)); };
function badges() {
  const L = q('#rvList'); if (!L) return;
  L.querySelectorAll('.rvc[data-day]').forEach((el) => {
    const day = el.dataset.day;
    const put = () => { if (!el.querySelector('.evv')) el.querySelector('.rvs').insertAdjacentHTML('afterend', VID_HTML); };
    if (hasVid(day)) return put();
    if (isLocked(day)) return;
    archGet(day).then((a) => { if (a && a.video && el.isConnected) put(); }).catch(() => {});
  });
}
function card(d, i, today, snip) {
  const past = ended(d), lock = isLocked(d);
  const sub = past ? 'Essa reunião já aconteceu' : (d === today ? 'Acontece hoje' : 'Próxima reunião');
  const lk = lock ? '<span class="rvlk">Disponível para visualização em ' + cdText(parts(unlockTs(d) - Date.now())) + '</span>' : '';
  return `<button class="rvc ${past ? 'past' : 'up'}${lock ? ' lock' : ''}" data-day="${d}" data-i="${i}" style="--i:${Math.min(i, 12)};--lc:${past ? '#8d879a' : '#f0d58a'};--fill:${lock ? (fillOf(d) * 100).toFixed(3) : 0}%"${lock ? ' aria-disabled="true"' : ''}>
      <canvas class="rvcv" aria-hidden="true"></canvas>${lock ? '<span class="rvliq" aria-hidden="true"></span>' : ''}
      <span class="rvt"><span class="rvd">${fmtBR(d)}</span><span class="rvh">${TIME}</span></span>
      <span class="rvw">${wd(d)}</span><span class="rvs">${sub}</span>${hasVid(d) ? VID_HTML : ''}${lk}${snip ? `<span class="rvsn">${esc(snip)}</span>` : ''}</button>`;
}
function renderList() {
  const qs = q('#rvSearch').value.trim();
  if (qs) return searchList(qs);
  const today = H().sp(Date.now()).day;
  q('#rvList').innerHTML = meetingDays().map((d, i) => card(d, i, today)).join('');
  rvAttach(); startTick(); badges();
  clearTimeout(showT);                                     // na sexta 00:00 o card da próxima reunião aparece sozinho
  const nx = nextMeeting();
  if (notShown(nx)) showT = setTimeout(() => { if (q('#rvList')) renderList(); }, Math.min(showTs(nx) - Date.now() + 1000, 2147483000));
}
let showT = 0;

/* ---------- busca: pela data ou pelo conteúdo do tema (sem Supabase: cópias do aparelho + arquivos do repositório) ---------- */
const TXT = {};                                            // day → { k, raw, n }  (texto do tema, normalizado)
function themeText(day, d) {
  const th = d && d.theme;
  if (!th || !th.length) return null;
  const k = (d.ver || '') + '|' + th.length + '|' + (d.theme_name || '');
  if (TXT[day] && TXT[day].k === k) return TXT[day];
  const raw = ((d.theme_name || '') + '\n' + th.map((b) => (b.r || []).map((x) => x[0]).join('')).join('\n')).replace(/\s+/g, ' ');
  return (TXT[day] = { k, raw, n: norm(raw) });
}
const dateHit = (day, t) => { const s = fmtBR(day) + ' ' + day; return s.includes(t) || s.includes(t.replace(/[.\-]/g, '/')); };
function snippet(tx, toks) {
  if (!tx || tx.n.length !== tx.raw.length) return '';     // normalização mudou o tamanho: sem trecho (evita cortar no lugar errado)
  let at = -1;
  for (const t of toks) { const i = tx.n.indexOf(t); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return '';
  const a = Math.max(0, at - 45), b = Math.min(tx.raw.length, at + 75);
  return (a > 0 ? '…' : '') + tx.raw.slice(a, b).trim() + (b < tx.raw.length ? '…' : '');
}
let srchTok = 0, srchT = 0;
async function searchList(qs) {
  const tok = ++srchTok, toks = norm(qs).split(/\s+/).filter(Boolean), today = H().sp(Date.now()).day;
  const days = allMeetingDays(), st = store().m;
  const texts = {};                                        // day → texto do tema conhecido
  days.forEach((d) => { const c = st[d]; if (c && c.d) texts[d] = themeText(d, c.d); });
  const paint = (loading) => {
    const hits = [];
    days.forEach((d) => {
      const tx = texts[d] || null;
      if (toks.every((t) => dateHit(d, t) || (tx && tx.n.includes(t)))) {
        const onlyContent = toks.some((t) => !dateHit(d, t));
        hits.push({ d, snip: onlyContent || toks.some((t) => tx && tx.n.includes(t) && !dateHit(d, t)) ? snippet(tx, toks.filter((t) => !dateHit(d, t))) : '' });
      }
    });
    q('#rvList').innerHTML = hits.length ? hits.map((h, i) => card(h.d, i, today, h.snip)).join('')
      : `<div class="evempty">${loading ? 'Buscando…' : 'Nenhuma reunião encontrada.'}</div>`;
    rvAttach(); startTick();
  };
  const need = days.filter((d) => !(texts[d]) && ended(d));    // passadas sem cópia local: lê o arquivo do repositório
  paint(need.length > 0 && navigator.onLine);
  if (!need.length || !navigator.onLine) return;
  for (let i = 0; i < need.length; i += 6) {
    await Promise.all(need.slice(i, i + 6).map(async (d) => { const a = await archGet(d); if (a) texts[d] = themeText(d, a); }));
    if (tok !== srchTok) return;                           // a pessoa mudou o texto: abandona esta busca
  }
  paint(false);
}
q('#rvSearch').addEventListener('input', () => { clearTimeout(srchT); srchT = setTimeout(renderList, 250); });
q('#rvList').addEventListener('click', (e) => {
  const b = e.target.closest('.rvc'); if (!b) return;
  if (isLocked(b.dataset.day)) { showLock(b.dataset.day); return; }                // futura: só avisa
  H().go('reuniao-' + b.dataset.day);
});
q('#rnEntrar').addEventListener('click', () => H().go('reunioes-entrar'));

/* ---------- tela da reunião ---------- */
async function openMeet(day) {
  if (isLocked(day)) { showLock(day); if (H().back) H().back(); return; }          // link direto para reunião que ainda não abriu
  if (R.day !== day) { R.day = day; }
  const c = lsGet(day);
  R.d = c ? c.d : empty(); R.fin = !!(c && c.fin); R.editor = roleGet();
  paintMeet();
  const haveLocal = c && c.fin && (c.d.theme || c.d.video);
  if (ended(day) && !haveLocal) {                          // reunião passada: tenta o arquivo do repositório antes do Supabase
    const a = await archGet(day);
    if (R.day !== day) return;
    if (a) { R.d = a; R.fin = true; R.editor = roleGet(); paintMeet(); if (a.video) loadYT().catch(() => {}); return; }
  }
  if (R.fin || !navigator.onLine || !sess()) return;
  if (R.d.video) loadYT().catch(() => {});                 // deixa o player pronto: o toque no card já toca
  await refresh();
}
async function refresh() {
  const day = R.day; if (!day || !sess() || R.fin) return;   // finalizada: nada novo no servidor
  try {
    const m = await fetchDay(day);
    if (R.day !== day) return;
    R.d = m.d; R.fin = m.fin; R.editor = roleGet();
    paintMeet(); paintMural();
    if (R.d.video) loadYT().catch(() => {});
  } catch (e) { onForbidden(e); }
}
function paintMeet() {
  if (!R.day) return;
  const d = R.d, ed = R.editor, nT = d.theme && d.theme.length, nP = (d.pedidos || []).length;
  q('#rmDate').textContent = wd(R.day) + ' · ' + fmtBR(R.day) + ' · ' + TIME;
  const chip = q('#rmChip');
  if (R.fin) { chip.hidden = false; chip.className = 'rmchip fin'; chip.textContent = 'Reunião finalizada'; }
  else if (ended(R.day)) { chip.hidden = false; chip.className = 'rmchip fin'; chip.textContent = 'Essa reunião já aconteceu'; }
  else chip.hidden = true;
  q('#rmTemaSt').textContent = nT ? (ed ? 'Ver ou enviar PDF' : 'Ler o tema') : (ed ? 'Enviar o PDF' : (R.fin ? 'Não salvo aqui' : 'Ainda não enviado'));
  q('#rmOraSt').textContent = R.fin ? 'Não exibidos' : nP ? nP + (nP === 1 ? ' pedido' : ' pedidos') : 'Nenhum pedido';
  q('#rmLouSt').textContent = d.louvor ? (ed ? 'Ver ou editar' : 'Ver a letra') : (ed ? 'Adicionar a letra' : (R.fin ? 'Não salvo aqui' : 'Ainda não publicado'));
  q('#rmVidSt').textContent = d.video ? (ed ? 'Assistir ou trocar' : 'Assistir') : (ed ? 'Adicionar o link' : (R.fin ? 'Não salvo aqui' : 'Ainda não publicado'));
  q('#rmFinish').hidden = !(ed && !R.fin);
  q('#rnMeet').classList.toggle('rfin', R.fin);
}
const noContent = (what) => modal(what, R.fin ? 'Esta reunião já foi finalizada e este conteúdo não está salvo neste aparelho.' : ended(R.day) ? 'Este conteúdo não está mais disponível para esta reunião.' : 'Este conteúdo ainda não foi publicado para esta reunião.', [['Ok', 1]]);

/* ---------- mini card (opções do editor) ---------- */
function mini(title, opts) {
  const o = q('#rnMini'), box = q('#rnmO');
  q('#rnmT').textContent = title; box.innerHTML = '';
  opts.forEach((op) => {
    const b = document.createElement('button'); b.className = 'rnopt';
    b.innerHTML = op.svg + '<span>' + esc(op.label) + '</span>';
    b.onclick = () => { try { op.fn(); } finally { o.classList.remove('open'); } };   // fn roda no toque (mantém o "gesto" do usuário)
    box.append(b);
  });
  o.classList.add('open');
}
q('#rnMiniX').onclick = () => q('#rnMini').classList.remove('open');
q('#rnMini').addEventListener('click', (e) => { if (e.target.id === 'rnMini') q('#rnMiniX').click(); });

/* =====================================================================
   TEMA — PDF → texto formatado
   ===================================================================== */
async function loadPdfjs() {
  if (window.pdfjsLib) return window.pdfjsLib;
  await new Promise((ok, ko) => { const s = document.createElement('script'); s.src = PDFJS; s.onload = ok; s.onerror = () => ko(new Error('pdfjs_load')); document.head.append(s); });
  const lib = window.pdfjsLib;
  try { lib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(new Blob([`importScripts('${PDFJS_WORKER}');`], { type: 'text/javascript' })); }   // worker de outra origem, via blob
  catch (_) { lib.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; }
  return lib;
}

const MARK = /^\s*([•●▪■◦·∙\-–—*]|\d{1,3}[.)]|[a-zA-Z][.)])\s+/;
const BUL = /^[•●▪■◦·∙\-–—*]$/;
function stripPrefix(runs, n) {
  const out = runs.map((r) => ({ s: r.s, b: r.b }));
  while (n > 0 && out.length) { const r = out[0]; if (r.s.length <= n) { n -= r.s.length; out.shift(); } else { r.s = r.s.slice(n); n = 0; } }
  return out;
}

async function pdfToBlocks(file) {
  const lib = await loadPdfjs();
  const pdf = await lib.getDocument({ data: await file.arrayBuffer() }).promise;
  const NP = pdf.numPages;
  if (NP > 150) throw new Error('too_many_pages');
  const all = [];
  for (let n = 1; n <= NP; n++) {
    const page = await pdf.getPage(n), vp = page.getViewport({ scale: 1 });
    try { await page.getOperatorList(); } catch (_) {}            // carrega as fontes (dá o nome real: Bold, Black...)
    const tc = await page.getTextContent(), bc = {};
    const isBold = (fn) => {
      if (fn in bc) return bc[fn];
      let nm = ''; try { if (page.commonObjs.has(fn)) { const o = page.commonObjs.get(fn); nm = (o && o.name) || ''; } } catch (_) {}
      const st = tc.styles && tc.styles[fn]; nm += ' ' + ((st && st.fontFamily) || '');
      return (bc[fn] = /bold|black|heavy|semibold|demi|extra ?b/i.test(nm));
    };
    const its = [];
    for (const i of tc.items) {
      if (typeof i.str !== 'string' || !i.str.length) continue;
      its.push({ s: i.str, x: i.transform[4], y: i.transform[5], w: i.width || 0, h: Math.abs(i.transform[3]) || i.height || 10, b: isBold(i.fontName) });
    }
    its.sort((a, b) => b.y - a.y);
    const rows = [];
    for (const it of its) {                                       // agrupa em linhas pela altura (y)
      const last = rows[rows.length - 1];
      if (last && Math.abs(last.y - it.y) <= Math.max(1.5, Math.min(last.h, it.h) * 0.4)) last.it.push(it);
      else rows.push({ y: it.y, h: it.h, it: [it] });
    }
    for (const row of rows) {
      row.it.sort((a, b) => a.x - b.x);
      const runs = []; let prevEnd = null, prevS = '', h = 0, x = Infinity;
      for (const it of row.it) {
        let s = it.s;
        if (prevEnd !== null && it.x - prevEnd > it.h * 0.18 && !/\s$/.test(prevS) && !/^\s/.test(s)) s = ' ' + s;
        prevEnd = it.x + it.w; prevS = it.s;
        if (it.s.trim()) { h = Math.max(h, it.h); x = Math.min(x, it.x); }
        const last = runs[runs.length - 1];
        if (last && (last.b === it.b || !s.trim())) last.s += s; else runs.push({ s, b: it.b });
      }
      const text = runs.map((r) => r.s).join('');
      if (!text.trim()) continue;
      all.push({ pg: n, y: row.y, top: vp.height - row.y, pgH: vp.height, h: h || row.h, x: isFinite(x) ? x : 0, runs, text,
                 bold: runs.filter((r) => r.s.trim()).every((r) => r.b) });
    }
  }
  try { pdf.destroy(); } catch (_) {}

  /* remove números de página e cabeçalhos/rodapés repetidos */
  const zone = (l) => (l.top < l.pgH * 0.07 ? 't' : l.top > l.pgH * 0.93 ? 'b' : '');
  const key = (l) => zone(l) + l.text.replace(/\d+/g, '#').trim().toLowerCase();
  const cnt = {};
  all.forEach((l) => { if (zone(l)) (cnt[key(l)] = cnt[key(l)] || new Set()).add(l.pg); });
  const rep = NP >= 3 ? Math.max(2, Math.ceil(NP * 0.5)) : 99;
  const lines = all.filter((l) => {
    if (!zone(l)) return true;
    const t = l.text.trim();
    if (/^\W*\d+\W*$/.test(t) || /^(p[áa]g(ina)?\.?\s*)?\d+\s*(\/|de)\s*\d+$/i.test(t)) return false;
    return cnt[key(l)].size < rep;
  });
  if (lines.reduce((a, l) => a + l.text.trim().length, 0) < 20) throw new Error('no_text');

  /* tamanho do corpo = o mais usado (por nº de letras) */
  const hist = {};
  lines.forEach((l) => { const k = Math.round(l.h * 2) / 2; hist[k] = (hist[k] || 0) + l.text.length; });
  const body = +Object.keys(hist).sort((a, b) => hist[b] - hist[a])[0] || 12;
  const long = lines.filter((l) => l.text.length > 30).map((l) => l.x);
  const lm = long.length ? Math.min(...long) : 0;

  const cls = (l) => {
    const r = l.h / body, t = l.text.trim();
    if (r >= 1.55) return 'h1';
    if (r >= 1.3) return 'h2';
    if (r >= 1.12) return 'h3';
    const m = MARK.exec(l.text);
    if (m) return (/^\d/.test(m[1]) && l.bold && t.length <= 70) ? 'h3' : 'li';
    if (l.bold && t.length >= 2 && t.length <= 70 && !/[.,;]$/.test(t)) return 'h3';
    if (t.length >= 3 && t.length <= 60 && t === t.toUpperCase() && /[A-ZÀ-Ú]{3}/.test(t)) return 'h3';
    return 'p';
  };

  const blocks = []; let prev = null;
  for (const l of lines) {
    const t = cls(l), dy = prev && prev.pg === l.pg ? prev.y - l.y : null, b = blocks[blocks.length - 1];
    let join = false;
    if (prev && b) {
      const endsSentence = /[.!?:;"”)]\s*$/.test(b.plain);
      if (t === 'p' && b.t === 'p') {
        if (dy !== null) join = dy <= prev.h * 1.75 && !(l.x - lm > l.h * 1.2 && /[.!?]\s*$/.test(b.plain));
        else join = !endsSentence;                                   // virou de página no meio da frase
      } else if (t === 'p' && b.t === 'li' && dy !== null && dy <= prev.h * 1.75 && l.x > b.x + 1) join = true;   // continuação do item
      else if (t === b.t && /^h/.test(t) && dy !== null && dy <= prev.h * 1.7) join = true;                     // título em 2 linhas
    }
    const runs = l.runs.map((r) => ({ s: r.s, b: r.b }));
    if (join) {
      const lastR = b.r[b.r.length - 1];
      if (/^h/.test(t)) lastR.s += ' ';
      else if (/-$/.test(b.plain) && /^[a-zà-ú]/.test(runs[0].s.trimStart())) lastR.s = lastR.s.replace(/-$/, '');
      else lastR.s += ' ';
      runs.forEach((r) => b.r.push(r));
      b.plain = b.r.map((r) => r.s).join('');
    } else {
      const nb = { t, x: l.x, r: runs, plain: l.text };
      if (t === 'li') {
        const m = MARK.exec(l.text);
        nb.k = BUL.test(m[1]) ? '•' : m[1];
        nb.r = stripPrefix(runs, m[0].length);
      } else if (/^h/.test(t)) nb.r = [{ s: l.text, b: 0 }];
      nb.plain = nb.r.map((r) => r.s).join('');
      blocks.push(nb);
    }
    prev = l;
  }

  const out = [];
  for (const b of blocks) {
    const rs = [];
    for (const r of b.r) {
      const s = r.s.replace(/\s+/g, ' ');
      const last = rs[rs.length - 1];
      if (last && last[1] === (r.b ? 1 : 0)) last[0] += s; else rs.push([s, r.b ? 1 : 0]);
    }
    if (rs.length) { rs[0][0] = rs[0][0].replace(/^\s+/, ''); rs[rs.length - 1][0] = rs[rs.length - 1][0].replace(/\s+$/, ''); }
    const r2 = rs.filter((x) => x[0]).map((x) => (x[1] ? x : [x[0]]));
    if (!r2.length) continue;
    const o = { t: b.t, r: r2 }; if (b.k) o.k = b.k;
    out.push(o);
  }
  if (!out.length) throw new Error('no_text');
  if (JSON.stringify(out).length > 380000) throw new Error('too_big');
  return out;
}

function renderTheme(blocks) {
  return blocks.map((b, i) => {
    const inner = b.r.map((x) => (x[1] ? '<strong>' + esc(x[0]) + '</strong>' : esc(x[0]))).join(''), d = ' data-i="' + i + '"';
    switch (b.t) {
      case 'h1': return '<h1' + d + '>' + inner + '</h1>';
      case 'h2': return '<h2' + d + '>' + inner + '</h2>';
      case 'h3': return '<h3' + d + '>' + inner + '</h3>';
      case 'li': return '<div class="tli"' + d + '><span class="tk">' + esc(b.k || '•') + '</span><span>' + inner + '</span></div>';
      default: return '<p' + d + '>' + inner + '</p>';
    }
  }).join('');
}

/* posição de leitura: guarda o bloco (e a fração dele) que está no topo — vale mesmo se mudar o tamanho da letra ou a tela.
   Fica no localStorage por reunião (5 últimas), então volta ao ponto certo ao trocar de tela ou fechar o app. */
const POSK = 'emaus.rn.pos';
const posAll = () => { try { const o = JSON.parse(localStorage.getItem(POSK) || 'null'); if (o && o.u === uid() && o.m) return o; } catch (_) {} return { u: uid(), m: {} }; };
const posKey = () => (R.d.ver || 0) + ':' + ((R.d.theme && R.d.theme.length) || 0);   // tema novo = começa do topo
function posSave() {
  if (!R.day || !uid() || !q('#rnTema').classList.contains('open')) return;
  const sc = q('#tmScroll'), body = q('#tmBody'), st = sc.scrollTop, o = posAll();
  if (st <= 2) delete o.m[R.day];
  else {
    for (const el of body.children) {
      const top = body.offsetTop + el.offsetTop, h = el.offsetHeight || 1;
      if (top + h > st + 1) { o.m[R.day] = { i: +el.dataset.i, o: Math.max(0, Math.min(1, (st - top) / h)), k: posKey() }; break; }
    }
  }
  Object.keys(o.m).sort().reverse().slice(KEEP).forEach((k) => delete o.m[k]);
  try { localStorage.setItem(POSK, JSON.stringify(o)); } catch (_) {}
}
function posRestore() {
  const p = posAll().m[R.day], sc = q('#tmScroll'), body = q('#tmBody');
  if (!p || p.k !== posKey()) return;
  const el = body.children[p.i]; if (!el || +el.dataset.i !== p.i) return;
  sc.scrollTop = body.offsetTop + el.offsetTop + p.o * el.offsetHeight;
}
let posT = 0;
q('#tmScroll').addEventListener('scroll', () => { clearTimeout(posT); posT = setTimeout(posSave, 300); }, { passive: true });
document.addEventListener('visibilitychange', () => { if (document.hidden) posSave(); });
addEventListener('pagehide', posSave);

/* leitor do tema (fonte A− / A+) */
const FS_MIN = 14, FS_MAX = 34;
let fs = (() => { const n = parseInt(LS.get('emaus.rn.fs'), 10); return n >= FS_MIN && n <= FS_MAX ? n : 19; })();
function fsApply(n) {
  const open = q('#rnTema').classList.contains('open'); if (open) posSave();
  fs = Math.max(FS_MIN, Math.min(FS_MAX, n)); LS.set('emaus.rn.fs', String(fs));
  q('#tmBody').style.setProperty('--rfs', fs + 'px');
  q('#tmSz').textContent = Math.round(fs / 19 * 100) + '%';
  q('#tmMinus').disabled = fs <= FS_MIN; q('#tmPlus').disabled = fs >= FS_MAX;
  if (open) posRestore();
}
q('#tmMinus').onclick = () => fsApply(fs - 2);
q('#tmPlus').onclick = () => fsApply(fs + 2);
q('#tmClose').onclick = () => { posSave(); q('#rnTema').classList.remove('open'); };

function viewTheme() {
  const th = R.d.theme;
  if (!th || !th.length) return noContent('Tema da reunião');
  q('#tmName').textContent = R.d.theme_name || 'Tema da reunião';
  q('#tmBody').innerHTML = renderTheme(th);
  fsApply(fs);
  q('#rnTema').classList.add('open');
  q('#tmScroll').scrollTop = 0;
  posRestore();
}
function themeClick() {
  if (R.editor) {
    return mini('Tema da reunião', [
      { label: 'Ver', svg: SV.eye, fn: viewTheme },
      { label: 'Fazer upload', svg: SV.up, fn: () => q('#rnPdf').click() },
    ]);
  }
  viewTheme();
}
q('#rmTema').addEventListener('click', themeClick);

const hideMd = () => { q('#md').hidden = true; };
q('#rnPdf').addEventListener('change', async (e) => {
  const f = e.target.files && e.target.files[0]; e.target.value = '';
  if (!f) return;
  if (!/\.pdf$/i.test(f.name) && !/pdf/i.test(f.type)) return modal('Arquivo inválido', 'Escolha um arquivo PDF.', [['Ok', 1]], 'err');
  if (f.size > 20 * 1024 * 1024) return modal('PDF muito grande', 'Escolha um PDF de até 20 MB.', [['Ok', 1]], 'err');
  if (!navigator.onLine) return modal('Sem conexão', 'Conecte-se à internet para enviar o tema.', [['Ok', 1]], 'err');
  const day = R.day;
  modal('Lendo o PDF…', 'Extraindo e formatando o texto. Isso pode levar alguns segundos.', [], 'spin');
  let blocks;
  try { blocks = await pdfToBlocks(f); }
  catch (err) {
    hideMd();
    const m = String(err && err.message);
    return modal('Não foi possível ler o PDF',
      m === 'no_text' ? 'Este PDF não tem texto selecionável (parece ser uma imagem digitalizada). Exporte o tema como PDF a partir do Word/Docs e tente de novo.'
      : m === 'too_big' ? 'O texto deste PDF é grande demais. Divida o tema em partes menores.'
      : m === 'too_many_pages' ? 'O PDF tem páginas demais (máximo de 150).'
      : m === 'pdfjs_load' ? 'Não consegui carregar o leitor de PDF. Verifique a internet e tente de novo.'
      : 'O arquivo está corrompido ou protegido. Tente exportar o PDF de novo.', [['Ok', 1]], 'err');
  }
  const name = f.name.replace(/\.pdf$/i, '').slice(0, 120);
  if (R.fin && R.day === day) {                            // finalizada: não vai ao servidor; fica no aparelho e vira arquivo
    hideMd();
    R.d.theme = blocks; R.d.theme_name = name; R.d.pedidos = []; lsSave(day, R.d, true); paintMeet();
    await exportMeet(day);
    return;
  }
  try {
    const r = await rpc('emaus_reuniao_set_theme', callArgs({ p_day: day, p_name: name, p_theme: blocks }));
    hideMd();
    if (r && r.status === 'finished') return modal('Reunião finalizada', 'Esta reunião já foi finalizada: não dá mais para enviar o tema.', [['Ok', 1]], 'err');
    if (R.day === day) { R.d.theme = blocks; R.d.theme_name = name; R.d.ver = (r && r.ver) || null; lsSave(day, R.d, false); paintMeet(); }
    await modal('Tema enviado!', 'O texto foi extraído e já está disponível para todos.', [['Ver agora', 1]], 'ok');
    if (R.day === day) viewTheme();
  } catch (err) {
    hideMd();
    if (onForbidden(err)) return;
    modal(/forbidden|42501/i.test(String(err && err.message)) ? 'Sem permissão' : 'Não foi possível enviar',
      /forbidden|42501/i.test(String(err && err.message)) ? 'Só editores podem enviar o tema.' : 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err');
  }
});

/* =====================================================================
   PEDIDOS DE ORAÇÃO — mural
   ===================================================================== */
const canPost = () => !R.fin && !ended(R.day);
const PEN = '<svg viewBox="0 0 24 24"><path d="M4 20h4L19 9a2.8 2.8 0 00-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>';
const TRASH = '<svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6M9 6V4a1 1 0 011-1h4a1 1 0 011 1v2"/></svg>';
function paintMural() {
  if (!R.day) return;
  const ps = R.d.pedidos || [], me = uid(), h = H();
  q('#orSub').textContent = wd(R.day) + ' · ' + fmtBR(R.day);
  q('#orNew').hidden = !canPost();
  q('#orGrid').innerHTML = ps.length ? ps.map((p, i) => {
    const mine = p.member_id === me, when = new Date(+p.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    const del = !R.fin && (mine || R.editor) ? `<button class="prx" data-del="${esc(p.id)}" aria-label="Apagar pedido">${TRASH}</button>` : '';
    const edt = !R.fin && mine ? `<button class="prx pre" data-edit="${esc(p.id)}" aria-label="Editar pedido">${PEN}</button>` : '';
    const vis = p.membro === false;
    return `<article class="pr${mine ? ' mine' : ''}" style="--i:${Math.min(i, 14)}"><div class="prh">
      <span class="prav" data-fu="${esc(p.member_id)}" data-prof="${esc(p.member_id)}" role="link" tabindex="0" aria-label="Ver perfil de ${esc(p.name)}">${h.avHTML(p.name, p.avatar_url, 100)}</span>
      <span class="prm"><span class="prn" data-fn="${esc(p.member_id)}" data-prof="${esc(p.member_id)}" role="link">${esc(p.name)}</span><span class="rl prr ${vis ? 'vis' : 'mem'}">${vis ? 'Visitante' : 'Membro do Emaús'}</span><span class="prt">${when}</span></span>${edt}${del}</div>
      <p class="prb">${esc(p.body)}</p></article>`;
  }).join('') : `<div class="orempty">${SV.candle}${R.fin ? 'Não há pedidos salvos neste aparelho para esta reunião.' : 'Ainda não há pedidos de oração.<br>Seja o primeiro a compartilhar o seu.'}</div>`;
}
function openMural() { paintMural(); q('#rnOra').classList.add('open'); q('#rnOra').scrollTop = 0; refresh(); }
q('#rmOra').addEventListener('click', () => {
  if (R.fin) return modal('Pedidos de oração', 'Os pedidos de oração de reuniões passadas não são exibidos. Eles ficam disponíveis só até a reunião ser finalizada.', [['Ok', 1]]);
  openMural();
});
q('#orClose').onclick = () => q('#rnOra').classList.remove('open');

/* abrir o perfil ao tocar no avatar ou no nome: fecha o mural (o "voltar" do aparelho trata janelas por popstate) e só então navega */
function openProfileFromMural(id) {
  let done = false;
  const go = () => { if (done) return; done = true; removeEventListener('popstate', go); setTimeout(() => H().go('perfil-' + id), 0); };
  addEventListener('popstate', go); setTimeout(go, 400);
  q('#orClose').click();
}
q('#orGrid').addEventListener('click', (e) => {
  const p = e.target.closest('[data-prof]'); if (!p || !p.dataset.prof) return;
  openProfileFromMural(p.dataset.prof);
});
q('#orGrid').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const p = e.target.closest('[data-prof]'); if (!p) return;
  e.preventDefault(); openProfileFromMural(p.dataset.prof);
});

q('#orGrid').addEventListener('click', async (e) => {
  const ed = e.target.closest('[data-edit]');
  if (ed) { const it = (R.d.pedidos || []).find((x) => x.id === ed.dataset.edit); if (it) openPedido(it); return; }
  const b = e.target.closest('[data-del]'); if (!b) return;
  const ok = await modal('Apagar pedido', 'Deseja apagar este pedido de oração?', [['Cancelar', 0, 'sec'], ['Apagar', 1]]);
  if (ok !== 1) return;
  try { await rpc('emaus_pedido_del', callArgs({ p_pedido: b.dataset.del })); await refresh(); }
  catch (err) { if (!onForbidden(err)) modal('Não foi possível apagar', 'Tente de novo em instantes.', [['Ok', 1]], 'err'); }
});

/* novo pedido */
const ped = q('#pedTxt');
const pedUpd = () => { q('#pedCnt').textContent = ped.value.length + '/400'; q('#pedSend').disabled = !ped.value.trim(); };
ped.addEventListener('input', pedUpd);
let editId = null;          // null = novo pedido; senão, o id do pedido que está sendo editado
function openPedido(item) {
  editId = item ? item.id : null;
  q('#rnPed .ct').textContent = item ? 'Editar pedido' : 'Fazer pedido';
  q('#pedSend').textContent = item ? 'Salvar' : 'Enviar';
  ped.value = item ? item.body : ''; q('#pedErr').textContent = ''; pedUpd();
  q('#rnPed').classList.add('open'); setTimeout(() => { ped.focus(); const n = ped.value.length; try { ped.setSelectionRange(n, n); } catch (_) {} }, 200);
}
q('#orNew').addEventListener('click', () => openPedido(null));
q('#pedX').onclick = () => q('#rnPed').classList.remove('open');
q('#pedNo').onclick = () => q('#pedX').click();
q('#pedSend').addEventListener('click', async () => {
  const txt = ped.value.trim(); if (!txt) return;
  if (!navigator.onLine) { q('#pedErr').textContent = 'Sem internet. Conecte-se para enviar o pedido.'; return; }
  const b = q('#pedSend'); b.classList.add('busy'); q('#pedErr').textContent = '';
  if (editId) {
    try {
      const r = await rpc('emaus_pedido_edit', callArgs({ p_pedido: editId, p_body: txt }));
      b.classList.remove('busy');
      if (r && r.status === 'none') { q('#pedErr').textContent = 'Este pedido não existe mais.'; await refresh(); return; }
      if (!r || r.status !== 'ok') { q('#pedErr').textContent = 'Esta reunião foi finalizada: não dá mais para editar.'; return; }
      q('#pedX').click(); await refresh();
    } catch (err) {
      b.classList.remove('busy');
      if (!onForbidden(err)) q('#pedErr').textContent = 'Não foi possível salvar agora. Tente de novo.';
    }
    return;
  }
  try {
    const r = await rpc('emaus_pedido_add', callArgs({ p_day: R.day, p_body: txt }));
    b.classList.remove('busy');
    if (r && r.status === 'limit') { q('#pedErr').textContent = 'Você já fez 3 pedidos nesta reunião. Apague um para fazer outro.'; return; }
    if (!r || r.status !== 'ok') { q('#pedErr').textContent = 'Os pedidos desta reunião estão encerrados.'; return; }
    q('#pedX').click(); await refresh();
  } catch (err) {
    b.classList.remove('busy');
    if (!onForbidden(err)) q('#pedErr').textContent = 'Não foi possível enviar agora. Tente de novo.';
  }
});

/* =====================================================================
   LOUVOR DA NOITE — título + letra (alinhada à esquerda) + vídeo opcional no topo (player das Eventos) sobre o palco das cifras
   ===================================================================== */
const LB = /^(?:\[[^\]]{1,40}\]|[\[(]?\s*(?:pr[eé][\s-]*)?(?:refr[aã]o|coro|ponte|verso|estrofe|intro(?:du[cç][aã]o)?|final|solo|interl[uú]dio|instrumental|bridge|chorus|verse|tag|outro)\s*\d*\s*[\])]?\s*:?\s*(?:\(?\s*\d+\s*x\s*\)?)?)$/i;
function lyricsHTML(text) {                                // estrofes = blocos separados por linha em branco; [Refrão] etc. viram rótulos
  return String(text || '').replace(/\r/g, '').split(/\n[ \t]*\n+/).map((b) => {
    const ls = b.split('\n').map((x) => x.replace(/\s+$/, '')).filter((x) => x.trim());
    if (!ls.length) return '';
    return '<div class="lvst">' + ls.map((ln) => {
      const t = ln.trim();
      return LB.test(t) ? '<div class="lvlb">' + esc(t.replace(/^\[\s*(.*?)\s*\]$/, '$1').replace(/^\(\s*(.*?)\s*\)$/, '$1').replace(/\s*:$/, '')) + '</div>' : '<div class="lvl">' + esc(ln) + '</div>';
    }).join('') + '</div>';
  }).join('');
}
const LV_MIN = 14, LV_MAX = 36;
let lvs = (() => { const n = parseInt(LS.get('emaus.lv.fs'), 10); return n >= LV_MIN && n <= LV_MAX ? n : 20; })();
function lvApply(n) {
  lvs = Math.max(LV_MIN, Math.min(LV_MAX, n)); LS.set('emaus.lv.fs', String(lvs));
  q('#lvBody').style.setProperty('--lfs', lvs + 'px');
  q('#lvSz').textContent = Math.round(lvs / 20 * 100) + '%';
  q('#lvMinus').disabled = lvs <= LV_MIN; q('#lvPlus').disabled = lvs >= LV_MAX;
}
q('#lvMinus').onclick = () => lvApply(lvs - 2);
q('#lvPlus').onclick = () => lvApply(lvs + 2);
q('#lvClose').onclick = () => q('#rnLouv').classList.remove('open');
/* qualquer caminho que feche a janela (botão, voltar do aparelho, rota): para o vídeo e desliga o palco */
new MutationObserver(() => {
  if (q('#rnLouv').classList.contains('open')) return;
  const E = window.EmausEv; if (E && E.killPlayer) E.killPlayer();
  const F = window.EmausLouvorFX; if (F) F.stop();
}).observe(q('#rnLouv'), { attributes: true, attributeFilter: ['class'] });

function viewLouvor() {
  const l = R.d.louvor;
  if (!l) return noContent('Louvor da Noite');
  q('#lvBody').innerHTML = (l.video ? '<div class="lvpl" id="lvPl"></div>' : '') +
    '<h1 class="lvh">' + esc(l.title || 'Louvor da Noite') + '</h1><div class="lvly">' + lyricsHTML(l.lyrics) + '</div>';
  lvApply(lvs);
  q('#rnLouv').classList.add('open');
  q('#lvScroll').scrollTop = 0;
  const F = window.EmausLouvorFX; if (F) F.start(q('#lvStage'), q('#lvScroll'));
  const E = window.EmausEv;
  if (l.video && E && E.mountPlayer) E.mountPlayer(l.video, l.title || 'Louvor da Noite', q('#lvPl'), q('#rnLouv'));   // NÃO começa sozinho
}
q('#rmLou').addEventListener('click', () => {
  if (R.editor) {
    return mini('Louvor da Noite', [
      { label: 'Ver', svg: SV.eye, fn: viewLouvor },
      { label: R.d.louvor ? 'Editar' : 'Adicionar', svg: R.d.louvor ? SV.edit : SV.plus, fn: openLouvForm },
    ]);
  }
  viewLouvor();
});

/* formulário do editor */
const lfT = q('#lvfTitle'), lfV = q('#lvfVid'), lfX = q('#lvfTxt');
const lfCnt = () => { q('#lvfCnt').textContent = lfX.value.length + '/6000'; };
lfX.addEventListener('input', lfCnt);
function openLouvForm() {
  if (!R.editor) return;
  const l = R.d.louvor;
  q('#lvfT').textContent = l ? 'Editar louvor' : 'Adicionar louvor';
  lfT.value = l ? l.title : ''; lfV.value = l && l.video ? 'https://youtu.be/' + l.video : ''; lfX.value = l ? l.lyrics : '';
  q('#lvfErr').textContent = ''; lfCnt(); q('#lvForm').classList.add('open');
  setTimeout(() => lfT.focus(), 200);
}
q('#lvfX').onclick = () => q('#lvForm').classList.remove('open');
q('#lvfNo').onclick = () => q('#lvfX').click();
q('#lvForm').addEventListener('click', (e) => { if (e.target.id === 'lvForm') q('#lvfX').click(); });
q('#lvfOk').addEventListener('click', async () => {
  const err = (m) => { q('#lvfErr').textContent = m; };
  const title = lfT.value.trim(), raw = lfV.value.trim(), lyrics = lfX.value.replace(/\r/g, '').trim(), day = R.day;
  const had = R.d.louvor;
  if (!title && !raw && !lyrics) {                         // tudo em branco: remover o louvor
    if (!had) return err('Escreva o título e a letra da música.');
    const ok = await modal('Remover louvor', 'Os campos em branco removem o louvor desta reunião. Deseja remover?', [['Cancelar', 0, 'sec'], ['Remover', 1]]);
    if (ok !== 1) return;
  } else {
    if (!title) return err('Escreva o título da música.');
    if (!lyrics) return err('Escreva a letra da música.');
  }
  const vid = raw ? ytId(raw) : '';
  if (raw && !vid) return err('Cole um link válido do YouTube (youtube.com/watch?v=… ou youtu.be/…).');
  const next = title || lyrics ? { title, video: vid || '', lyrics } : null;
  if (R.fin) {                                             // finalizada: só local + arquivo atualizado
    R.d.louvor = next; R.d.pedidos = []; lsSave(day, R.d, true); paintMeet(); q('#lvfX').click();
    await exportMeet(day);
    return;
  }
  if (!navigator.onLine) return err('Sem internet. Conecte-se para salvar o louvor.');
  const b = q('#lvfOk'); b.classList.add('busy'); err('');
  try {
    const r = await rpc('emaus_reuniao_set_louvor', callArgs({ p_day: day, p_title: title, p_video: vid || '', p_lyrics: lyrics }));
    b.classList.remove('busy');
    if (r && r.status === 'finished') return err('Esta reunião já foi finalizada: não dá mais para editar.');
    if (!r || r.status !== 'ok') return err('Não foi possível salvar agora.');
    if (R.day === day) { R.d.louvor = next; R.d.lver = (r && r.lver) || null; lsSave(day, R.d, false); paintMeet(); }
    q('#lvfX').click();
    const c = await modal(next ? (had ? 'Louvor atualizado!' : 'Louvor publicado!') : 'Louvor removido', next ? 'A letra já está disponível para todos.' : 'O louvor foi removido desta reunião.', next ? [['Ver agora', 1]] : [['Ok', 1]], 'ok');
    if (next && c === 1 && R.day === day) viewLouvor();
  } catch (e) {
    b.classList.remove('busy');
    if (onForbidden(e)) return;
    err(/forbidden|42501/i.test(String(e && e.message)) ? 'Só editores podem editar o louvor.' : /function|schema|not find/i.test(String(e && e.message)) ? 'O servidor ainda não aceita o louvor (falta atualizar o SQL).' : 'Não foi possível salvar agora. Tente de novo.');
  }
});

/* =====================================================================
   RESUMO EM VÍDEO — link do YouTube (curto ou longo) + player próprio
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

q('#rmVid').addEventListener('click', () => {
  if (R.editor) {
    return mini('Resumo em vídeo', [
      { label: 'Ver', svg: SV.play, fn: openVideo },
      { label: R.d.video ? 'Trocar link' : 'Adicionar link', svg: SV.link, fn: openLink },
    ]);
  }
  openVideo();
});

/* editor mexeu numa reunião JÁ FINALIZADA (só existe no aparelho/repositório): baixa o arquivo atualizado para ir ao repositório */
async function exportMeet(day) {
  const d = R.d, name = day + '.json';
  const file = { v: 1, kind: 'reuniao', day, theme_name: d.theme_name || null, theme: d.theme || null, video: d.video || null, louvor: d.louvor || null };
  saveJSON(file, name);
  for (;;) {
    const c = await modal('Arquivo baixado', 'O conteúdo foi atualizado neste aparelho. Guarde “' + name + '” em data/reunioes/ do repositório (substituindo o anterior) para todos verem a versão nova.', [['Baixar de novo', 2, 'sec'], ['Ok', 1]]);
    if (c === 2) { saveJSON(file, name); continue; }
    break;
  }
}
function openLink() {
  q('#lnkIn').value = R.d.video ? 'https://youtu.be/' + R.d.video : ''; q('#lnkErr').textContent = '';
  q('#rnLink').classList.add('open'); setTimeout(() => q('#lnkIn').focus(), 200);
}
q('#lnkX').onclick = () => q('#rnLink').classList.remove('open');
q('#lnkNo').onclick = () => q('#lnkX').click();
async function removeVideo() {                             // link deixado em branco: apaga o vídeo da reunião
  const day = R.day;
  const ok = await modal('Remover vídeo', 'O link em branco remove o resumo em vídeo desta reunião. Deseja remover?', [['Cancelar', 0, 'sec'], ['Remover', 1]]);
  if (ok !== 1) return;
  const b = q('#lnkYes');
  if (R.fin) {                                             // finalizada: só local + arquivo atualizado
    R.d.video = null; R.d.pedidos = []; lsSave(day, R.d, true); paintMeet(); q('#lnkX').click();
    await exportMeet(day);
    return;
  }
  if (!navigator.onLine) { q('#lnkErr').textContent = 'Sem internet. Conecte-se para remover o vídeo.'; return; }
  b.classList.add('busy'); q('#lnkErr').textContent = '';
  try {
    const r = await rpc('emaus_reuniao_set_video', callArgs({ p_day: day, p_video: '' }));
    b.classList.remove('busy');
    if (r && r.status === 'finished') { q('#lnkErr').textContent = 'Esta reunião já foi finalizada.'; return; }
    if (R.day === day) { R.d.video = null; lsSave(day, R.d, false); paintMeet(); }
    q('#lnkX').click();
    modal('Vídeo removido', 'O resumo em vídeo foi removido desta reunião.', [['Ok', 1]], 'ok');
  } catch (err) {
    b.classList.remove('busy');
    if (!onForbidden(err)) q('#lnkErr').textContent = /forbidden|42501|invalid/i.test(String(err && err.message)) ? 'O servidor ainda não aceita remover vídeo (falta atualizar o SQL).' : 'Não foi possível remover agora. Tente de novo.';
  }
}
q('#lnkYes').addEventListener('click', async () => {
  const raw = q('#lnkIn').value.trim();
  if (!raw && R.d.video) return removeVideo();
  const id = ytId(raw);
  if (!id) { q('#lnkErr').textContent = 'Cole um link válido do YouTube (youtube.com/watch?v=… ou youtu.be/…).'; return; }
  if (!navigator.onLine) { q('#lnkErr').textContent = 'Sem internet. Conecte-se para salvar o link.'; return; }
  const b = q('#lnkYes'), day = R.day; b.classList.add('busy'); q('#lnkErr').textContent = '';
  if (R.fin) {                                             // finalizada: só local + arquivo
    b.classList.remove('busy');
    R.d.video = id; R.d.pedidos = []; lsSave(day, R.d, true); paintMeet(); q('#lnkX').click();
    await exportMeet(day);
    return;
  }
  try {
    const r = await rpc('emaus_reuniao_set_video', callArgs({ p_day: day, p_video: id }));
    b.classList.remove('busy');
    if (r && r.status === 'finished') { q('#lnkErr').textContent = 'Esta reunião já foi finalizada.'; return; }
    if (R.day === day) { R.d.video = id; lsSave(day, R.d, false); paintMeet(); loadYT().catch(() => {}); }
    q('#lnkX').click();
    modal('Vídeo publicado!', 'O resumo em vídeo já está disponível para todos.', [['Ok', 1]], 'ok');
  } catch (err) {
    b.classList.remove('busy');
    if (!onForbidden(err)) q('#lnkErr').textContent = /forbidden|42501/i.test(String(err && err.message)) ? 'Só editores podem adicionar o link.' : 'Não foi possível salvar agora. Tente de novo.';
  }
});

/* ---- player próprio (YouTube IFrame API com controles do Emaús) ---- */
let ytLoading = null, yt = null, ytTimer = 0, hideT = 0, drag = false, ytCur = '', seekT = 0;
/* tela cheia no estilo do Estúdio (cifras): em retrato gira 90° por CSS; em paisagem real não gira */
const VF = { full: true, k: 'N', rot: (() => { try { return localStorage.getItem('emaus.vp.rot') === 'R' ? 'R' : 'L'; } catch (_) { return 'L'; } })() };
function ytFit(v) {          // iframe MAIOR que a janela (sobra em cima e embaixo): o título e os controles do YouTube caem fora da área visível
  const f = v && v.querySelector('iframe'); if (!f) return;
  const W = v.clientWidth, H = v.clientHeight; if (!W || !H) return;
  const vw = Math.min(W, H * 16 / 9), vh = vw * 9 / 16;
  f.style.cssText = 'position:absolute;border:0;display:block;left:' + ((W - vw) / 2) + 'px;top:-90px;width:' + vw + 'px;height:' + (H + 180) + 'px';
}
function vpFrame() {
  const v = q('#vp'); if (!v) return;
  setTimeout(() => ytFit(v), 0);
  if (!VF.full || !q('#rnVid').classList.contains('open')) { v.classList.remove('full'); v.style.cssText = ''; VF.k = 'N'; q('#vpRot').hidden = true; return; }
  const w = innerWidth, h = innerHeight; v.classList.add('full');
  if (matchMedia('(orientation:landscape)').matches) { VF.k = 'N'; v.style.cssText = 'width:' + w + 'px;height:' + h + 'px;transform:none'; }
  else if (VF.rot === 'L') { VF.k = 'L'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateX(' + w + 'px) rotate(90deg)'; }
  else { VF.k = 'R'; v.style.cssText = 'width:' + h + 'px;height:' + w + 'px;transform:translateY(' + h + 'px) rotate(-90deg)'; }
  q('#vpRot').hidden = VF.k === 'N';
}
addEventListener('resize', vpFrame);
addEventListener('orientationchange', () => setTimeout(vpFrame, 120));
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
const fmtT = (s) => { s = Math.max(0, Math.floor(s || 0)); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(x).padStart(2, '0'); };
const vp = () => q('#vp');
function vpError(msg, id) {
  const e = q('#vperr');
  e.innerHTML = '<span>' + esc(msg) + '</span>' + (id ? '<a target="_blank" rel="noopener" href="https://www.youtube.com/watch?v=' + esc(id) + '">Abrir no YouTube</a>' : '');
  e.classList.add('on'); vp().classList.remove('playing', 'buf');
}
function showBar() {
  vp().classList.remove('hide'); clearTimeout(hideT);
  hideT = setTimeout(() => vp().classList.add('hide'), 5800);   /* +3 s: cobre os controles do YouTube */
}
function tick() {
  if (!yt || !yt.getCurrentTime) return;
  const cur = yt.getCurrentTime() || 0, dur = yt.getDuration() || 0, shown = drag ? seekT : cur, pct = dur ? Math.min(100, shown / dur * 100) : 0;
  q('#vpFill').style.width = pct + '%'; q('#vpThumb').style.left = pct + '%';
  q('#vpBuf').style.width = Math.min(100, (yt.getVideoLoadedFraction ? yt.getVideoLoadedFraction() : 0) * 100) + '%';
  q('#vpTime').textContent = fmtT(shown) + ' / ' + fmtT(dur);
  q('#vpMute').classList.toggle('off', !!yt.isMuted());
  q('#vpMute').setAttribute('aria-label', yt.isMuted() ? 'Ativar som' : 'Silenciar');
}
function onState(e) {
  const v = vp(), s = e.data;
  v.classList.toggle('playing', s === 1);
  v.classList.toggle('buf', s === 3);
  ytFit(v);
  if (s === 1) { showBar(); q('#vpsw').classList.remove('on'); }
  if (s === 2 || s === 0) { v.classList.remove('hide'); clearTimeout(hideT); }
  tick();
}
function buildPlayer(id) {
  ytCur = id;
  yt = new window.YT.Player('vpYT', {
    host: 'https://www.youtube-nocookie.com', videoId: id, width: '100%', height: '100%',
    playerVars: { autoplay: 1, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, playsinline: 1, cc_load_policy: 0, origin: location.origin },
    events: {
      onReady: (e) => {
        ytFit(vp());
        e.target.playVideo();
        clearInterval(ytTimer); ytTimer = setInterval(tick, 250);
        setTimeout(() => {          // o navegador não deixou tocar com som? toca mudo e oferece ativar o som
          if (!yt || !yt.getPlayerState) return;
          const st = yt.getPlayerState();
          if (st !== 1 && st !== 3) { yt.mute(); yt.playVideo(); q('#vpsw').classList.add('on'); }
        }, 1300);
      },
      onStateChange: onState,
      onError: (e) => vpError(e && (e.data === 101 || e.data === 150) ? 'O dono do vídeo não permite exibi-lo fora do YouTube.' : 'Não foi possível reproduzir este vídeo agora.', id),
    },
  });
}
async function openVideo() {
  const id = R.d.video;
  if (!id) return noContent('Resumo em vídeo');
  if (!navigator.onLine) return modal('Sem conexão', 'Para assistir ao vídeo é preciso estar conectado à internet.', [['Ok', 1]], 'err');
  const ov = q('#rnVid'), v = vp();
  stopVideo(true);
  q('#vpSub').textContent = wd(R.day) + ' · ' + fmtBR(R.day);
  v.className = 'vp'; q('#vpStage').innerHTML = '<div id="vpYT"></div>';
  q('#vperr').classList.remove('on'); q('#vpsw').classList.remove('on');
  VF.full = true; q('#vpTopT').textContent = 'Resumo da reunião · ' + fmtBR(R.day); q('#vpThumb').style.left = '0'; q('#vpFill').style.width = '0'; q('#vpBuf').style.width = '0'; q('#vpTime').textContent = '0:00 / 0:00'; q('#vpSpd').textContent = '1x';
  ov.classList.add('open'); vpFrame(); showBar();
  try { await loadYT(); } catch (_) { return vpError('Não foi possível carregar o player do YouTube. Verifique sua conexão.', id); }
  if (!ov.classList.contains('open')) return;
  buildPlayer(id);
}
function stopVideo(keepOpen) {
  clearInterval(ytTimer); clearTimeout(hideT);
  try { if (yt && yt.destroy) yt.destroy(); } catch (_) {}
  yt = null;
  if (!keepOpen) { q('#rnVid').classList.remove('open'); q('#vpStage').innerHTML = ''; vpFrame(); }
}
q('#vpClose').onclick = () => stopVideo(false);

const toggle = () => { if (!yt || !yt.getPlayerState) return; const s = yt.getPlayerState(); if (s === 1 || s === 3) yt.pauseVideo(); else { if (s === 0) yt.seekTo(0, true); yt.playVideo(); } showBar(); };
q('#vpCenter').addEventListener('click', toggle);          // pausar/retomar: SÓ o botão central e o play da barra
q('#vpPlay').addEventListener('click', toggle);
let lastPT = 'touch';
q('#vpClick').addEventListener('pointerdown', (e) => { lastPT = e.pointerType; });
q('#vpClick').addEventListener('click', () => {              // qualquer outro toque só mostra os botões (como no YouTube)
  const v = vp();
  if (lastPT !== 'mouse' && !v.classList.contains('hide') && v.classList.contains('playing')) { v.classList.add('hide'); clearTimeout(hideT); }
  else showBar();
});
q('#vp').addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') showBar(); });
/* a setinha da tela cheia volta para o player em pé (o X do cabeçalho é que fecha o vídeo) */
function exitFull() { if (!VF.full || !q('#rnVid').classList.contains('open')) return false; VF.full = false; vpFrame(); showBar(); return true; }
q('#vpX').addEventListener('click', () => { exitFull(); });
q('#vpRot').addEventListener('click', () => { VF.rot = VF.rot === 'L' ? 'R' : 'L'; try { localStorage.setItem('emaus.vp.rot', VF.rot); } catch (_) {} vpFrame(); showBar(); });
q('#vpBack').addEventListener('click', () => { if (yt) { yt.seekTo(Math.max(0, yt.getCurrentTime() - 10), true); showBar(); } });
q('#vpFwd').addEventListener('click', () => { if (yt) { yt.seekTo(yt.getCurrentTime() + 10, true); showBar(); } });
const prog = q('#vpProg');
function seekFrac(e) {       // posição do dedo ao longo da barra, considerando a tela girada
  const r = prog.getBoundingClientRect();
  const f = VF.full && VF.k === 'L' ? (e.clientY - r.top) / r.height : VF.full && VF.k === 'R' ? (r.bottom - e.clientY) / r.height : (e.clientX - r.left) / r.width;
  return Math.max(0, Math.min(1, f));
}
prog.addEventListener('pointerdown', (e) => { if (!yt) return; drag = true; try { prog.setPointerCapture(e.pointerId); } catch (_) {} seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); e.preventDefault(); });
prog.addEventListener('pointermove', (e) => { if (!drag || !yt) return; seekT = seekFrac(e) * (yt.getDuration() || 0); tick(); showBar(); });
const seekEnd = () => { if (!drag) return; drag = false; if (yt) yt.seekTo(seekT, true); tick(); };
prog.addEventListener('pointerup', seekEnd); prog.addEventListener('pointercancel', seekEnd);
q('#vpMute').addEventListener('click', () => { if (!yt) return; if (yt.isMuted()) { yt.unMute(); yt.setVolume(100); q('#vpsw').classList.remove('on'); } else yt.mute(); tick(); showBar(); });
q('#vpsw button').addEventListener('click', () => { if (yt) { yt.unMute(); yt.setVolume(100); } q('#vpsw').classList.remove('on'); tick(); });
q('#vpSpd').addEventListener('click', () => {
  if (!yt) return;
  const av = (yt.getAvailablePlaybackRates && yt.getAvailablePlaybackRates()) || [1], seq = [1, 1.25, 1.5, 2, 0.75].filter((x) => av.includes(x));
  const cur = yt.getPlaybackRate(), nx = seq[(seq.indexOf(cur) + 1) % seq.length] || 1;
  yt.setPlaybackRate(nx); q('#vpSpd').textContent = nx + 'x'; showBar();
});
q('#vpFs').addEventListener('click', () => { VF.full = !VF.full; vpFrame(); showBar(); });

/* =====================================================================
   FINALIZAR (só editor): limpa o banco e deixa a cópia no aparelho
   ===================================================================== */
q('#rmFinish').addEventListener('click', async () => {
  if (!R.editor || R.fin) return;
  const day = R.day;
  const ok = await modal('Finalizar reunião', 'Antes de apagar, o app vai baixar o arquivo ' + day + '.json com o tema, o louvor e o vídeo de ' + fmtBR(day) + '. Coloque-o na pasta data/reunioes/ do repositório para o conteúdo ficar disponível para sempre. Os pedidos de oração NÃO entram no arquivo e serão apagados do servidor. Deseja continuar?', [['Cancelar', 0, 'sec'], ['Continuar', 1]]);
  if (ok !== 1) return;
  if (!navigator.onLine) return modal('Sem conexão', 'Conecte-se à internet para finalizar a reunião.', [['Ok', 1]], 'err');
  modal('Preparando o arquivo…', '', [], 'spin');
  let snap;
  try { snap = await rpc('emaus_reuniao_get', callArgs({ p_day: day, p_ver: null })); }      // só leitura: nada foi apagado ainda
  catch (err) { hideMd(); if (!onForbidden(err)) modal('Não foi possível finalizar', 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err'); return; }
  hideMd();
  const has = snap && !snap.finished && ((snap.theme && snap.theme.length) || snap.video || snap.louvor);
  if (has) {
    const file = { v: 1, kind: 'reuniao', day, theme_name: snap.theme_name || null, theme: snap.theme || null, video: snap.video || null, louvor: normLouvor(snap.louvor) };
    const name = day + '.json';
    saveJSON(file, name);
    for (;;) {                                             // só apaga depois que o editor confirmar que guardou o arquivo
      const c = await modal('Arquivo baixado', 'Confira se “' + name + '” foi salvo no aparelho e guarde-o em data/reunioes/ do repositório. Só confirme depois disso: ao finalizar, o tema, o louvor e o vídeo saem do servidor.', [['Cancelar', 0, 'sec'], ['Baixar de novo', 2, 'sec'], ['Já guardei, finalizar', 1]]);
      if (c === 2) { saveJSON(file, name); continue; }
      if (c !== 1) return;
      break;
    }
  }
  modal('Finalizando…', '', [], 'spin');
  try {
    const r = await rpc('emaus_reuniao_finish', callArgs({ p_day: day }));
    hideMd();
    const d = { theme: r.theme || null, theme_name: r.theme_name || null, video: r.video || null, louvor: normLouvor(r.louvor), lver: null, pedidos: [] };
    lsSave(day, d, true);
    if (R.day === day) { R.d = d; R.fin = true; paintMeet(); paintMural(); }
    modal('Reunião finalizada', has ? 'Os dados saíram do servidor. Faça o commit de ' + day + '.json em data/reunioes/ para o conteúdo continuar disponível para todos.' : 'Os dados foram removidos do servidor. Não havia tema, louvor nem vídeo para arquivar.', [['Ok', 1]], 'ok');
  } catch (err) {
    hideMd();
    if (!onForbidden(err)) modal('Não foi possível finalizar', 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err');
  }
});

/* ---------- API para o emaus.html (rotas) ---------- */
const pend = (window.EmausReun && window.EmausReun.q) || [];
window.EmausReun = { openList, openMeet, warm, setRole: roleSet, exitFull };
pend.forEach(([fn, a]) => { try { window.EmausReun[fn](...a); } catch (e) { console.warn('EmausReun', fn, e); } });
