// =====================================================================
// diarias-rec.js — gravação de áudio de TODAS as aventuras (voz do jogador + voz do Mestre).
// Mixa tudo no MESMO AudioContext (sem 2º getUserMedia, seguro no iOS) e grava com MediaRecorder.
// Os pedaços (chunks) vão sendo salvos no IndexedDB DURANTE a sessão — se o app fechar antes do
// fim, nada se perde: no próximo acesso o pedaço é remontado e enviado sozinho (flushPending).
// Envio: direto para o bot do Telegram (mesma lógica de enviarComprovanteTelegram/browser-guard.js),
// sem passar por bucket nenhum.
// =====================================================================
import { supabase } from './supabaseClient.js';

const SUPABASE_FN_URL = 'https://lqzlblvmkuwedcofmgfb.functions.supabase.co';
const FN = 'mission-audio';
const MIMES = [['audio/mp4;codecs=mp4a.40.2', 'm4a'], ['audio/mp4', 'm4a'], ['audio/webm;codecs=opus', 'webm'], ['audio/ogg;codecs=opus', 'ogg']];
const CHUNK_MS = 10000;                           // grava em blocos de 10 s (perda máxima se o app cair no pior instante)
const MAX_PENDING_AGE_MS = 7 * 24 * 3600 * 1000;  // descarta pedaços presos há mais de 7 dias (nunca mais tenta)

export function pickMime() {
    if (typeof MediaRecorder === 'undefined') return null;
    for (const [mime, ext] of MIMES) {
        try { if (MediaRecorder.isTypeSupported(mime)) return { mime, ext }; } catch (_) { /* tenta o próximo */ }
    }
    return null;
}

// ----- IndexedDB: meta (1 linha por sessão) + chunks (N linhas por sessão, chave "slot#seq") -----
const dbOpen = () => new Promise((res, rej) => {
    const r = indexedDB.open('aden_rec_v1', 1);
    r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('meta')) d.createObjectStore('meta', { keyPath: 'slotId' });
        if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: 'key' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
});
async function withStores(names, mode, fn) {
    const db = await dbOpen();
    return new Promise((res, rej) => {
        const t = db.transaction(names, mode);
        const stores = Object.fromEntries(names.map((n) => [n, t.objectStore(n)]));
        const out = fn(stores);
        t.oncomplete = () => { db.close(); res(out); };
        t.onerror = t.onabort = () => { db.close(); rej(t.error); };
    });
}
const chunkRange = (slotId) => IDBKeyRange.bound(slotId + '#', slotId + '#\uffff');

const putMeta = (meta) => withStores(['meta'], 'readwrite', (s) => { s.meta.put(meta); }).catch(() => {});
const delMeta = (slotId) => withStores(['meta'], 'readwrite', (s) => { s.meta.delete(slotId); }).catch(() => {});
const allMeta = () => withStores(['meta'], 'readonly', (s) => new Promise((res) => {
    const out = []; const c = s.meta.openCursor();
    c.onsuccess = () => { const cur = c.result; if (cur) { out.push(cur.value); cur.continue(); } else res(out); };
    c.onerror = () => res(out);
})).catch(() => []);

const putChunk = (slotId, seq, buf) => withStores(['chunks'], 'readwrite', (s) => {
    s.chunks.put({ key: `${slotId}#${String(seq).padStart(6, '0')}`, buf });
}).catch(() => {});
const getChunks = (slotId) => withStores(['chunks'], 'readonly', (s) => new Promise((res) => {
    const req = s.chunks.getAll(chunkRange(slotId));
    req.onsuccess = () => res(req.result || []);
    req.onerror = () => res([]);
})).catch(() => []);
const delChunks = (slotId) => withStores(['chunks'], 'readwrite', (s) => new Promise((res) => {
    const req = s.chunks.openCursor(chunkRange(slotId));
    req.onsuccess = () => { const c = req.result; if (c) { c.delete(); c.continue(); } else res(); };
    req.onerror = () => res();
})).catch(() => {});

// ----- gravação -----
// A = { ctx, stream, analyser, ... } de initAudio(). O analyser é por onde passa a fala do Mestre.
export function startRecorder(A, slotId, advType) {
    const pick = pickMime();
    if (!pick || !A?.ctx || !A.stream || !A.analyser || !slotId) return null;
    try {
        const ctx = A.ctx;
        const dest = ctx.createMediaStreamDestination();
        const micSrc = ctx.createMediaStreamSource(A.stream);     // reaproveita o MESMO stream do microfone
        const micGain = ctx.createGain(); micGain.gain.value = 0; // só abre quando o microfone está de fato "ouvindo"
        micSrc.connect(micGain); micGain.connect(dest);           // microfone NUNCA vai ao ctx.destination (sem eco)
        A.analyser.connect(dest);                                 // Mestre: fontes → analyser → (alto-falante + gravador)
        const mr = new MediaRecorder(dest.stream, { mimeType: pick.mime, audioBitsPerSecond: 32000 });
        const rec = { mr, dest, micSrc, micGain, pick, A, slotId, chunks: [], seq: 0, t0: Date.now(), open: false, stopP: null };
        mr.ondataavailable = (e) => {
            if (!e.data || !e.data.size) return;
            rec.chunks.push(e.data);
            const seq = rec.seq++;
            e.data.arrayBuffer().then((buf) => putChunk(slotId, seq, buf)).catch(() => {});
        };
        mr.start(CHUNK_MS);
        putMeta({ slotId, advType: advType || 'comum', mime: pick.mime.split(';')[0], startedAt: rec.t0 });
        return rec;
    } catch (e) {
        console.warn('[rec] não foi possível iniciar a gravação:', e);
        return null;
    }
}

// Espelha a regra que decide se o microfone é enviado ao Mestre (mudo, modo alto-falante, encerramento...).
export function recGate(rec, open) {
    if (!rec || rec.open === open) return;
    rec.open = open;
    try { rec.micGain.gain.setTargetAtTime(open ? 1 : 0, rec.A.ctx.currentTime, 0.015); } catch (_) { /* ok */ }
}

// Chamar ANTES de ctx.close() e de parar as trilhas. Idempotente. Devolve null se não houver áudio útil.
// Não apaga nada do IndexedDB aqui — só depois que sendRecording() confirmar o envio.
export function stopRecorder(rec) {
    if (!rec) return Promise.resolve(null);
    if (rec.stopP) return rec.stopP;
    rec.stopP = new Promise((resolve) => {
        let fin = false;
        const done = () => {
            if (fin) return; fin = true;
            try { rec.micSrc.disconnect(); rec.micGain.disconnect(); } catch (_) { /* ok */ }
            try { rec.A.analyser.disconnect(rec.dest); } catch (_) { /* ok */ }
            const type = rec.pick.mime.split(';')[0];
            const blob = new Blob(rec.chunks, { type });
            rec.chunks = [];
            resolve(blob.size > 4000 ? { slotId: rec.slotId, blob, mime: type, ext: rec.pick.ext, durationS: Math.round((Date.now() - rec.t0) / 1000) } : null);
        };
        if (rec.mr.state === 'inactive') { done(); return; }
        rec.mr.onstop = done;
        try { rec.mr.stop(); } catch (_) { done(); return; }
        setTimeout(done, 5000);                                   // rede de segurança
    });
    return rec.stopP;
}

// ----- envio ao Telegram (mesmo bot/chat do comprovante de recarga) -----
async function postToTelegram(meta, blob) {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) throw new Error('no_session');

    const fd = new FormData();
    fd.append('audio', blob, `sessao_${meta.slotId}.${(meta.ext || 'm4a')}`);
    fd.append('slot_id', meta.slotId);
    fd.append('adventure_type', meta.advType || '');
    fd.append('title', meta.title || '');
    fd.append('outcome', meta.outcome || '');
    fd.append('duration_s', String(meta.durationS ?? ''));
    fd.append('recovered', meta.recovered ? '1' : '0');

    const resp = await fetch(`${SUPABASE_FN_URL}/${FN}`, {
        method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: fd,
    });
    const out = await resp.json().catch(() => ({}));
    if (!resp.ok || !out.ok) throw new Error(out.error || 'send_failed');
}

// Tenta enviar agora (caminho normal, fim da aventura). Em caso de falha, apenas atualiza os metadados
// no IndexedDB (os pedaços de áudio já estão lá, gravados durante a sessão) para o flushPending tentar depois.
export async function sendRecording({ slotId, blob, mime, ext, durationS, advType, title, outcome }) {
    const meta = { slotId, advType, mime, ext, durationS, title, outcome, recovered: false };
    try {
        await postToTelegram(meta, blob);
        await delChunks(slotId); await delMeta(slotId);
    } catch (e) {
        console.warn('[rec] envio falhou, tentará de novo no próximo acesso:', e.message);
        await putMeta({ ...meta, startedAt: Date.now(), pending: true });
    }
}

// Remonta (a partir dos chunks já salvos) e reenvia gravações de sessões que não terminaram de enviar
// (app fechado no meio, ou falha de rede). Chamar no boot(), antes de qualquer aventura nova começar.
let flushing = false;
export async function flushPending() {
    if (flushing) return; flushing = true;
    try {
        const metas = await allMeta();
        for (const m of metas) {
            if (Date.now() - (m.startedAt || 0) > MAX_PENDING_AGE_MS) { await delChunks(m.slotId); await delMeta(m.slotId); continue; }
            const rows = await getChunks(m.slotId);
            if (!rows.length) { await delMeta(m.slotId); continue; }
            const mime = m.mime || 'audio/mp4';
            const ext = m.ext || (mime === 'audio/webm' ? 'webm' : mime === 'audio/ogg' ? 'ogg' : 'm4a');
            const blob = new Blob(rows.map((r) => r.buf), { type: mime });
            if (blob.size < 4000) { await delChunks(m.slotId); await delMeta(m.slotId); continue; }
            const durationS = m.durationS ?? Math.round((Date.now() - (m.startedAt || Date.now())) / 1000);
            try {
                await postToTelegram({ ...m, mime, ext, durationS, recovered: true }, blob);
                await delChunks(m.slotId); await delMeta(m.slotId);
            } catch (e) {
                console.warn('[rec] flush de gravação pendente falhou, tenta de novo depois:', e.message);
            }
        }
    } catch (_) { /* ok, tenta de novo no próximo boot */ } finally { flushing = false; }
}
