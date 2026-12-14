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
const DEBATE_TURN_MAX_S = 120;      // debate: limite de cada fala do participante (2 min)
const DEBATE_SILENCE_MS = 5000;     // debate: a vez passa após ~5 s sem falar
const vadCfg = (mode) => ({ automaticActivityDetection: { startOfSpeechSensitivity: 'START_SENSITIVITY_LOW', endOfSpeechSensitivity: 'END_SENSITIVITY_LOW', prefixPaddingMs: 120, silenceDurationMs: mode === 'ateu' ? DEBATE_SILENCE_MS : 800 } });

const g$ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, a, b) => Math.min(b, Math.max(a, n));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
const nf = (n) => Number(n || 0).toLocaleString('pt-BR');

// ---------- episódios bíblicos (mesmos ids do emaus-token.ts; sem Evangelhos e Apocalipse) ----------
const FE_DESC = {
  n_pentecostes: 'O Espírito Santo desce sobre os discípulos em Jerusalém, e Pedro prega a uma multidão de várias nações.',
  n_coxo: 'Pedro e João curam um homem coxo à porta do Templo e passam a ser interrogados pelas autoridades.',
  n_ananias_safira: 'A igreja vive em generosidade, mas um casal mente sobre uma oferta e enfrenta um juízo solene.',
  n_apostolos_preso: 'Os apóstolos são presos por pregar, libertados por um anjo e voltam a ensinar no Templo.',
  n_estevao: 'Estêvão, cheio do Espírito, defende a fé diante do Sinédrio e se torna o primeiro mártir.',
  n_filipe_eunuco: 'Filipe encontra um oficial etíope lendo Isaías na estrada de Gaza e lhe explica o evangelho.',
  n_saulo_damasco: 'O perseguidor Saulo encontra Jesus, e Ananias é enviado, com receio, para orar por ele em Damasco.',
  n_tabita: 'Pedro vai a Jope, onde a discípula Tabita morreu, e ora por ela diante das viúvas que a choram.',
  n_cornelio: 'Um centurião romano e Pedro recebem visões, e o evangelho chega aos gentios em Cesareia.',
  n_pedro_prisao: 'Pedro é preso por Herodes, a igreja ora por ele e um anjo o liberta da prisão.',
  n_chipre: 'Paulo e Barnabé pregam em Chipre, e Paulo confronta o mágico Elimas diante do procônsul.',
  n_listra: 'Em Listra, uma cura causa tumulto, o povo quer adorar Paulo e Barnabé, e logo depois Paulo é apedrejado.',
  n_concilio: 'A igreja se reúne em Jerusalém para decidir se os gentios precisam seguir a lei de Moisés.',
  n_filipos: 'Paulo e Silas são presos, cantam à meia-noite, um terremoto abre as portas e o carcereiro crê.',
  n_bereia: 'Paulo prega em Tessalônica, enfrenta oposição e, em Bereia, os judeus examinam as Escrituras todos os dias.',
  n_atenas: 'Paulo discursa diante dos filósofos no Areópago, partindo do altar ao "Deus desconhecido".',
  n_corinto: 'Paulo trabalha com Priscila e Áquila, prega em Corinto e é encorajado pelo Senhor numa visão.',
  n_efeso: 'O evangelho abala o comércio de ídolos em Éfeso, e os ourives provocam um grande tumulto no teatro.',
  n_eutico: 'Paulo prolonga um sermão noturno em Trôade, um jovem cai da janela e é restaurado à vida.',
  n_mileto: 'Paulo se despede em lágrimas dos presbíteros de Éfeso, que o acompanham até o navio.',
  n_jerusalem_preso: 'Paulo é agarrado no Templo, preso pelos romanos e fala ao povo e ao Sinédrio.',
  n_agripa: 'Paulo testemunha a sua fé diante do governador Félix, do governador Festo e do rei Agripa.',
  n_naufragio: 'Uma tempestade violenta, dias à deriva e o naufrágio em Malta, onde todos se salvam.',
  n_roma: 'Paulo chega a Roma como prisioneiro e, mesmo preso, recebe visitas e anuncia o reino de Deus.',
  n_onesimo: 'Paulo escreve a Filemom pedindo que receba de volta Onésimo, o escravo fugitivo, como irmão.',
};
const FE = [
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
].map(([id, name, ref, sec]) => ({ id, name, ref, sec, desc: FE_DESC[id] || '' }));
const FE_BY_ID = Object.fromEntries(FE.map((t) => [t.id, t]));


// ---------- DEBATES (lista, descrições e lados) ----------
const DEB_COLORS = ['#e0a53c', '#5aa8ff', '#4cc27a', '#c77dff', '#ff7a6b'];
const DEBATES = [
  { id: 'arm_cal', title: 'Arminianismo vs Calvinismo', color: DEB_COLORS[0],
    desc: 'Um dos debates mais antigos e intensos da teologia cristã sobre como a salvação acontece. Os calvinistas ensinam que Deus escolhe soberanamente quem será salvo, sem condição prévia, e que a sua graça é eficaz e irresistível. Os arminianos ensinam que Deus oferece a salvação a todos, que a eleição leva em conta a fé que ele prevê e que o ser humano, ajudado pela graça, pode responder, resistir e até se afastar. Está em jogo como a soberania de Deus e a responsabilidade humana se relacionam.',
    lados: [
      { id: 'a', nome: 'Arminianismo', sub: 'Deus oferece a salvação a todos, e a pessoa, capacitada pela graça, responde livremente.' },
      { id: 'b', nome: 'Calvinismo', sub: 'Deus elege soberanamente quem será salvo, e a sua graça chama eficazmente os eleitos.' } ] },
  { id: 'trin_uni', title: 'Trinitarismo vs Unicismo', color: DEB_COLORS[1],
    desc: 'Debate sobre quem é Deus. O trinitarismo, posição histórica da maioria dos cristãos, ensina que há um só Deus que existe eternamente em três pessoas distintas: Pai, Filho e Espírito Santo. O unicismo (ou "somente Jesus") ensina que há um só Deus e uma só pessoa, que se manifesta de modos diferentes como Pai, Filho e Espírito Santo, sendo Jesus o nome em que tudo se revela. O debate passa por textos como Deuteronômio 6:4, Mateus 28:19, João 1 e Atos 2:38.',
    lados: [
      { id: 'a', nome: 'Trinitarismo', sub: 'Um só Deus em três pessoas distintas: Pai, Filho e Espírito Santo.' },
      { id: 'b', nome: 'Unicismo', sub: 'Um só Deus, uma só pessoa, manifestado como Pai, Filho e Espírito Santo.' } ] },
  { id: 'pre_pos', title: 'Pré-tribulacionismo vs Pós-tribulacionismo', color: DEB_COLORS[2],
    desc: 'Debate sobre o momento em que Jesus vem buscar a sua igreja em relação à grande tribulação. Para o pré-tribulacionismo, a igreja é arrebatada antes da tribulação e livrada dela. Para o pós-tribulacionismo, a igreja passa pela tribulação e é arrebatada na volta gloriosa de Cristo, depois dela. A discussão envolve Daniel 9, Mateus 24, 1 Tessalonicenses 4 e 5, 2 Tessalonicenses 2 e o Apocalipse, e toca na esperança e na vigilância da igreja.',
    lados: [
      { id: 'a', nome: 'Pré-tribulacionismo', sub: 'A igreja é arrebatada antes da grande tribulação e livrada da ira.' },
      { id: 'b', nome: 'Pós-tribulacionismo', sub: 'A igreja passa pela tribulação e é arrebatada na volta gloriosa de Cristo.' } ] },
  { id: 'ces_con', title: 'Cessacionismo vs Continuísmo', color: DEB_COLORS[3],
    desc: 'Debate sobre os dons sobrenaturais do Espírito Santo, como profecia, línguas e cura. O cessacionismo defende que os dons de revelação e de sinais cessaram com a era dos apóstolos, quando a Bíblia ficou completa, embora Deus ainda possa agir e curar. O continuísmo defende que todos os dons continuam até a volta de Cristo, sempre sob a autoridade da Escritura e avaliados pela igreja. Textos centrais: 1 Coríntios 12 a 14, Efésios 2 e 4, Hebreus 2 e Joel 2.',
    lados: [
      { id: 'a', nome: 'Cessacionismo', sub: 'Os dons de revelação e de sinais cessaram com a era apostólica e o cânon completo.' },
      { id: 'b', nome: 'Continuísmo', sub: 'Todos os dons do Espírito continuam até a volta de Cristo, sob a Escritura.' } ] },
  { id: 'ateu', title: 'Debate com ateu', color: DEB_COLORS[4], lados: null,
    desc: 'Debate sobre a fé cristã e a crença em Deus e em Jesus contra um ateu inteligente e educado, de uma linha diferente a cada sessão. Você defende a fé, e o oponente apresenta as objeções do ateísmo, como o problema do mal, o ocultamento de Deus, a moral sem Deus e a confiabilidade da Bíblia. Se os seus argumentos forem sólidos, o debate pode terminar de formas surpreendentes.' },
];
const DEB_BY_ID = Object.fromEntries(DEBATES.map((d) => [d.id, d]));

const MODES = {
  biblico: {
    title: 'Reviver Momentos Bíblicos', who: 'Narrador', ic: 'biblico',
    desc: 'Reviva um momento bíblico participando da cena em modo narrativo em áudio através de IA. Você poderá conversar diretamente com personagens bíblicos em modo interpretativo. Nada sai do contexto bíblico.',
    labels: ['Participação', 'Perguntas', 'Compreensão', 'Reverência'],
    hintMs: 10000, silMs: 30000,
  },
  ateu: {
    title: 'Debates', who: 'Oponente', ic: 'debate',
    desc: 'Escolha um tema e debate por voz com um oponente de IA, conduzido por um mediador, com tempo para cada lado, perguntas, réplicas e considerações finais.',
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
  g$('#cenaLobby').classList.toggle('deb', S.mode === 'ateu');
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
  if (S.mode === 'ateu') g$('#clPhonesWrap').hidden = !!sl;
  if (!sl && S.mode === 'ateu') {
    body.innerHTML = `<p class="cl-sub">Escolha o tema do debate. Sessão de até ${st.session_minutes} minutos, por voz, valendo até <b>${st.max_points} pontos</b> no ranking do mês. Você tem uma tentativa por dia.</p><div class="lvlist deblist" id="debList">${DEBATES.map((d) => `<button type="button" class="lvc" data-deb="${d.id}" style="--lc:${d.color}"><span class="lvn">${esc(d.title)}</span><span class="lvd cl2">${esc(d.desc)}</span></button>`).join('')}</div>`;
    return;
  }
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
// MODAL DO DEBATE (descrição completa + escolha do lado a defender)
// ---------------------------------------------------------------------
let DM = { id: null, lado: null };
function ensureDebModal() {
  if (g$('#debModal')) return;
  document.body.insertAdjacentHTML('beforeend', `<div class="ov dm-ov" id="debModal"><div class="dm" role="dialog" aria-modal="true" aria-labelledby="dmTitle">
    <div class="pht"><span id="dmTitle"></span><button id="dmNo" aria-label="Fechar"><svg viewBox="0 0 24 24"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg></button></div>
    <div class="dm-body"><p class="dm-desc" id="dmDesc"></p><div class="dm-sides" id="dmSides"></div><p class="dm-hint" id="dmHint"></p></div>
    <div class="dm-bar"><button class="btn" id="dmGo" disabled>Continuar</button></div></div></div>`);
  g$('#dmNo').onclick = closeDebModal;
  g$('#debModal').addEventListener('click', (e) => { if (e.target.id === 'debModal') closeDebModal(); });
  g$('#dmSides').addEventListener('click', (e) => { const b = e.target.closest('.dm-side'); if (b) pickLado(b.dataset.lado); });
  g$('#dmGo').onclick = () => {
    const d = DEB_BY_ID[DM.id]; if (!d || S.adv || S.starting) return;
    if (d.lados && !DM.lado) return;
    try { LS.set('emaus.cena.phones', g$('#clPhones').checked ? '1' : '0'); } catch (_) {}
    closeDebModal();
    begin('ateu', null, d.lados ? { debate: d.id, lado: DM.lado } : null);
  };
}
function openDebModal(id) {
  const d = DEB_BY_ID[id]; if (!d) return; ensureDebModal(); DM = { id, lado: null };
  g$('#dmTitle').textContent = d.title; g$('#dmDesc').textContent = d.desc;
  g$('#dmSides').hidden = !d.lados;
  g$('#dmSides').innerHTML = d.lados ? d.lados.map((l) => `<button type="button" class="dm-side" data-lado="${l.id}" aria-pressed="false"><i></i><b>${esc(l.nome)}</b><small>${esc(l.sub)}</small></button>`).join('') : '';
  g$('#dmHint').textContent = d.lados ? 'Escolha a posição que você vai defender. O seu oponente defenderá a outra.' : '';
  g$('#dmGo').textContent = d.lados ? 'Continuar' : 'Iniciar'; g$('#dmGo').disabled = !!d.lados;
  g$('#debModal').classList.add('open'); g$('.dm-body').scrollTop = 0;
}
function pickLado(l) {
  const d = DEB_BY_ID[DM.id]; if (!d || !d.lados) return;
  DM.lado = DM.lado === l ? null : l;
  g$('#dmSides').querySelectorAll('.dm-side').forEach((b) => { const on = b.dataset.lado === DM.lado; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
  const me = d.lados.find((x) => x.id === DM.lado), opp = d.lados.find((x) => x.id !== DM.lado);
  g$('#dmHint').innerHTML = me ? `Você defenderá <b>${esc(me.nome)}</b>. O seu oponente defenderá <b>${esc(opp.nome)}</b>.` : 'Escolha a posição que você vai defender. O seu oponente defenderá a outra.';
  g$('#dmGo').disabled = !me;
}
function closeDebModal() { g$('#debModal')?.classList.remove('open'); }

// ---------------------------------------------------------------------
// SELETOR DE EPISÓDIO (Reviver Momentos Bíblicos): sem "me surpreenda"; se não escolher, o app sorteia
// ---------------------------------------------------------------------
function renderPick() {
  const q = norm(g$('#cpkSearch').value.trim()), box = g$('#cpkList'), keep = box.scrollTop;
  let h = '';
  [['nt', 'Novo Testamento']].forEach(([sec, title]) => {
    const items = FE.filter((t) => t.sec === sec && (!q || norm(t.name + ' ' + t.ref).includes(q)));
    if (!items.length) return;
    h += `<div class="cpk-sec">${title}</div>` + items.map((t, i) => `<button type="button" class="lvc cpk-card${S.pickSel === t.id ? ' sel' : ''}" data-id="${t.id}" style="--lc:${['#4cc27a', '#5aa8ff', '#f0b43c'][i % 3]}"><span class="lvn">${esc(t.name)}</span><span class="lvr">${esc(t.ref)}</span><span class="lvd">${esc(t.desc)}</span></button>`).join('');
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
  teo: [
    { at: 300, text: '[SISTEMA] MARCO (5 min), NÃO responda falando agora; aplique na sua próxima fala: o debate já deve ter passado das declarações iniciais e das primeiras perguntas do mediador; conduza as perguntas cruzadas entre os debatedores, com réplica e tréplica, alternando quem pergunta.' },
    { at: 900, text: '[SISTEMA] MARCO (15 min), NÃO responda falando agora; aplique na sua próxima fala: o debate deve estar no bloco temático; ninguém muda de posição (não há conversão neste debate). Mantenha o equilíbrio de perguntas entre os debatedores.' },
    { at: 1320, text: '[SISTEMA] MARCO (22 min), NÃO responda falando agora; aplique na sua próxima fala: o mediador deve caminhar para as considerações finais; se ainda não houve resultado, declare-o (scene_complete) antes da consideração final do debatedor, até o minuto 26.' },
  ],
  ateu: [
    { at: 300, text: '[SISTEMA] MARCO (5 min), NÃO responda falando agora; aplique na sua próxima fala: o debate já deve ter passado das declarações iniciais e das perguntas do mediador; conduza as perguntas cruzadas entre os debatedores, com réplica e tréplica.' },
    { at: 900, text: '[SISTEMA] MARCO (15 min), NÃO responda falando agora; aplique na sua próxima fala: o debate deve estar no bloco temático; a conversão já é possível, mas só se os critérios foram cumpridos (três linhas distintas e boas respostas às duas melhores objeções do debatedor). Se não, continue firme e justo.' },
    { at: 1320, text: '[SISTEMA] MARCO (22 min), NÃO responda falando agora; aplique na sua próxima fala: o mediador deve caminhar para as considerações finais; se ainda não houve resultado, declare-o (scene_complete) antes da consideração final do debatedor, até o minuto 26.' },
  ],
};

function newAdv(ctx, A, sdk) {
  const startMs = new Date(ctx.ends_at).getTime() - (ctx.session_minutes + 2) * 60000;
  return {
    slotId: ctx.slot_id, mode: ctx.mode, A, sdk, token: ctx.token, model: ctx.model, voice: ctx.voice, degraded: !!ctx.degraded,
    endMs: startMs + ctx.session_minutes * 60000, totalMs: ctx.session_minutes * 60000,
    session: null, handle: null, reconnects: 0, opened: false, gotMsg: false,
    warned: false, forced: false, finished: false, closing: false, connected: false, reconnecting: false,
    name: ctx.name, treat: ctx.treat || '', tema: ctx.tema || null, persona: ctx.ateu || null, debate: (ctx.ateu && ctx.ateu.debate) || null,
    concluded: false, resultado: null, playerEnd: false, playerEndAt: 0, endSaidAt: 0,
    turnDone: true, toolBusy: false, lastPlayerAt: 0, utStart: 0, doneSaidAt: 0, holdMicUntil: 0, notes: [], pendingAudio: [], marks: {},
    masterBuf: '', youBuf: '', newTurn: true, hist: [], timer: null, raf: null, wake: null,
  };
}

async function begin(mode, tema, extra) {
  if (S.starting || S.adv) return; S.starting = true;
  try { await _begin(mode, tema, extra); } finally { S.starting = false; }
}

async function _begin(mode, tema, extra) {
  const M = MODES[mode]; let A = null, ctx = null;
  closePick();
  busy(true, 'Preparando o microfone…');
  try {
    A = await initAudio();                              // 1º: microfone (se negar, a tentativa do dia não é gasta)
    A.headphones = g$('#clPhones').checked;
    busy(true, mode === 'ateu' ? (extra?.debate ? 'Chamando o oponente…' : 'Chamando o ateu…') : 'Chamando o Narrador…');
    ctx = await callFn({ action: 'start', mode, fe: { tema: tema || null, ...(extra || {}) } });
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
    config.realtimeInputConfig = vadCfg(adv.mode); config.inputAudioTranscription = {}; config.outputAudioTranscription = {};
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
        if (g$('#cpOrb').dataset.state === 'thinking') setState('listening');   // limpa o aviso "Reconectando…"
        onLiveMessage(m).catch((e) => console.error('[cenarios] msg:', e));
      },
      onerror: (e) => { adv.lastErr = `${e?.type || 'error'}: ${String(e?.message || e?.error?.message || 'erro de conexão')}`; },
      onclose: (e) => { adv.lastClose = `código ${e?.code ?? '?'} ${e?.reason || ''}`.trim(); adv.connected = false; console.warn('[cenarios] conexão Live fechada:', adv.lastClose); onLiveClosed(); },
    },
  });
  adv.connected = true;
  if (isRetry && g$('#cpOrb').dataset.state === 'thinking') setState('listening');
  if (isRetry) {
    const buf = adv.pendingAudio.splice(0), speech = buf.some((c) => c.loud);
    if (speech) buf.forEach((c) => { try { adv.session.sendRealtimeInput({ audio: { data: c.b64, mimeType: 'audio/pcm;rate=16000' } }); } catch (_) {} });
    sendText(recapText(adv, speech));
  } else {
    sendText(adv.mode === 'ateu'
      ? '[SISTEMA] INICIAR. Abra o debate como MEDIADOR, de forma humana e variada (acolha o público, apresente os dois debatedores e o formato) e conceda a palavra ao participante, pelo nome, para a declaração inicial: ' + (adv.debate ? 'a posição que ele(a) defende (' + adv.debate.user.nome + ') e por que a defende, no debate "' + adv.debate.titulo + '".' : 'por que ele(a) crê.')
      : `[SISTEMA] INICIAR. EPISÓDIO: "${adv.tema?.nome}" (${adv.tema?.ref}). Siga a abertura do seu roteiro, de forma humana e diferente de sessões anteriores: boas-vindas calorosas chamando o participante pelo nome, a passagem para outra época, e o primeiro personagem em cena falando em primeira pessoa e já incluindo o participante. Não pergunte o nome, não pergunte como ele se sente e não liste opções.`);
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
  if (adv.holdMicUntil && Date.now() < adv.holdMicUntil) return;   // debate: a fala do participante acabou; aguarda o mediador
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
// debate: detecta o início da fala do participante pelo próprio microfone (a transcrição só chega depois da fala)
function voiceTrack(adv, f, ratio) {
  const now = Date.now(); if (adv.holdMicUntil && now < adv.holdMicUntil) return;
  let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i];
  const loud = Math.sqrt(s / Math.max(1, f.length)) > 0.02, dur = f.length / (ratio * 16000);
  adv.vScore = loud ? (adv.vScore || 0) + dur : Math.max(0, (adv.vScore || 0) - dur * 0.5);
  if (loud) adv.lastVoiceAt = now;
  if (!adv.utStart && adv.vScore > 0.35 && !masterSpeaking(adv.A)) { adv.utStart = now - 350; adv.nudges = 0; }
}
// debate: descobre, pelas fórmulas ditas pelo mediador, se quem fala agora é o mediador ou o oponente
const normTxt = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const escRe = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
function detectRole(adv) {
  const cur = normTxt(adv.persona?.curto); if (!cur) return;
  const text = normTxt(adv.masterBuf), usr = normTxt(String(adv.name || '').split(/\s+/)[0]), C = escRe(cur), U = usr ? escRe(usr) : '';
  const last = (re) => { let m, k = -1; while ((m = re.exec(text))) k = m.index + m[0].length; return k; };
  const toOpp = Math.max(
    last(new RegExp(`(com a palavra|palavra (e|esta) com|passo a palavra a|cedo a palavra a|tem a palavra|a palavra e de)[^.?!]{0,30}\\b${C}\\b`, 'g')),
    last(new RegExp(`\\b${C}\\b[^.?!]{0,30}(com a palavra|tem a palavra|a palavra e sua|sua vez|pode responder|pode perguntar|formule|comece)`, 'g')),
    last(/obrigad[oa],? (mediador|mediadora)/g));
  const toMed = Math.max(
    last(new RegExp(`obrigad[oa],? ${C}`, 'g')),
    U ? last(new RegExp(`\\b${U}\\b[^.?!]{0,25}(a palavra e sua|sua vez|tem a palavra|com a palavra|pode responder|pode replicar)`, 'g')) : -1);
  const role = (toOpp < 0 && toMed < 0) ? (adv.baseRole || 'mediador') : (toOpp > toMed ? 'oponente' : 'mediador');
  adv.oppMarkEnd = role === 'oponente' ? Math.max(0, toOpp) : 0;
  if (role !== adv.role) { adv.role = role; adv.oppStart = role === 'oponente' ? Date.now() - 600 : 0; }
}
// debate: rede de segurança. Se o turno da IA terminou logo depois de o mediador ceder a palavra ao OPONENTE
// (que também é a IA), o app manda a IA continuar, em vez de deixar a vez parada.
function checkHandoff(adv) {
  if (adv.mode !== 'ateu') return;
  // espera ~1,2 s: a transcrição de saída pode chegar DEPOIS do fim do áudio/turnComplete
  setTimeout(() => {
    if (S.adv !== adv || adv.finished || adv.ending || adv.forced || adv.concluded) return;
    if (!adv.turnDone || masterSpeaking(adv.A) || adv.utStart || !adv.masterBuf) return;
    detectRole(adv);
    const text = normTxt(adv.masterBuf).trim(), cur = normTxt(adv.persona?.curto), usr = normTxt(String(adv.name || '').split(/\s+/)[0]);
    const lastSent = text.split(/(?<=[.?!])\s+/).filter(Boolean).pop() || '';
    // a última frase do mediador se dirige ao oponente (e não à pessoa) e não é só um agradecimento
    const toOppLast = !!cur && lastSent.includes(cur) && !(usr && lastSent.includes(usr)) && !/obrigad[oa]/.test(lastSent);
    const ceded = (adv.role === 'oponente' && text.length - (adv.oppMarkEnd || 0) <= 60) || toOppLast;
    if (!ceded || (adv.nudges || 0) >= 2) return;
    adv.nudges = (adv.nudges || 0) + 1; adv.pendingOpp = true;
    console.info('[cenarios] vez cedida ao oponente sem fala: enviando CONTINUE', adv.nudges);
    sendText('[SISTEMA] CONTINUE: o mediador acabou de ceder a palavra a ' + (adv.persona?.curto || 'ao debatedor') + ', que é interpretado por você (IA), não pela pessoa. Fale AGORA como ' + (adv.persona?.curto || 'o debatedor') + ', cumprindo o que o mediador pediu, e termine devolvendo a palavra à pessoa pelas fórmulas fixas.');
  }, 1200);
}
// debate: o participante declarou que terminou a fala (só vale no FINAL do que foi dito)
const DONE_SAY_RE = /(\bterminei\b|\bconclu[ií]\s+(a\s+|minha\s+)?(fala|declara[çc][ãa]o|resposta|considera[çc][õo]es)|(?:^|[\s.,!?])(é|era)\s+isso(\s+a[ií]|\s+mesmo)?|\bencerro\s+(a\s+|minha\s+)?(fala|resposta)|\bpasso\s+a\s+palavra|\bpode\s+passar\s+a\s+palavra)[\s.!,]*$/i;
// debate: encerra a vez do participante agora ('declared' = ele disse que terminou; 'timeout' = passou de 2 min)
function endUserTurn(adv, why) {
  if (!adv.session || adv.finished) return;
  adv.utStart = 0; adv.doneSaidAt = 0; adv.vScore = 0; adv.holdMicUntil = Date.now() + 6000;
  if (why === 'timeout') sendText('[SISTEMA] TEMPO DA FALA ESGOTADO: o participante usou os 2 minutos e o app encerrou a fala dele(a). Como MEDIADOR, agradeça com cortesia, sem criticar, e siga o formato do debate.');
  try { adv.session.sendRealtimeInput({ audioStreamEnd: true }); } catch (_) {}
}
async function onLiveMessage(msg) {
  const adv = S.adv; if (!adv) return;
  if (msg.sessionResumptionUpdate?.newHandle && msg.sessionResumptionUpdate.resumable !== false) adv.handle = msg.sessionResumptionUpdate.newHandle;
  if (msg.goAway) softReconnect(adv, msg.goAway.timeLeft);
  const sc = msg.serverContent;
  if (sc) {
    if (sc.interrupted) { if (!adv.ending && !adv.forced) flushPlayback(adv.A); adv.newTurn = true; adv.turnDone = true; }
    for (const p of sc.modelTurn?.parts || []) {
      if (p.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('audio')) { adv.turnDone = false; adv.holdMicUntil = 0; adv.utStart = 0; playPcm24(adv.A, p.inlineData.data); }
    }
    if (sc.outputTranscription?.text) {
      if (adv.newTurn) {
        if (adv.masterBuf) adv.hist.push({ who: 'Você', text: adv.masterBuf.slice(-320) });
        if (adv.youBuf) adv.hist.push({ who: adv.name, text: adv.youBuf.trim().slice(-200) });
        if (adv.hist.length > 24) adv.hist.splice(0, adv.hist.length - 24);
        adv.masterBuf = ''; adv.youBuf = ''; g$('#cpYou').textContent = ''; adv.newTurn = false;
        if (adv.pendingOpp) { adv.pendingOpp = false; adv.baseRole = 'oponente'; adv.role = 'oponente'; adv.oppStart = Date.now(); }   // continuação: quem fala agora é o oponente
        else { adv.baseRole = 'mediador'; adv.role = 'mediador'; adv.oppStart = 0; }
      }
      adv.masterBuf += sc.outputTranscription.text;
      if (adv.mode === 'ateu') detectRole(adv);
      const m = g$('#cpMaster'), stick = m.scrollHeight - m.scrollTop - m.clientHeight < 48;
      m.textContent = adv.masterBuf.slice(-6000); if (stick) m.scrollTop = m.scrollHeight;
    }
    if (sc.inputTranscription?.text) {
      adv.turnDone = false; adv.lastPlayerAt = Date.now(); adv.youBuf += sc.inputTranscription.text;
      if (END_SAY_RE.test(adv.youBuf)) adv.endSaidAt = Date.now();
      if (adv.mode === 'ateu' && !adv.concluded) {
        adv.doneSaidAt = DONE_SAY_RE.test(adv.youBuf) ? Date.now() : 0;
      }
      g$('#cpYou').textContent = '“' + adv.youBuf.trim().slice(-160) + '”';
    }
    if (sc.turnComplete) { adv.newTurn = true; adv.turnDone = true; adv.holdMicUntil = 0; adv.utStart = 0; adv.doneSaidAt = 0; checkHandoff(adv); }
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
          adv.concluded = true; adv.concludedAt = Date.now(); adv.resultado = adv.mode === 'ateu' ? (adv.debate && a.resultado === 'convertido' ? 'vencido' : String(a.resultado || 'empate')) : 'concluido'; syncFinishUI();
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
// ---------------------------------------------------------------------
// ARENA 3D DO DEBATE (three.js): avatar do participante + cronômetro da fala (distinto do tempo da sessão)
// e avatar do oponente (silhueta de homem ou mulher). Se não houver WebGL, o palco antigo (orbe) continua valendo.
// ---------------------------------------------------------------------
let ARENA = null;
function stopArena() {
  const a = ARENA; ARENA = null; if (!a) return;
  a.dead = true; cancelAnimationFrame(a.raf);
  try { a.ro.disconnect(); } catch (_) {}
  try { a.clear(); a.photo?.dispose(); a.renderer.dispose(); a.renderer.forceContextLoss(); } catch (_) {}
  a.host.remove(); a.stage.classList.remove('arena');
}
async function startArena(adv) {
  stopArena();
  const stage = g$('#cenaPalco'), caps = stage.querySelector('.cp-caps');
  const host = document.createElement('div'), canvas = document.createElement('canvas');
  host.id = 'cpArena'; host.appendChild(canvas); stage.insertBefore(host, caps);
  // botão "Passar a palavra": aparece enquanto o cronômetro do participante conta e encerra a vez dele
  const btn = document.createElement('button'); btn.type = 'button'; btn.id = 'cpPass'; btn.hidden = true; btn.textContent = 'Passar a palavra';
  btn.onclick = () => { const a = S.adv; if (a && a.utStart && !a.finished && !a.concluded) { btn.hidden = true; endUserTurn(a, 'declared'); } };
  host.appendChild(btn);
  let T, renderer;
  try { T = await import('three'); } catch (_) { host.remove(); return; }
  if (S.adv !== adv || adv.finished) { host.remove(); return; }
  try { renderer = new T.WebGLRenderer({ canvas, antialias: true, alpha: true, stencil: true }); } catch (_) { host.remove(); return; }
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.setPixelRatio(dpr);
  const scene = new T.Scene(), cam = new T.OrthographicCamera(-1, 1, 1, -1, -10, 10);
  const GOLD = 0xf0d58a, ORANGE = 0xffb347, RED = 0xff6b6b, INK = 0x06060b, SHADOW = 0x07080c;
  const fem = adv.persona?.sexo === 'f';
  const A = { dead: false, raf: 0, host, stage, renderer, photo: null, group: null, texs: [], w: 0, h: 0, ro: null, lastProg: -1, lastCol: -1 };
  ARENA = A; stage.classList.add('arena');

  const mat = (color, extra) => new T.MeshBasicMaterial({ color, transparent: true, depthTest: false, depthWrite: false, ...(extra || {}) });
  const tex = (cv) => { const t = new T.CanvasTexture(cv); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4; A.texs.push(t); return t; };
  const add = (g, mesh, x, y, order) => { mesh.position.set(x, y, 0); mesh.renderOrder = order || 1; g.add(mesh); return mesh; };
  const rrect = (x0, y0, x1, y1, r) => { const s = new T.Shape(); s.moveTo(x0 + r, y0); s.lineTo(x1 - r, y0); s.quadraticCurveTo(x1, y0, x1, y0 + r); s.lineTo(x1, y1 - r); s.quadraticCurveTo(x1, y1, x1 - r, y1); s.lineTo(x0 + r, y1); s.quadraticCurveTo(x0, y1, x0, y1 - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0); return s; };
  const label = (g, x, y, w, h, font, color) => {
    const cv = document.createElement('canvas'); cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const cx = cv.getContext('2d'), t = tex(cv); let cur = '';
    const mesh = add(g, new T.Mesh(new T.PlaneGeometry(w, h), mat(0xffffff, { map: t })), x, y, 30);
    mesh.userData.set = (txt, col) => {
      const k = txt + '|' + (col || color); if (k === cur) return; cur = k;
      cx.setTransform(dpr, 0, 0, dpr, 0, 0); cx.clearRect(0, 0, w, h);
      let fnt = font; for (let n = parseInt((font.match(/(\d+)px/) || [0, 12])[1], 10); n >= 8; n--) { fnt = font.replace(/\d+px/, n + 'px'); cx.font = fnt; if (cx.measureText(txt).width <= w - 6) break; }
      cx.font = fnt; cx.textAlign = 'center'; cx.textBaseline = 'middle';
      cx.shadowColor = 'rgba(0,0,0,.85)'; cx.shadowBlur = 4; cx.fillStyle = col || color; cx.fillText(txt, w / 2, h / 2 + 0.5); t.needsUpdate = true;
    };
    return mesh;
  };
  const initialTex = () => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
    const g = x.createRadialGradient(46, 40, 6, 64, 64, 80); g.addColorStop(0, '#fff2c4'); g.addColorStop(.55, '#d9b45a'); g.addColorStop(1, '#7a5a1a');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128); x.fillStyle = '#1a1405'; x.font = '700 64px Georgia, serif'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.fillText(String(adv.name || '?').trim().charAt(0).toUpperCase() || '?', 64, 70); return tex(cv);
  };
  const shadowBg = () => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 128; const x = cv.getContext('2d');
    const g = x.createRadialGradient(40, 32, 4, 64, 64, 92); g.addColorStop(0, '#6c7a92'); g.addColorStop(.6, '#262c3a'); g.addColorStop(1, '#0d1018');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128); return tex(cv);
  };

  const mm = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  const mkTimer = (g, x, y, capColor) => {
    add(g, new T.Mesh(new T.CircleGeometry(19, 48), mat(INK, { opacity: .6 })), x, y, 9);
    add(g, new T.Mesh(new T.RingGeometry(19, 22, 64), mat(GOLD, { opacity: .18 })), x, y, 10);
    const tm = { lp: -1, lc: -1 };
    tm.arc = add(g, new T.Mesh(new T.RingGeometry(19, 22, 64, 1, 0, 6.2831), mat(GOLD, { opacity: .9 })), x, y, 11);
    tm.digits = label(g, x, y + 1, 44, 18, '700 14px system-ui, sans-serif', '#ffffff');
    tm.cap = label(g, x, -68, 130, 12, '700 9px system-ui, sans-serif', capColor);
    return tm;
  };
  const updTimer = (tm, running, left, idleCap, runCap) => {
    const prog = left / DEBATE_TURN_MAX_S, col = !running ? GOLD : left <= 10 ? RED : left <= 30 ? ORANGE : GOLD;
    if (Math.abs(prog - tm.lp) > 0.003 || col !== tm.lc) {
      tm.lp = prog; tm.lc = col; const len = Math.max(0.0001, prog * Math.PI * 2);
      tm.arc.geometry.dispose(); tm.arc.geometry = new T.RingGeometry(19, 22, 64, 1, Math.PI / 2 - len, len);
      tm.arc.material.color.setHex(col); tm.arc.visible = prog > 0.001;
    }
    tm.arc.material.opacity = running ? 1 : 0.4;
    tm.digits.userData.set(mm(Math.ceil(left)), !running ? '#bdb59f' : left <= 10 ? '#ff6b6b' : left <= 30 ? '#ffb347' : '#ffffff');
    const warn = running && left <= 10 && !tm.noWarn;
    tm.cap.userData.set(warn ? 'TEMPO ACABANDO' : running ? runCap : idleCap, warn ? '#ff6b6b' : null);
  };

  A.clear = () => {
    if (!A.group) return;
    A.group.traverse((o) => { o.geometry?.dispose?.(); if (o.material) { o.material.dispose?.(); } });
    scene.remove(A.group); A.group = null;
    A.texs.forEach((t) => t.dispose()); A.texs = [];
  };

  const build = () => {
    A.clear();
    const w = A.w, hw = w / 2, g = new T.Group(); A.group = g; scene.add(g);
    const lx = -hw / 2 - 2, rx = hw / 2 + 2, yA = 39, yName = -2;
    const P = { l: {}, r: {} };
    // painéis
    for (const [k, x0, x1] of [['l', -hw + 6, -4], ['r', 4, hw - 6]]) {
      const sh = rrect(x0, -75, x1, 75, 16);
      add(g, new T.Mesh(new T.ShapeGeometry(sh), mat(INK, { opacity: .55 })), 0, 0, 1);
      const line = new T.LineLoop(new T.BufferGeometry().setFromPoints(sh.getPoints(8)), new T.LineBasicMaterial({ color: GOLD, transparent: true, opacity: .25, depthTest: false }));
      line.renderOrder = 2; g.add(line); P[k].border = line;
    }
    const vs = label(g, 0, yA, 24, 14, '700 10px Georgia, serif', '#d9b45a'); vs.userData.set('VS');

    // ----- participante (esquerda)
    const photoMap = A.photo || initialTex();
    const um = mat(0xffffff, { map: photoMap }); P.l.disc = um;
    add(g, new T.Mesh(new T.CircleGeometry(30, 64), um), lx, yA, 10);
    add(g, new T.Mesh(new T.RingGeometry(30, 33, 64), mat(GOLD, { opacity: .9 })), lx, yA, 12);
    P.l.glow = add(g, new T.Mesh(new T.RingGeometry(33.5, 37, 64), mat(GOLD, { opacity: 0, blending: T.AdditiveBlending })), lx, yA, 11);
    label(g, lx, yName, 150, 14, '700 12px Georgia, serif', '#f6f0df').userData.set(String(adv.name || 'Você'));
    // cronômetro da fala do participante
    P.l = { ...P.l, ...mkTimer(g, lx, -39, '#d9b45a'), noWarn: true };

    // ----- oponente (direita): disco com silhueta de sombra
    const ST_W = { stencilWrite: true, stencilRef: 1, stencilFunc: T.AlwaysStencilFunc, stencilZPass: T.ReplaceStencilOp };
    const ST_R = { stencilWrite: true, stencilRef: 1, stencilFunc: T.EqualStencilFunc, stencilFail: T.KeepStencilOp, stencilZFail: T.KeepStencilOp, stencilZPass: T.KeepStencilOp };
    add(g, new T.Mesh(new T.CircleGeometry(30, 64), mat(0xffffff, { map: shadowBg(), ...ST_W })), rx, yA, 10);
    const sil = new T.Group(); sil.position.set(rx, yA, 0); g.add(sil); P.r.sil = sil;
    const smat = () => mat(SHADOW, ST_R);
    const part = (geo, x, y) => { const m = new T.Mesh(geo, smat()); m.position.set(x, y, 0); m.renderOrder = 11; sil.add(m); return m; };
    const half = (rxx, ryy) => { const s = new T.Shape(); s.absellipse(0, 0, rxx, ryy, 0, Math.PI, false, 0); return new T.ShapeGeometry(s); };
    if (fem) {
      part(new T.ShapeGeometry(rrect(-14, -16, 14, 8, 9)), 0, 0);             // cabelo comprido, atrás
      part(new T.CircleGeometry(15, 40), 0, 7);
      part(new T.PlaneGeometry(8, 10), 0, -6);
      part(new T.CircleGeometry(10.2, 40), 0, 5);
      part(half(24, 19), 0, -24);
    } else {
      part(new T.CircleGeometry(11.6, 40), 0, 6);
      part(new T.PlaneGeometry(11, 10), 0, -4);
      part(half(28, 21), 0, -24);
    }
    add(g, new T.Mesh(new T.RingGeometry(30, 33, 64), mat(0x9aa4b8, { opacity: .85 })), rx, yA, 12);
    P.r.glow = add(g, new T.Mesh(new T.RingGeometry(33.5, 37, 64), mat(0x9fb4ff, { opacity: 0, blending: T.AdditiveBlending })), rx, yA, 11);
    label(g, rx, yName, 150, 14, '700 12px Georgia, serif', '#f6f0df').userData.set(adv.persona?.curto || 'Oponente');
    label(g, rx, -14, Math.max(150, hw - 20), 11, '400 10px system-ui, sans-serif', '#c9c2b0').userData.set(adv.persona?.titulo || 'ateu');
    P.r = { ...P.r, ...mkTimer(g, rx, -39, '#9fb4ff') };   // cronômetro da fala do oponente
    A.P = P; A.lastProg = -1; A.lastCol = -1;
  };

  const size = () => {
    const w = Math.max(240, canvas.clientWidth || host.clientWidth || 300), h = Math.max(120, canvas.clientHeight || 156);
    if (w === A.w && h === A.h) return; A.w = w; A.h = h;
    renderer.setSize(w, h, false);
    cam.left = -w / 2; cam.right = w / 2; cam.top = h / 2; cam.bottom = -h / 2; cam.updateProjectionMatrix();
    build();
  };
  A.ro = new ResizeObserver(size); A.ro.observe(host); size();

  // foto do participante (se o servidor de imagens não permitir CORS, fica a inicial dourada)
  (async () => {
    try {
      const u = await window.Emaus?.selfAv?.(); if (!u || A.dead) return;
      const img = new Image(); img.crossOrigin = 'anonymous';
      img.onload = () => {
        if (A.dead) return;
        const t = new T.Texture(img); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
        const iw = img.naturalWidth || 1, ih = img.naturalHeight || 1, r = Math.min(iw, ih);
        t.repeat.set(r / iw, r / ih); t.offset.set((1 - r / iw) / 2, (1 - r / ih) / 2); t.needsUpdate = true;
        A.photo = t; if (A.P?.l.disc) { A.P.l.disc.map = t; A.P.l.disc.needsUpdate = true; }
      };
      img.src = u;
    } catch (_) {}
  })();

  const frame = (ts) => {
    if (A.dead) return; A.raf = requestAnimationFrame(frame);
    const a = S.adv, P = A.P; if (!a || !P || document.hidden) return;
    const t = ts / 1000, now = Date.now(), speaking = masterSpeaking(a.A);
    const lvl = parseFloat(g$('#cpOrb').style.getPropertyValue('--lvl')) || 0;
    const oppTalk = speaking && a.role === 'oponente', medTalk = speaking && !oppTalk;
    const run = !!a.utStart && !speaking && !a.concluded;
    const left = run ? Math.max(0, DEBATE_TURN_MAX_S - (now - a.utStart) / 1000) : DEBATE_TURN_MAX_S;
    updTimer(P.l, run, left, 'SEU TEMPO', '');   // com o timer rodando, o botão ocupa o lugar da legenda
    if (btn.hidden === run) btn.hidden = !run;
    const runO = oppTalk && !!a.oppStart;
    const leftO = runO ? Math.max(0, DEBATE_TURN_MAX_S - (now - a.oppStart) / 1000) : DEBATE_TURN_MAX_S;
    updTimer(P.r, runO, leftO, medTalk ? 'MEDIADOR FALA' : 'AGUARDANDO', 'FALANDO');
    // participante: brilho segue o microfone quando é a vez dele
    const mine = !speaking;
    P.l.glow.material.opacity = mine ? clamp(0.2 + lvl * 0.9, 0, 1) : 0;
    P.l.glow.scale.setScalar(1 + (mine ? lvl * 0.14 : 0));
    P.l.border.material.opacity = mine ? 0.75 : 0.22;
    // oponente: pulsa quando é ELE quem fala (não o mediador)
    P.r.glow.material.opacity = oppTalk ? 0.35 + 0.3 * Math.abs(Math.sin(t * 5)) : 0;
    P.r.glow.scale.setScalar(1 + (oppTalk ? 0.05 * Math.abs(Math.sin(t * 5)) : 0));
    P.r.border.material.opacity = oppTalk ? 0.75 : medTalk ? 0.4 : 0.22;
    P.r.sil.position.y = 39 + Math.sin(t * 1.4) * 0.7;
    P.r.sil.rotation.z = oppTalk ? Math.sin(t * 2.2) * 0.035 : 0;
    renderer.render(scene, cam);
  };
  A.raf = requestAnimationFrame(frame);
  console.info('[cenarios] arena do debate ativa (build com trava de passagem de palavra)');
}

function closeStage() { stopArena(); g$('#cenaPalco').classList.remove('open'); document.body.classList.remove('instage'); }
function elapsedS(adv) { return (adv.totalMs - (adv.endMs - serverNow())) / 1000; }
function finishAvail(a) {
  if (!a || a.finished || a.playerEnd || a.forced) return false;
  return a.mode === 'ateu' ? (a.concluded || elapsedS(a) >= DEBATE_FINISH_S) : a.concluded;
}
function syncFinishUI() { const a = S.adv, b = g$('#cpFinish'); b.hidden = !finishAvail(a); }

function enterStage() {
  const adv = S.adv, M = MODES[adv.mode], A = adv.A;
  document.body.classList.add('instage'); g$('#cenaPalco').classList.add('open'); g$('#cenaPalco').dataset.mode = adv.mode;
  g$('#cpTitle').innerHTML = `${esc(adv.debate ? adv.debate.titulo : M.title)}<small>${adv.mode === 'biblico' && adv.tema ? esc(adv.tema.nome + ' · ' + adv.tema.ref) : (adv.persona ? 'com ' + esc(adv.persona.nome) + ' · ' + esc(adv.persona.titulo) : 'debate')}</small>`;
  g$('#cpMaster').textContent = ''; g$('#cpYou').textContent = '';
  g$('#cpPhones').setAttribute('aria-pressed', String(A.headphones)); g$('#cpMic').classList.remove('muted');
  setState('idle'); syncFinishUI();
  if (adv.mode === 'ateu') startArena(adv).catch(() => {});
  const ratio = A.ctx.sampleRate / 16000;
  A.node.port.onmessage = (e) => {
    const open = !(A.micMuted || A.endMute || (!A.headphones && masterSpeaking(A)));     // sem eco: não ouve enquanto a IA fala
    recGate(adv.rec, open);
    if (!open) return;
    if (adv.mode === 'ateu' && !adv.concluded) voiceTrack(adv, e.data, ratio);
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
      ? '[SISTEMA] DICA: a pessoa está calada há mais de 15 segundos (provavelmente organizando o raciocínio). Como MEDIADOR, diga em uma frase calma que o tempo é dela e que, se quiser, você reformula a pergunta, e CALE-SE.'
      : '[SISTEMA] DICA: a pessoa está calada há mais de 10 segundos. Dê AGORA, em voz, três opções curtas e numeradas do que ela pode perguntar ou fazer na cena ("Você pode: primeiro, ...; segundo, ...; ou terceiro, ...") e CALE-SE.');
    return;
  }
  sendText(adv.mode === 'ateu'
    ? '[SISTEMA] SILENCIO: a pessoa continua calada. Como MEDIADOR, informe com cortesia que o tempo desta resposta se esgotou e reformule a pergunta de forma mais simples ou passe ao próximo item; se for o caso, o debatedor faz uma observação nova e curta e o mediador devolve a palavra à pessoa, pelo nome. CALE-SE.'
    : '[SISTEMA] SILENCIO: a pessoa continua calada. Conduza a cena SOZINHO com UMA fala ou ação de um personagem em primeira pessoa (5 a 8 frases) que avance o relato, sem criar fatos novos, e termine com uma pergunta ou um pedido concreto de um personagem à pessoa (nunca sobre o que ela sente) e CALE-SE.');
}

function advTick() {
  const adv = S.adv; if (!adv || adv.finished) return;
  const left = adv.endMs - serverNow();
  g$('#cpTime').textContent = mmss(left);
  g$('#cpRing').style.strokeDashoffset = String(163.36 * (1 - clamp(left / adv.totalMs, 0, 1)));
  const t = g$('#cpTimer'); t.classList.toggle('warn', left <= WARN_AT_S * 1000 && left > END_AT_S * 1000); t.classList.toggle('crit', left <= END_AT_S * 1000);
  if (adv.mode === 'ateu' && !adv.concluded && adv.utStart && !masterSpeaking(adv.A) && !adv.toolBusy) {
    const now = Date.now();
    if (now - (adv.lastVoiceAt || 0) > 5500) { adv.utStart = 0; adv.vScore = 0; adv.doneSaidAt = 0; }   // a vez acabou por silêncio
    else if (now - adv.utStart > DEBATE_TURN_MAX_S * 1000) endUserTurn(adv, 'timeout');
    else if (adv.doneSaidAt && now - adv.doneSaidAt > 1500 && now - adv.lastPlayerAt > 1500) endUserTurn(adv, 'declared');
  }
  silenceCheck(adv, left); syncFinishUI();
  const el = elapsedS(adv);
  for (const m of MARKS[adv.debate ? 'teo' : adv.mode]) if (!adv.marks[m.at] && el >= m.at && left > WARN_AT_S * 1000) { adv.marks[m.at] = true; if (!adv.concluded) queueNote(adv, m.text, false); }
  if (!adv.warned && left <= WARN_AT_S * 1000) {
    adv.warned = true;
    queueNote(adv, adv.mode === 'ateu'
      ? '[SISTEMA] RESTAM 2 MINUTOS (NÃO responda falando agora; aplique na sua próxima fala). Leve o debate ao fechamento; se ainda não declarou o resultado, declare agora (scene_complete). NÃO chame end_session ainda: só com FINALIZAR ou ENCERRAR (resta 1 minuto).'
      : '[SISTEMA] RESTAM 2 MINUTOS (NÃO responda falando agora; aplique na sua próxima fala). Se o episódio ainda não terminou, conclua-o agora, fiel ao relato; depois leve a conversa final a um fechamento caloroso. NÃO chame end_session ainda: só com FINALIZAR ou ENCERRAR (resta 1 minuto).', false);
  }
  if (!adv.forced && left <= END_AT_S * 1000) {
    adv.forced = true; adv.A.endMute = true; syncFinishUI();
    queueNote(adv, adv.mode === 'ateu'
      ? `[SISTEMA] ENCERRAR. Resta 1 minuto. Faça o ENCERRAMENTO como MEDIADOR em 30 a 45 segundos (agradecimento, comentário sincero sobre o debate e o resultado, convite da igreja) e chame end_session.`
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
  const meta = { mode: adv.mode, debate: adv.debate?.titulo || '', tema: adv.tema?.nome || '', treat: adv.treat, name: adv.name };
  let recRes = null;
  if (adv.rec) { try { recRes = await stopRecorder(adv.rec); } catch (_) {} }
  teardown(); S.adv = null; closeStage();
  const p = payload || { courage: 12, creativity: 12, resolution: 12, roleplay: 12, outcome: 'vitoria_parcial', chronicle: '' };
  const pending = { slot_id: adv.slotId, detail: { courage: p.courage, creativity: p.creativity, resolution: p.resolution, roleplay: p.roleplay }, outcome: p.outcome, chronicle: p.chronicle, title: p.title || '', client_seconds: clientSeconds, boss: adv.mode === 'ateu' && (adv.debate ? resultado === 'vencido' : resultado === 'convertido'), resultado, reason: reason || (fallback ? 'fallback' : 'narrador'), meta };
  try { localStorage.setItem(pendKey(adv.slotId), JSON.stringify(pending)); } catch (_) {}
  if (recRes) sendRecording({ ...recRes, advType: adv.debate ? 'debate-' + adv.debate.id : adv.mode, title: p.title || '', outcome: p.outcome || '' }).catch(() => {});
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
  teo: { vencido: 'Você venceu o debate', empate: 'Debate empatado', perdido: 'O oponente venceu o debate' },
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
  const RN = meta.debate ? RES_NAMES.teo : RES_NAMES.ateu;
  const title = mode === 'ateu' && pending.resultado && RN[pending.resultado] ? RN[pending.resultado] : RES_NAMES.biblico[r.outcome] || 'Sessão encerrada';
  const bad = r.outcome === 'derrota' || r.outcome === 'fuga' || pending.resultado === 'perdido';
  const C = 2 * Math.PI * 56, keys = ['courage', 'creativity', 'resolution', 'roleplay'];
  g$('#rsIn').innerHTML = `
    <div class="rs-eye">${esc(meta.debate || M.title)}</div>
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
  { const e = g$('#cnAteu .pcn'); if (e) e.textContent = 'Debates'; }
  g$('#clBody').addEventListener('click', (e) => { const b = e.target.closest('[data-deb]'); if (b && !S.adv && !S.starting) openDebModal(b.dataset.deb); });
  g$('#cnBiblico').onclick = () => window.Emaus.go('cenarios-biblico');
  g$('#cnAteu').onclick = () => window.Emaus.go('cenarios-ateu');
  g$('#clStart').onclick = () => { if (S.adv || S.starting) return; try { LS.set('emaus.cena.phones', g$('#clPhones').checked ? '1' : '0'); } catch (_) {} if (S.mode === 'biblico') openPick(); else begin('ateu', null); };
  g$('#cpkNo').onclick = closePick;
  g$('#cpkGo').onclick = () => begin('biblico', S.pickSel);
  g$('#cpkSearch').addEventListener('input', renderPick);
  g$('#cpkList').addEventListener('click', (e) => { const b = e.target.closest('.cpk-card'); if (!b) return; S.pickSel = S.pickSel === b.dataset.id ? null : b.dataset.id; renderPick(); });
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
