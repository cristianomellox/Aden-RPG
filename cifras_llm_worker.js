// =====================================================================
// cifras_llm_worker.js — Assistente (IA de texto) do Cifras, rodando 100% no aparelho.
// Transformers.js (ONNX Runtime Web) em um Web Worker: WebGPU quando existe, senão CPU (WebAssembly).
// Os arquivos do modelo ficam no Cache Storage com o nome 'cifras-llm-v1' (o sw.js NUNCA apaga caches 'cifras-*'),
// então depois do primeiro download tudo funciona offline.
// Protocolo (página -> worker): {t:'load',lib,id,pref,hint,offline} | {t:'gen',messages,opts} | {t:'stop'} | {t:'unload'}
// Protocolo (worker -> página): {t:'status',text} | {t:'prog',loaded,total} | {t:'ready',device,dtype,id}
//                               {t:'tok',text} | {t:'done',tokens,tps,cut} | {t:'err',msg,where}
// =====================================================================
let T = null, tok = null, model = null, stopper = null, info = null, busy = false;
const post = (m) => self.postMessage(m);
const CACHE_KEY = 'cifras-llm-v1';

async function lib(url) {
  if (T) return T;
  T = await import(url);
  const env = T.env;
  env.cacheKey = CACHE_KEY;          // modelos + wasm do onnxruntime ficam num cache protegido
  env.useBrowserCache = true;
  env.allowLocalModels = false;
  return T;
}

async function attemptsFor(pref, hint, offline) {
  const out = [];
  if (pref !== 'wasm' && self.navigator && navigator.gpu) {
    try {
      const a = await navigator.gpu.requestAdapter();
      if (a) {
        if (a.features && a.features.has('shader-f16')) out.push({ device: 'webgpu', dtype: 'q4f16' });
        out.push({ device: 'webgpu', dtype: 'q4' });
      }
    } catch (e) {}
  }
  out.push({ device: 'wasm', dtype: 'q4' });
  // sem internet: só vale a combinação que já foi baixada com sucesso neste aparelho
  if (offline && hint) return [hint];
  if (hint) { const i = out.findIndex((x) => x.device === hint.device && x.dtype === hint.dtype); if (i > 0) out.unshift(out.splice(i, 1)[0]); }
  return out;
}

async function unload() {
  try { if (model && model.dispose) await model.dispose(); } catch (e) {}
  model = null; tok = null; info = null;
}

async function load(m) {
  await unload();
  const { AutoTokenizer, AutoModelForCausalLM } = await lib(m.lib);
  const files = new Map();
  const cb = (p) => {
    if (!p || !p.file) return;
    if (p.status === 'initiate' || p.status === 'download' || p.status === 'progress' || p.status === 'done') {
      const f = files.get(p.file) || { l: 0, t: 0 };
      if (p.status === 'progress') { f.l = p.loaded || 0; f.t = p.total || f.t; }
      else if (p.status === 'done') f.l = f.t || f.l;
      files.set(p.file, f);
      let l = 0, t = 0; files.forEach((v) => { l += v.l; t += v.t; });
      post({ t: 'prog', loaded: l, total: t });
    }
  };
  const off = !!m.offline;
  post({ t: 'status', text: 'Carregando o tokenizador…' });
  tok = await AutoTokenizer.from_pretrained(m.id, { progress_callback: cb, local_files_only: off });
  const list = await attemptsFor(m.pref, m.hint, off);
  let last = null;
  for (const a of list) {
    try {
      post({ t: 'status', text: 'Carregando o modelo (' + (a.device === 'webgpu' ? 'GPU' : 'CPU') + ', ' + a.dtype + ')…' });
      // CPU: otimizações do grafo e arenas de memória duplicam os pesos e estouram a RAM de celulares; aqui o pico fica menor
      const so = a.device === 'wasm' ? { graphOptimizationLevel: 'basic', enableCpuMemArena: false, enableMemPattern: false } : undefined;
      model = await AutoModelForCausalLM.from_pretrained(m.id, { device: a.device, dtype: a.dtype, session_options: so, progress_callback: cb, local_files_only: off });
      info = { device: a.device, dtype: a.dtype, id: m.id };
      post({ t: 'ready', device: a.device, dtype: a.dtype, id: m.id });
      return;
    } catch (e) { last = e; model = null; }
  }
  throw last || new Error('modelo indisponível');
}

// corta o histórico (mais antigo primeiro) até caber no contexto
function fit(messages, budget, think) {
  const msgs = messages.slice();
  const len = (arr) => {
    const x = tok.apply_chat_template(arr, { add_generation_prompt: true, return_dict: true, enable_thinking: !!think });
    return x.input_ids.dims.at(-1);
  };
  let guard = 200;
  while (guard-- > 0) {
    const sysN = msgs[0] && msgs[0].role === 'system' ? 1 : 0;
    if (msgs.length - sysN <= 1 || len(msgs) <= budget) break;
    msgs.splice(sysN, 1);
    while (msgs.length - sysN > 1 && msgs[sysN].role !== 'user') msgs.splice(sysN, 1);
  }
  return msgs;
}

async function gen(m) {
  if (!model || !tok) throw new Error('O modelo não está carregado.');
  const { TextStreamer, InterruptableStoppingCriteria } = T;
  const o = m.opts || {};
  const msgs = fit(m.messages, Math.max(256, (o.ctx || 4096) - (o.max || 512)), o.think);
  const inputs = tok.apply_chat_template(msgs, { add_generation_prompt: true, return_dict: true, enable_thinking: !!o.think });
  stopper = new InterruptableStoppingCriteria();
  let n = 0, t0 = 0;
  const streamer = new TextStreamer(tok, {
    skip_prompt: true, skip_special_tokens: true,
    callback_function: (text) => post({ t: 'tok', text }),
    token_callback_function: () => { if (!t0) t0 = performance.now(); n++; },
  });
  const sample = (o.temp || 0) > 0;
  const args = { ...inputs, max_new_tokens: o.max || 512, streamer, stopping_criteria: stopper, do_sample: sample, repetition_penalty: 1.05 };
  if (sample) { args.temperature = o.temp; args.top_p = o.top_p || 0.9; args.top_k = 40; }
  await model.generate(args);
  const dt = t0 ? (performance.now() - t0) / 1000 : 0;
  post({ t: 'done', tokens: n, tps: dt > 0.2 ? n / dt : 0, cut: n >= (o.max || 512) });
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.t === 'stop') { if (stopper) stopper.interrupt(); return; }
  if (m.t === 'unload') { try { await unload(); } catch (x) {} return; }
  if (m.t !== 'load' && m.t !== 'gen') return;
  if (busy) { post({ t: 'err', msg: 'Aguarde a tarefa atual terminar.', where: m.t }); return; }
  busy = true;
  try {
    if (m.t === 'load') await load(m); else await gen(m);
  } catch (err) {
    post({ t: 'err', msg: String((err && err.message) || err), where: m.t });
  } finally { busy = false; }
};
