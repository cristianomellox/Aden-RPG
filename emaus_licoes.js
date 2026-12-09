// =====================================================================
// emaus_licoes.js — LIÇÕES do Emaús: quiz bíblico por voz com Gemini Live (10 perguntas, 3 níveis).
// Mesma infraestrutura dos Cenários da Fé (emaus-token, mission_slots, 1 tentativa por dia), mas SEM interpretação.
// O app conduz o fluxo (abertura → 10 s → perguntas → feedback + animação → encerramento) e o Narrador (IA) pergunta e avalia.
// Usa as globais do emaus.html: $, SB, SBH, rpc, sess, modal, LS, e window.Emaus (go/back/dropCaches/markDone).
// =====================================================================
import { startRecorder, recGate, stopRecorder, sendRecording, discardRecording } from '/emaus_rec.js';

const GENAI_URL = 'https://cdn.jsdelivr.net/npm/@google/genai@2.31.0/+esm';   // versão FIXA
const SEND_CHUNK = 1280;
const TOTAL = 10;
const PRE_SECONDS = 10;                  // contagem grande antes da pergunta 1
const STALL_RESEND = 15000, STALL_RESEND2 = 28000, STALL_RECONNECT = 40000, STALL_GIVEUP = 70000;   // Narrador mudo depois de um comando
const VAD_T = 0.02, VAD_FRAMES = 60;     // detector de "começou a falar" (~160 ms de voz)
const VAD_CFG = { automaticActivityDetection: { startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', prefixPaddingMs: 120, silenceDurationMs: 800 } };

const LV = {
  neofito:   { id: 'neofito',   nome: 'Neófito',   seg: 30, pts: 3,  cor: '#4cc27a', desc: 'Nível fácil: 30 segundos para a resposta e 3 pontos para cada acerto.' },
  discipulo: { id: 'discipulo', nome: 'Discípulo', seg: 15, pts: 6,  cor: '#5aa8ff', desc: 'Nível intermediário: 15 segundos para a resposta e 6 pontos para cada acerto.' },
  apostolo:  { id: 'apostolo',  nome: 'Apóstolo',  seg: 5,  pts: 10, cor: '#f0b43c', desc: 'Nível difícil: 5 segundos para a resposta e 10 pontos para cada acerto.' },
};

const g$ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (n) => Number(n || 0).toLocaleString('pt-BR');
const callOut = async (f) => { try { return await f(); } catch (_) { return null; } };

const ERR = {
  already_today: 'Você já fez a sua lição de hoje. Volte amanhã!',
  not_allowed: 'Sua conta não pode participar.',
  unauthorized: 'Sessão expirada. Entre novamente no Emaús.',
  invalid_type: 'Lição inválida. Tente novamente.',
  master_busy: 'O Narrador está ocupado com outros irmãos. Tente novamente em alguns minutos.',
  gemini_unavailable: 'O Narrador está indisponível no momento. Tente novamente em alguns minutos.',
  gemini_auth: 'O Narrador está em manutenção. Tente novamente mais tarde.',
  gemini_token_failed: 'O Narrador não respondeu. Tente novamente em instantes.',
  gemini_rejected: 'O Narrador recusou a configuração. Tente novamente.',
  server_not_configured: 'O Narrador está em manutenção. Tente novamente mais tarde.',
  prepare_failed: 'Não foi possível preparar a lição. Tente novamente.',
  no_connection: 'Sem conexão com o servidor. Verifique a sua internet e tente novamente.',
  slot_not_in_progress: 'Esta lição já foi encerrada.',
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

const S = { status: null, statusAt: 0, adv: null, starting: false, offset: 0, releasing: false, submitting: false, TWEEN: null };
const serverNow = () => Date.now() + S.offset;
const user = () => (typeof sess === 'function' ? sess() : null);
const pendKey = (slot) => 'emaus.lic.pend.' + slot;
const readPending = (slot) => { try { return JSON.parse(localStorage.getItem(pendKey(slot)) || 'null'); } catch (_) { return null; } };

function toast(msg) { const t = document.createElement('div'); t.className = 'cn-toast'; t.textContent = msg; document.body.append(t); setTimeout(() => t.remove(), 4200); }
function busy(on, text) { if (on) modal(text || 'Aguarde…', '', [], 'spin'); else g$('#md').hidden = true; }

async function callFn(body) {
  const s = user(); if (!s) throw new Error('unauthorized');
  let r;
  try { r = await fetch(SB + '/functions/v1/emaus-token', { method: 'POST', headers: SBH, body: JSON.stringify({ ...body, emaus: { id: s.id, token: s.token } }) }); }
  catch (_) { throw new Error('no_connection'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    if (j.error === 'unauthorized') { try { LS.del('emaus.sess'); } catch (_) {} location.hash = ''; location.reload(); }
    const e = new Error(j.error || 'prepare_failed'); e.retry_at = j.retry_at; throw e;
  }
  return j;
}

// ---------------------------------------------------------------------
// STATUS (1 chamada pequena, compartilhada com os Cenários)
// ---------------------------------------------------------------------
async function loadStatus(force) {
  const c = window.__cenaStatus;
  if (!force && c && Date.now() - c.t < 15000) { S.status = c.d; S.statusAt = c.t; return c.d; }
  const s = user(); if (!s) return null;
  try {
    const d = await rpc('emaus_cena_status', { p_id: s.id, p_token: s.token });
    window.__cenaStatus = { t: Date.now(), d }; S.status = d; S.statusAt = Date.now();
    try { if (d && d.licao) window.Emaus?.markDone?.('licao'); if (d && d.slot) window.Emaus?.markDone?.('cena'); } catch (_) {}
  } catch (e) { if (/42501|forbidden/i.test(String(e.message))) { try { LS.del('emaus.sess'); } catch (_) {} location.hash = ''; location.reload(); } }
  return S.status;
}
function resetsIn(st) {
  const sec = Math.max(0, (st?.resets_in || 0) - Math.round((Date.now() - (S.statusAt || Date.now())) / 1000));
  const h = Math.floor(sec / 3600), m = Math.ceil((sec % 3600) / 60);
  return h > 0 ? `${h} h ${String(m % 60).padStart(2, '0')} min` : `${Math.max(1, m)} min`;
}

// ---------------------------------------------------------------------
// TELA DAS LIÇÕES (3 cards, um por linha)
// ---------------------------------------------------------------------
async function openHub() {
  g$('#lvList').classList.add('loading');
  g$('#lcPhones0').checked = (typeof LS !== 'undefined' && LS.get('emaus.cena.phones') === '1');
  await renderHub(true);
}
async function renderHub(force) {
  if (!g$('#licoes').classList.contains('open')) return;
  const st = await loadStatus(force), sl = st && st.licao, note = g$('#lvNote'), list = g$('#lvList');
  list.classList.remove('loading');
  let can = true, html = '';
  if (!st) { note.innerHTML = '<p>Não foi possível carregar agora. Verifique sua conexão.</p>'; can = false; }
  else if (!sl) note.innerHTML = '<p>Você tem <b>1 lição por dia</b>: 10 perguntas bíblicas por voz. Tenha a Bíblia em mãos e não saia da tela durante a lição.</p>';
  else if (sl.status === 'completed') {
    can = false;
    html = `<div class="lv-done"><b>Lição de hoje concluída</b><div class="lv-pts">+${nf(sl.points)} pts</div><p>${nf(sl.correct)} de 10 acertos${sl.level && LV[sl.level] ? ' · ' + LV[sl.level].nome : ''}</p><small>Nova lição em ${resetsIn(st)}</small></div>`;
  } else if (sl.status === 'in_progress' && !S.adv) {
    can = false;
    const p = readPending(sl.id);
    if (p) { submitFinish(p); return; }
    html = `<div class="lv-done"><b>Lição em andamento</b><p>Uma lição ficou aberta (a página foi fechada). Libere-a para ver o resultado de hoje.</p><button class="btn" id="lvRelease">Liberar lição</button></div>`;
  } else { can = false; html = `<div class="lv-done"><b>Lição de hoje encerrada</b><p>A lição terminou sem conclusão.</p><small>Nova lição em ${resetsIn(st)}</small></div>`; }
  if (html) note.innerHTML = html;
  list.classList.toggle('dis', !can);
  const rel = g$('#lvRelease'); if (rel) rel.onclick = () => releaseStuck(sl.id);
}
async function releaseStuck(slotId) {
  if (S.adv || S.releasing) return; S.releasing = true;
  try {
    const s = user(); try { localStorage.removeItem(pendKey(slotId)); } catch (_) {}
    await rpc('emaus_cena_release', { p_id: s.id, p_token: s.token, p_kind: 'licao' });
    window.__cenaStatus = null; await renderHub(true);
  } catch (_) { toast('Não foi possível liberar agora. Tente de novo.'); }
  finally { S.releasing = false; }
}

// ---------------------------------------------------------------------
// ÁUDIO (igual ao dos Cenários)
// ---------------------------------------------------------------------
const WORKLET_SRC = `class PcmCapture extends AudioWorkletProcessor { process(i){ const c=i[0]&&i[0][0]; if(c) this.port.postMessage(c.slice(0)); return true; } } registerProcessor('pcm-capture', PcmCapture);`;
async function micInUse(stream) { const tr = stream.getAudioTracks()[0]; if (!tr || tr.readyState !== 'live') return true; await sleep(700); return tr.muted || tr.readyState !== 'live'; }
async function initAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const ctx = new Ctx(); let stream = null;
  try {
    await ctx.resume();
    stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
    if (await micInUse(stream)) { const er = new Error('mic_busy'); er.name = 'MicBusyError'; throw er; }
  } catch (e) { try { stream?.getTracks().forEach((t) => t.stop()); } catch (_) {} try { await ctx.close(); } catch (_) {} throw e; }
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

// ---------------------------------------------------------------------
// INÍCIO
// ---------------------------------------------------------------------
function newAdv(ctx, A, sdk, lv) {
  return {
    slotId: ctx.slot_id, lv: lv.id, L: lv, A, sdk, token: ctx.token, model: ctx.model, voice: ctx.voice, degraded: !!ctx.degraded,
    endMs: new Date(ctx.ends_at).getTime(), totalMs: ctx.session_minutes * 60000,
    name: ctx.name, treat: ctx.treat || '',
    session: null, handle: null, reconnects: 0, gotMsg: false, liveMs: 0, connected: false, finished: false, closing: false,
    phase: 'intro', n: 0, correct: 0, answers: [], reportedN: 0,
    spoke: false, turnDone: true, lastTurnAt: 0, lastAudioAt: 0, toolBusy: false, noteAt: Date.now(), resent: false,
    stage: 0, stalled: false, msgCount: 0, streaming: false,
    cdEnd: 0, heardAt: 0, timeoutAt: 0, avaliei: 0, reportAt: 0, endAt: 0, preT: 0, vadN: 0,
    hiddenAt: 0, masterBuf: '', youBuf: '', newTurn: true, hist: [], pendingAudio: [], timer: null, raf: null, wake: null, rec: null,
  };
}

async function confirmStart(id) {
  if (S.adv || S.starting) return;
  const lv = LV[id]; if (!lv) return;
  const ok = await modal(`Iniciar lição ${lv.nome}?`, `Você tem 1 lição por dia. São 10 perguntas por voz, com ${lv.seg} segundos para começar a responder e ${lv.pts} pontos por acerto. Tenha a Bíblia em mãos e NÃO saia da tela: sair encerra a lição.`, [['Cancelar', 0, 'sec'], ['Iniciar', 1]]);
  if (!ok) return;
  try { LS.set('emaus.cena.phones', g$('#lcPhones0').checked ? '1' : '0'); } catch (_) {}
  begin(lv);
}

async function begin(lv) {
  if (S.starting || S.adv) return; S.starting = true;
  let A = null, ctx = null;
  busy(true, 'Preparando o microfone…');
  try {
    A = await initAudio();
    A.headphones = g$('#lcPhones0').checked;
    busy(true, 'Chamando o Narrador…');
    ctx = await callFn({ action: 'start', mode: 'licao', nivel: lv.id });
    S.offset = ctx.now ? new Date(ctx.now).getTime() - Date.now() : 0;
    const sdk = await import(GENAI_URL);
    try { S.TWEEN = await import('@tweenjs/tween.js'); } catch (_) { S.TWEEN = null; }
    S.adv = newAdv(ctx, A, sdk, lv);
    S.adv.rec = startRecorder(A, ctx.slot_id, 'licao-' + lv.id);
    try { window.Emaus?.markDone?.('licao'); } catch (_) {}
    await connectLive(false);
  } catch (e) {
    console.error('[licoes] falha ao iniciar:', e);
    if (S.adv) { await sleep(600); teardown(); }
    else if (A) { try { A.stream.getTracks().forEach((t) => t.stop()); A.ctx.close(); } catch (_) {} }
    if (ctx?.slot_id) { await callOut(() => callFn({ action: 'revert', slot_id: ctx.slot_id })); callOut(() => discardRecording(ctx.slot_id)); try { window.Emaus?.unmarkDone?.('licao'); } catch (_) {} }
    S.adv = null; busy(false); S.starting = false;
    const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
    const micBusy = e && ['MicBusyError', 'NotReadableError', 'AbortError', 'TrackStartError'].includes(e.name);
    if (micBusy) modal('Microfone em uso', 'O microfone está em uso por outro app ou site. Feche-o e tente de novo.', [['Ok', 1]], 'err');
    else if (denied) modal('Permita o microfone', 'Para responder por voz, permita o acesso ao microfone nas permissões do Emaús e tente de novo.', [['Entendi', 1]], 'err');
    else if (e.message === 'master_busy' && e.retry_at) {
      const sec = Math.max(1, Math.ceil((new Date(e.retry_at).getTime() - Date.now()) / 1000));
      modal('Narrador ocupado', `Todas as vagas estão ocupadas agora. Sua lição de hoje continua garantida. Tente de novo em cerca de ${Math.ceil(sec / 60)} min.`, [['Ok', 1]], 'err');
    } else modal('Não foi possível iniciar', friendly(e.message), [['Ok', 1]], 'err');
    window.__cenaStatus = null; await renderHub(true);
    return;
  }
  busy(false); S.starting = false;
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
      onopen: () => {},
      onmessage: (m) => {
        if (!adv.gotMsg) { adv.gotMsg = true; adv.liveMs = Date.now(); callFn({ action: 'live', slot_id: adv.slotId }).catch(() => {}); }
        adv.reconnects = 0; adv.msgCount = (adv.msgCount || 0) + 1;
        onLiveMessage(m).catch((e) => console.error('[licoes] msg:', e));
      },
      onerror: (e) => { adv.lastErr = `${e?.type || 'error'}: ${String(e?.message || e?.error?.message || 'erro de conexão')}`; },
      onclose: (e) => { adv.lastClose = `código ${e?.code ?? '?'} ${e?.reason || ''}`.trim(); adv.connected = false; onLiveClosed(); },
    },
  });
  adv.connected = true;
  if (isRetry) {
    const buf = adv.pendingAudio.splice(0);
    if (buf.some((c) => c.loud)) buf.forEach((c) => { try { adv.session.sendRealtimeInput({ audio: { data: c.b64, mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {} });
    sendNote(recapText(adv), false);
    if (['intro', 'asking', 'feedback', 'ending'].includes(adv.phase)) { adv.spoke = false; adv.turnDone = false; adv.noteAt = Date.now() - 25000; adv.stage = 3; adv.stalled = true; }   // dá mais 30 s à sessão renovada
  } else {
    sendNote(`[SISTEMA] INICIAR. Participante: ${adv.name}${adv.treat ? ' (' + adv.treat + ')' : ''}. Nível escolhido: ${adv.L.nome}, com ${adv.L.seg} segundos para começar a responder e ${adv.L.pts} pontos por resposta certa. Faça a ABERTURA.`, true);
  }
}
function recapText(adv) {
  const base = `[SISTEMA] RECONECTADO após queda de conexão. Lição nível ${adv.L.nome}; pergunta ${adv.n || 0} de ${TOTAL}; acertos até agora: ${adv.correct}. Participante: ${adv.name}. `;
  switch (adv.phase) {
    case 'intro': return base + 'A abertura foi interrompida: refaça-a de forma resumida (até 5 frases), dizendo que a lição começa em 10 segundos, e CALE-SE.';
    case 'asking': return base + `Refaça a pergunta ${adv.n} de ${TOTAL} por inteiro (citando a referência) e CALE-SE.`;
    case 'answering': case 'heard': return base + `A pergunta ${adv.n} já foi feita. Aguarde/ouça a resposta e avalie com report_answer. Se a pessoa não responder, aguarde em silêncio.`;
    case 'timeout': return base + `O tempo da pergunta ${adv.n} esgotou: chame report_answer com correct=false e revele a resposta certa.`;
    case 'feedback': return base + `Dê o feedback da pergunta ${adv.n} em uma frase (acerto ou erro, com a resposta certa se errou) e CALE-SE.`;
    case 'ending': return base + `Faça o encerramento: acertos=${adv.correct} pontos=${adv.correct * adv.L.pts}.`;
    default: return base + 'Aguarde o próximo comando do aplicativo em silêncio.';
  }
}
function sendText(text) {
  const s = S.adv?.session; if (!s) return;
  try { s.sendRealtimeInput({ text }); }
  catch (_) { try { s.sendClientContent({ turns: [{ role: 'user', parts: [{ text }] }], turnComplete: true }); } catch (e) { console.warn(e); } }
}
// envia uma mensagem do app ao Narrador; "expectSpeech" marca que agora esperamos ouvir a fala dele
function sendNote(text, expectSpeech) {
  const a = S.adv; if (!a) return;
  if (expectSpeech) { a.spoke = false; a.turnDone = false; a.noteAt = Date.now(); a.resent = false; a.stage = 0; a.stalled = false; a.lastNote = text; }
  sendText(text);
}
function chunkLoud(b64) { try { const bin = atob(b64); let sum = 0, n = 0; for (let i = 0; i + 1 < bin.length; i += 8) { let v = bin.charCodeAt(i) | (bin.charCodeAt(i + 1) << 8); if (v > 32767) v -= 65536; sum += v * v; n++; } return n > 0 && Math.sqrt(sum / n) > 700; } catch (_) { return false; } }
function sendAudio(b64) {
  const adv = S.adv, s = adv?.session; if (!s) return;
  if (adv.connected === false) { if (adv.gotMsg) { adv.pendingAudio.push({ b64, loud: chunkLoud(b64) }); if (adv.pendingAudio.length > 80) adv.pendingAudio.shift(); } return; }
  try { s.sendRealtimeInput({ audio: { data: b64, mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {}
}
function onLiveClosed() {
  const adv = S.adv; if (!adv || adv.finished || adv.closing) return;
  if (!adv.gotMsg) { failStart(friendly(geminiKind(`${adv.lastClose || ''} ${adv.lastErr || ''}`) || 'gemini_unavailable')); return; }
  if (adv.reconnects < 6 && serverNow() < adv.endMs) {
    adv.reconnects++; setOrb('thinking', 'Reconectando…');
    setTimeout(() => { if (S.adv === adv && !adv.finished) connectLive(true).catch(() => onLiveClosed()); }, 900 * adv.reconnects);
  } else { toast('Conexão perdida. A lição foi encerrada com os acertos até agora.'); finishLesson('connection'); }
}
async function failStart(msg) {
  const adv = S.adv; const slot = adv?.slotId;
  if (adv) { adv.finished = true; teardown(); S.adv = null; }
  closeStage(); busy(false);
  if (slot) { await callOut(() => callFn({ action: 'revert', slot_id: slot })); callOut(() => discardRecording(slot)); try { window.Emaus?.unmarkDone?.('licao'); } catch (_) {} }
  modal('Não foi possível conectar', msg, [['Ok', 1]], 'err');
  window.__cenaStatus = null; await renderHub(true);
}

async function onLiveMessage(msg) {
  const adv = S.adv; if (!adv) return;
  if (msg.sessionResumptionUpdate?.newHandle && msg.sessionResumptionUpdate.resumable !== false) adv.handle = msg.sessionResumptionUpdate.newHandle;
  if (msg.goAway) softReconnect(adv, msg.goAway.timeLeft);
  const sc = msg.serverContent;
  if (sc) {
    if (sc.interrupted) {
      // Só corta o que já está tocando quando a pessoa está RESPONDENDO. Nas demais fases o "interrupted" vem de ruído/eco
      // e cortava a abertura/pergunta no meio (e disparava a contagem). Se a geração ainda não tinha terminado, marca o corte
      // para o app refazer a fala UMA vez (ver resumeAfterCut).
      if (adv.phase === 'answering' || adv.phase === 'heard') { flushPlayback(adv.A); adv.newTurn = true; adv.turnDone = true; adv.lastTurnAt = Date.now(); }
      else if (!adv.turnDone && !adv.cutAt) adv.cutAt = Date.now();
    }
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('audio')) { adv.turnDone = false; adv.spoke = true; adv.stalled = false; adv.lastAudioAt = Date.now(); adv.cutAt = 0; playPcm24(adv.A, p.inlineData.data); }
    }
    if (sc.outputTranscription?.text) {
      if (adv.newTurn) { adv.masterBuf = ''; adv.youBuf = ''; g$('#lcYou').textContent = ''; adv.newTurn = false; }
      adv.masterBuf += sc.outputTranscription.text;
      const m = g$('#lcMaster'), stick = m.scrollHeight - m.scrollTop - m.clientHeight < 48;
      m.textContent = adv.masterBuf.slice(-4000); if (stick) m.scrollTop = m.scrollHeight;
    }
    if (sc.inputTranscription?.text) {
      adv.youBuf += sc.inputTranscription.text;
      g$('#lcYou').textContent = '“' + adv.youBuf.trim().slice(-160) + '”';
      onUserSpeech();
    }
    if (sc.turnComplete) { adv.newTurn = true; adv.turnDone = true; adv.lastTurnAt = Date.now(); }
  }
  if (msg.toolCall?.functionCalls?.length) await onToolCall(msg.toolCall.functionCalls);
}
function softReconnect(adv, timeLeft) {
  if (adv.reconnecting) return; adv.reconnecting = true;
  const secs = parseFloat(String(timeLeft || '')) || 10, deadline = Date.now() + clamp(secs * 1000 - 3000, 1000, 12000);
  const wait = () => {
    if (S.adv !== adv || adv.finished) return;
    const idle = adv.turnDone && !masterSpeaking(adv.A) && !adv.toolBusy;
    if (idle || Date.now() > deadline) { adv.reconnecting = false; try { adv.session.close(); } catch (_) {} return; }
    setTimeout(wait, 200);
  };
  wait();
}

// ---------------------------------------------------------------------
// FERRAMENTA report_answer (a IA diz se acertou) → animação + placar
// ---------------------------------------------------------------------
async function onToolCall(calls) {
  const a = S.adv; a.toolBusy = true; const responses = [];
  for (const c of calls) {
    let out = { ok: true };
    try {
      if (c.name === 'report_answer') {
        const ok = !!(c.args && (c.args.correct === true || String(c.args.correct) === 'true'));
        if (a.phase === 'asking' && a.reportedN !== a.n) out = { ok: true, aviso: 'Ainda não é hora de avaliar: termine a pergunta e aguarde a resposta falada da pessoa.' };
        else if (!['answering', 'heard', 'timeout'].includes(a.phase) || a.reportedN === a.n || !a.n) out = { ok: true, aviso: 'Resposta já registrada. Dê só o feedback, se ainda não deu, e CALE-SE.' };
        else { registerAnswer(ok); out = { ok: true, instrucao: ok ? 'Registrado: CERTA. Diga com alegria que a pessoa acertou (até 2 frases) e CALE-SE. Não faça a próxima pergunta.' : 'Registrado: ERRADA. Diga com gentileza "Não foi dessa vez" e revele a resposta certa com a referência (até 3 frases) e CALE-SE. Não faça a próxima pergunta.' }; }
      } else out = { ok: false, erro: 'Ferramenta desconhecida.' };
    } catch (e) { out = { ok: false, erro: String(e.message || e) }; }
    responses.push({ id: c.id, name: c.name, response: out });
  }
  a.toolBusy = false;
  try { a.session.sendToolResponse({ functionResponses: responses }); } catch (e) { console.warn(e); }
}
function registerAnswer(ok) {
  const a = S.adv; if (!a) return;
  a.reportedN = a.n; a.answers[a.n - 1] = ok; if (ok) a.correct++;
  a.phase = 'feedback'; a.reportAt = Date.now(); a.spoke = false; a.turnDone = false; a.noteAt = Date.now();
  hideCount(); updateScore(ok); playResultFx(ok);
}

// ---------------------------------------------------------------------
// PALCO
// ---------------------------------------------------------------------
function setOrb(state, label) {
  const o = g$('#lcOrb'); o.dataset.state = state;
  g$('#lcState').textContent = label || ({ idle: 'Narrador desperta…', speaking: 'Narrador fala', listening: 'Narrador ouve você', thinking: 'Narrador pondera…', muted: 'Microfone silenciado' }[state] || '');
}
function closeStage() { g$('#licPalco').classList.remove('open'); document.body.classList.remove('instage'); hideCount(); hideBig(); }
function setQ(n) { g$('#lcQ').textContent = n ? `Pergunta ${n} de ${TOTAL}` : 'Preparando…'; }
function dotsHtml(a) { return Array.from({ length: TOTAL }, (_, i) => `<i class="${a && a.answers[i] === true ? 'ok' : a && a.answers[i] === false ? 'bad' : (a && a.n === i + 1 ? 'cur' : '')}"></i>`).join(''); }
function updateScore(ok) {
  const a = S.adv; if (!a) return;
  g$('#lcOk').textContent = a.correct; g$('#lcPts').textContent = nf(a.correct * a.L.pts);
  g$('#lcDots').innerHTML = dotsHtml(a);
  const chip = g$('#lcScore'); chip.classList.remove('bump', 'bumpbad'); void chip.offsetWidth; chip.classList.add(ok ? 'bump' : 'bumpbad');
}

function enterStage() {
  const adv = S.adv, A = adv.A, L = adv.L;
  document.body.classList.add('instage'); g$('#licPalco').classList.add('open');
  g$('#lcTitle').innerHTML = `Lição · ${esc(L.nome)}<small id="lcQ"></small>`; setQ(0);
  g$('#lcMaster').textContent = ''; g$('#lcYou').textContent = ''; g$('#lcOk').textContent = '0'; g$('#lcPts').textContent = '0';
  g$('#lcDots').innerHTML = dotsHtml(adv);
  g$('#lcPhones').setAttribute('aria-pressed', String(A.headphones)); g$('#lcMic').classList.remove('muted'); g$('#lcMic').setAttribute('aria-pressed', 'false');
  hideCount(); hideBig(); setOrb('idle');
  const ratio = A.ctx.sampleRate / 16000;
  A.node.port.onmessage = (e) => {
    const f = e.data;
    const open = !(A.micMuted || A.endMute || (!A.headphones && masterSpeaking(A)));     // sem eco: não ouve enquanto o Narrador fala
    recGate(adv.rec, open);
    if (!open) { adv.vadN = 0; return; }
    let s2 = 0; for (let i = 0; i < f.length; i += 4) s2 += f[i] * f[i];            // detector de "começou a falar"
    if (Math.sqrt(s2 / (f.length / 4)) > VAD_T) { if (++adv.vadN >= VAD_FRAMES) onUserSpeech(); } else adv.vadN = Math.max(0, adv.vadN - 2);
    // o áudio só vai à IA quando se espera a RESPOSTA (ou quando ela está muda e precisa ouvir a pessoa): nos demais momentos
    // o fluxo fica parado e os comandos [SISTEMA] chegam com a sessão "quieta", como na abertura.
    const want = adv.phase === 'answering' || adv.phase === 'heard';
    if (!want) { if (adv.streaming) { adv.streaming = false; A.acc.length = 0; try { adv.session.sendRealtimeInput({ audioStreamEnd: true }); } catch (_) {} } return; }
    adv.streaming = true;
    const outLen = Math.floor(f.length / ratio);
    for (let i = 0; i < outLen; i++) { const a = Math.floor(i * ratio), b = Math.max(a + 1, Math.floor((i + 1) * ratio)); let sum = 0; for (let j = a; j < b && j < f.length; j++) sum += f[j]; A.acc.push(sum / (b - a)); }
    while (A.acc.length >= SEND_CHUNK) sendAudio(b64FromFloats(A.acc.splice(0, SEND_CHUNK)));
  };
  const buf = new Uint8Array(A.analyser.fftSize), orb = g$('#lcOrb');
  const loop = () => {
    if (!S.adv) return;
    A.analyser.getByteTimeDomainData(buf);
    let s = 0; for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; s += v * v; }
    orb.style.setProperty('--lvl', clamp(Math.sqrt(s / buf.length) * 3.2, 0, 1).toFixed(3));
    if (orb.dataset.state !== 'thinking') { const want = A.micMuted ? 'muted' : masterSpeaking(A) ? 'speaking' : 'listening'; if (orb.dataset.state !== want) setOrb(want); }
    adv.raf = requestAnimationFrame(loop);
  };
  loop();
  adv.timer = setInterval(tick, 200);
  try { navigator.wakeLock?.request('screen').then((w) => { adv.wake = w; }).catch(() => {}); } catch (_) {}
  window.addEventListener('beforeunload', guardUnload);
  document.addEventListener('visibilitychange', onVis);
}
function guardUnload(e) { if (S.adv && !S.adv.finished) { e.preventDefault(); e.returnValue = ''; } }

// sair da tela (app em segundo plano) por mais de 3 s encerra a lição: evita consultar respostas fora dela
function onVis() {
  const a = S.adv; if (!a || a.finished) return;
  if (document.hidden) { a.hiddenAt = Date.now(); return; }
  if (a.hiddenAt && Date.now() - a.hiddenAt > 3000) {
    a.hiddenAt = 0;
    finishLesson('hidden');
  } else a.hiddenAt = 0;
}

// ---------------------------------------------------------------------
// CONTAGENS: 10 s grandes antes da pergunta 1 e contador de cada resposta (some ao começar a falar)
// ---------------------------------------------------------------------
function hideBig() { const b = g$('#lcBig'); b.hidden = true; b.classList.remove('on'); }
function showBigNum(n) { const b = g$('#lcBig'); b.hidden = false; g$('#lcBigN').textContent = n; b.classList.remove('on'); void b.offsetWidth; b.classList.add('on'); }
function startPre() {
  const a = S.adv; if (!a || a.phase !== 'intro') return;
  a.phase = 'pre'; setOrb('listening', 'Prepare-se…');
  let n = PRE_SECONDS; showBigNum(n);
  a.preT = setInterval(() => {
    if (!S.adv || a.finished) { clearInterval(a.preT); return; }
    n--;
    if (n > 0) { showBigNum(n); return; }
    clearInterval(a.preT); hideBig();
    a.n = 1; setQ(1); g$('#lcDots').innerHTML = dotsHtml(a); a.phase = 'asking';
    sendNote('[SISTEMA] COMEÇAR', true);
  }, 1000);
}
function hideCount() { const c = g$('#lcCount'); c.hidden = true; c.classList.remove('warn', 'crit'); }
function startAnswerCountdown() {
  const a = S.adv; if (!a) return;
  // o Narrador contou o contexto e calou sem perguntar? (sem "?" na fala) → pede a pergunta, UMA vez por pergunta, antes de contar o tempo
  a.qfix = a.qfix || {};
  if (a.phase === 'asking' && a.n >= 1 && (a.masterBuf || '').length > 20 && !/\?/.test(a.masterBuf) && !a.qfix[a.n]) {
    a.qfix[a.n] = 1;
    sendNote(`[SISTEMA] Você terminou sem fazer a pergunta. Diga AGORA, só a pergunta ${a.n} de ${TOTAL}, clara, em forma de pergunta, terminando com \"Qual é a sua resposta?\", e CALE-SE.`, true);
    return;
  }
  a.phase = 'answering'; a.vadN = 0; a.cdEnd = Date.now() + a.L.seg * 1000;
  const c = g$('#lcCount'); c.hidden = false; c.classList.remove('warn', 'crit'); c.dataset.max = a.L.seg;
  setOrb('listening', 'Sua vez · fale a sua resposta');
  updateCount();
}
function updateCount() {
  const a = S.adv; if (!a || a.phase !== 'answering') return;
  const left = Math.max(0, a.cdEnd - Date.now()), c = g$('#lcCount'), frac = left / (a.L.seg * 1000);
  g$('#lcCountN').textContent = Math.ceil(left / 1000);
  g$('#lcRing').style.strokeDashoffset = String(276.46 * (1 - clamp(frac, 0, 1)));
  c.classList.toggle('warn', frac <= .5 && frac > .2); c.classList.toggle('crit', frac <= .2);
}
// a pessoa começou a falar a resposta: o contador SOME
function onUserSpeech() {
  const a = S.adv; if (!a || a.phase !== 'answering') return;
  a.phase = 'heard'; a.heardAt = Date.now(); hideCount(); setOrb('listening', 'Ouvindo sua resposta…');
}
function timeUp() {
  const a = S.adv; if (!a || a.phase !== 'answering') return;
  a.phase = 'timeout'; a.timeoutAt = Date.now(); hideCount();
  sendNote('[SISTEMA] TEMPO ESGOTADO: a pessoa não começou a responder a tempo. Chame report_answer com correct=false, diga que o tempo acabou e revele a resposta certa com a referência (até 3 frases) e CALE-SE.', false);
}

// ---------------------------------------------------------------------
// MÁQUINA DE ESTADOS (a cada 200 ms)
// ---------------------------------------------------------------------
function tick() {
  const a = S.adv; if (!a || a.finished) return;
  const now = Date.now();
  const dt = a.lastTick ? now - a.lastTick : 0; a.lastTick = now;
  const quietNow = a.spoke && !masterSpeaking(a.A) && !a.toolBusy && ((a.turnDone && now - a.lastTurnAt > 700) || now - a.lastAudioAt > 6000);
  if (quietNow) { if (!a.qs) a.qs = now; } else a.qs = 0;
  const quiet = !!a.qs && now - a.qs > 1000 && !a.cutAt;          // o Narrador precisa ficar calado por 1 s seguido
  const silentFor = now - a.noteAt;
  if (a.cutAt && !masterSpeaking(a.A) && now - a.cutAt > 1200) resumeAfterCut(a);
  if (serverNow() > a.endMs - 40000 && a.phase !== 'ending') { toast('O tempo da sessão acabou.'); finishLesson('time'); return; }
  switch (a.phase) {
    case 'intro': if (quiet) startPre(); else if (!a.spoke) stallCheck(a, silentFor); break;     // "mudo" só se NÃO falou nada desde o comando
    case 'asking': if (quiet) startAnswerCountdown(); else if (!a.spoke) stallCheck(a, silentFor); break;
    case 'answering':
      // se o Narrador voltar a falar (ou estiver avaliando), o relógio reinicia cheio: a pessoa nunca perde tempo enquanto ele fala
      if (masterSpeaking(a.A) || a.toolBusy || (a.spoke && !a.turnDone && now - a.lastAudioAt < 1500)) a.cdEnd = now + a.L.seg * 1000;
      updateCount(); if (now >= a.cdEnd) timeUp(); break;
    case 'heard': case 'timeout': {
      const t0 = a.phase === 'heard' ? a.heardAt : a.timeoutAt;
      if (!a.avaliei && now - t0 > 25000) { a.avaliei = now; sendNote('[SISTEMA] AVALIE: chame report_answer agora, com base no que você ouviu (se não houve resposta, correct=false).', false); }
      else if (a.avaliei && now - a.avaliei > 25000) registerAnswer(false);          // a IA não avaliou: conta como errada e segue
      break;
    }
    case 'feedback': if ((quiet && now - a.reportAt > 2300) || now - a.reportAt > 22000) nextStep(); break;
    case 'ending': if ((quiet) || now - a.endAt > 70000) finishLesson('done'); break;
    default: break;
  }
}
// a fala do Narrador foi cortada antes de terminar: refaz UMA vez (abertura resumida ou a pergunta inteira); depois segue o fluxo
function resumeAfterCut(a) {
  a.cutAt = 0; a.cuts = a.cuts || {};
  const key = a.phase + ':' + a.n;
  if (a.cuts[key] || !['intro', 'asking'].includes(a.phase)) { a.turnDone = true; a.lastTurnAt = Date.now(); return; }
  a.cuts[key] = 1; a.masterBuf = ''; g$('#lcMaster').textContent = '';
  if (a.phase === 'intro') sendNote('[SISTEMA] Sua fala foi cortada. Refaça a abertura de forma RESUMIDA (até 5 frases), terminando com "a lição começa em 10 segundos", e CALE-SE.', true);
  else sendNote(`[SISTEMA] Sua fala foi cortada. Refaça a pergunta ${a.n} de ${TOTAL} por inteiro, com a referência, e CALE-SE.`, true);
}
function stallCheck(a, silentFor) {
  if (!a.lastNote) return;
  if (a.stage < 1 && silentFor > STALL_RESEND) {                     // 1) repete o comando (e passa a ouvir a pessoa)
    a.stage = 1; a.stalled = true; setOrb('thinking', 'Chamando o Narrador…');
    sendText(a.lastNote + ' (Repetindo o comando: responda AGORA, em voz.)');
  } else if (a.stage < 2 && silentFor > STALL_RESEND2) {             // 2) repete de novo, com mais ênfase
    a.stage = 2; a.stalled = true;
    sendText('[SISTEMA] ATENÇÃO: o aplicativo está esperando você falar. ' + a.lastNote.replace('[SISTEMA] ', '') + ' Responda agora, em voz.');
  } else if (a.stage < 3 && silentFor > STALL_RECONNECT) {           // 3) renova a sessão com o Narrador (o recap diz de onde continuar)
    a.stage = 3; a.stalled = true;
    try { a.session.close(); } catch (_) {}
  } else if (silentFor > STALL_GIVEUP) { toast('O Narrador não respondeu.'); finishLesson('stalled'); }
}
function nextStep() {
  const a = S.adv; if (!a) return;
  a.avaliei = 0;
  if (a.n < TOTAL) {
    a.n++; setQ(a.n); g$('#lcDots').innerHTML = dotsHtml(a); a.phase = 'asking'; g$('#lcMaster').textContent = ''; g$('#lcYou').textContent = '';
    sendNote(`[SISTEMA] PRÓXIMA PERGUNTA ${a.n}`, true);
  } else {
    a.phase = 'ending'; a.endAt = Date.now(); a.A.endMute = true; g$('#lcYou').textContent = '';
    sendNote(`[SISTEMA] FIM acertos=${a.correct} pontos=${a.correct * a.L.pts}`, true);
  }
}

// ---------------------------------------------------------------------
// ANIMAÇÃO de acerto / erro (three.js no motor compartilhado + tween.js no ícone)
// ---------------------------------------------------------------------
const ICO_OK = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><polyline points="18 33 28 43 47 22"/></svg>';
const ICO_BAD = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="29"/><line x1="21" y1="21" x2="43" y2="43"/><line x1="43" y1="21" x2="21" y2="43"/></svg>';
// Reserva (sem WebGL): clarão em CSS na tela inteira
function cssFlash(ok, host) {
  const f = document.createElement('div'); f.className = 'lc-flash ' + (ok ? 'ok' : 'bad');
  host.insertBefore(f, host.firstChild); setTimeout(() => f.remove(), 1700);
}
// Efeito de TELA CHEIA (three.js, em emaus_fx.js). Retorna true se o WebGL desenhou.
function fullBurst(kind, host, ms) {
  let ok = false;
  try { ok = !!(window.EmausFX && window.EmausFX.burst && window.EmausFX.burst(kind, host, ms)); } catch (_) {}
  if (!ok) cssFlash(kind === 'ok', host);
  return ok;
}
function playResultFx(ok) {
  const host = g$('#lcFx'); host.innerHTML = '';
  try { if (navigator.vibrate) navigator.vibrate(ok ? [40, 50, 40, 50, 90] : [160, 70, 160]); } catch (_) {}
  fullBurst(ok ? 'ok' : 'bad', host, ok ? 2800 : 2500);
  const ico = document.createElement('div'); ico.className = 'lc-ico ' + (ok ? 'ok' : 'bad'); ico.innerHTML = (ok ? ICO_OK : ICO_BAD) + `<b>${ok ? 'Certo!' : 'Errou'}</b>`;
  host.appendChild(ico);
  const T = S.TWEEN;
  if (T) {
    const o = { s: 0.2, r: ok ? -25 : 25, a: 0, y: 24 };
    const apply = () => { ico.style.opacity = o.a; ico.style.transform = `translate(-50%,-50%) translateY(${o.y}px) scale(${o.s}) rotate(${o.r}deg)`; };
    apply();
    const tin = new T.Tween(o).to({ s: 1.12, r: 0, a: 1, y: 0 }, 560).easing(ok ? T.Easing.Back.Out : T.Easing.Elastic.Out).onUpdate(apply);
    const pulse = new T.Tween(o).to({ s: 1 }, 260).easing(T.Easing.Quadratic.Out).onUpdate(apply);
    const tout = new T.Tween(o).to({ a: 0, s: 1.25, y: -22 }, 460).delay(1250).easing(T.Easing.Quadratic.In).onUpdate(apply).onComplete(() => { ico.remove(); stop = true; });
    tin.chain(pulse); pulse.chain(tout); tin.start();
    let stop = false; const loop = (t) => { T.update(t); if (!stop) requestAnimationFrame(loop); }; requestAnimationFrame(loop);
  } else { ico.classList.add('css'); setTimeout(() => ico.remove(), 2000); }
}

// ---------------------------------------------------------------------
// SAIR / ENCERRAR / RESULTADO
// ---------------------------------------------------------------------
async function confirmExit() {
  const a = S.adv; if (!a || a.finished) return true;
  const ok = await modal('Sair da lição?', a.gotMsg ? 'A lição será encerrada e você receberá apenas os pontos dos acertos até agora. Você só tem uma lição por dia.' : 'Se sair agora, a lição será cancelada.', [['Continuar', 0, 'sec'], ['Sair', 1]]);
  if (!ok) return false;
  if (!S.adv || S.adv.finished) return true;
  if (!a.gotMsg) {
    a.finished = true; const slot = a.slotId; teardown(); S.adv = null; closeStage();
    callOut(() => callFn({ action: 'revert', slot_id: slot })).then(() => { discardRecording(slot); try { window.Emaus?.unmarkDone?.('licao'); } catch (_) {} window.__cenaStatus = null; renderHub(true); });
    return true;
  }
  finishLesson('left'); return true;
}
function teardown() {
  const adv = S.adv; if (!adv) return;
  adv.closing = true; clearInterval(adv.timer); clearInterval(adv.preT); cancelAnimationFrame(adv.raf);
  try { adv.session?.close(); } catch (_) {}
  try { adv.A.node.port.onmessage = null; adv.A.stream.getTracks().forEach((t) => t.stop()); adv.A.ctx.close(); } catch (_) {}
  try { adv.wake?.release(); } catch (_) {}
  window.removeEventListener('beforeunload', guardUnload); document.removeEventListener('visibilitychange', onVis);
}
const diag = (a) => `fase ${a.phase} · pergunta ${a.n || 0} · mensagens ${a.msgCount || 0}${a.lastClose ? ' · ' + a.lastClose : ''}${a.lastErr ? ' · ' + a.lastErr : ''}`.slice(0, 220);
async function cancelLesson(a, reason) {
  a.finished = true;
  const info = diag(a), slot = a.slotId;
  if (a.rec) { try { await stopRecorder(a.rec); } catch (_) {} }
  teardown(); S.adv = null; closeStage();
  callOut(() => discardRecording(slot));
  const r = await callOut(() => callFn({ action: 'cancel_licao', slot_id: slot }));
  window.__cenaStatus = null;
  if (r && r.cancelled) {
    try { window.Emaus?.unmarkDone?.('licao'); } catch (_) {}
    modal('O Narrador não respondeu', 'Houve uma falha com o Narrador (IA) antes de a primeira pergunta ser respondida. Sua lição de hoje NÃO foi gasta: tente novamente em instantes.\n\n(' + info + ')', [['Ok', 1]], 'err');
    await renderHub(true);
  } else await submitFinish({ slot_id: slot, lv: a.lv, correct: 0, client_seconds: a.liveMs ? Math.round((Date.now() - a.liveMs) / 1000) : null, reason, name: a.name, treat: a.treat });
}
async function finishLesson(reason) {
  const a = S.adv; if (!a || a.finished) return;
  if ((reason === 'stalled' || reason === 'connection') && a.answers.filter((x) => x !== undefined).length === 0) { await cancelLesson(a, reason); return; }
  a.finished = true;
  if (reason === 'done') { a.A.endMute = true; }
  let recRes = null;
  if (a.rec) { try { recRes = await stopRecorder(a.rec); } catch (_) {} }
  const secs = a.liveMs ? Math.round((Date.now() - a.liveMs) / 1000) : null;
  const pending = { slot_id: a.slotId, lv: a.lv, correct: a.correct, client_seconds: secs, reason, name: a.name, treat: a.treat };
  teardown(); S.adv = null; closeStage();
  try { localStorage.setItem(pendKey(a.slotId), JSON.stringify(pending)); } catch (_) {}
  if (recRes) sendRecording({ ...recRes, advType: 'licao-' + a.lv, title: `${a.correct}/${TOTAL}`, outcome: a.correct >= 7 ? 'vitoria' : a.correct >= 4 ? 'vitoria_parcial' : 'derrota' }).catch(() => {});
  await submitFinish(pending);
}
async function submitFinish(p) {
  if (S.submitting) return; S.submitting = true;
  busy(true, 'Calculando seus pontos…');
  try {
    const out = await callFn({ action: 'finish_licao', slot_id: p.slot_id, nivel: p.lv, correct: p.correct, client_seconds: p.client_seconds });
    try { localStorage.removeItem(pendKey(p.slot_id)); } catch (_) {}
    busy(false); window.__cenaStatus = null; window.Emaus?.dropCaches?.();
    showResult(out.result, p);
  } catch (e) {
    busy(false);
    if (/slot_not_in_progress|slot_not_found|too_late/.test(e.message)) { try { localStorage.removeItem(pendKey(p.slot_id)); } catch (_) {} }
    toast(friendly(e.message) + ' Seu resultado ficou guardado.');
    await renderHub(true);
  } finally { S.submitting = false; }
}
const REASON_NOTE = {
  left: 'Você saiu da lição antes do fim: valeram os acertos até ali.',
  hidden: 'Você saiu da tela e a lição foi encerrada para evitar fraudes: valeram os acertos até ali.',
  connection: 'A conexão caiu e não voltou: valeram os acertos até ali.',
  time: 'O tempo da sessão acabou: valeram os acertos até ali.',
  stalled: 'O Narrador parou de responder: valeram os acertos até ali.',
};
function countUp(e, to, ms) { const t0 = performance.now(); const step = (t) => { const k = clamp((t - t0) / ms, 0, 1); e.textContent = nf(Math.round(to * (1 - Math.pow(1 - k, 3)))); if (k < 1) requestAnimationFrame(step); }; requestAnimationFrame(step); }
function showResult(r, p) {
  const L = LV[r.level] || LV[p.lv], c = r.correct ?? p.correct;
  const msg = c === 10 ? 'Perfeito! Você conhece a Palavra!' : c >= 7 ? 'Muito bem! Continue firme no estudo.' : c >= 4 ? 'Bom começo! A Palavra tem muito mais a ensinar.' : 'Continue estudando: amanhã tem mais!';
  const C = 2 * Math.PI * 56;
  g$('#lrIn').innerHTML = `
    <div class="rs-eye">Lição · ${esc(L.nome)}</div>
    <h2 class="rs-title">${p.reason && p.reason !== 'done' ? 'Lição encerrada' : 'Lição concluída'}</h2>
    <p class="rs-adv">${esc(msg)}</p>
    <div class="rs-ring"><svg viewBox="0 0 130 130" width="130" height="130"><circle cx="65" cy="65" r="56" fill="none" stroke="rgba(217,180,90,.22)" stroke-width="8"/><circle id="lrArc" cx="65" cy="65" r="56" fill="none" stroke="${L.cor}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C}" style="transition:stroke-dashoffset 1.6s cubic-bezier(.2,.8,.2,1);transform:rotate(-90deg);transform-origin:center"/></svg><div class="num"><span id="lrNum">0</span><small>DE ${TOTAL}</small></div></div>
    <div class="rs-pts"><b>+<span id="lrPts">0</span> pts</b><small>${r.month_points != null ? `Você tem ${nf(r.month_points)} pontos neste mês` : 'pontos adicionados ao ranking do mês'}</small></div>
    <p class="rs-note">${c} acerto${c === 1 ? '' : 's'} × ${L.pts} pontos${r.seconds_played ? ' · ' + Math.floor(r.seconds_played / 60) + ' min ' + String(r.seconds_played % 60).padStart(2, '0') + ' s' : ''}</p>
    ${REASON_NOTE[p.reason] ? `<p class="rs-note warn">${REASON_NOTE[p.reason]}</p>` : ''}
    <button class="btn" id="lrRank">Ver ranking</button><button class="btn sec" id="lrBack">Voltar</button>`;
  g$('#licRes').classList.add('open'); g$('#licRes').scrollTop = 0;
  g$('#lrBack').onclick = () => closeResult();
  g$('#lrRank').onclick = () => { closeResult(); setTimeout(() => window.Emaus?.go?.('ranking'), 60); };
  requestAnimationFrame(() => setTimeout(() => {
    g$('#lrArc').style.strokeDashoffset = String(C * (1 - clamp(c / TOTAL, 0, 1)));
    countUp(g$('#lrNum'), c, 1400); countUp(g$('#lrPts'), r.points || 0, 1700);
    if (c >= 7) {
      let fx = g$('#lrFx');
      if (!fx) { fx = document.createElement('div'); fx.id = 'lrFx'; fx.className = 'lc-fx'; g$('#licRes').appendChild(fx); }
      fullBurst('ok', fx, c === 10 ? 4200 : 3200);
    }
  }, 250));
}
function closeResult() { g$('#licRes').classList.remove('open'); window.__cenaStatus = null; renderHub(true); }

// ---------------------------------------------------------------------
// LIGAÇÕES
// ---------------------------------------------------------------------
function bind() {
  g$('#lvList').addEventListener('click', (e) => { const b = e.target.closest('.lvc'); if (!b || g$('#lvList').classList.contains('dis')) return; confirmStart(b.dataset.lv); });
  g$('#lcLeave').onclick = () => window.Emaus.back();
  g$('#lcMic').onclick = () => { const a = S.adv; if (!a) return; a.A.micMuted = !a.A.micMuted; g$('#lcMic').classList.toggle('muted', a.A.micMuted); g$('#lcMic').setAttribute('aria-pressed', String(a.A.micMuted)); setOrb(a.A.micMuted ? 'muted' : 'listening'); };
  g$('#lcPhones').onclick = () => { const a = S.adv; if (!a) return; a.A.headphones = !a.A.headphones; g$('#lcPhones').setAttribute('aria-pressed', String(a.A.headphones)); };
  document.addEventListener('visibilitychange', () => { if (!document.hidden && g$('#licoes').classList.contains('open')) renderHub(false); });
}
const API = { openHub, confirmExit, isActive: () => !!(S.adv && !S.adv.finished) };
const pend = (window.EmausLicao && window.EmausLicao.q) || [];
window.EmausLicao = API;
bind();
pend.forEach(([fn, args]) => { try { API[fn](...args); } catch (e) { console.warn(e); } });
