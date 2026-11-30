// ---------------------------------------------------------------------
// 20 MOLDURAS DA LOJA (m01…m20): um shader por estilo (#define STYLE n), compilado só quando alguém usa.
// ---------------------------------------------------------------------
export const SHOP_LIB = `
precision highp float;
varying vec2 vUv;
uniform float uT, uRin, uRout, uIn;
#define TAU 6.28318530718
#define PI 3.14159265359
float sat(float x){ return clamp(x, 0., 1.); }
float hash(float n){ return fract(sin(n * 91.345) * 47453.5453); }
float hash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vnoise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash2(i), hash2(i + vec2(1., 0.)), f.x), mix(hash2(i + vec2(0., 1.)), hash2(i + vec2(1., 1.)), f.x), f.y); }
float fbm(vec2 p){ float v = 0., a = .5; for(int i = 0; i < 4; i++){ v += a * vnoise(p); p = p * 2.03 + 11.7; a *= .5; } return v; }
vec3 hsv(float h, float s, float v){ vec3 c = clamp(abs(mod(h * 6. + vec3(0., 4., 2.), 6.) - 3.) - 1., 0., 1.); return v * mix(vec3(1.), c, s); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
float band(float r, float a, float b){ return smoothstep(a - .006, a + .006, r) * (1. - smoothstep(b - .006, b + .006, r)); }
float star4(vec2 d, float k){ return exp(-dot(d, d) * k) + (exp(-abs(d.x) * k * .064) * exp(-abs(d.y) * k * .007) + exp(-abs(d.y) * k * .064) * exp(-abs(d.x) * k * .007)) * .5; }
float angd(float a, float b){ return abs(mod(a - b + PI, TAU) - PI); }
float crossD(vec2 d, float s){ return min(max(abs(d.x) - s * .2, abs(d.y) - s), max(abs(d.x) - s * .6, abs(d.y) - s * .22)); }
float ell(vec2 d, vec2 rad){ return 1. - smoothstep(.82, 1., length(d / rad)); }

vec3 metal(float an, vec3 dk, vec3 md, vec3 lt, float t){
  float c1 = .5 + .5 * sin(an * 2. + t * 1.1), c2 = .5 + .5 * sin(an * 5. - t * 1.7 + 1.3), c3 = .5 + .5 * sin(an * 9. + t * .8);
  float m = c1 * .55 + c2 * .3 + c3 * .15;
  vec3 b = mix(dk, md, smoothstep(.1, .8, m));
  return mix(b, lt, pow(m, 5.) * .9);
}
// anel metálico padrão
void ring(inout vec3 col, inout float al, float r, float an, vec3 dk, vec3 md, vec3 lt, float rin, float rout, float t){
  float m = band(r, rin, rout);
  vec3 b = metal(an, dk, md, lt, t);
  float prof = sat(1. - abs((r - (rin + rout) * .5) / ((rout - rin) * .5)));
  b = b * (.55 + .65 * prof) + lt * pow(prof, 6.) * .25;
  float da = angd(an, mod(t * 1.5, TAU));
  b += lt * exp(-da * da * 9.) * 1.1;
  col += b * m; al = max(al, m);
}
void glow(inout vec3 col, inout float al, float r, float rout, vec3 c, float k, float s, float t){
  float d = max(r - rout, 0.);
  float g = exp(-d * k) * s * step(rout, r) * (.75 + .25 * sin(t * 2.2));
  col += c * g; al = max(al, g * .9);
}
void add(inout vec3 col, inout float al, vec3 c, float a){ col += c * a; al = max(al, a); }
`;

export const SHOP_MAIN_HEAD = `
void main(){
  vec2 p = (vUv - .5) * 2. / mix(.7, 1., uIn);
  float r = length(p), an = atan(p.y, p.x), t = uT;
  float rin = uRin, rout = uRout, rmid = (uRin + uRout) * .5, th = uRout - uRin;
  float pulse = .75 + .25 * sin(t * 2.2);
  vec3 col = vec3(0.); float al = 0.;
`;

export const SHOP_MAIN_TAIL = `
  float fade = 1. - smoothstep(.86, .99, r);
  col *= fade; al *= fade;
  float A = clamp(max(al, max(col.r, max(col.g, col.b))), 0., 1.) * uIn;
  col *= uIn;
  gl_FragColor = vec4(min(col, vec3(A)), A);
}`;

// cada estilo escreve em col/al
export const STYLES = {
1: `// ANEL DE LUZ
  ring(col, al, r, an, vec3(.5,.4,.18), vec3(.95,.85,.55), vec3(1.,.98,.88), rin, rout, t);
  glow(col, al, r, rout, vec3(1.,.88,.55), 9., .55, t);
  add(col, al, vec3(1.,.97,.85), star4(p - vec2(cos(t*.8), sin(t*.8)) * (rout + .02), 1800.));
  add(col, al, vec3(1.,.97,.85), star4(p + vec2(cos(t*.8), sin(t*.8)) * (rout + .02), 2600.) * .7);`,

2: `// PÉROLA DE GRANDE VALOR
  float N = 22., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  float pr = th * .62;
  float pearl = 1. - smoothstep(pr - .005, pr + .002, length(q));
  vec2 hl = q - vec2(-pr * .3, pr * .3);
  vec3 pc = mix(vec3(.74,.72,.78), vec3(1.), smoothstep(pr, 0., length(q)));
  pc += vec3(1.) * exp(-dot(hl, hl) / (pr * pr * .08)) * .8;
  float irid = .5 + .5 * sin(an * 6. + t * 1.5);
  pc *= mix(vec3(1.,.95,.98), vec3(.93,.98,1.), irid);
  pc += vec3(1.) * pow(.5 + .5 * sin(t * 2. + idx * 2.7), 10.) * .3;
  float wire = band(r, rmid - th * .07, rmid + th * .07);
  col += vec3(.9,.72,.3) * wire * (1. - pearl); al = max(al, wire);
  col += pc * pearl; al = max(al, pearl);
  glow(col, al, r, rout, vec3(1.,.95,.9), 10., .4, t);`,

3: `// RAMO DE OLIVEIRA
  float stem = band(r + sin(an * 7. + t * .6) * .006, rmid - th * .12, rmid + th * .12);
  float gap = smoothstep(.22, .45, angd(an, PI * .5));
  col += vec3(.35,.26,.12) * stem * gap; al = max(al, stem * gap);
  float N = 16., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  float side = mod(idx, 2.) < 1. ? 1. : -1.;
  vec2 ql = rot(side * .8 + sin(t * 1.3 + idx) * .12) * q; ql.x -= .045;
  float leaf = (1. - smoothstep(.8, 1., length(ql / vec2(.068, .026)))) * gap;
  vec3 lc = mix(vec3(.16,.5,.12), vec3(.7,.95,.35), sat(.5 + ql.x * 7.)) * (1. - .3 * exp(-abs(ql.y) * 200.));
  col += lc * leaf; al = max(al, leaf);
  float ber = (1. - smoothstep(.009, .013, length(q - vec2(side * th * .55, 0.)))) * step(.7, hash(idx)) * gap;
  col += vec3(.25,.1,.3) * ber; al = max(al, ber);
  glow(col, al, r, rout, vec3(.5,.9,.4), 11., .25, t);`,

4: `// ESTRELA DE BELÉM
  ring(col, al, r, an, vec3(.34,.38,.5), vec3(.8,.85,.95), vec3(1.), rin, rout, t);
  glow(col, al, r, rout, vec3(.6,.75,1.), 8., .45, t);
  vec2 sp = p - vec2(0., rout + .12 + sin(t * 1.5) * .008);
  float tw = .75 + .25 * sin(t * 3.);
  add(col, al, vec3(1.,.95,.75), (star4(sp, 1000.) + star4(rot(.785) * sp, 2600.) * .6) * tw);
  float beam = exp(-abs(p.x) * 55.) * step(rout - .01, p.y) * step(p.y, rout + .12) * .4;
  add(col, al, vec3(1.,.9,.6), beam);
  for(int i = 0; i < 8; i++){
    float fi = float(i);
    vec2 pos = vec2((hash(fi) - .5) * .28, rout + .12 - fract(t * .22 + hash(fi + 3.)) * .3);
    add(col, al, vec3(1.,.95,.8), exp(-dot(p - pos, p - pos) * 9000.) * .8);
  }`,

5: `// ÁGUAS VIVAS
  float rw = r + sin(an * 9. + t * 2.2) * .007 + sin(an * 5. - t * 1.6) * .005;
  float m = band(rw, rin, rout);
  vec3 wc = mix(vec3(.05,.35,.75), vec3(.6,.95,1.), .5 + .5 * sin(an * 3. - t * 1.4));
  wc += vec3(1.) * pow(.5 + .5 * sin(an * 12. + t * 3.), 10.) * .5;
  col += wc * m; al = max(al, m);
  float d = max(r - rout, 0.);
  float rip = pow(.5 + .5 * sin(d * 70. - t * 3.2), 5.) * exp(-d * 7.) * step(rout, r) * .55;
  add(col, al, vec3(.45,.85,1.), rip);
  glow(col, al, r, rout, vec3(.3,.7,1.), 8., .5, t);
  for(int i = 0; i < 8; i++){
    float fi = float(i), a = hash(fi) * TAU, ph = fract(t * .3 + hash(fi + 9.));
    vec2 q = vec2(cos(a), sin(a)) * (rout + .02 + ph * .16);
    add(col, al, vec3(.8,.97,1.), exp(-dot(p - q, p - q) * 9000.) * (1. - ph));
  }`,

6: `// ARCO-ÍRIS DA ALIANÇA
  float m = band(r, rin, rout);
  vec3 rc = hsv(fract(an / TAU + t * .12), .85, 1.);
  float prof = sat(1. - abs((r - rmid) / (th * .5)));
  rc = rc * (.6 + .5 * prof) + vec3(1.) * pow(prof, 6.) * .25;
  rc += vec3(1.) * exp(-pow(angd(an, mod(t * 1.2, TAU)), 2.) * 9.) * .8;
  col += rc * m; al = max(al, m);
  for(int k = 0; k < 3; k++){
    float fk = float(k), rb = rout + .02 + fk * .024;
    add(col, al, hsv(fract(an / TAU + t * .12 + fk * .1), .8, 1.), band(r, rb, rb + .016) * (.75 - fk * .2));
  }
  glow(col, al, r, rout, vec3(1.,.95,.9), 9., .3, t);
  for(int i = 0; i < 3; i++){
    float fi = float(i), a = t * .5 + fi * 2.0944;
    add(col, al, hsv(fract(fi * .3 + t * .1), .5, 1.), star4(p - vec2(cos(a), sin(a)) * (rout + .05), 2200.) * .8);
  }`,

7: `// VIDEIRA VERDADEIRA
  float w1 = band(r + sin(an * 6. + t * .4) * .012, rmid - th * .35, rmid + th * .05);
  float w2 = band(r + sin(an * 6. + PI + t * .4) * .012, rmid - th * .05, rmid + th * .35);
  float wm = max(w1, w2);
  col += vec3(.32,.2,.08) * wm; al = max(al, wm);
  float N = 10., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  float side = mod(idx, 2.) < 1. ? 1. : -1.;
  vec2 ql = rot(side * .9 + sin(t + idx) * .15) * q; ql.x -= .055;
  float leaf = 1. - smoothstep(.8, 1., length(ql / vec2(.07, .03)));
  vec3 lc = mix(vec3(.1,.35,.1), vec3(.5,.8,.25), sat(.5 + ql.x * 6.)) * (1. - .3 * exp(-abs(ql.y) * 120.));
  col += lc * leaf; al = max(al, leaf);
  for(int k = 0; k < 3; k++){
    float fk = float(k), ang = fk * 2.0944 + 1. + sin(t * .8 + fk) * .06;
    vec2 dirO = vec2(cos(ang), sin(ang));
    vec2 d = p - dirO * rmid;
    vec2 dl = vec2(dot(d, dirO), dot(d, vec2(-dirO.y, dirO.x)));
    for(int i = 0; i < 3; i++){
      float fi = float(i);
      for(int j = 0; j < 3; j++){
        float fj = float(j);
        if(fj < 3. - fi){
          vec2 gc = vec2(.03 + fi * .026, (fj - (2. - fi) * .5) * .027);
          float g = 1. - smoothstep(.012, .016, length(dl - gc));
          vec3 gcol = mix(vec3(.3,.08,.45), vec3(.6,.3,.8), sat(.5 + (dl.x - gc.x) * 30. - (dl.y - gc.y) * 20.));
          gcol += vec3(1.) * exp(-dot(dl - gc - vec2(-.004,.004), dl - gc - vec2(-.004,.004)) * 40000.) * .6;
          col += gcol * g; al = max(al, g);
        }
      }
    }
  }
  glow(col, al, r, rout, vec3(.55,.9,.4), 10., .22, t);`,

8: `// CRUZ RADIANTE
  ring(col, al, r, an, vec3(.55,.34,.02), vec3(1.,.78,.2), vec3(1.,.96,.7), rin, rout, t);
  for(int k = 0; k < 4; k++){
    float ang = float(k) * PI * .5 + PI * .25;
    vec2 d = rot(PI * .5 - ang) * (p - vec2(cos(ang), sin(ang)) * rmid);
    float c = 1. - smoothstep(0., .004, crossD(d, .045));
    col += vec3(1.,.97,.8) * c; al = max(al, c);
  }
  vec2 d = p - vec2(0., rout + .17);
  float big = 1. - smoothstep(0., .005, crossD(d, .12));
  col += vec3(1.,.95,.75) * big; al = max(al, big);
  float beams = (exp(-abs(d.x) * 70.) * exp(-abs(d.y) * 5.) + exp(-abs(d.y) * 70.) * exp(-abs(d.x) * 5.)) * .4 * pulse;
  add(col, al, vec3(1.,.9,.55), beams);
  glow(col, al, r, rout, vec3(1.,.72,.2), 7., .5, t);
  add(col, al, vec3(1.,.97,.85), star4(p - vec2(cos(t), sin(t)) * (rout + .02), 2200.) * .8);`,

9: `// AURÉOLA DE ANJO
  ring(col, al, r, an, vec3(.5,.55,.7), vec3(.85,.9,1.), vec3(1.), rin, rout, t);
  glow(col, al, r, rout, vec3(.75,.85,1.), 8., .5, t);
  vec2 hc = vec2(0., rout + .12 + sin(t * 1.4) * .012);
  float he = abs(length((p - hc) / vec2(.22, .06)) - 1.);
  add(col, al, vec3(1.,.88,.45), exp(-he * 20.) * (.85 + .15 * sin(t * 3.)));
  add(col, al, vec3(1.,.8,.35), exp(-he * 4.5) * .22);
  for(int i = 0; i < 10; i++){
    float fi = float(i);
    vec2 pos = vec2((hash(fi) - .5) * 1.0 + sin(t + fi) * .04, .78 - fract(t * .1 + hash(fi + 3.)) * 1.5);
    vec2 d = rot(sin(t * 1.3 + fi) * .9) * (p - pos);
    add(col, al, vec3(1.,1.,1.), ell(d, vec2(.024, .007)) * step(rout + .01, r) * .9);
  }`,

10: `// POMBA DO ESPÍRITO
  ring(col, al, r, an, vec3(.5,.52,.58), vec3(.9,.92,.96), vec3(1.), rin, rout, t);
  glow(col, al, r, rout, vec3(.9,.95,1.), 8.5, .5, t);
  float ph = t * .75;
  vec2 cp = vec2(cos(ph), sin(ph)) * (rout + .08);
  vec2 d = rot(-(ph + PI * .5)) * (p - cp);
  float fl = .35 + .65 * abs(sin(t * 9.));
  float body = ell(d - vec2(-.004, 0.), vec2(.04, .018));
  float head = ell(d - vec2(.04, .01), vec2(.016, .014));
  float tail = ell(d - vec2(-.05, 0.), vec2(.03, .008));
  float wing = max(ell(rot(.5) * (d - vec2(-.012, .014 + .03 * fl)), vec2(.036, .012 + .008 * fl)),
                   ell(rot(-.5) * (d - vec2(-.012, -.014 - .03 * fl)), vec2(.036, .012 + .008 * fl)));
  float dove = max(max(body, head), max(tail, wing));
  vec3 dc = mix(vec3(.82,.88,1.), vec3(1.), sat(.6 + d.y * 12.));
  col += dc * dove; al = max(al, dove);
  add(col, al, vec3(1.), exp(-dot(d - vec2(.052, .012), d - vec2(.052, .012)) * 60000.) * 0.);
  float dd = mod(ph - an, TAU);
  add(col, al, vec3(.95,.97,1.), exp(-dd * 4.5) * exp(-pow((r - (rout + .08)) * 40., 2.)) * .7);
  for(int i = 0; i < 8; i++){
    float fi = float(i);
    vec2 pos = vec2((hash(fi) - .5) * .5, .8 - fract(t * .15 + hash(fi + 5.)) * 1.2);
    add(col, al, vec3(1.,.97,.85), exp(-dot(p - pos, p - pos) * 9000.) * step(rout + .01, r) * .8);
  }`,

11: `// SETE CANDEEIROS
  ring(col, al, r, an, vec3(.5,.28,.02), vec3(.95,.68,.15), vec3(1.,.92,.6), rin, rout, t);
  for(int k = 0; k < 7; k++){
    float fk = float(k), ang = PI * .5 + (fk - 3.) * .34;
    vec2 dirO = vec2(cos(ang), sin(ang));
    vec2 d = p - dirO * rout;
    float u = dot(d, dirO), v = dot(d, vec2(-dirO.y, dirO.x));
    float stem = (1. - smoothstep(.004, .009, abs(v))) * step(0., u) * step(u, .035);
    col += vec3(.9,.65,.15) * stem; al = max(al, stem);
    float fu = u - .035, x = sat(fu / .07);
    float sway = (sin(t * 9. + fk * 2.1) * .004 + sin(t * 14. + fk) * .002) * x;
    float w = .016 * (1. - x * .85);
    float fm = step(0., fu) * step(fu, .07) * (1. - smoothstep(w - .004, w, abs(v + sway)));
    vec3 fc = mix(vec3(1.,.97,.75), vec3(1.,.45,.05), x);
    col += fc * fm; al = max(al, fm);
    vec2 dg = d - dirO * .07;
    add(col, al, vec3(1.,.7,.2), exp(-dot(dg, dg) * 450.) * .5);
  }
  glow(col, al, r, rout, vec3(1.,.7,.2), 9., .3, t);`,

12: `// COROA DE ESPINHOS
  float m1 = band(r + sin(an * 10. + t * .3) * .01, rmid - th * .45, rmid + th * .1);
  float m2 = band(r + sin(an * 10. + PI) * .01, rmid - th * .1, rmid + th * .45);
  float mm = max(m1, m2);
  col += mix(vec3(.18,.1,.05), vec3(.5,.3,.12), .5 + .5 * sin(an * 14.)) * mm; al = max(al, mm);
  float N = 18., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  float dirS = mod(idx, 2.) < 1. ? 1. : -1.;
  float L = .075, u = q.x * dirS;
  float w = .017 * (1. - u / L);
  float spike = step(0., u) * (1. - step(L, u)) * (1. - smoothstep(w - .004, w, abs(q.y)));
  col += mix(vec3(.25,.12,.05), vec3(.95,.62,.2), exp(-abs(q.y) * 70.) * .8) * spike; al = max(al, spike);
  float gin = exp(-max(rin - r, 0.) * 14.) * step(r, rin) * (.5 + .25 * sin(t * 2.));
  add(col, al, vec3(1.,.75,.25), gin);
  add(col, al, vec3(1.,.75,.3), pow(.5 + .5 * sin(an * 20. + t * .5), 12.) * exp(-max(r - rout, 0.) * 9.) * step(rout, r) * .5);
  glow(col, al, r, rout, vec3(.9,.4,.1), 9., .3, t);`,

13: `// SARÇA ARDENTE
  float bw = band(r + sin(an * 7. + t * .4) * .012, rmid - th * .4, rmid + th * .4);
  col += vec3(.24,.13,.05) * bw; al = max(al, bw);
  float d = r - rmid;
  float f = fbm(p * 6.5 - vec2(0., t * 2.2));
  float h = .06 + .26 * f * (.6 + .4 * sin(an * 3. + t * 1.7));
  float fm = pow(sat(1. - d / h), 1.2) * step(0., d);
  vec3 fc = mix(vec3(1.,.15,.0), vec3(1.,.65,.05), fm);
  fc = mix(fc, vec3(1.,.95,.7), pow(fm, 3.));
  col += fc * fm * 1.4; al = max(al, fm);
  for(int i = 0; i < 10; i++){
    float fi = float(i), a = hash(fi) * TAU, ph = fract(t * .3 + hash(fi + 2.));
    vec2 q = vec2(cos(a), sin(a)) * (rout + ph * .25) + vec2(sin(t * 3. + fi) * .01, ph * .1);
    add(col, al, vec3(1.,.6,.15), exp(-dot(p - q, p - q) * 8000.) * (1. - ph));
  }
  glow(col, al, r, rout, vec3(1.,.5,.1), 7., .4, t);`,

14: `// VITRAL DA CATEDRAL
  float rin2 = rmid - th * .95, rout2 = rmid + th * .95;
  float m = band(r, rin2, rout2);
  float N = 12., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  vec3 gc = hsv(fract(idx * .19 + .02), .8, .85);
  float dia = abs(q.x) / (th * .7) + abs(q.y) / (cell * rmid * .45);
  gc *= .72 + .4 * smoothstep(1., .3, dia);
  gc += vec3(1.,.95,.8) * exp(-pow(angd(an, mod(t * .8, TAU)) * 5., 2.)) * .6;
  float lead = smoothstep(cell * rmid * .5 - .007, cell * rmid * .5, abs(q.y)) + smoothstep(rout2 - .008, rout2, r) + smoothstep(rin2 + .008, rin2, r);
  gc = mix(gc, vec3(.05,.04,.06), sat(lead));
  col += gc * m; al = max(al, m);
  glow(col, al, r, rout2, hsv(fract(an / TAU + t * .1), .6, 1.), 9., .4, t);
  add(col, al, vec3(1.), star4(p - vec2(cos(t * .9), sin(t * .9)) * rout2, 2400.) * .8);`,

15: `// LÍNGUAS DE FOGO (PENTECOSTES)
  ring(col, al, r, an, vec3(.45,.1,.02), vec3(.95,.35,.08), vec3(1.,.8,.4), rin, rout, t);
  for(int k = 0; k < 7; k++){
    float fk = float(k), ang = PI * .5 + (fk - 3.) * .3;
    vec2 dirO = vec2(cos(ang), sin(ang));
    vec2 d = p - dirO * rout;
    float u = dot(d, dirO), v = dot(d, vec2(-dirO.y, dirO.x));
    float H = .15 + .05 * sin(fk * 2.3) + .03 * sin(t * 5. + fk * 3.);
    float x = sat(u / H);
    float w = .028 * sin(PI * pow(x, .7)) * (1. - .3 * x);
    float sway = sin(t * 4. + fk * 1.9) * .016 * x * x;
    float fm = step(0., u) * step(u, H) * (1. - smoothstep(w - .006, w, abs(v - sway)));
    vec3 fc = mix(vec3(1.,.95,.7), mix(vec3(1.,.55,.05), vec3(.9,.1,.02), x), sat(x * 1.4));
    col += fc * fm; al = max(al, fm);
  }
  add(col, al, vec3(1.,.5,.1), pow(.5 + .5 * sin(an * 3. - t * 3. + r * 40.), 6.) * exp(-max(r - rout, 0.) * 10.) * step(rout, r) * .5);
  glow(col, al, r, rout, vec3(1.,.45,.1), 8., .45, t);`,

16: `// MONTE SINAI
  float stn = fbm(vec2(an * 3., r * 30.));
  vec3 st = mix(vec3(.2,.17,.3), vec3(.62,.52,.82), stn);
  st += vec3(1.,.72,.2) * pow(.5 + .5 * sin(an * 11. + stn * 6.), 8.) * .5;
  float m = band(r, rin, rout);
  float edge = band(r, rout - .01, rout) + band(r, rin, rin + .01);
  col += (st + vec3(1.,.75,.25) * edge * 1.1) * m; al = max(al, m);
  float cl = fbm(p * 4. + vec2(t * .15, -t * .1));
  float cm = smoothstep(.45, .8, cl) * exp(-max(r - rout, 0.) * 8.) * step(rout, r);
  col += vec3(.32,.26,.58) * cm * 1.1; al = max(al, cm * .75);
  for(int k = 0; k < 5; k++){
    float fk = float(k);
    float tk = t * 2.6 + fk * .7, slot = floor(tk);
    float on = step(.4, hash(slot * 3.1 + fk));
    float fl = on * pow(sat(1. - fract(tk) * 3.2), 2.);
    float a0 = hash(slot + fk * 7.) * TAU;
    float ang = a0 + (vnoise(vec2(r * 28., slot + fk)) - .5) * .32 * (r - rout) * 6.;
    float bolt = exp(-pow(angd(an, ang) * r * 60., 2.)) * smoothstep(rout, rout + .015, r) * (1. - smoothstep(rout + .12, rout + .3, r));
    add(col, al, vec3(.9,.93,1.), bolt * fl * 1.7);
    add(col, al, vec3(.6,.5,1.), exp(-pow(angd(an, a0) * 2.2, 2.)) * fl * .45 * step(rout, r) * exp(-(r - rout) * 4.));
  }
  glow(col, al, r, rout, vec3(1.,.72,.25), 8., .55, t);`,

17: `// ASAS DE SERAFIM
  ring(col, al, r, an, vec3(.55,.34,.02), vec3(1.,.8,.25), vec3(1.,.97,.8), rin, rout, t);
  float phi = atan(p.y, abs(p.x));
  float flap = sin(t * 1.6) * .09;
  for(int k = 0; k < 3; k++){
    float fk = float(k);
    float phi0 = (k == 0 ? .62 : (k == 1 ? .08 : -.42)) + flap * (1. - fk * .3);
    float sc = k == 0 ? 1.12 : (k == 1 ? 1. : .8);
    float dphi = abs(phi - phi0);
    float L = rout + (.2 + .16 * cos(dphi * 2.6)) * sc * (1. + .03 * sin(t * 2. + fk));
    float fe = .5 + .5 * cos((phi - phi0) * (k == 1 ? 30. : 24.));
    float edgeL = L - .05 * pow(1. - fe, 1.5);
    float wm = step(rout - .012, r) * (1. - smoothstep(edgeL - .012, edgeL, r)) * (1. - smoothstep(.5, .62, dphi));
    vec3 wc = mix(k == 1 ? vec3(1.,.9,.6) : vec3(.95,.75,.38), vec3(1.), sat((r - rout) / .28));
    wc *= .5 + .5 * fe;
    wc += vec3(1.,.95,.8) * pow(fe, 10.) * .22;
    wc *= k == 1 ? 1. : .86;
    col = mix(col, wc, wm); al = max(al, wm);
  }
  glow(col, al, r, rout, vec3(1.,.85,.5), 7., .3, t);
  for(int i = 0; i < 6; i++){
    float fi = float(i);
    vec2 pos = vec2((hash(fi) - .5) * 1.2, .8 - fract(t * .1 + hash(fi + 5.)) * 1.5);
    add(col, al, vec3(1.), ell(rot(sin(t + fi)) * (p - pos), vec2(.022, .006)) * step(rout + .01, r) * .8);
  }`,

18: `// COROA DA VIDA
  ring(col, al, r, an, vec3(.5,.3,.02), vec3(1.,.78,.2), vec3(1.,.96,.7), rin, rout, t);
  float N = 12., cell = TAU / N;
  float idx = floor((an + PI) / cell);
  float a2 = mod(an + PI, cell) - cell * .5;
  vec2 q = vec2(r - rmid, a2 * rmid);
  float gm = 1. - smoothstep(th * .4, th * .5, length(q));
  float gk = mod(idx, 3.);
  vec3 gc = hsv(gk < .5 ? 0. : (gk < 1.5 ? .6 : .36), .9, .95);
  vec2 hq = q - vec2(-th * .15, th * .15);
  gc += vec3(1.) * exp(-dot(hq, hq) * 9000.) * .9;
  col += gc * gm; al = max(al, gm);
  float w = .068;
  vec2 cd = p - vec2(0., rout + .005);
  float xs = cd.x / w;
  float z = abs(fract(xs) - .5) * 2.;
  float hgt = .03 + .085 * (1. - z);
  float crown = step(abs(cd.x), .17) * step(0., cd.y) * step(cd.y, hgt);
  vec3 cc = mix(vec3(.7,.45,.05), vec3(1.,.9,.45), sat(cd.y * 9.));
  col += cc * crown; al = max(al, crown);
  for(int k = 0; k < 5; k++){
    float fk = float(k);
    vec2 gp = vec2((fk - 2.) * w * 1., .12);
    float g = 1. - smoothstep(.011, .015, length(cd - gp));
    col += hsv(fk * .2, .8, 1.) * g; al = max(al, g);
    add(col, al, vec3(1.), star4(cd - gp, 3000.) * (.5 + .5 * sin(t * 3. + fk)) * .6);
  }
  glow(col, al, r, rout, vec3(1.,.75,.25), 8., .45, t);`,

19: `// RESSURREIÇÃO
  ring(col, al, r, an, vec3(.6,.45,.2), vec3(1.,.9,.6), vec3(1.), rin, rout, t);
  float rs = pow(.5 + .5 * sin(an * 9. + t * .35), 5.) * .8 + pow(.5 + .5 * sin(an * 23. - t * .5), 9.) * .5;
  float rl = rs * exp(-max(r - rout, 0.) * 3.2) * step(rout, r);
  add(col, al, mix(vec3(1.,.95,.8), vec3(1.,.6,.45), sat((r - rout) * 3.)), rl * .8);
  float wv = fract(t * .4), wr = rout + wv * .4;
  add(col, al, vec3(1.,.9,.7), band(r, wr - .006, wr + .006) * (1. - wv) * .9);
  add(col, al, vec3(1.,.8,.4), exp(-max(r - rout, 0.) * 7.) * step(rout, r) * (.3 + .3 * sin(t * 1.5)) * sat(.6 - p.y * 1.2));
  for(int i = 0; i < 12; i++){
    float fi = float(i);
    vec2 pos = vec2((hash(fi) - .5) * 1.1, -.3 + fract(t * .22 + hash(fi + 4.)) * 1.1);
    add(col, al, vec3(1.,.95,.8), exp(-dot(p - pos, p - pos) * 7000.) * step(rout, r) * .85);
  }
  glow(col, al, r, rout, vec3(1.,.85,.5), 6., .55, t);`,

20: `// TRONO DA GLÓRIA
  ring(col, al, r, an, vec3(.55,.34,.02), vec3(1.,.78,.2), vec3(1.,.97,.8), rin, rout, t);
  float m2 = band(r, rout + .02, rout + .034);
  col += mix(vec3(.7,.75,.85), vec3(1.), .5 + .5 * sin(an * 40. + t * 2.)) * m2; al = max(al, m2);
  float rb = rout + .055;
  add(col, al, mix(hsv(fract(an / TAU + t * .1), .8, 1.), vec3(.2,1.,.6), .4), band(r, rb, rb + .03) * .9);
  float rs = pow(.5 + .5 * sin(an * 14. + t * .7), 6.) * exp(-max(r - rout, 0.) * 4.) * step(rout + .09, r);
  add(col, al, vec3(1.,.85,.45), rs * .6);
  for(int k = 0; k < 4; k++){
    float fk = float(k), ang = fk * PI * .5 + t * .3;
    vec2 pos = vec2(cos(ang), sin(ang)) * (rout + .17);
    add(col, al, vec3(1.,.9,.5), star4(rot(t) * (p - pos), 1500.) * .9);
  }
  for(int k = 0; k < 12; k++){
    float fk = float(k), ang = -t * .4 + fk * TAU / 12.;
    vec2 pos = vec2(cos(ang), sin(ang)) * (rout + .1);
    add(col, al, vec3(1.), exp(-dot(p - pos, p - pos) * 6000.) * (.5 + .5 * sin(t * 3. + fk * 1.7)));
  }
  for(int k = 0; k < 2; k++){
    float fk = float(k);
    float tk = t * 1.8 + fk * .9, slot = floor(tk);
    float fl = step(.6, hash(slot * 2.3 + fk)) * pow(sat(1. - fract(tk) * 3.), 2.);
    float a0 = hash(slot + fk * 5.) * TAU;
    float ang = a0 + (vnoise(vec2(r * 28., slot + fk)) - .5) * .3 * (r - rout) * 6.;
    add(col, al, vec3(.85,.9,1.), exp(-pow(angd(an, ang) * r * 60., 2.)) * smoothstep(rout + .1, rout + .12, r) * (1. - smoothstep(rout + .2, rout + .32, r)) * fl * 1.2);
  }
  glow(col, al, r, rout, vec3(1.,.8,.4), 6., .6, t);`,
};

export function shopFragment(n) {
  return SHOP_LIB + SHOP_MAIN_HEAD + '#if STYLE == ' + n + '\n' + (STYLES[n] || '') + '\n#endif\n' + SHOP_MAIN_TAIL;
}
