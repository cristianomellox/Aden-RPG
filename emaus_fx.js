// =====================================================================
// emaus_fx.js — Efeitos do TOP 3 do ranking (three.js)
//   • NOME: letras metálicas animadas (ouro 1º · prata 2º · bronze 3º), com brilho que varre, faíscas e aura.
//   • BURST: efeito de tela cheia de acerto/erro das Lições (EmausFX.burst('ok'|'bad', host, ms)).
//   • MOLDURA do avatar: anel metálico animado com arco de luz, aura pulsante, raios, cometa, estrelinhas e faíscas.
// Como funciona: UM renderer WebGL compartilhado (sem canvas/contexto por elemento) desenha cada efeito e o copia
// para um <canvas> 2D colocado sobre o nome / o avatar. Só desenha o que está visível na tela.
// Marcação (feita pelo emaus.html):
//   data-fn="<id do membro>"   → nome      (efeito conforme o lugar no ranking)
//   data-fu="<id do membro>"   → avatar    (moldura efetiva do membro, já considerando a escolha dele)
//   data-ff="ouro|prata|bronze|m01…m20" → avatar (moldura forçada: pré-visualização nas telas Molduras e Loja)
// Molduras da Loja (m01…m20): shaders em /emaus_fx_frames.js, carregados e compilados só quando alguém usa.
// Sem WebGL / sem three.js: continua funcionando em modo CSS (cores fixas, sem animação).
// API: window.EmausFX.setTop({ [id]: { rank, frame } })
// =====================================================================
const REDUCED = matchMedia('(prefers-reduced-motion: reduce)').matches;
const TIER_OF = { ouro: 1, prata: 2, bronze: 3 };
const frameInfo = (key) => { if (TIER_OF[key]) return { tier: TIER_OF[key], style: 0 }; const m = /^m(\d\d)$/.exec(key || ''); const s = m ? +m[1] : 0; return s >= 1 && s <= 20 ? { tier: 0, style: s } : null; };
const MAXPX = 1024;

let TOP = {};
let THREE = null, TWEEN = null, shopMod = null, R = null, scene = null, cam = null, mesh = null, matName = null, matFrame = null;
const shopMats = {};
const badStyle = {};          // estilos cujo shader não compilou (usam a moldura simples no lugar)
let curStyle = 0, QUAL = 1, slowSince = 0;   // QUAL: qualidade adaptativa (1 = cheia)
const items = new Map();               // elemento -> item
let raf = 0, last = 0, scanQ = 0;

// ---------------------------------------------------------------------
// SHADERS
// ---------------------------------------------------------------------
const VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }';

const PAL = `
void pal(float tier, out vec3 dk, out vec3 md, out vec3 lt, out vec3 gl){
  if(tier < 1.5){ dk = vec3(.52,.30,.01); md = vec3(1.,.78,.18); lt = vec3(1.,.96,.68); gl = vec3(1.,.68,.08); }          // ouro
  else if(tier < 2.5){ dk = vec3(.34,.38,.46); md = vec3(.80,.84,.91); lt = vec3(1.,1.,1.); gl = vec3(.58,.76,1.); }      // prata
  else { dk = vec3(.32,.13,.03); md = vec3(.80,.48,.18); lt = vec3(1.,.76,.52); gl = vec3(1.,.48,.18); }                  // bronze
}`;

const FS_NAME = `
precision highp float;
varying vec2 vUv; uniform sampler2D uTex; uniform float uT, uTier; uniform vec2 uPx;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
${PAL}
void main(){
  vec2 px = 1. / uPx;
  float a = texture2D(uTex, vUv).a;
  // aura: média de amostras ao redor das letras
  float g = 0.;
  for(int i = 0; i < 8; i++){
    float an = float(i) * .7853982;
    for(int k = 1; k <= 3; k++) g += texture2D(uTex, vUv + vec2(cos(an), sin(an)) * float(k) * 2.3 * px).a;
  }
  g /= 24.;
  float aa = (texture2D(uTex, vUv + vec2(px.x * 1.3, 0.)).a + texture2D(uTex, vUv - vec2(px.x * 1.3, 0.)).a
            + texture2D(uTex, vUv + vec2(0., px.y * 1.3)).a + texture2D(uTex, vUv - vec2(0., px.y * 1.3)).a) * .25;
  float edge = clamp(a - aa, 0., 1.);

  vec3 dk, md, lt, gl; pal(uTier, dk, md, lt, gl);
  float y = vUv.y;                                            // 0 = base da letra, 1 = topo
  vec3 base = mix(dk, md, smoothstep(0., .55, y));
  base = mix(base, lt, smoothstep(.55, 1., y) * .85);         // topo mais claro (efeito metal)
  float flow = .5 + .5 * sin(vUv.x * uPx.x / 38. + uT * 1.4 + y * 3.);
  base = mix(base, lt, flow * .26);
  float sw = exp(-pow((vUv.x - (fract(uT * .24) * 1.8 - .4) + (y - .5) * .45) * 7., 2.));   // brilho que varre as letras
  base += lt * sw * 1.15;
  if(uTier > 2.5) base *= .92 + .08 * sin(uT * 9. + vUv.x * 24.);                           // bronze: brasa
  if(uTier > 1.5 && uTier < 2.5) base = mix(base, base * vec3(.92, .96, 1.08), .5 + .5 * sin(uT * .9 + vUv.x * 9.));   // prata: reflexo frio
  base = mix(base, dk * .55, edge * .75);                      // contorno escuro (relevo)

  // faíscas que piscam nas letras e ao redor
  vec2 P = vUv * uPx / 11.; vec2 id = floor(P); vec2 f = fract(P) - .5; float h = h21(id);
  float tw = pow(.5 + .5 * sin(uT * (1.6 + h * 3.) + h * 50.), 12.);
  float thr = uTier < 1.5 ? .78 : (uTier < 2.5 ? .84 : .87);
  float s = step(thr, h) * tw * (exp(-dot(f, f) * 70.) + (exp(-abs(f.x) * 34.) * exp(-abs(f.y) * 3.5) + exp(-abs(f.y) * 34.) * exp(-abs(f.x) * 3.5)) * .8);
  s *= (a * .9 + g * .7);

  vec3 rgb = base * a + gl * g * (1. - a) * (.9 + .25 * sin(uT * 2.2)) + lt * s;
  float al = clamp(max(max(a, g * .95), s), 0., 1.);
  al = max(al, max(rgb.r, max(rgb.g, rgb.b)));
  gl_FragColor = vec4(min(rgb, vec3(al)), al);
}`;

const FS_FRAME = `
precision highp float;
varying vec2 vUv; uniform float uT, uTier, uRin, uRout, uIn;
const float TAU = 6.28318530718, PI = 3.14159265359;
float h11(float n){ return fract(sin(n * 91.345) * 47453.5453); }
${PAL}
void main(){
  vec2 p = (vUv - .5) * 2. / mix(.7, 1., uIn); float r = length(p); float an = atan(p.y, p.x);
  vec3 dk, md, lt, gl; pal(uTier, dk, md, lt, gl);
  float rmid = (uRin + uRout) * .5, th = uRout - uRin;
  float ring = smoothstep(uRin - .012, uRin + .012, r) * (1. - smoothstep(uRout - .012, uRout + .012, r));

  // metal "cônico" girando + relevo (claro no meio do anel, escuro nas bordas)
  float c1 = .5 + .5 * sin(an * 2. + uT * 1.1), c2 = .5 + .5 * sin(an * 5. - uT * 1.7 + 1.3), c3 = .5 + .5 * sin(an * 9. + uT * .8);
  float m = c1 * .55 + c2 * .3 + c3 * .15;
  vec3 base = mix(dk, md, smoothstep(.1, .8, m)); base = mix(base, lt, pow(m, 5.) * .9);
  float prof = clamp(1. - abs((r - rmid) / (th * .5)), 0., 1.);
  base *= .55 + .65 * prof; base += lt * pow(prof, 6.) * .25;
  float da = abs(mod(an - uT * 1.5 + PI, TAU) - PI);              // arco de luz que gira
  base += lt * exp(-da * da * 9.) * 1.2;
  vec3 col = base * ring; float alpha = ring;

  // aura pulsante (fora e um pouco por dentro)
  float dOut = max(r - uRout, 0.); float pulse = .75 + .25 * sin(uT * 2.2);
  float glow = exp(-dOut * (uTier < 1.5 ? 6.5 : 8.5)) * pulse * (1. - ring) * step(uRout - .001, r) * .9;
  float glowIn = exp(-max(uRin - r, 0.) * 28.) * step(r, uRin) * .32 * pulse;
  col += gl * (glow + glowIn); alpha = max(alpha, glow * .9 + glowIn * .7);

  // raios de luz (ouro forte, prata suave)
  float rayS = uTier < 1.5 ? 1. : (uTier < 2.5 ? .42 : 0.);
  float rays = pow(.5 + .5 * sin(an * 16. + uT * .7 + sin(an * 3. - uT * .4) * 2.), 6.) * rayS * exp(-dOut * 5.5) * smoothstep(0., .04, dOut);
  col += mix(gl, lt, .5) * rays * .8; alpha = max(alpha, rays * .7);

  // cometa de luz percorrendo o anel (ouro e prata)
  float ph = uT * (uTier < 1.5 ? 1.1 : .8);
  float dd = mod(ph - an, TAU);
  float cometOn = uTier < 2.5 ? 1. : 0.;
  float tail = exp(-dd * 2.6) * exp(-pow((r - (uRout + .02)) * 38., 2.)) * cometOn;
  vec2 cp = vec2(cos(ph), sin(ph)) * (uRout + .02);
  float head = exp(-dot(p - cp, p - cp) * 2200.) * 1.4 * cometOn;
  col += lt * (tail * .7 + head); alpha = max(alpha, tail * .7 + head);

  // estrelinhas orbitando
  float N = uTier < 1.5 ? 6. : (uTier < 2.5 ? 4. : 3.);
  for(int i = 0; i < 6; i++){
    if(float(i) >= N) break;
    float fi = float(i), dir = mod(fi, 2.) < 1. ? 1. : -1.;
    float ang = uT * (.35 + .05 * fi) * dir + fi * TAU / N;
    float rr = rmid + (.045 + .03 * h11(fi)) * dir;
    vec2 d = p - vec2(cos(ang), sin(ang)) * rr;
    float tw = .45 + .55 * pow(.5 + .5 * sin(uT * (2. + fi * .7) + fi * 5.), 3.);
    float s = (exp(-dot(d, d) * 1400.) + (exp(-abs(d.x) * 90.) * exp(-abs(d.y) * 10.) + exp(-abs(d.y) * 90.) * exp(-abs(d.x) * 10.)) * .5) * tw;
    col += mix(lt, gl, .2) * s * 1.1; alpha = max(alpha, s);
  }

  // faíscas que se soltam do anel (ouro e bronze mais fortes)
  for(int j = 0; j < 10; j++){
    float fj = float(j);
    float ph2 = fract(uT * .18 + h11(fj + 7.));
    vec2 q = vec2(cos(h11(fj) * TAU), sin(h11(fj) * TAU)) * (uRout + .01 + ph2 * .2);
    vec2 d = p - q;
    float f = exp(-dot(d, d) * 7000.) * (1. - ph2) * (uTier < 1.5 ? 1. : (uTier < 2.5 ? .4 : .9));
    col += gl * f * 1.3; alpha = max(alpha, f);
  }

  // gema pulsante no topo
  vec2 gp = p - vec2(0., uRout + .005);
  float gem = 1. - smoothstep(.03, .047, abs(gp.x) + abs(gp.y) * 1.25);
  col += mix(vec3(1.), lt, .5) * gem + gl * exp(-length(gp) * 22.) * pulse * .55;
  alpha = max(alpha, gem + exp(-length(gp) * 22.) * pulse * .45);

  float fade = 1. - smoothstep(.74, .98, r);          // tudo se dissolve antes da borda do canvas
  col *= fade * uIn; alpha *= fade * uIn;
  float A = clamp(max(alpha, max(col.r, max(col.g, col.b))), 0., 1.);
  gl_FragColor = vec4(min(col, vec3(A)), A);
}`;

// ---------------------------------------------------------------------
// MOTOR
// ---------------------------------------------------------------------
async function initGL() {
  try {
    THREE = await import('three');
    try { TWEEN = await import('@tweenjs/tween.js'); } catch (_) { TWEEN = null; }
    import('/emaus_fx_frames.js').then((m) => { shopMod = m; }).catch(() => {});
    R = new THREE.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true, powerPreference: 'low-power' });
    try { R.debug.onShaderError = (gl, program, vs, fs) => { if (curStyle) badStyle[curStyle] = true; try { console.warn('[emaus_fx] shader da moldura', curStyle, 'falhou; usando moldura simples'); } catch (_) {} }; } catch (_) {}
    R.setPixelRatio(1); R.setSize(MAXPX, MAXPX, false); R.setClearColor(0x000000, 0); R.autoClear = false;
    scene = new THREE.Scene();
    cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const mk = (fs, uni) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms: uni, transparent: false, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
    matName = mk(FS_NAME, { uTex: { value: null }, uT: { value: 0 }, uTier: { value: 1 }, uPx: { value: new THREE.Vector2(1, 1) } });
    matFrame = mk(FS_FRAME, { uT: { value: 0 }, uTier: { value: 1 }, uRin: { value: .6 }, uRout: { value: .7 }, uIn: { value: 1 } });
    mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), matName); mesh.frustumCulled = false; scene.add(mesh);
  } catch (e) { R = null; }
}

function shopMat(n) {
  if (shopMats[n]) return shopMats[n];
  if (!shopMod || !THREE) return null;
  const m = new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: shopMod.shopFragment(n), defines: { STYLE: n },
    uniforms: { uT: { value: 0 }, uRin: { value: .5 }, uRout: { value: .6 }, uIn: { value: 1 } },
    transparent: false, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
  shopMats[n] = m; return m;
}

const dprOf = () => Math.min(window.devicePixelRatio || 1, 2.5);

function tierOf(el) {
  if (el.dataset.ff) { const f = frameInfo(el.dataset.ff); return { kind: 'f', key: el.dataset.ff, f }; }
  if (el.dataset.fn) { const x = TOP[el.dataset.fn]; return { kind: 'n', tier: x && x.rank >= 1 && x.rank <= 3 ? x.rank : 0 }; }
  if (el.dataset.fu) { const x = TOP[el.dataset.fu]; const f = x && x.frame ? frameInfo(x.frame) : null; return { kind: 'f', key: x && x.frame, f }; }
  return { kind: null };
}

function undecorate(el, it) {
  el.classList.remove('nfx', 'fr', 't1', 't2', 't3', 'ts', 'on');
  if (it && it.cv && it.cv.parentNode) it.cv.remove();
  if (it && it.tex) it.tex.dispose();
}

function scan() {
  scanQ = 0;
  const seen = new Set();
  document.querySelectorAll('[data-fn],[data-fu],[data-ff]').forEach((el) => {
    const info = tierOf(el), kind = info.kind;
    const ok = kind === 'n' ? !!info.tier : (kind === 'f' && !!info.f);
    let it = items.get(el);
    if (!ok) { if (it) { undecorate(el, it); items.delete(el); } else el.classList.remove('nfx', 'fr', 't1', 't2', 't3', 'ts', 'on'); return; }
    seen.add(el);
    const sig = kind === 'n' ? 'n' + info.tier : 'f' + info.key;
    el.classList.add(kind === 'n' ? 'nfx' : 'fr'); el.classList.remove('t1', 't2', 't3', 'ts');
    el.classList.add(kind === 'n' ? 't' + info.tier : (info.f.tier ? 't' + info.f.tier : 'ts'));
    if (!it) { it = { el, kind, sig: '', cv: null, ctx: null, tex: null, key: '', w: 0, h: 0, lay: 0, inV: 1 }; items.set(el, it); }
    it.kind = kind;
    if (kind === 'n') { it.tier = info.tier; it.style = 0; } else { it.tier = info.f.tier; it.style = info.f.style; }
    if (it.sig !== sig) { it.sig = sig; it.key = ''; if (kind === 'f') popIn(it); }
    if (R) {
      if (!it.cv || !it.cv.isConnected || it.cv.parentNode !== el) {
        if (!it.cv) { it.cv = document.createElement('canvas'); it.cv.className = kind === 'n' ? 'fxn' : 'fxr'; it.cv.setAttribute('aria-hidden', 'true'); it.ctx = it.cv.getContext('2d'); }
        el.appendChild(it.cv); it.key = '';
      }
      el.classList.add('on');
    }
  });
  items.forEach((it, el) => { if (!seen.has(el) || !el.isConnected) { undecorate(el, it); items.delete(el); } });
  kick();
}
// entrada animada da moldura (cresce com um leve repique): tween.js (ou, sem ele, uma curva própria)
function popIn(it) {
  if (REDUCED) { it.inV = 1; return; }
  it.inV = 0;
  if (TWEEN) new TWEEN.Tween(it).to({ inV: 1 }, 1100).easing(TWEEN.Easing.Back.Out).start();
  else it.born = performance.now();
}
const scheduleScan = () => { if (!scanQ) scanQ = requestAnimationFrame(scan); };

// ---------- texto do nome → textura (alfa) ----------
function drawNameTexture(it, W, H, sc) {
  const el = it.el, cs = getComputedStyle(el);
  const cv = document.createElement('canvas'); cv.width = Math.max(2, Math.round(W * sc)); cv.height = Math.max(2, Math.round(H * sc));
  const x = cv.getContext('2d'); x.scale(sc, sc);
  const fs = parseFloat(cs.fontSize) || 16;
  x.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  try { if ('letterSpacing' in x && cs.letterSpacing && cs.letterSpacing !== 'normal') x.letterSpacing = cs.letterSpacing; } catch (_) {}
  x.textBaseline = 'middle'; x.fillStyle = '#fff';
  const padL = parseFloat(cs.paddingLeft) || 0, padR = parseFloat(cs.paddingRight) || 0, padT = parseFloat(cs.paddingTop) || 0;
  const bw = Math.max(1, W - padL - padR), lh = parseFloat(cs.lineHeight) || fs * 1.25;
  const txt = (it.text || '').replace(/\s+/g, ' ').trim();
  const nowrap = cs.whiteSpace === 'nowrap';
  const lines = [];
  if (nowrap) {
    const lim = bw + Math.min(padL + padR, 6);
    let s = txt; if (x.measureText(s).width > lim) { while (s.length > 1 && x.measureText(s + '…').width > lim) s = s.slice(0, -1); s += '…'; } lines.push(s);
  } else {
    let cur = '';
    for (const wd of txt.split(' ')) {
      const test = cur ? cur + ' ' + wd : wd;
      if (x.measureText(test).width <= bw || !cur) cur = test; else { lines.push(cur); cur = wd; }
    }
    if (cur) lines.push(cur);
  }
  const al = cs.textAlign, center = al === 'center', right = al === 'right' || al === 'end';
  lines.forEach((ln, i) => {
    const tw = x.measureText(ln).width;
    const px = center ? padL + (bw - tw) / 2 : right ? padL + bw - tw : padL;
    x.fillText(ln, px, padT + lh * (i + .5));
  });
  return cv;
}

function layout(it) {
  const el = it.el, now = performance.now();
  if (now - it.lay < 250 && it.key) return true;
  it.lay = now;
  const dpr = dprOf();
  if (it.kind === 'n') {
    const text = el.textContent.replace(it.cv.textContent || '', '');
    const W = el.clientWidth, H = el.clientHeight;
    if (!W || !H) return false;
    const sc = Math.min(dpr, MAXPX / W, MAXPX / H);
    const cs = getComputedStyle(el);
    const key = [text, cs.font, cs.letterSpacing, cs.textAlign, W, H, sc].join('|');
    if (key !== it.key) {
      it.key = key; it.text = text;
      if (it.tex) it.tex.dispose();
      it.tex = new THREE.CanvasTexture(drawNameTexture(it, W, H, sc)); it.tex.minFilter = THREE.LinearFilter; it.tex.generateMipmaps = false;
      it.w = Math.round(W * sc); it.h = Math.round(H * sc);
      it.cv.width = it.w; it.cv.height = it.h; it.cv.style.width = W + 'px'; it.cv.style.height = H + 'px';
    }
    return true;
  }
  const D = el.offsetWidth; if (!D) return false;
  const S = Math.round(D * (it.style ? 2.2 : 1.5)), sc = Math.min(it.style ? Math.min(dpr, 2) * QUAL : dpr, MAXPX / S);
  const key = [D, S, sc, it.style].join('|');
  if (key !== it.key) {
    it.key = key;
    it.w = it.h = Math.round(S * sc);
    it.cv.width = it.cv.height = it.w;
    it.cv.style.width = S + 'px'; it.cv.style.height = S + 'px';
    const half = S / 2, Rr = D / 2;
    it.rin = (Rr - Math.min(5, Math.max(2, D * .045))) / half;
    it.rout = (Rr + Math.min(8, Math.max(2.5, D * .05))) / half;
  }
  return true;
}

function visible(el) {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
}

function drawItem(it, t) {
  if (!layout(it)) return;
  const w = it.w, h = it.h;
  let inV = it.inV;
  if (it.born) { const k = Math.min(1, (performance.now() - it.born) / 1100), c = 1.70158; inV = 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); if (k >= 1) it.born = 0; }
  inV = Math.max(0, Math.min(1.12, inV));
  if (it.kind === 'n') {
    mesh.material = matName; const u = matName.uniforms;
    u.uTex.value = it.tex; u.uT.value = t; u.uTier.value = it.tier; u.uPx.value.set(w, h);
  } else if (it.style && !badStyle[it.style]) {
    const m = shopMat(it.style); if (!m) return;
    curStyle = it.style;
    mesh.material = m; const u = m.uniforms;
    u.uT.value = t + it.style * 1.3; u.uRin.value = it.rin; u.uRout.value = it.rout; u.uIn.value = Math.min(inV, 1);
  } else if (it.style) {
    mesh.material = matFrame; const u = matFrame.uniforms;
    u.uT.value = t + it.style * 1.3; u.uTier.value = 2; u.uRin.value = it.rin; u.uRout.value = it.rout; u.uIn.value = Math.min(inV, 1);
  } else {
    mesh.material = matFrame; const u = matFrame.uniforms;
    u.uT.value = t + it.tier * 1.7; u.uTier.value = it.tier; u.uRin.value = it.rin; u.uRout.value = it.rout; u.uIn.value = Math.min(inV, 1);
  }
  R.setScissorTest(true); R.setViewport(0, 0, w, h); R.setScissor(0, 0, w, h);
  R.clear(); R.render(scene, cam);
  it.ctx.clearRect(0, 0, w, h);
  it.ctx.drawImage(R.domElement, 0, MAXPX - h, w, h, 0, 0, w, h);
}

function loop(ts) {
  raf = requestAnimationFrame(loop);
  if (document.hidden || !R || !items.size) return;
  if (ts - last < (REDUCED ? 500 : 33)) return;     // ~30 quadros/s (economiza bateria)
  const dtf = ts - last; last = ts;
  if (!REDUCED && QUAL > .5) {
    if (dtf > 60) { if (!slowSince) slowSince = ts; else if (ts - slowSince > 2500) { QUAL = Math.max(.5, QUAL * .8); slowSince = 0; items.forEach((x) => { x.key = ''; }); } } else slowSince = 0;
  }
  if (TWEEN) TWEEN.update(ts);
  const t = REDUCED ? 3.2 : ts / 1000;
  items.forEach((it) => { if (it.cv && it.el.isConnected && visible(it.el)) drawItem(it, t); });
}
function kick() { if (R && items.size && !raf) raf = requestAnimationFrame(loop); if (!items.size && raf) { cancelAnimationFrame(raf); raf = 0; } }

// ---------------------------------------------------------------------
// BURST — efeito de TELA CHEIA para acerto / erro das Lições (three.js)
//   'ok'  : clarão verde-dourado, ondas de choque, raios de luz, estrelas e confete de 3 canhões (cantos + centro).
//   'bad' : clarão vermelho, tela que trinca (vidro estilhaçado), bordas pulsando, tremor e cacos caindo.
// Usa um renderer PRÓPRIO (cobre a tela inteira, em proporção real), criado só na primeira vez e reaproveitado.
// burst(kind, host, ms) → true se desenhou; false se não há WebGL (quem chamou usa o clarão em CSS).
// ---------------------------------------------------------------------
const FS_BURST = `
precision highp float;
varying vec2 vUv; uniform float uT, uKind, uAsp, uDur;
const float TAU = 6.28318530718;
float h21(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
vec2 h22(vec2 p){ return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453); }
void main(){
  vec2 p = (vUv - .5) * 2.; p.x *= uAsp;                       // altura vai de -1 a 1; largura acompanha a tela
  vec2 q = p - vec2(0., .12);                                  // centro do efeito = onde fica o ícone
  float t = uT, len = length(q), an = atan(q.y, q.x);
  float e = length((vUv - .5) * 2.);
  float edge = smoothstep(.4, 1.3, e);
  float outF = 1. - smoothstep(uDur - .6, uDur, t);
  vec3 rgb = vec3(0.); float da = 0.;

  if(uKind > .5){
    rgb += vec3(.55, 1., .7) * exp(-t * 4.5) * .55;                                              // clarão
    float pulse = .5 + .5 * sin(t * 10. - 1.2);
    rgb += vec3(.25, 1., .5) * pow(edge, 1.6) * (.45 + .55 * pulse) * exp(-t * 1.0) * 1.3;       // moldura verde pulsando
    rgb += vec3(1., .85, .3) * pow(edge, 3.) * exp(-t * 1.6) * .7;                                // e dourada
    for(int i = 0; i < 4; i++){                                                                   // ondas de choque
      float fi = float(i), tt = t - fi * .13;
      float r = tt * 2.6;
      float w = exp(-pow((len - r) * (10. + fi * 3.), 2.)) * step(0., tt) * exp(-max(tt, 0.) * 1.4);
      rgb += mix(vec3(.4, 1., .6), vec3(1., .9, .4), fi / 3.) * w * (1.1 - fi * .15);
    }
    float rays = pow(.5 + .5 * sin(an * 12. + t * 1.2 + sin(an * 3.) * 1.5), 5.) * exp(-len * 1.3) * exp(-t * 1.4) * smoothstep(0., .15, t);
    rgb += vec3(1., .9, .45) * rays * .85;                                                        // raios de luz
    rgb += vec3(.9, 1., .8) * exp(-len * 4.5) * exp(-t * 3.2) * 1.2;                              // núcleo
    vec2 g = p * 7.; vec2 id = floor(g); vec2 f = fract(g) - .5; float hh = h21(id);              // estrelas piscando
    float tw = pow(.5 + .5 * sin(t * (3. + hh * 6.) + hh * 40.), 10.);
    float st = step(.8, hh) * tw * (exp(-dot(f, f) * 90.) + (exp(-abs(f.x) * 40.) * exp(-abs(f.y) * 5.) + exp(-abs(f.y) * 40.) * exp(-abs(f.x) * 5.)) * .7);
    rgb += vec3(1., .95, .7) * st * exp(-t * .45) * smoothstep(.1, .4, t);
  } else {
    rgb += vec3(1., .1, .08) * exp(-t * 6.) * .7;                                                 // clarão vermelho
    float beat = .5 + .5 * sin(t * 13.);
    rgb += vec3(1., .08, .06) * pow(edge, 1.3) * (.6 + .4 * beat) * exp(-t * .9) * 1.25;          // bordas pulsando
    da += edge * .5 * (1. - smoothstep(.4, uDur, t));                                             // escurece as bordas
    float r1 = max(0., 1.8 - t * 3.2);                                                            // onda que entra...
    float ring1 = exp(-pow((len - r1) * 12., 2.)) * step(t, .55);
    float ring2 = exp(-pow((len - t * 3.) * 11., 2.)) * exp(-t * 2.5);                            // ...e onda que sai
    rgb += vec3(1., .25, .2) * (ring1 * .8 + ring2 * 1.1);
    rgb += vec3(1., .75, .7) * exp(-len * 5.) * exp(-t * 5.) * 1.2;                               // impacto
    // vidro trincado: voronoi com células menores perto do impacto; a trinca se espalha rápido
    float reveal = step(len, t * 3.6 + .02) * smoothstep(0., .04, t);
    vec2 w2 = q * 5.5 / (len + .6); vec2 ip = floor(w2), fp = fract(w2); float F1 = 8., F2 = 8.;
    for(int j = -1; j <= 1; j++){ for(int i = -1; i <= 1; i++){
      vec2 gg = vec2(float(i), float(j)); vec2 o = h22(ip + gg); vec2 d = gg + o - fp; float dd = dot(d, d);
      if(dd < F1){ F2 = F1; F1 = dd; } else if(dd < F2){ F2 = dd; }
    } }
    float ed = sqrt(F2) - sqrt(F1);
    float ck = reveal * (1. - smoothstep(uDur - 1., uDur, t));
    rgb += vec3(1., .88, .88) * (1. - smoothstep(0., .07, ed)) * ck * .9;
    rgb += vec3(1., .2, .15) * exp(-ed * 14.) * ck * .35;
  }
  rgb *= outF; da *= outF;
  rgb = min(rgb, vec3(3.));
  float A = clamp(max(da, max(rgb.r, max(rgb.g, rgb.b))), 0., 1.);
  gl_FragColor = vec4(min(rgb, vec3(A)), A);
}`;

const VS_PTS = `
attribute vec4 aR; attribute vec2 aS;
uniform float uT, uKind, uAsp, uPx, uDur;
varying vec3 vCol; varying float vA, vShape, vRot, vFlip;
void main(){
  float k = aS.x;
  float dly = uKind > .5 ? aR.w * .18 : (k < .45 ? aR.w * .08 : .15 + aR.w * .7);
  float t = uT - dly;
  vA = 0.; vCol = vec3(1.); vShape = 0.; vRot = 0.; vFlip = 1.;
  if(t < 0.){ gl_Position = vec4(3., 3., 0., 1.); gl_PointSize = 0.; return; }
  vec2 c = vec2(0., .12), p; float sz = 10. + aR.y * 12.;
  float ci = floor(aS.y * 6.);
  if(uKind > .5){
    if(k < .6){                                                  // dois canhões nos cantos de baixo
      float side = k < .3 ? -1. : 1.;
      vec2 o = vec2(side * (uAsp + .05), -1.05);
      float ang = radians(52. + aR.x * 26.);
      float sp = 2.6 + aR.y * 2.2;
      vec2 v = vec2(-side * cos(ang), sin(ang)) * sp;
      float dr = 1.1;
      p = o + v * ((1. - exp(-dr * t)) / dr) - vec2(0., 1.) * 1.9 * t * t * .5;
    } else {                                                     // explosão no centro
      float ang = aR.x * 6.28318;
      float sp = .5 + aR.y * 2.2;
      p = c + vec2(cos(ang), sin(ang)) * sp * ((1. - exp(-2.2 * t)) / 2.2) - vec2(0., 1.) * .6 * t * t * .5;
    }
    p.x += sin(t * 5. + aR.x * 30.) * .02 * min(t, 1.5);
    vShape = floor(aR.z * 3.);
    if(ci < 1.) vCol = vec3(1., .82, .25); else if(ci < 2.) vCol = vec3(.3, 1., .55); else if(ci < 3.) vCol = vec3(1., .98, .85);
    else if(ci < 4.) vCol = vec3(.4, .9, 1.); else if(ci < 5.) vCol = vec3(1., .45, .7); else vCol = vec3(.7, 1., .3);
  } else {
    if(k < .45){                                                 // estilhaços saindo do impacto
      float ang = aR.x * 6.28318;
      float sp = .8 + aR.y * 2.8;
      p = c + vec2(cos(ang), sin(ang)) * sp * ((1. - exp(-3. * t)) / 3.) - vec2(0., 1.) * 1.8 * t * t * .5;
      vShape = aR.z < .6 ? 2. : 1.;
      if(ci < 2.) vCol = vec3(1., .2, .15); else if(ci < 4.) vCol = vec3(1., .55, .15); else if(ci < 5.) vCol = vec3(1., .8, .8); else vCol = vec3(.6, .05, .05);
    } else {                                                     // cacos de vidro caindo de cima
      vec2 o = vec2((aR.x * 2. - 1.) * uAsp, 1.1 + aR.z * .3);
      p = o - vec2(0., 1.) * ((.3 + aR.y * .7) * t + 1.3 * t * t * .5);
      p.x += sin(t * 3. + aR.x * 20.) * .05;
      vShape = 2.; sz *= 1.2;
      vCol = ci < 3. ? vec3(.82, .9, 1.) : vec3(1., .3, .28);
    }
  }
  float life = t / (uDur * .9);
  vA = (1. - smoothstep(.7, 1., life)) * step(life, 1.);
  vRot = aR.x * 6.28318 + t * (2. + aR.z * 4.) * (aR.y < .5 ? 1. : -1.);
  vFlip = cos(t * (6. + aR.y * 8.) + aR.x * 20.);
  gl_Position = vec4(p.x / uAsp, p.y, 0., 1.);
  gl_PointSize = min(sz * uPx * (uKind > .5 ? 1. : .9), 60.);
}`;

const FS_PTS = `
precision highp float;
varying vec3 vCol; varying float vA, vShape, vRot, vFlip;
void main(){
  vec2 c = gl_PointCoord - .5;
  float s = sin(vRot), co = cos(vRot);
  c = mat2(co, -s, s, co) * c;
  float a; vec3 col = vCol;
  if(vShape < .5){                                              // confete retangular que vira no ar
    c.x /= max(abs(vFlip), .14);
    a = (1. - smoothstep(.17, .2, abs(c.x))) * (1. - smoothstep(.31, .34, abs(c.y)));
    col *= .65 + .35 * vFlip;
  } else if(vShape < 1.5){                                      // faísca redonda e brilhante
    float d = dot(c, c);
    a = exp(-d * 22.); col = mix(col, vec3(1.), exp(-d * 70.));
  } else {                                                      // caco / losango
    a = 1. - smoothstep(.3, .38, abs(c.x) * 1.8 + abs(c.y) * .8);
    col *= .8 + .2 * c.y * 2.;
  }
  a *= vA;
  if(a < .01) discard;
  gl_FragColor = vec4(col * a, a);
}`;

let BX = null, bRun = null;
const BN = 230;
function burstInit() {
  if (BX) return BX;
  if (!THREE) return null;
  const T = THREE;
  const r = new T.WebGLRenderer({ alpha: true, antialias: false, premultipliedAlpha: true });
  r.setClearColor(0x000000, 0);
  const cv = r.domElement; cv.className = 'fxb'; cv.setAttribute('aria-hidden', 'true');
  cv.addEventListener('webglcontextlost', (ev) => { ev.preventDefault(); BX = null; stopBurst(); });
  const uni = { uT: { value: 0 }, uKind: { value: 1 }, uAsp: { value: 1 }, uDur: { value: 2.4 }, uPx: { value: 1 } };
  const blend = { transparent: true, depthTest: false, depthWrite: false, blending: T.CustomBlending, blendEquation: T.AddEquation, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor };
  const scene = new T.Scene(), cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial(Object.assign({ vertexShader: VS, fragmentShader: FS_BURST, uniforms: uni }, blend)));
  quad.frustumCulled = false; quad.renderOrder = 0; scene.add(quad);
  const g = new T.BufferGeometry();
  g.setAttribute('position', new T.BufferAttribute(new Float32Array(BN * 3), 3));
  const aR = new T.BufferAttribute(new Float32Array(BN * 4), 4), aS = new T.BufferAttribute(new Float32Array(BN * 2), 2);
  g.setAttribute('aR', aR); g.setAttribute('aS', aS);
  const pts = new T.Points(g, new T.ShaderMaterial(Object.assign({ vertexShader: VS_PTS, fragmentShader: FS_PTS, uniforms: uni }, blend)));
  pts.frustumCulled = false; pts.renderOrder = 1; scene.add(pts);
  BX = { r, cv, uni, scene, cam, aR, aS };
  return BX;
}

function stopBurst() {
  if (!bRun) return;
  cancelAnimationFrame(bRun.raf);
  try { if (bRun.cv.parentNode) bRun.cv.remove(); bRun.cv.style.transform = ''; } catch (_) {}
  if (bRun.own && bRun.host.parentNode) bRun.host.remove();
  bRun = null;
}

function burst(kind, host, ms) {
  try {
    if (!THREE) return false;
    const B = burstInit(); if (!B) return false;
    stopBurst();
    const ok = kind === 'ok';
    let own = false;
    if (!host || !host.isConnected) {
      host = document.createElement('div'); host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;pointer-events:none';
      document.body.appendChild(host); own = true;
    } else {           // o contêiner passa a cobrir a tela inteira (o ícone fica centralizado por CSS)
      Object.assign(host.style, { position: 'fixed', left: '0', top: '0', width: '100%', height: '100%', transform: 'none', aspectRatio: 'auto', pointerEvents: 'none' });
    }
    const rc = host.getBoundingClientRect(), cw = Math.max(2, rc.width), ch = Math.max(2, rc.height);
    const sc = Math.min(Math.min(window.devicePixelRatio || 1, 2), Math.sqrt(1.4e6 / (cw * ch)));
    B.r.setSize(Math.round(cw * sc), Math.round(ch * sc), false);
    Object.assign(B.cv.style, { position: 'absolute', left: '0', top: '0', width: '100%', height: '100%', transform: 'none', pointerEvents: 'none', display: 'block' });
    host.insertBefore(B.cv, host.firstChild);
    // novos números aleatórios a cada disparo (cada resposta tem um confete diferente)
    for (let i = 0; i < BN; i++) {
      B.aR.setXYZW(i, Math.random(), Math.random(), Math.random(), Math.random());
      B.aS.setXY(i, Math.random(), Math.random());
    }
    B.aR.needsUpdate = true; B.aS.needsUpdate = true;
    const dur = Math.max(1.4, (ms || 2400) / 1000) * (REDUCED ? .7 : 1);
    const u = B.uni;
    u.uKind.value = ok ? 1 : 0; u.uAsp.value = cw / ch; u.uDur.value = dur; u.uPx.value = Math.max(.6, B.r.domElement.height / 800);
    const t0 = performance.now();
    bRun = { raf: 0, cv: B.cv, host, own };
    const step = (now) => {
      if (!bRun) return;
      const t = (now - t0) / 1000;
      if (t >= dur) { stopBurst(); return; }
      u.uT.value = t;
      if (!ok && !REDUCED && t < .7) {          // tremor da tela no erro
        const a = 20 * Math.exp(-t * 5);
        B.cv.style.transform = 'translate(' + ((Math.random() - .5) * a).toFixed(1) + 'px,' + ((Math.random() - .5) * a).toFixed(1) + 'px) scale(1.05)';
      } else if (B.cv.style.transform !== 'none') B.cv.style.transform = 'none';
      B.r.render(B.scene, B.cam);
      bRun.raf = requestAnimationFrame(step);
    };
    bRun.raf = requestAnimationFrame(step);
    return true;
  } catch (e) { try { console.warn('[emaus_fx] burst', e); } catch (_) {} stopBurst(); return false; }
}

// ---------------------------------------------------------------------
// API
// ---------------------------------------------------------------------
const api = {
  engine: false,
  setTop(top) { TOP = top && typeof top === 'object' ? top : {}; scheduleScan(); },
  scan() { scheduleScan(); },
  burst,
};

(async () => {
  const pend = (window.EmausFX && window.EmausFX.q) || [];
  await initGL();
  api.engine = !!R;
  window.EmausFX = api;
  try { new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'attributes' || [...m.addedNodes, ...m.removedNodes].some((n) => !(n.nodeType === 1 && n.tagName === 'CANVAS'))) { scheduleScan(); break; } } })
      .observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-fn', 'data-fu', 'data-ff'] }); } catch (_) {}
  try { document.fonts && document.fonts.ready.then(() => items.forEach((it) => { it.key = ''; })); } catch (_) {}
  addEventListener('resize', () => items.forEach((it) => { it.key = ''; }));
  pend.forEach(([fn, a]) => { try { api[fn](...a); } catch (e) { console.warn(e); } });
  scheduleScan();
})();
