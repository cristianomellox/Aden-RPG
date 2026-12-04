// =====================================================================
// emaus_eventos.js — "Eventos & Evangelismo" (dentro de Reuniões): lista por data, evento com vídeo do YouTube
// (player próprio, NÃO começa sozinho e NÃO abre em tela cheia) + descrição. Só o editor cria, edita, finaliza e apaga.
// FINALIZAR limpa o banco; cada aparelho guarda só os 5 últimos eventos finalizados (localStorage).
// As telas estão no emaus.html (#rnEvLista, #rnEvento, #evForm). Rotas: #reunioes-eventos e #evento-<id>.
// Usa as globais do emaus.html: rpc, sess, modal, e window.Emaus (go/back/sp/forbidden/relogin/me). Banco: emaus_eventos.sql.
// =====================================================================
const q = (s) => document.querySelector(s);
const H = () => window.Emaus || {};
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
const blank = () => ({ u: uid(), at: 0, items: [], det: {} });
function load() {
  const u = uid();
  try { const o = JSON.parse(localStorage.getItem(KEY) || 'null'); if (o && u && o.u === u && Array.isArray(o.items)) { o.det = o.det || {}; return o; } } catch (_) {}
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
  return C.items.concat(extra);
}
function renderList(loading) {
  q('#evAddW').hidden = !roleGet();
  const items = sorted(listAll());
  q('#evItems').innerHTML = items.length ? items.map((e, i) => {
    const st = statusOf(e.day, e.fin), lc = st.past ? '#8d879a' : '#f0d58a';
    return `<button class="rvc ev ${st.past ? 'past' : 'up'}" data-id="${esc(e.id)}" style="--i:${Math.min(i, 12)};--lc:${lc}">
      <span class="rvt"><span class="rvd">${fmtBR(e.day)}</span>${e.time ? `<span class="rvh">${hh(e.time)}</span>` : ''}</span>
      <span class="evt">${esc(e.title)}</span>
      <span class="rvw">${wd(e.day)}</span><span class="rvs">${st.txt}</span>
      ${e.video ? `<span class="evv">${I.cam}Tem vídeo</span>` : ''}</button>`;
  }).join('') : `<div class="evempty">${loading ? 'Carregando…' : (roleGet() ? 'Nenhum evento ainda.<br>Toque em “Adicionar evento” para criar o primeiro.' : 'Nenhum evento por enquanto.<br>Volte em breve!')}</div>`;
}
let listBusy = false;
async function refreshList(force) {
  if (!sess() || !navigator.onLine || listBusy) return;
  if (!force && Date.now() - C.at < 30000) return;
  listBusy = true;
  try {
    const r = await rpc('emaus_evento_list', args({}));
    if (r && r.ok) {
      roleSet(r.editor);
      C.items = (r.items || []).map((x) => ({ id: x.id, day: x.day, time: x.time || '', title: x.title, video: !!x.video, fin: !!x.fin, upd: +x.upd || 0 }));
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
  C = load(); renderList(!C.items.length && !C.at); refreshList(true);
}
q('#evItems').addEventListener('click', (e) => { const b = e.target.closest('.rvc.ev'); if (b && H().go) H().go('evento-' + b.dataset.id); });
q('#rnEv').addEventListener('click', () => H().go('reunioes-eventos'));
q('#evAdd').addEventListener('click', () => openForm(null));

/* =====================================================================
   EVENTO (vídeo + descrição)
   ===================================================================== */
const linkify = (s) => esc(s).replace(/(https?:\/\/[^\s<]+[^\s<.,;:!?)\]])/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>');
async function getDetail(id) {
  const li = C.items.find((x) => x.id === id), c = C.det[id];
  if (c && c.fin) return c.d;                                            // finalizado: só existe a cópia do aparelho
  if (c && li && !li.fin && c.d.upd === li.upd) return c.d;              // já está no aparelho e não mudou
  if (!navigator.onLine || !sess()) return c ? c.d : null;
  try {
    const r = await rpc('emaus_evento_get', args({ p_ev: id }));
    if (!r || !r.ok) { delete C.det[id]; save(C); return null; }
    const d = { id: r.id, day: r.day, time: r.time || '', title: r.title, video: r.video || '', descr: r.descr || '', fin: !!r.fin, upd: +r.upd || 0 };
    if (d.fin) {                                                         // o servidor já limpou: vale a cópia do aparelho, se houver
      if (c) { const k = Object.assign({}, c.d, { fin: true, upd: d.upd }); C.det[id] = { t: Date.now(), fin: true, d: k }; save(C); return k; }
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
    ${ed ? `<div class="evact">${d.fin ? '' : '<button class="btn" id="evEdit">Editar</button>'}<button class="btn sec dg" id="evDel">Apagar</button></div>
      ${d.fin ? '' : '<div class="evfin"><button class="btn sec" id="evFin">Finalizar evento</button></div>'}` : ''}`;
  if (d.video) mountPlayer(d.video, d.title);
  if (ed) {
    if (!d.fin) {
      q('#evEdit').onclick = () => openForm(d);
      q('#evFin').onclick = async () => {
        const ok = await modal('Finalizar evento', 'Isso apaga do servidor a descrição e o vídeo de “' + d.title + '”. Cada pessoa continua com a cópia salva no próprio aparelho (os 5 últimos eventos finalizados). Deseja finalizar?', [['Cancelar', 0, 'sec'], ['Finalizar', 1]]);
        if (ok !== 1) return;
        if (!navigator.onLine) return modal('Sem conexão', 'Conecte-se à internet para finalizar o evento.', [['Ok', 1]], 'err');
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
          save(C);
          if (curId === d.id) { killPlayer(); paintEvent(fd); }
          refreshList(true);
          modal('Evento finalizado', 'Os dados foram removidos do servidor e ficaram salvos neste aparelho.', [['Ok', 1]], 'ok');
        } catch (e) {
          hideMd();
          if (!onForbidden(e)) modal('Não foi possível finalizar', 'Verifique a conexão e tente de novo.', [['Ok', 1]], 'err');
        }
      };
    }
    q('#evDel').onclick = async () => {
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
let editing = null;
const cnt = () => { q('#evfCnt').textContent = fX.value.length + '/4000'; };
fX.addEventListener('input', cnt);
function openForm(d) {
  if (!roleGet()) return;
  editing = d ? d.id : null;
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
async function mountPlayer(id, title) {
  killPlayer();
  const hostEl = q('#evPl'); if (!hostEl) return;
  hostEl.innerHTML = PLAYER;
  const v = hostEl.querySelector('.vp'), $ = (s) => v.querySelector(s);
  let yt = null, tmr = 0, hideT = 0, drag = false, seekT = 0, full = false, k = 'N', dead = false;
  let rotDir = 'L'; try { rotDir = localStorage.getItem('emaus.vp.rot') === 'R' ? 'R' : 'L'; } catch (_) {}
  $('.evpTT').textContent = title;

  const showBar = () => { v.classList.remove('hide'); clearTimeout(hideT); hideT = setTimeout(() => v.classList.add('hide'), 2800); };
  const frame = () => {                                        // tela cheia: em retrato gira 90° por CSS (igual às Reuniões)
    if (dead) return;
    q('#rnEvento').classList.toggle('evfull', full);          // tela cheia fica acima de tudo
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
    destroy() {
      dead = true; clearInterval(tmr); clearTimeout(hideT);
      removeEventListener('resize', onRes); removeEventListener('orientationchange', onOri);
      try { if (yt && yt.destroy) yt.destroy(); } catch (_) {}
      yt = null; v.className = 'vp'; v.style.cssText = ''; q('#rnEvento').classList.remove('evfull');
      if (hostEl.isConnected) hostEl.innerHTML = '';
    },
  };
  try { await loadYT(); } catch (_) { return err('Não foi possível carregar o player do YouTube. Verifique sua conexão.'); }
  if (dead) return;
  yt = new window.YT.Player('evpYT', {
    host: 'https://www.youtube-nocookie.com', videoId: id, width: '100%', height: '100%',
    playerVars: { autoplay: 0, controls: 0, disablekb: 1, fs: 0, rel: 0, modestbranding: 1, iv_load_policy: 3, playsinline: 1, cc_load_policy: 0, origin: location.origin },
    events: {
      onReady: () => { if (dead) return; clearInterval(tmr); tmr = setInterval(tick, 250); tick(); },     // pronto, mas PARADO: só toca quando a pessoa tocar no play
      onStateChange: (e) => {
        const s = e.data;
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
window.EmausEv = { openList, openEvent };
pend.forEach(([fn, a]) => { try { window.EmausEv[fn](...a); } catch (e) { console.warn('EmausEv', fn, e); } });
