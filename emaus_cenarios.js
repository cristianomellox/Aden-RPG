// =====================================================================
// emaus_cenarios.js — Cenários da Fé do Emaús (Reviver Momentos Bíblicos · Debate Com Ateu)
// Fluxo (igual ao das missões diárias): lobby → palco (Gemini Live por voz) → resultado.
// O servidor (emaus-token + RPCs emaus_cena_*) decide tempo, limite diário e pontos.
// Usa as globais do emaus.html: $, el, SB, SBH, rpc, sess, modal, LS, e window.Emaus (go/back/dropCaches).
// =====================================================================
import { startRecorder, recGate, stopRecorder, sendRecording, discardRecording } from '/emaus_rec.js';
const GENAI_URL = 'https://cdn.jsdelivr.net/npm/@google/genai@2.31.0/+esm';   // versão FIXA
const SEND_CHUNK = 1280;            // 80 ms de áudio a 16 kHz
const WARN_AT_S = 120, END_AT_S = 60, GIVEUP_AFTER_S = 75;
const DEBATE_FINISH_S = 360;        // no debate o botão Finalizar aparece a partir de 6 min (ou ao haver resultado)
const VAD_CFG = { automaticActivityDetection: { startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', prefixPaddingMs: 120, silenceDurationMs: 800 } };

const g$ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const nf = (n) => Number(n || 0).toLocaleString('pt-BR');

// ---------- episódios bíblicos (mesmos ids do emaus-token.ts; sem Evangelhos e Apocalipse) ----------
const FE = [
  ["eden", "O Jardim do Éden e a Queda", "Gênesis 2–3", "at"],
  ["caim_abel", "Caim e Abel", "Gênesis 4", "at"],
  ["diluvio", "O Dilúvio e a Arca de Noé", "Gênesis 6–9", "at"],
  ["babel", "A Torre de Babel", "Gênesis 11", "at"],
  ["abraao_chamado", "O Chamado de Abraão e a Jornada a Canaã", "Gênesis 12", "at"],
  ["batalha_reis", "A Batalha dos Reis e o Resgate de Ló", "Gênesis 14", "at"],
  ["sodoma", "A Destruição de Sodoma e Gomorra", "Gênesis 18–19", "at"],
  ["isaque", "O Sacrifício de Isaque no Monte Moriá", "Gênesis 22", "at"],
  ["jaco_esau", "Jacó e Esaú: A Primogenitura e a Fuga para Harã", "Gênesis 25–28", "at"],
  ["jaboque", "A Luta de Jacó no Vau de Jaboque", "Gênesis 32", "at"],
  ["jose_vendido", "José Vendido pelos Irmãos", "Gênesis 37", "at"],
  ["jose_governador", "José na Prisão e Governador do Egito", "Gênesis 39–41", "at"],
  ["jose_reencontro", "O Reencontro de José com seus Irmãos no Egito", "Gênesis 42–45", "at"],
  ["moises_sarca", "O Nascimento de Moisés e a Sarça Ardente", "Êxodo 2–3", "at"],
  ["pragas", "As Dez Pragas do Egito e a Primeira Páscoa", "Êxodo 7–12", "at"],
  ["mar_vermelho", "A Travessia do Mar Vermelho", "Êxodo 14", "at"],
  ["amalequitas", "A Batalha contra os Amalequitas em Refidim", "Êxodo 17", "at"],
  ["sinai", "Os Dez Mandamentos no Monte Sinai e o Bezerro de Ouro", "Êxodo 19–32", "at"],
  ["espias", "Os Doze Espias em Canaã", "Números 13–14", "at"],
  ["serpente_bronze", "A Serpente de Bronze no Deserto", "Números 21", "at"],
  ["balaao", "Balaão e a Jumenta", "Números 22", "at"],
  ["raabe", "Raabe e os Espias em Jericó", "Josué 2", "at"],
  ["jerico", "A Travessia do Rio Jordão e a Queda de Jericó", "Josué 3–6", "at"],
  ["gibeao", "A Batalha de Gibeão e o Sol Detido", "Josué 10", "at"],
  ["debora", "Débora e Baraque contra Sísera", "Juízes 4–5", "at"],
  ["gideao", "Gideão e os Trezentos Soldados", "Juízes 6–7", "at"],
  ["sansao", "Sansão contra os Filisteus", "Juízes 13–16", "at"],
  ["rute", "Rute e Boaz em Belém", "Rute 1–4", "at"],
  ["samuel_chamado", "O Chamado de Samuel no Tabernáculo", "1 Samuel 3", "at"],
  ["arca_capturada", "A Captura da Arca da Aliança pelos Filisteus", "1 Samuel 4–6", "at"],
  ["davi_golias", "Davi e Golias no Vale de Elá", "1 Samuel 17", "at"],
  ["davi_fuga", "Davi Fugindo de Saul nas Cavernas", "1 Samuel 19–24", "at"],
  ["jerusalem_davi", "A Tomada de Jerusalém por Davi", "2 Samuel 5", "at"],
  ["absalao", "A Rebelião de Absalão", "2 Samuel 15–18", "at"],
  ["salomao", "A Sabedoria de Salomão e a Construção do Templo", "1 Reis 3–8", "at"],
  ["saba", "A Visita da Rainha de Sabá", "1 Reis 10", "at"],
  ["reino_dividido", "A Divisão do Reino: Israel e Judá", "1 Reis 12", "at"],
  ["carmelo", "Elias e os Profetas de Baal no Monte Carmelo", "1 Reis 18", "at"],
  ["horebe", "A Fuga de Elias ao Monte Horebe", "1 Reis 19", "at"],
  ["carruagem_fogo", "A Carruagem de Fogo e a Sucessão de Eliseu", "2 Reis 2", "at"],
  ["naama", "A Cura de Naamã, o Sírio", "2 Reis 5", "at"],
  ["samaria_cerco", "O Cerco de Samaria e o Acampamento Abandonado", "2 Reis 6–7", "at"],
  ["samaria_queda", "A Queda de Samaria e o Exílio de Israel", "2 Reis 17", "at"],
  ["senaqueribe", "O Cerco de Jerusalém por Senaqueribe nos Dias de Ezequias", "2 Reis 18–19", "at"],
  ["josias", "A Reforma do Rei Josias e a Descoberta do Livro da Lei", "2 Reis 22–23", "at"],
  ["jerusalem_queda", "A Queda de Jerusalém e o Exílio na Babilônia", "2 Reis 25", "at"],
  ["jo", "Jó e as Provações de sua Fé", "Jó 1–2", "at"],
  ["jonas", "Jonas e o Grande Peixe rumo a Nínive", "Jonas 1–3", "at"],
  ["fornalha", "Sadraque, Mesaque e Abednego na Fornalha Ardente", "Daniel 3", "at"],
  ["belsazar", "A Escrita na Parede no Banquete de Belsazar", "Daniel 5", "at"],
  ["leoes", "Daniel na Cova dos Leões", "Daniel 6", "at"],
  ["zorobabel", "O Retorno dos Exilados e a Reconstrução do Templo com Zorobabel", "Esdras 1–6", "at"],
  ["ester", "A Rainha Ester e o Livramento dos Judeus em Susã", "Ester 1–9", "at"],
  ["neemias", "Neemias e a Reconstrução dos Muros de Jerusalém", "Neemias 1–6", "at"],
  ["n_pentecostes", "O Dia de Pentecostes em Jerusalém", "Atos 2", "nt"],
  ["n_coxo", "A Cura do Coxo na Porta Formosa", "Atos 3–4", "nt"],
  ["n_ananias_safira", "A Generosidade da Igreja e o Caso de Ananias e Safira", "Atos 4:32–5:11", "nt"],
  ["n_apostolos_preso", "Os Apóstolos Presos e Libertados pelo Anjo", "Atos 5:12–42", "nt"],
  ["n_estevao", "Estêvão, o Primeiro Mártir", "Atos 6–7", "nt"],
  ["n_filipe_eunuco", "Filipe e o Eunuco Etíope", "Atos 8", "nt"],
  ["n_saulo_damasco", "Ananias e Saulo em Damasco", "Atos 9:10–31", "nt"],
  ["n_tabita", "Pedro e a Ressurreição de Tabita em Jope", "Atos 9:32–43", "nt"],
  ["n_cornelio", "Pedro e Cornélio em Cesareia", "Atos 10", "nt"],
  ["n_pedro_prisao", "A Libertação de Pedro da Prisão", "Atos 12", "nt"],
  ["n_chipre", "Paulo e Barnabé em Chipre e o Mágico Elimas", "Atos 13:1–12", "nt"],
  ["n_listra", "Paulo e Barnabé em Listra", "Atos 14", "nt"],
  ["n_concilio", "O Concílio de Jerusalém", "Atos 15", "nt"],
  ["n_filipos", "Paulo e Silas na Prisão de Filipos", "Atos 16", "nt"],
  ["n_bereia", "Paulo em Tessalônica e Bereia", "Atos 17:1–15", "nt"],
  ["n_atenas", "Paulo no Areópago de Atenas", "Atos 17:16–34", "nt"],
  ["n_corinto", "Paulo em Corinto com Priscila e Áquila", "Atos 18", "nt"],
  ["n_efeso", "O Tumulto dos Ourives em Éfeso", "Atos 19", "nt"],
  ["n_eutico", "Paulo em Trôade e a Queda de Êutico", "Atos 20:1–12", "nt"],
  ["n_mileto", "A Despedida de Paulo dos Presbíteros de Éfeso em Mileto", "Atos 20:17–38", "nt"],
  ["n_jerusalem_preso", "A Prisão de Paulo no Templo em Jerusalém", "Atos 21–23", "nt"],
  ["n_agripa", "Paulo diante de Félix, Festo e Agripa", "Atos 24–26", "nt"],
  ["n_naufragio", "A Tempestade e o Naufrágio de Paulo em Malta", "Atos 27–28:10", "nt"],
  ["n_roma", "Paulo Prisioneiro em Roma", "Atos 28:11–31", "nt"],
  ["n_onesimo", "Onésimo, o Escravo Fugitivo, e a Carta a Filemom", "Filemom 1", "nt"]
].map(([id, name, ref, sec]) => ({ id, name, ref, sec }));
const FE_BY_ID = Object.fromEntries(FE.map((t) => [t.id, t]));

const MODES = {
  biblico: {
    title: 'Reviver Momentos Bíblicos', who: 'Narrador', ic: 'biblico',
    desc: 'Reviva um momento bíblico participando da cena em modo narrativo em áudio através de IA. Você poderá conversar diretamente com personagens bíblicos em modo interpretativo. Nada sai do contexto bíblico.',
    labels: ['Participação', 'Perguntas', 'Compreensão', 'Reverência'],
    hintMs: 10000, silMs: 30000,
  },
  ateu: {
    title: 'Debate Com Ateu', who: 'Ateu', ic: 'debate',
    desc: 'Debata com um ateu sobre a Fé Cristã e sobre a crença em Deus e em Jesus.',
    labels: ['Firmeza', 'Argumentação', 'Persuasão', 'Postura'],
    hintMs: 15000, silMs: 40000,
  },
};

const ERR = {
  already_today: 'Você já fez o seu cenário de hoje. Volte amanhã!',
  not_allowed: 'Sua conta não pode participar.',
  unauthorized: 'Sessão expirada. Entre novamente no Emaús.',
  invalid_type: 'Cenário inválido. Tente novamente.',
  master_busy: 'O Narrador está ocupado com outros irmãos. Tente novamente em alguns minutos.',
  gemini_unavailable: 'O Narrador está indisponível no momento. Tente novamente em alguns minutos.',
  gemini_auth: 'O Narrador está em manutenção. Tente novamente mais tarde.',
  gemini_token_failed: 'O Narrador não respondeu. Tente novamente em instantes.',
  gemini_rejected: 'O Narrador recusou a configuração. Tente novamente.',
  server_not_configured: 'O Narrador está em manutenção. Tente novamente mais tarde.',
  prepare_failed: 'Não foi possível preparar o cenário. Tente novamente.',
  no_connection: 'Sem conexão com o servidor. Verifique a sua internet e tente novamente.',
  slot_not_in_progress: 'Esta sessão já foi encerrada.',
  too_late: 'O tempo para enviar o resultado acabou.',
};
function geminiKind(t) {
  t = String(t || '');
  if (/failed to send|failed to fetch|networkerror|network request failed|load failed/i.test(t)) return 'no_connection';
  if (/\b100[79]\b|invalid argument|token count|too long|too large|model.*(not found|not supported)/i.test(t)) return 'gemini_rejected';
  if (/\b429\b|quota|resource[_ ]?exhaust|rate.?limit|too many|overload/i.test(t)) return 'master_busy';
  if (/\b40[13]\b|unauthenticated|permission[_ ]denied|api key|token.*(expired|invalid)|expired/i.test(t)) return 'gemini_auth';
  if (/\b50[0-4]\b|internal|unavailable|deadline|time-?out|\b101[13]\b/i.test(t)) return 'gemini_unavailable';
  return null;
}
const friendly = (m) => ERR[String(m || '').trim()] || ERR[geminiKind(m)] || 'Algo deu errado. Tente novamente.';

const S = { mode: 'biblico', status: null, statusT: 0, adv: null, starting: false, offset: 0, pickSel: null, releasing: null };
const serverNow = () => Date.now() + S.offset;
const user = () => (typeof sess === 'function' ? sess() : null);

function toast(msg) {
  const t = document.createElement('div'); t.className = 'cn-toast'; t.textContent = msg;
  document.body.append(t); setTimeout(() => t.remove(), 4200);
}
function busy(on, text) {
  if (on) modal(text || 'Aguarde…', '', [], 'spin'); else g$('#md').hidden = true;
}
const callOut = async (name) => { try { return await name(); } catch (e) { return null; } };

async function callFn(body) {
  const s = user(); if (!s) throw new Error('unauthorized');
  let r;
  try { r = await fetch(SB + '/functions/v1/emaus-token', { method: 'POST', headers: SBH, body: JSON.stringify({ ...body, emaus: { id: s.id, token: s.token } }) }); }
  catch (_) { throw new Error('no_connection'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    if (j.error === 'unauthorized') { try { LS.del('emaus.sess'); } catch (_) {} location.hash = ''; location.reload(); }
    const e = new Error(j.error || 'prepare_failed'); e.retry_at = j.retry_at; e.detail = j.detail; throw e;
  }
  return j;
}

// ---------------------------------------------------------------------
// STATUS (o que já foi feito hoje) — 1 chamada, com cache curto
// ---------------------------------------------------------------------
async function loadStatus(force) {
  const sh = window.__cenaStatus;
  if (!force && sh && Date.now() - sh.t < 15000) { S.status = sh.d; S.statusT = S.statusAt = sh.t; return sh.d; }
  if (!force && S.status && Date.now() - S.statusT < 15000) return S.status;
  const s = user(); if (!s) return null;
  try {
    S.status = await rpc('emaus_cena_status', { p_id: s.id, p_token: s.token });
    S.statusT = Date.now(); S.statusAt = Date.now();
    window.__cenaStatus = { t: S.statusT, d: S.status };
    try { if (S.status && S.status.slot) window.Emaus?.markDone?.('cena'); } catch (_) {}
  } catch (e) { if (/42501|forbidden/i.test(String(e.message))) { try { LS.del('emaus.sess'); } catch (_) {} location.hash = ''; location.reload(); } }
  return S.status;
}
function resetsIn(st) {
  const sec = Math.max(0, (st?.resets_in || 0) - Math.round((Date.now() - (S.statusAt || Date.now())) / 1000));
  const h = Math.floor(sec / 3600), m = Math.ceil((sec % 3600) / 60);
  return h > 0 ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${Math.max(1, m)} min`;
}
const pendKey = (slot) => 'emaus.cena.pend.' + slot;
const readPending = (slot) => { try { return JSON.parse(localStorage.getItem(pendKey(slot)) || 'null'); } catch (_) { return null; } };

// ---------------------------------------------------------------------
// HUB e LOBBY
// ---------------------------------------------------------------------
function slotLine(sl) {
  if (!sl) return 'Disponível hoje';
  if (sl.status === 'completed') return `Feito hoje · +${sl.points} pts`;
  if (sl.status === 'in_progress') return 'Em andamento';
  return 'Já realizado hoje';
}
async function openHub() {
  const st = await loadStatus(false);
  const sl = st?.slot;
  const set = (id, mode) => { const e = g$(id); if (e) e.textContent = sl ? (sl.mode === mode ? slotLine(sl) : 'Indisponível hoje') : 'Disponível hoje'; };
  set('#cnBiblicoSt', 'biblico'); set('#cnAteuSt', 'ateu');
  const note = g$('#cnNote');
  if (note) note.textContent = !st ? '' : sl
    ? `Você já fez o seu cenário de hoje. Um novo estará disponível em ${resetsIn(st)} (meia-noite, horário de São Paulo).`
    : `Uma tentativa por dia, valendo até ${st.max_points} pontos no ranking do mês, conforme o seu desempenho.`;
}

async function openLobby(mode) {
  S.mode = MODES[mode] ? mode : 'biblico';
  const M = MODES[S.mode];
  g$('#clTitle').textContent = M.title;
  g$('#clIcB').hidden = S.mode !== 'biblico'; g$('#clIcA').hidden = S.mode !== 'ateu';
  g$('#clDesc').textContent = M.desc;
  g$('#clPhonesWrap').hidden = false;
  g$('#clPhones').checked = (typeof LS !== 'undefined' && LS.get('emaus.cena.phones') === '1');
  g$('#clBody').innerHTML = '<div class="spin"></div>';
  g$('#clStart').hidden = true;
  await refreshLobby(true);
}

async function refreshLobby(force) {
  if (!g$('#cenaLobby').classList.contains('open')) return;
  const st = await loadStatus(force);
  const body = g$('#clBody'), btn = g$('#clStart');
  btn.hidden = true;
  if (!st) { body.innerHTML = '<p class="cl-sub">Não foi possível carregar agora. Verifique sua conexão.</p>'; return; }
  const sl = st.slot, M = MODES[S.mode];
  if (!sl) {
    body.innerHTML = `<p class="cl-sub">Sessão de até ${st.session_minutes} minutos, por voz. Valendo até <b>${st.max_points} pontos</b> no ranking do mês. Você tem uma tentativa por dia.</p>`;
    btn.hidden = false; btn.textContent = 'Iniciar';
    return;
  }
  if (sl.status === 'in_progress' && !S.adv) {
    const p = readPending(sl.id);
    if (p) { submitFinish(p); return; }
    body.innerHTML = `<div class="cl-box cl-today"><b>Sessão em andamento</b><p class="cl-sub" style="margin:0">Uma sessão ficou aberta (a página foi fechada). Libere-a para ver o resultado de hoje.</p><button class="btn" id="clRelease">Liberar sessão</button></div>`;
    g$('#clRelease').onclick = () => releaseStuck(sl.id);
    return;
  }
  const other = sl.mode !== S.mode ? `<p class="cl-sub">Hoje você fez o cenário “${esc(MODES[sl.mode].title)}”. Os dois cenários dividem a mesma tentativa diária.</p>` : '';
  if (sl.status === 'completed') {
    body.innerHTML = `<div class="cl-box cl-today"><b>Cenário de hoje concluído</b><div class="cl-pts">+${nf(sl.points)} pts</div>${sl.title ? `<p class="cl-sub" style="margin:6px 0 0">✧ ${esc(sl.title)} ✧</p>` : ''}<div class="cl-reset">Novo cenário em ${resetsIn(st)}</div></div>${other}`;
  } else {
    body.innerHTML = `<div class="cl-box cl-today"><b>Cenário de hoje encerrado</b><p class="cl-sub" style="margin:0">A sessão terminou sem conclusão. Novo cenário em ${resetsIn(st)}.</p></div>${other}`;
  }
}

async function releaseStuck(slotId) {
  if (S.adv || S.releasing) return; S.releasing = slotId;
  try { const s = user(); try { localStorage.removeItem(pendKey(slotId)); } catch (_) {} await rpc('emaus_cena_release', { p_id: s.id, p_token: s.token }); await refreshLobby(true); }
  catch (_) { toast('Não foi possível liberar agora. Tente de novo.'); }
  finally { S.releasing = null; }
}

// ---------------------------------------------------------------------
// SELETOR DE EPISÓDIO (Reviver Momentos Bíblicos): sem "me surpreenda"; se não escolher, o app sorteia
// ---------------------------------------------------------------------
function renderPick() {
  const q = norm(g$('#cpkSearch').value.trim()), box = g$('#cpkList'), keep = box.scrollTop;
  let h = '';
  [['at', 'Antigo Testamento'], ['nt', 'Novo Testamento']].forEach(([sec, title]) => {
    const items = FE.filter((t) => t.sec === sec && (!q || norm(t.name + ' ' + t.ref).includes(q)));
    if (!items.length) return;
    h += `<div class="cpk-sec">${title}</div>` + items.map((t) => `<button type="button" class="cpk-opt${S.pickSel === t.id ? ' sel' : ''}" data-id="${t.id}"><i></i><span>${esc(t.name)}<small>${esc(t.ref)}</small></span></button>`).join('');
  });
  box.innerHTML = h || '<p class="cl-sub" style="text-align:center">Nenhum episódio encontrado.</p>';
  box.scrollTop = keep;
  g$('#cpkGo').textContent = S.pickSel ? 'Iniciar' : 'Sortear um episódio e iniciar';
  g$('#cpkHint').textContent = S.pickSel ? FE_BY_ID[S.pickSel].name : 'Escolha um tema. Se não escolher, sorteamos um para você.';
}
function openPick() { S.pickSel = null; g$('#cpkSearch').value = ''; renderPick(); g$('#cenaPick').classList.add('open'); g$('#cpkList').scrollTop = 0; }
function closePick() { g$('#cenaPick').classList.remove('open'); }

// ---------------------------------------------------------------------
// ÁUDIO (microfone → 16 kHz PCM; fala do Narrador 24 kHz)
// ---------------------------------------------------------------------
const WORKLET_SRC = `class PcmCapture extends AudioWorkletProcessor { process(i){ const c=i[0]&&i[0][0]; if(c) this.port.postMessage(c.slice(0)); return true; } } registerProcessor('pcm-capture', PcmCapture);`;
async function micInUse(stream) {
  const tr = stream.getAudioTracks()[0];
  if (!tr || tr.readyState !== 'live') return true;
  await sleep(700);
  return tr.muted || tr.readyState !== 'live';
}
async function initAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx(); let stream = null;
  try {
    await ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (await micInUse(stream)) { const er = new Error('mic_busy'); er.name = 'MicBusyError'; throw er; }
  } catch (e) {
    try { stream?.getTracks().forEach((t) => t.stop()); } catch (_) {}
    try { await ctx.close(); } catch (_) {}
    throw e;
  }
  let lastWarn = 0;
  stream.getAudioTracks()[0].addEventListener('mute', () => {
    if (S.adv && !S.adv.finished && Date.now() - lastWarn > 20000) { lastWarn = Date.now(); toast('O microfone foi interrompido. Algum app ou ligação pode estar usando-o.'); }
  });
  const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'application/javascript' }));
  await ctx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
  const src = ctx.createMediaStreamSource(stream), node = new AudioWorkletNode(ctx, 'pcm-capture');
  const silent = ctx.createGain(); silent.gain.value = 0;
  src.connect(node); node.connect(silent); silent.connect(ctx.destination);
  const analyser = ctx.createAnalyser(); analyser.fftSize = 512; analyser.connect(ctx.destination);
  return { ctx, stream, node, analyser, nextTime: 0, sources: new Set(), acc: [], micMuted: false, headphones: false };
}
function b64FromFloats(arr) {
  const i16 = new Int16Array(arr.length);
  for (let i = 0; i < arr.length; i++) i16[i] = Math.round(clamp(arr[i], -1, 1) * 0x7fff);
  const bytes = new Uint8Array(i16.buffer); let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}
const masterSpeaking = (A) => A.ctx.currentTime < A.nextTime + 0.5;
function playPcm24(A, b64) {
  const bin = atob(b64), n = bin.length >> 1, buf = A.ctx.createBuffer(1, n, 24000), ch = buf.getChannelData(0);
  for (let i = 0; i < n; i++) { let v = (bin.charCodeAt(2 * i + 1) << 8) | bin.charCodeAt(2 * i); if (v >= 0x8000) v -= 0x10000; ch[i] = v / 32768; }
  const s = A.ctx.createBufferSource(); s.buffer = buf; s.connect(A.analyser);
  const t = Math.max(A.ctx.currentTime + 0.03, A.nextTime); s.start(t); A.nextTime = t + buf.duration;
  A.sources.add(s); s.onended = () => A.sources.delete(s);
}
function flushPlayback(A) { A.sources.forEach((s) => { try { s.stop(); } catch (_) {} }); A.sources.clear(); A.nextTime = A.ctx.currentTime; }
async function awaitMasterDone(adv, maxMs = 75000) {
  const t0 = Date.now(); let quiet = 0;
  while (Date.now() - t0 < maxMs) {
    if (masterSpeaking(adv.A)) quiet = 0;
    else { quiet = quiet || Date.now(); if (Date.now() - quiet > (adv.turnDone ? 1200 : 5000)) break; }
    await sleep(150);
  }
}

// ---------------------------------------------------------------------
// SESSÃO
// ---------------------------------------------------------------------
const MARKS = {
  biblico: [
    { at: 300, text: '[SISTEMA] MARCO (5 min), NÃO responda falando agora; aplique na sua próxima fala: o participante já deve ter chegado e entendido o contexto; a PRIMEIRA cena do episódio está em andamento, fiel ao relato bíblico.' },
    { at: 720, text: '[SISTEMA] MARCO (12 min), NÃO responda falando agora; aplique na sua próxima fala: o episódio deve estar na segunda ou terceira cena; conduza a travessia para a próxima cena do relato, com contexto histórico e sem inventar nada.' },
    { at: 1200, text: '[SISTEMA] MARCO (20 min), NÃO responda falando agora; aplique na sua próxima fala: leve o episódio ao seu desfecho nos próximos minutos, exatamente como no relato; depois chame scene_complete e inicie a conversa final.' },
    { at: 1380, text: '[SISTEMA] MARCO (23 min), NÃO responda falando agora; aplique na sua próxima fala: se o episódio ainda não terminou, conclua-o AGORA, fiel ao relato, para sobrar tempo da conversa final.' },
  ],
  ateu: [
    { at: 300, text: '[SISTEMA] MARCO (5 min), NÃO responda falando agora; aplique na sua próxima fala: o debate já deve ter percorrido pelo menos duas objeções; aprofunde a mais forte e cobre uma resposta consistente.' },
    { at: 900, text: '[SISTEMA] MARCO (15 min), NÃO responda falando agora; aplique na sua próxima fala: a conversão já é possível, mas só se os critérios foram cumpridos (três linhas distintas e boas respostas às suas duas melhores objeções). Se não, continue firme e justo.' },
    { at: 1320, text: '[SISTEMA] MARCO (22 min), NÃO responda falando agora; aplique na sua próxima fala: caminhe para a conclusão do debate; se ainda não houve resultado, prepare-se para declará-lo (scene_complete) até o minuto 26.' },
  ],
};

function newAdv(ctx, A, sdk) {
  const startMs = new Date(ctx.ends_at).getTime() - (ctx.session_minutes + 2) * 60000;
  return {
    slotId: ctx.slot_id, mode: ctx.mode, A, sdk, token: ctx.token, model: ctx.model, voice: ctx.voice, degraded: !!ctx.degraded,
    endMs: startMs + ctx.session_minutes * 60000, totalMs: ctx.session_minutes * 60000,
    session: null, handle: null, reconnects: 0, opened: false, gotMsg: false,
    warned: false, forced: false, finished: false, closing: false, connected: false, reconnecting: false,
    name: ctx.name, treat: ctx.treat || '', tema: ctx.tema || null, persona: ctx.ateu || null,
    concluded: false, resultado: null, playerEnd: false, playerEndAt: 0, endSaidAt: 0,
    turnDone: true, toolBusy: false, lastPlayerAt: 0, notes: [], pendingAudio: [], marks: {},
    masterBuf: '', youBuf: '', newTurn: true, hist: [], timer: null, raf: null, wake: null,
  };
}

async function begin(mode, tema) {
  if (S.starting || S.adv) return; S.starting = true;
  try { await _begin(mode, tema); } finally { S.starting = false; }
}

async function _begin(mode, tema) {
  const M = MODES[mode]; let A = null, ctx = null;
  closePick();
  busy(true, 'Preparando o microfone…');
  try {
    A = await initAudio();                              // 1º: microfone (se negar, a tentativa do dia não é gasta)
    A.headphones = g$('#clPhones').checked;
    busy(true, mode === 'ateu' ? 'Chamando o ateu…' : 'Chamando o Narrador…');
    ctx = await callFn({ action: 'start', mode, fe: { tema: tema || null } });
    S.offset = ctx.now ? new Date(ctx.now).getTime() - Date.now() : 0;
    const sdk = await import(GENAI_URL);
    S.adv = newAdv(ctx, A, sdk);
    S.adv.rec = startRecorder(A, ctx.slot_id, mode);          // grava a sessão (voz do membro + voz da IA) e envia ao Telegram no fim
    try { window.Emaus?.markDone?.('cena'); } catch (_) {}     // some a etiqueta "Disponível" (volta no próximo reset)
    await connectLive(false);
  } catch (e) {
    console.error('[cenarios] falha ao iniciar:', e);
    if (S.adv) { await sleep(600); teardown(); }
    else if (A) { try { A.stream.getTracks().forEach((t) => t.stop()); A.ctx.close(); } catch (_) {} }
    if (ctx?.slot_id) { await callOut(() => callFn({ action: 'revert', slot_id: ctx.slot_id })); callOut(() => discardRecording(ctx.slot_id)); try { window.Emaus?.unmarkDone?.('cena'); } catch (_) {} }
    S.adv = null; busy(false);
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    const micBusy = e && ['MicBusyError', 'NotReadableError', 'AbortError', 'TrackStartError'].includes(e.name);
    if (micBusy) modal('Microfone em uso', 'O microfone está em uso por outro app ou site. Feche-o e tente de novo.', [['Ok', 1]], 'err');
    else if (denied) modal('Permita o microfone', 'Para conversar por voz, permita o acesso ao microfone nas permissões do Emaús e tente de novo.', [['Entendi', 1]], 'err');
    else if (e.message === 'master_busy' && e.retry_at) {
      const sec = Math.max(1, Math.ceil((new Date(e.retry_at).getTime() - Date.now()) / 1000));
      modal('Narrador ocupado', `Todas as vagas estão ocupadas agora. Sua tentativa de hoje continua garantida. Tente de novo em cerca de ${Math.ceil(sec / 60)} min.`, [['Ok', 1]], 'err');
    } else modal('Não foi possível iniciar', friendly(e.message), [['Ok', 1]], 'err');
    await refreshLobby(true);
    return;
  }
  busy(false);
  enterStage();
}

async function connectLive(isRetry) {
  const adv = S.adv;
  const ai = new adv.sdk.GoogleGenAI({ apiKey: adv.token });
  const config = { responseModalities: [adv.sdk.Modality.AUDIO] };
  if (adv.handle) config.sessionResumption = { handle: adv.handle };
  if (adv.degraded) {
    config.realtimeInputConfig = VAD_CFG; config.inputAudioTranscription = {}; config.outputAudioTranscription = {};
    config.contextWindowCompression = { slidingWindow: {} };
    if (adv.voice) config.speechConfig = { voiceConfig: { prebuiltVoiceConfig: { voiceName: adv.voice } } };
  }
  adv.session = await ai.live.connect({
    model: adv.model, config,
    callbacks: {
      onopen: () => { adv.opened = true; },
      onmessage: (m) => {
        if (!adv.gotMsg) { adv.gotMsg = true; adv.liveMs = Date.now(); callFn({ action: 'live', slot_id: adv.slotId }).catch(() => {}); }
        adv.reconnects = 0;
        onLiveMessage(m).catch((e) => console.error('[cenarios] msg:', e));
      },
      onerror: (e) => { adv.lastErr = `${e?.type || 'error'}: ${String(e?.message || e?.error?.message || 'erro de conexão')}`; },
      onclose: (e) => { adv.lastClose = `código ${e?.code ?? '?'} ${e?.reason || ''}`.trim(); adv.connected = false; onLiveClosed(); },
    },
  });
  adv.connected = true;
  if (isRetry) {
    const buf = adv.pendingAudio.splice(0), speech = buf.some((c) => c.loud);
    if (speech) buf.forEach((c) => { try { adv.session.sendRealtimeInput({ audio: { data: c.b64, mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {} });
    sendText(recapText(adv, speech));
  } else {
    sendText(adv.mode === 'ateu'
      ? '[SISTEMA] INICIAR. Siga a abertura: apresente-se do seu jeito (nome, ocupação e que é ateu), chame o participante pelo nome e pergunte por que ele(a) acredita em Deus.'
      : `[SISTEMA] INICIAR. EPISÓDIO: "${adv.tema?.nome}" (${adv.tema?.ref}). Siga a abertura: boas-vindas calorosas chamando o participante pelo nome, a luz suave que o leva para outra época, e o primeiro personagem em cena falando em primeira pessoa. Não pergunte o nome nem liste opções.`);
  }
}

function recapText(adv, spoke) {
  const left = Math.max(0, adv.endMs - serverNow()), min = Math.floor((adv.totalMs - left) / 60000);
  const hist = adv.hist.slice(-14).map((h) => `${h.who}: ${h.text}`);
  if (adv.masterBuf) hist.push(`Você: ${adv.masterBuf.slice(-300)}`);
  if (adv.youBuf) hist.push(`${adv.name}: ${adv.youBuf.slice(-200)}`);
  const tail = (hist.length ? `Últimas falas: ${hist.join(' | ')}. ` : '') + (spoke ? 'A pessoa acabou de falar durante a queda (você vai ouvi-la agora): responda a ELA e continue.' : 'Retome com UMA frase curta, voltando de onde parou, e espere a pessoa.');
  if (adv.mode === 'ateu') {
    return `[SISTEMA] RECONECTADO após queda de conexão. Continue o MESMO debate como ${adv.persona?.curto || 'o seu personagem'}, sem recomeçar e sem repetir a abertura. Tempo decorrido: ${min} min de ${Math.round(adv.totalMs / 60000)}. `
      + (adv.concluded ? `O resultado JÁ foi declarado (${adv.resultado}): estão na conversa de fechamento amistosa, sem retomar o debate. ` : 'O debate ainda está em andamento. ') + tail;
  }
  return `[SISTEMA] RECONECTADO após queda de conexão. Continue a MESMA cena bíblica, sem recomeçar e sem repetir a abertura, SEMPRE fiel aos relatos bíblicos e sem inventar nada. Episódio: "${adv.tema?.nome}" (${adv.tema?.ref}). Participante: ${adv.name}. `
    + (adv.concluded ? 'O episódio JÁ terminou: vocês estão na conversa final com o personagem principal, dentro do que a Bíblia registra; continue-a. ' : 'O episódio ainda está em andamento: continue-o do ponto em que parou. ')
    + `Tempo decorrido: ${min} min de ${Math.round(adv.totalMs / 60000)}. ` + tail;
}

function sendText(text) {
  const s = S.adv?.session; if (!s) return;
  try { s.sendRealtimeInput({ text }); }
  catch (_) { try { s.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true }); } catch (e) { console.warn(e); } }
}
function chunkLoud(b64) {
  try { const bin = atob(b64); let sum = 0, n = 0; for (let i = 0; i + 1 < bin.length; i += 8) { let v = bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8); if (v > 32767) v -= 65536; sum += v * v; n++; } return n > 0 && Math.sqrt(sum / n) > 700; } catch (_) { return false; }
}
function sendAudio(b64) {
  const adv = S.adv, s = adv?.session; if (!s) return;
  if (adv.connected === false) { if (adv.gotMsg) { adv.pendingAudio.push({ b64, loud: chunkLoud(b64) }); if (adv.pendingAudio.length > 80) adv.pendingAudio.shift(); } return; }
  try { s.sendRealtimeInput({ audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {}
}

function onLiveClosed() {
  const adv = S.adv; if (!adv || adv.finished || adv.closing) return;
  if (!adv.gotMsg) { failStart(friendly(geminiKind(`${adv.lastClose || ''} ${adv.lastErr || ''}`) || 'gemini_unavailable')); return; }
  const left = adv.endMs + GIVEUP_AFTER_S * 1000 - serverNow();
  if (adv.reconnects < 6 && left > 0) {
    adv.reconnects++; setState('thinking', 'Reconectando…');
    setTimeout(() => { if (S.adv === adv && !adv.finished) connectLive(true).catch(() => onLiveClosed()); }, 900 * adv.reconnects);
  } else if (!adv.finished) {
    toast('Conexão perdida. O resultado será enviado com o tempo jogado.');
    finishAdventure(null, true, 'connection_lost');
  }
}
async function failStart(msg) {
  const adv = S.adv; const slot = adv?.slotId;
  if (adv) { adv.finished = true; teardown(); S.adv = null; }
  closeStage(); busy(false);
  if (slot) { await callOut(() => callFn({ action: 'revert', slot_id: slot })); callOut(() => discardRecording(slot)); try { window.Emaus?.unmarkDone?.('cena'); } catch (_) {} }
  modal('Não foi possível conectar', msg, [['Ok', 1]], 'err');
  await refreshLobby(true);
}
function softReconnect(adv, timeLeft) {
  if (adv.reconnecting) return; adv.reconnecting = true;
  const secs = parseFloat(String(timeLeft || '')) || 10, deadline = Date.now() + clamp(secs * 1000 - 3000, 1000, 12000);
  const wait = () => {
    if (S.adv !== adv || adv.finished) return;
    const idle = adv.turnDone && !masterSpeaking(adv.A) && !adv.toolBusy && Date.now() - adv.lastPlayerAt > 2500;
    if (idle || Date.now() > deadline) { adv.reconnecting = false; try { adv.session.close(); } catch (_) {} return; }
    setTimeout(wait, 200);
  };
  wait();
}
const queueNote = (adv, text, urgent) => adv.notes.push({ text, urgent: !!urgent, at: Date.now() });
function flushNotes(adv) {
  if (!adv.notes.length || adv.finished || !adv.session) return;
  const now = Date.now(), idle = adv.turnDone && !masterSpeaking(adv.A) && !adv.toolBusy && now - adv.lastPlayerAt > 1500, urgent = adv.notes.some((n) => n.urgent);
  if (!idle) { if (!(urgent && now - adv.notes.find((n) => n.urgent).at > 8000)) return; }
  else if (!urgent && now - adv.notes[0].at < 40000) return;
  const text = adv.notes.map((n) => n.text).join(' '); adv.notes = []; sendText(text);
}

const END_SAY_RE = /(finaliz|encerr|termin|acab|conclu)\w*[^.!?]{0,30}(sess[ãa]o|debate|epis[óo]dio|cen[áa]rio)|\b(finalizar|encerrar)\b/i;
async function onLiveMessage(msg) {
  const adv = S.adv; if (!adv) return;
  if (msg.sessionResumptionUpdate?.newHandle && msg.sessionResumptionUpdate.resumable !== false) adv.handle = msg.sessionResumptionUpdate.newHandle;
  if (msg.goAway) softReconnect(adv, msg.goAway.timeLeft);
  const sc = msg.serverContent;
  if (sc) {
    if (sc.interrupted) { if (!adv.ending && !adv.forced) flushPlayback(adv.A); adv.newTurn = true; adv.turnDone = true; }
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('audio')) { adv.turnDone = false; playPcm24(adv.A, p.inlineData.data); }
    }
    if (sc.outputTranscription?.text) {
      if (adv.newTurn) {
        if (adv.masterBuf) adv.hist.push({ who: 'Você', text: adv.masterBuf.slice(-320) });
        if (adv.youBuf) adv.hist.push({ who: adv.name, text: adv.youBuf.trim().slice(-200) });
        if (adv.hist.length > 24) adv.hist.splice(0, adv.hist.length - 24);
        adv.masterBuf = ''; adv.youBuf = ''; g$('#cpYou').textContent = ''; adv.newTurn = false;
      }
      adv.masterBuf += sc.outputTranscription.text;
      const m = g$('#cpMaster'), stick = m.scrollHeight - m.scrollTop - m.clientHeight < 48;
      m.textContent = adv.masterBuf.slice(-6000); if (stick) m.scrollTop = m.scrollHeight;
    }
    if (sc.inputTranscription?.text) {
      adv.turnDone = false; adv.lastPlayerAt = Date.now(); adv.youBuf += sc.inputTranscription.text;
      if (END_SAY_RE.test(adv.youBuf)) adv.endSaidAt = Date.now();
      g$('#cpYou').textContent = '“' + adv.youBuf.trim().slice(-160) + '”';
    }
    if (sc.turnComplete) { adv.newTurn = true; adv.turnDone = true; }
  }
  if (msg.toolCall?.functionCalls?.length) await onToolCall(msg.toolCall.functionCalls);
}

async function onToolCall(calls) {
  const adv = S.adv; adv.toolBusy = true; const responses = [];
  for (const c of calls) {
    let out = { ok: true };
    try {
      const a = c.args || {};
      if (c.name === 'scene_complete') {
        if (adv.concluded) out = { ok: true, aviso: 'Já registrado. Continue a conversa de fechamento.' };
        else {
          adv.concluded = true; adv.concludedAt = Date.now(); adv.resultado = adv.mode === 'ateu' ? String(a.resultado || 'empate') : 'concluido'; syncFinishUI();
          out = { ok: true, instrucao: adv.mode === 'ateu'
            ? 'Resultado registrado. Agora comente o resultado e o debate com sinceridade, faça a despedida (30 a 45 segundos) e chame end_session. Não fique calado esperando e não retome o debate. Exceção: se a pessoa falar agora (por exemplo, para orar com você), responda com brevidade e então se despeça e encerre.'
            : 'Episódio concluído. Agora a CONVERSA FINAL com o personagem principal, dentro do que a Bíblia registra, sem novos episódios. NÃO encerre por conta própria: espere FINALIZAR, o pedido expresso da pessoa ou ENCERRAR.' };
        }
      } else if (c.name === 'end_session') {
        const left = adv.endMs - serverNow();
        const ok = adv.playerEnd || adv.forced || left <= END_AT_S * 1000 || (adv.mode === 'ateu' && adv.concluded) || (adv.concluded && adv.endSaidAt && Date.now() - adv.endSaidAt < 120000);
        if (!ok) out = { ok: false, erro: 'Ainda não é hora de encerrar. Continue a conversa de onde está e espere o pedido da pessoa, [SISTEMA] FINALIZAR ou [SISTEMA] ENCERRAR.' };
        else { adv.endPayload = { ...a }; out = { ok: true, aviso: 'Sessão encerrada e registrada. Termine a frase atual; não inicie nada novo nem responda à pessoa.' }; }
      } else out = { ok: false, erro: 'Ferramenta desconhecida.' };
    } catch (e) { out = { ok: false, erro: String(e.message || e) }; }
    responses.push({ id: c.id, name: c.name, response: out });
  }
  const soft = adv.notes.filter((n) => !n.urgent);
  if (soft.length && responses.length) {
    adv.notes = adv.notes.filter((n) => n.urgent);
    const last = responses[responses.length - 1];
    last.response = { ...last.response, aviso_sistema: soft.map((n) => n.text.replace('[SISTEMA] ', '')).join(' ') };
  }
  adv.toolBusy = false;
  try { adv.session.sendToolResponse({ functionResponses: responses }); } catch (e) { console.warn(e); }
  if (adv.endPayload && !adv.finished) finishAdventure(adv.endPayload, false);
}

// ---------------------------------------------------------------------
// PALCO
// ---------------------------------------------------------------------
function setState(state, label) {
  const o = g$('#cpOrb'); o.dataset.state = state;
  const who = S.adv?.persona?.curto || MODES[S.adv?.mode || S.mode].who;
  const names = { idle: `${who} desperta…`, speaking: `${who} fala`, listening: `${who} ouve você`, thinking: `${who} pondera…`, muted: 'Microfone silenciado' };
  g$('#cpState').textContent = label || names[state] || '';
}
function closeStage() { g$('#cenaPalco').classList.remove('open'); document.body.classList.remove('instage'); }
function elapsedS(adv) { return (adv.totalMs - (adv.endMs - serverNow())) / 1000; }
function finishAvail(a) {
  if (!a || a.finished || a.playerEnd || a.forced) return false;
  return a.mode === 'ateu' ? (a.concluded || elapsedS(a) >= DEBATE_FINISH_S) : a.concluded;
}
function syncFinishUI() { const a = S.adv, b = g$('#cpFinish'); b.hidden = !finishAvail(a); }

function enterStage() {
  const adv = S.adv, M = MODES[adv.mode], A = adv.A;
  document.body.classList.add('instage'); g$('#cenaPalco').classList.add('open');
  g$('#cpTitle').innerHTML = `${esc(M.title)}<small>${adv.mode === 'biblico' && adv.tema ? esc(adv.tema.nome + ' · ' + adv.tema.ref) : (adv.persona ? 'com ' + esc(adv.persona.nome) + ' · ' + esc(adv.persona.titulo) : 'debate')}</small>`;
  g$('#cpMaster').textContent = ''; g$('#cpYou').textContent = '';
  g$('#cpPhones').setAttribute('aria-pressed', String(A.headphones)); g$('#cpMic').classList.remove('muted');
  setState('idle'); syncFinishUI();
  const ratio = A.ctx.sampleRate / 16000;
  A.node.port.onmessage = (e) => {
    const open = !(A.micMuted || A.endMute || (!A.headphones && masterSpeaking(A)));     // sem eco: não ouve enquanto a IA fala
    recGate(adv.rec, open);
    if (!open) return;
    const f = e.data, outLen = Math.floor(f.length / ratio);
    for (let i = 0; i < outLen; i++) { const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio)); let sum = 0; for (let j = a; j < b && j < f.length; j++) sum += f[j]; A.acc.push(sum / (b - a)); }
    while (A.acc.length >= SEND_CHUNK) sendAudio(b64FromFloats(A.acc.splice(0, SEND_CHUNK)));
  };
  const buf = new Uint8Array(A.analyser.fftSize), orb = g$('#cpOrb');
  const loop = () => {
    if (!S.adv) return;
    A.analyser.getByteTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
    orb.style.setProperty('--lvl', clamp(Math.sqrt(s / buf.length) * 3.2, 0, 1).toFixed(3));
    if (orb.dataset.state !== 'thinking') { const want = A.micMuted ? 'muted' : masterSpeaking(A) ? 'speaking' : 'listening'; if (orb.dataset.state !== want) setState(want); }
    adv.raf = requestAnimationFrame(loop);
  };
  loop();
  adv.timer = setInterval(advTick, 250);
  try { navigator.wakeLock?.request('screen').then((w) => { adv.wake = w; }).catch(() => {}); } catch (_) {}
  window.addEventListener('beforeunload', guardUnload);
}
function guardUnload(e) { if (S.adv && !S.adv.finished) { e.preventDefault(); e.returnValue = ''; } }

function silenceCheck(adv, left) {
  const M = MODES[adv.mode];
  if (adv.mode === 'ateu' && adv.concluded) { adv.quietSince = 0; return; }
  if (adv.finished || adv.ending || adv.forced || adv.playerEnd || adv.reconnecting || !adv.session || !adv.connected || left < 100000) { adv.quietSince = 0; return; }
  const quiet = adv.turnDone && !masterSpeaking(adv.A) && !adv.toolBusy && !adv.notes.length && !adv.A.micMuted;
  if (!quiet) { adv.quietSince = 0; return; }
  const now = Date.now();
  if (!adv.quietSince) { adv.quietSince = Math.max(now, adv.lastPlayerAt || 0); if ((adv.lastPlayerAt || 0) > (adv.lastNudgeAt || 0)) adv.silenceStage = 0; return; }
  if (adv.lastPlayerAt > adv.quietSince) { adv.quietSince = adv.lastPlayerAt; adv.silenceStage = 0; }
  if (now - adv.quietSince < ((adv.silenceStage || 0) === 0 ? M.hintMs : M.silMs)) return;
  adv.quietSince = now; adv.lastNudgeAt = now;
  if (!adv.silenceStage) {
    adv.silenceStage = 1;
    sendText(adv.mode === 'ateu'
      ? '[SISTEMA] DICA: a pessoa está calada há mais de 15 segundos. Reformule sua última pergunta de forma mais curta e simples, sem entregar a resposta, e CALE-SE.'
      : '[SISTEMA] DICA: a pessoa está calada há mais de 10 segundos. Dê AGORA, em voz, três opções curtas e numeradas do que ela pode perguntar ou fazer na cena ("Você pode: primeiro, ...; segundo, ...; ou terceiro, ...") e CALE-SE.');
    return;
  }
  sendText(adv.mode === 'ateu'
    ? '[SISTEMA] SILENCIO: a pessoa continua calada. Traga um NOVO ângulo, com uma objeção diferente, em 4 a 6 frases, e CALE-SE.'
    : '[SISTEMA] SILENCIO: a pessoa continua calada. Conduza a cena SOZINHO com UMA fala ou ação de um personagem em primeira pessoa (5 a 8 frases) que avance o relato, sem criar fatos novos, termine com um convite e CALE-SE.');
}

function advTick() {
  const adv = S.adv; if (!adv || adv.finished) return;
  const left = adv.endMs - serverNow();
  g$('#cpTime').textContent = mmss(left);
  g$('#cpRing').style.strokeDashoffset = String(163.36 * (1 - clamp(left / adv.totalMs, 0, 1)));
  const t = g$('#cpTimer'); t.classList.toggle('warn', left <= WARN_AT_S * 1000 && left > END_AT_S * 1000); t.classList.toggle('crit', left <= END_AT_S * 1000);
  silenceCheck(adv, left); syncFinishUI();
  const el = elapsedS(adv);
  for (const m of MARKS[adv.mode]) if (!adv.marks[m.at] && el >= m.at && left > WARN_AT_S * 1000) { adv.marks[m.at] = true; if (!adv.concluded) queueNote(adv, m.text, false); }
  if (!adv.warned && left <= WARN_AT_S * 1000) {
    adv.warned = true;
    queueNote(adv, adv.mode === 'ateu'
      ? '[SISTEMA] RESTAM 2 MINUTOS (NÃO responda falando agora; aplique na sua próxima fala). Leve o debate ao fechamento; se ainda não declarou o resultado, declare agora (scene_complete). NÃO chame end_session ainda: só com FINALIZAR ou ENCERRAR (resta 1 minuto).'
      : '[SISTEMA] RESTAM 2 MINUTOS (NÃO responda falando agora; aplique na sua próxima fala). Se o episódio ainda não terminou, conclua-o agora, fiel ao relato; depois leve a conversa final a um fechamento caloroso. NÃO chame end_session ainda: só com FINALIZAR ou ENCERRAR (resta 1 minuto).', false);
  }
  if (!adv.forced && left <= END_AT_S * 1000) {
    adv.forced = true; adv.A.endMute = true; syncFinishUI();
    queueNote(adv, adv.mode === 'ateu'
      ? `[SISTEMA] ENCERRAR. Resta 1 minuto. Faça a despedida de ${adv.persona?.curto || 'seu personagem'} em 30 a 45 segundos (cordial, com um comentário sincero sobre o debate e o resultado) e chame end_session.`
      : '[SISTEMA] ENCERRAR. Resta 1 minuto. Faça a despedida em 30 a 45 segundos: o personagem principal do episódio dá uma palavra final fiel ao que a Bíblia registra, em tom de encorajamento (sem inventar doutrina); resuma a experiência em tom de narrador e chame end_session.', true);
  }
  if (adv.mode === 'ateu' && adv.concluded && !adv.playerEnd && !adv.forced && Date.now() - adv.concludedAt > 100000
      && adv.turnDone && !masterSpeaking(adv.A) && !adv.toolBusy && Date.now() - adv.lastPlayerAt > 8000) {
    adv.playerEnd = true; adv.playerEndAt = Date.now(); adv.A.endMute = true; syncFinishUI();
    queueNote(adv, `[SISTEMA] FINALIZAR. O debate já tem resultado. Faça agora a despedida de ${adv.persona?.curto || 'seu personagem'} em 30 a 45 segundos (cordial, com um comentário sincero sobre o debate) e chame end_session. Não inicie nada novo nem faça perguntas.`, true);
  }
  if (adv.playerEnd && Date.now() - adv.playerEndAt > 75000) { finishAdventure(null, true, 'master_timeout'); return; }
  flushNotes(adv);
  if (left <= -GIVEUP_AFTER_S * 1000) finishAdventure(null, true, 'master_timeout');
}

async function askFinish() {
  const a = S.adv; if (!a || !finishAvail(a)) return;
  const early = elapsedS(a) < 15 * 60;
  const ok = await modal('Finalizar agora?', early ? 'Sessões mais longas rendem mais pontos. Deseja finalizar mesmo assim?' : 'Deseja finalizar a sessão agora?', [['Continuar', 0, 'sec'], ['Finalizar', 1]]);
  if (!ok || !S.adv || S.adv.finished || S.adv.playerEnd) return;
  a.playerEnd = true; a.playerEndAt = Date.now(); a.A.endMute = true; syncFinishUI();
  queueNote(a, a.mode === 'ateu'
    ? `[SISTEMA] FINALIZAR. A pessoa quer encerrar. Faça agora a despedida de ${a.persona?.curto || 'seu personagem'} em 30 a 45 segundos (cordial, com um comentário sincero sobre o debate) e chame end_session. Não inicie nada novo nem faça perguntas.`
    : '[SISTEMA] FINALIZAR. A pessoa escolheu finalizar. Faça agora a despedida em 30 a 45 segundos (uma palavra final do personagem principal, fiel à Bíblia, e um resumo da experiência em tom de narrador) e chame end_session. Não inicie nada novo nem faça perguntas.', true);
}

// o botão voltar do aparelho / o X chamam isto (guard do emaus.html): confirmar a saída
async function confirmExit() {
  const a = S.adv; if (!a || a.finished) return true;
  const ok = await modal('Sair da sessão?', a.gotMsg ? 'Se sair agora, a sessão será encerrada e sua tentativa de hoje será usada. Você receberá apenas os pontos proporcionais ao tempo jogado.' : 'Se sair agora, a sessão será cancelada.', [['Continuar', 0, 'sec'], ['Sair', 1]]);
  if (!ok) return false;
  if (!S.adv || S.adv.finished) return true;
  if (!a.gotMsg) { a.finished = true; const slot = a.slotId; teardown(); S.adv = null; closeStage(); callOut(() => callFn({ action: 'revert', slot_id: slot })).then(() => { discardRecording(slot); try { window.Emaus?.unmarkDone?.('cena'); } catch (_) {} refreshLobby(true); }); return true; }
  finishAdventure(null, true, 'left'); return true;
}

function teardown() {
  const adv = S.adv; if (!adv) return;
  adv.closing = true; clearInterval(adv.timer); cancelAnimationFrame(adv.raf);
  try { adv.session?.close(); } catch (_) {}
  try { adv.A.node.port.onmessage = null; adv.A.stream.getTracks().forEach((t) => t.stop()); adv.A.ctx.close(); } catch (_) {}
  try { adv.wake?.release(); } catch (_) {}
  window.removeEventListener('beforeunload', guardUnload);
}

// ---------------------------------------------------------------------
// ENCERRAMENTO e RESULTADO
// ---------------------------------------------------------------------
async function finishAdventure(payload, fallback, reason) {
  const adv = S.adv; if (!adv || adv.finished) return;
  adv.finished = true;
  if (!fallback) { adv.ending = true; adv.A.endMute = true; await awaitMasterDone(adv); }
  const resultado = payload?.resultado || adv.resultado || null;
  const clientSeconds = adv.liveMs ? Math.round((Date.now() - adv.liveMs) / 1000) : null;
  const meta = { mode: adv.mode, tema: adv.tema?.nome || '', treat: adv.treat, name: adv.name };
  let recRes = null;
  if (adv.rec) { try { recRes = await stopRecorder(adv.rec); } catch (_) {} }
  teardown(); S.adv = null; closeStage();
  const p = payload || { courage: 12, creativity: 12, resolution: 12, roleplay: 12, outcome: 'vitoria_parcial', chronicle: '' };
  const pending = { slot_id: adv.slotId, detail: { courage: p.courage, creativity: p.creativity, resolution: p.resolution, roleplay: p.roleplay }, outcome: p.outcome, chronicle: p.chronicle, title: p.title || '', client_seconds: clientSeconds, boss: adv.mode === 'ateu' && resultado === 'convertido', resultado, reason: reason || (fallback ? 'fallback' : 'narrador'), meta };
  try { localStorage.setItem(pendKey(adv.slotId), JSON.stringify(pending)); } catch (_) {}
  if (recRes) sendRecording({ ...recRes, advType: adv.mode, title: p.title || '', outcome: p.outcome || '' }).catch(() => {});
  await submitFinish(pending);
}
async function submitFinish(pending) {
  if (S.submitting) return; S.submitting = true;
  busy(true, 'Calculando seus pontos…');
  try {
    const out = await callFn({ action: 'finish', slot_id: pending.slot_id, detail: pending.detail, outcome: pending.outcome, chronicle: pending.chronicle, title: pending.title, client_seconds: pending.client_seconds, boss_defeated: !!pending.boss });
    try { localStorage.removeItem(pendKey(pending.slot_id)); } catch (_) {}
    busy(false); S.status = null; window.__cenaStatus = null; window.Emaus?.dropCaches?.();
    showResult(out.result, pending);
  } catch (e) {
    busy(false);
    if (/slot_not_in_progress|slot_not_found|too_late/.test(e.message)) { try { localStorage.removeItem(pendKey(pending.slot_id)); } catch (_) {} }
    toast(friendly(e.message) + ' Seu resultado ficou guardado.');
    await refreshLobby(true);
  } finally { S.submitting = false; }
}

const RES_NAMES = {
  biblico: { vitoria: 'Episódio concluído', vitoria_parcial: 'Episódio vivido em parte', fuga: 'Sessão interrompida', derrota: 'Sessão interrompida' },
  ateu: { convertido: 'O ateu se converteu!', vencido: 'Você venceu o debate', empate: 'Debate empatado', perdido: 'O ateu venceu o debate' },
};
const REASON_NOTE = {
  connection_lost: 'A conexão caiu e não voltou. A nota foi neutra; os pontos foram calculados pelo tempo jogado.',
  master_timeout: 'A sessão não foi encerrada a tempo. A nota foi neutra; os pontos foram calculados pelo tempo jogado.',
  left: 'Você saiu antes do fim. A nota foi neutra; os pontos foram calculados pelo tempo jogado.',
};
const fmtPlayed = (sec) => { const s = Math.max(0, Math.round(Number(sec) || 0)); return s >= 60 ? `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s` : `${s} s`; };
function countUp(e, to, ms) { const t0 = performance.now(); const step = (t) => { const k = clamp((t - t0) / ms, 0, 1); e.textContent = nf(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }

function showResult(r, pending) {
  const meta = pending.meta || {}, mode = meta.mode || 'biblico', M = MODES[mode], d = r.detail || {};
  const title = mode === 'ateu' && pending.resultado && RES_NAMES.ateu[pending.resultado] ? RES_NAMES.ateu[pending.resultado] : RES_NAMES.biblico[r.outcome] || 'Sessão encerrada';
  const bad = r.outcome === 'derrota' || r.outcome === 'fuga' || pending.resultado === 'perdido';
  const C = 2 * Math.PI * 56, keys = ['courage', 'creativity', 'resolution', 'roleplay'];
  g$('#rsIn').innerHTML = `
    <div class="rs-eye">${esc(M.title)}</div>
    <h2 class="rs-title ${bad ? 'bad' : ''}">${esc(title)}</h2>
    ${r.title ? `<p class="rs-adv">✧ ${esc(r.title)} ✧</p>` : ''}
    <div class="rs-ring"><svg viewBox="0 0 130 130" width="130" height="130"><circle cx="65" cy="65" r="56" fill="none" stroke="rgba(217,180,90,.22)" stroke-width="8"/><circle id="rsArc" cx="65" cy="65" r="56" fill="none" stroke="#f0d58a" stroke-width="8" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="transition:stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1);transform:rotate(-90deg);transform-origin:center"/></svg><div class="num"><span id="rsNum">0</span><small>NOTA</small></div></div>
    <div class="rs-bars">${keys.map((k, i) => `<div class="rs-row"><span>${M.labels[i]}</span><div><i data-w="${clamp((d[k] || 0) / 25 * 100, 0, 100)}"></i></div><span>${d[k] ?? 0}</span></div>`).join('')}</div>
    <div class="rs-pts"><b>+<span id="rsPts">0</span> pts</b><small>${r.month_points != null ? `Você tem ${nf(r.month_points)} pontos neste mês` : 'pontos adicionados ao ranking do mês'}</small></div>
    ${r.chronicle ? `<div class="rs-chr"><h4>Crônica</h4>${esc(r.chronicle)}</div>` : ''}
    <p class="rs-note">${meta.treat ? esc(meta.treat[0].toUpperCase() + meta.treat.slice(1) + ' ' + (meta.name || '')) + ', v' : 'V'}ocê jogou ${fmtPlayed(r.seconds_played)} · ${r.reward_pct ?? 0}% da pontuação máxima${r.concluded ? ' · sessão concluída' : ''}</p>
    ${REASON_NOTE[pending.reason] ? `<p class="rs-note warn">${REASON_NOTE[pending.reason]}</p>` : ''}
    <button class="btn" id="rsRank">Ver ranking</button><button class="btn sec" id="rsBack">Voltar</button>`;
  g$('#cenaRes').classList.add('open'); g$('#cenaRes').scrollTop = 0;
  g$('#rsBack').onclick = () => closeResult();
  g$('#rsRank').onclick = () => { closeResult(); setTimeout(() => window.Emaus?.go?.('ranking'), 60); };
  requestAnimationFrame(() => setTimeout(() => {
    document.querySelectorAll('#rsIn .rs-bars i').forEach((e) => { e.style.width = e.dataset.w + '%'; });
    g$('#rsArc').style.strokeDashoffset = String(C * (1 - clamp((r.score_total || 0) / 100, 0, 1)));
    countUp(g$('#rsNum'), r.score_total || 0, 1600); countUp(g$('#rsPts'), r.points || 0, 1800);
  }, 250));
}
function closeResult() { g$('#cenaRes').classList.remove('open'); S.status = null; window.__cenaStatus = null; refreshLobby(true); openHub(); }

// ---------------------------------------------------------------------
// LIGAÇÕES (botões)
// ---------------------------------------------------------------------
function bind() {
  g$('#cnBiblico').onclick = () => window.Emaus.go('cenarios-biblico');
  g$('#cnAteu').onclick = () => window.Emaus.go('cenarios-ateu');
  g$('#clStart').onclick = () => { if (S.adv || S.starting) return; try { LS.set('emaus.cena.phones', g$('#clPhones').checked ? '1' : '0'); } catch (_) {} if (S.mode === 'biblico') openPick(); else begin('ateu', null); };
  g$('#cpkNo').onclick = closePick;
  g$('#cpkGo').onclick = () => begin('biblico', S.pickSel);
  g$('#cpkSearch').addEventListener('input', renderPick);
  g$('#cpkList').addEventListener('click', (e) => { const b = e.target.closest('.cpk-opt'); if (!b) return; S.pickSel = S.pickSel === b.dataset.id ? null : b.dataset.id; renderPick(); });
  g$('#cpLeave').onclick = () => window.Emaus.back();
  g$('#cpMic').onclick = () => { const a = S.adv; if (!a) return; a.A.micMuted = !a.A.micMuted; g$('#cpMic').classList.toggle('muted', a.A.micMuted); g$('#cpMic').setAttribute('aria-pressed', String(a.A.micMuted)); setState(a.A.micMuted ? 'muted' : 'listening'); };
  g$('#cpPhones').onclick = () => { const a = S.adv; if (!a) return; a.A.headphones = !a.A.headphones; g$('#cpPhones').setAttribute('aria-pressed', String(a.A.headphones)); };
  g$('#cpFinish').onclick = askFinish;
  document.addEventListener('visibilitychange', () => { if (!document.hidden && g$('#cenaLobby').classList.contains('open')) refreshLobby(false); });
}

window.addEventListener('beforeunload', () => {});
const API = { openHub, openLobby, confirmExit, isActive: () => !!(S.adv && !S.adv.finished) };
const pend = (window.EmausCena && window.EmausCena.q) || [];
window.EmausCena = API;
bind();
pend.forEach(([fn, args]) => { try { API[fn](...args); } catch (e) { console.warn(e); } });
