// ---------------------------------------------------------------------
// 20 MOLDURAS DA LOJA (m01…m20) v2: um shader por estilo (#define STYLE n), compilado só quando alguém usa.
// Cada moldura tem seu próprio motivo e movimento (asas que batem, chamas, pombas, água, relâmpagos, gemas...).
// Coordenadas: q = p / rout (o anel fica em R≈1 e o desenho se estende até R≈1.9, fora do avatar).
// ---------------------------------------------------------------------
export const SHOP_LIB = `
precision highp float;
varying vec2 vUv;
uniform float uT, uRin, uRout, uIn;
#define TAU 6.28318530718
#define PI 3.14159265359
#define AA .009
#define GOLD vec3(.2,.1,.02),vec3(.76,.48,.1),vec3(1.,.9,.5)
#define SILV vec3(.16,.18,.24),vec3(.62,.68,.78),vec3(1.,1.,1.)
#define BRON vec3(.14,.07,.03),vec3(.58,.34,.14),vec3(.98,.7,.4)
float sat(float x){ return clamp(x,0.,1.); }
float hash(float n){ return fract(sin(n*91.345)*47453.5453); }
float hash2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
vec2 hash22(vec2 p){ return fract(sin(vec2(dot(p,vec2(127.1,311.7)),dot(p,vec2(269.5,183.3))))*43758.5453); }
float vnoise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f);
  return mix(mix(hash2(i),hash2(i+vec2(1.,0.)),f.x),mix(hash2(i+vec2(0.,1.)),hash2(i+vec2(1.,1.)),f.x),f.y); }
float fbm(vec2 p){ float v=0.,a=.5; for(int i=0;i<4;i++){ v+=a*vnoise(p); p=p*2.03+11.7; a*=.5; } return v; }
float fbm3(vec2 p){ float v=0.,a=.5; for(int i=0;i<3;i++){ v+=a*vnoise(p); p=p*2.03+11.7; a*=.5; } return v; }
vec3 hsv(float h,float s,float v){ vec3 c=clamp(abs(mod(h*6.+vec3(0.,4.,2.),6.)-3.)-1.,0.,1.); return v*mix(vec3(1.),c,s); }
mat2 rot(float a){ float c=cos(a),s=sin(a); return mat2(c,s,-s,c); }
float cov(float d){ return 1.-smoothstep(-AA,AA,d); }
float sdSeg(vec2 p,vec2 a,vec2 b){ vec2 pa=p-a,ba=b-a; float h=clamp(dot(pa,ba)/dot(ba,ba),0.,1.); return length(pa-ba*h); }
float sdEll(vec2 p,vec2 r){ float k0=length(p/r); float k1=length(p/(r*r)); return k0*(k0-1.)/max(k1,.0001); }
float sdBox(vec2 p,vec2 b){ vec2 d=abs(p)-b; return length(max(d,0.))+min(max(d.x,d.y),0.); }
float sdTri(vec2 p,float h,float w){ float hw=w*(1.-clamp(p.y/h,0.,1.)); return max(abs(p.x)-hw,max(-p.y,p.y-h)*.7); }
float sdStar(vec2 p,float r,float n,float m){
  float an=PI/n; float en=PI/m; vec2 acs=vec2(cos(an),sin(an)); vec2 ecs=vec2(cos(en),sin(en));
  float bn=mod(atan(p.x,p.y),2.*an)-an; p=length(p)*vec2(cos(bn),abs(sin(bn)));
  p-=r*acs; p+=ecs*clamp(-dot(p,ecs),0.,r*acs.y/ecs.y); return length(p)*sign(p.x); }
void over(inout vec3 col,inout float al,vec3 c,float a){ a=sat(a); col=col*(1.-a)+c*a; al=al*(1.-a)+a; }
void ovpm(inout vec3 col,inout float al,vec4 s){ col=col*(1.-s.a)+s.rgb; al=al*(1.-s.a)+s.a; }
void addl(inout vec3 col,inout float al,vec3 c,float k){ k=max(k,0.); col+=c*k; al=max(al,sat(k*max(c.r,max(c.g,c.b))*.9)); }
float spark(vec2 d,float k){ float s=sqrt(k); return exp(-dot(d,d)*k)+.35*(exp(-abs(d.x)*s*.55)*exp(-abs(d.y)*s*6.)+exp(-abs(d.y)*s*.55)*exp(-abs(d.x)*s*6.)); }
vec3 gold(float h){ h=sat(h);
  vec3 a=vec3(.20,.10,.02),b=vec3(.72,.46,.08),c=vec3(1.,.80,.32),d=vec3(1.,.96,.78);
  return mix(mix(a,b,smoothstep(0.,.35,h)),mix(c,d,smoothstep(.72,1.,h)),smoothstep(.35,.72,h)); }
vec3 ramp3(float h,vec3 dk,vec3 md,vec3 lt){ h=sat(h); return mix(mix(dk,md,smoothstep(0.,.45,h)),lt,smoothstep(.45,1.,h)); }
// anel metálico em relevo (luz fixa vinda do alto à esquerda)
void metalBand(inout vec3 col,inout float al,float R,float A,float r0,float r1,vec3 dk,vec3 md,vec3 lt){
  float m=cov(max(r0-R,R-r1)); if(m<.003) return;
  float x=clamp((R-.5*(r0+r1))/(.5*(r1-r0)),-1.,1.);
  vec3 n=normalize(vec3(vec2(cos(A),sin(A))*x*.95,sqrt(max(1.-x*x,.03))));
  vec3 L=normalize(vec3(-.45,.7,.55));
  float dif=sat(dot(n,L)),spec=pow(sat(reflect(-L,n).z),26.),env=.5+.5*n.y;
  vec3 c=ramp3(.14+.52*dif+.24*env,dk,md,lt)+vec3(1.,.95,.85)*spec*.7;
  over(col,al,c,m); }
// esfera sombreada
vec4 orb(vec2 d,float rad,vec3 c,float sp){
  float L=length(d); float a=cov(L-rad); if(a<.003) return vec4(0.);
  vec2 nn=d/rad; float z=sqrt(max(1.-dot(nn,nn),0.)); vec3 n=vec3(nn,z); vec3 Ld=normalize(vec3(-.4,.55,.7));
  float dif=sat(dot(n,Ld)); float s=pow(sat(reflect(-Ld,n).z),30.);
  vec3 cc=c*(.25+.9*dif)+vec3(1.)*s*sp+c*pow(1.-z,3.)*.3; return vec4(cc,a); }
vec4 pearl(vec2 d,float rad,float seed,float t){
  float L=length(d); float a=cov(L-rad); if(a<.003) return vec4(0.);
  vec2 nn=d/rad; float z=sqrt(max(1.-dot(nn,nn),0.)); vec3 n=vec3(nn,z); vec3 Ld=normalize(vec3(-.4,.55,.7));
  float dif=sat(dot(n,Ld)); float spec=pow(sat(reflect(-Ld,n).z),40.); float fres=pow(1.-z,2.5);
  vec3 base=mix(vec3(.78,.76,.82),vec3(1.,.99,.98),dif);
  vec3 irid=hsv(fract(.55+nn.x*.25+nn.y*.2+.1*sin(t*.8+seed)),.35,1.)*fres*.9;
  return vec4(base*(.55+.5*dif)+irid+vec3(spec),a); }
vec4 gem(vec2 d,float rad,vec3 c,float seed){
  float L=length(d); float a=cov(L-rad); if(a<.003) return vec4(0.);
  float f=floor(atan(d.y,d.x)/(TAU/10.)); float fb=.55+.5*hash(f+seed);
  float tbl=1.-smoothstep(rad*.48,rad*.56,L);
  vec3 g=c*(fb*(.6+.5*(1.-L/rad)))+c*.35*tbl+vec3(1.)*pow(sat(1.-length(d-vec2(-.3,.3)*rad)/(rad*.5)),3.)*.9;
  return vec4(g,a); }
// folha / pena (origem na raiz, aponta para +x)
vec4 leafShade(vec2 p,float L,float W,float e,vec3 c0,vec3 c1,float vn){
  float x=p.x/L; if(x<-.03||x>1.03) return vec4(0.);
  float prof=W*pow(sat(sin(PI*clamp(x,0.,1.))),e);
  float d=max(abs(p.y)-prof,max(-p.x,p.x-L)*.6);
  float a=cov(d); if(a<.003) return vec4(0.);
  float side=p.y/max(prof,.001);
  vec3 c=mix(c0,c1,pow(sat(x),.9));
  c*=.72+.28*(1.-abs(side)*.8);
  float vein=.5+.5*sin((x-abs(side)*.35)*vn);
  c*=.86+.14*vein;
  c+=(1.-smoothstep(0.,.12,abs(side)))*.13;
  c*=.82+.18*smoothstep(1.,.65,abs(side));
  return vec4(c,a); }
vec4 thornShade(vec2 p,float L,float W,vec3 c0,vec3 c1){
  float x=p.x/L; if(x<-.02||x>1.02) return vec4(0.);
  float prof=W*(1.-sat(x)); float d=max(abs(p.y)-prof,max(-p.x,p.x-L)*.6);
  float a=cov(d); if(a<.003) return vec4(0.);
  float sd=p.y/max(prof,.001);
  vec3 c=mix(c0,c1,pow(sat(x),1.4)); c*=.7+.3*(1.-abs(sd));
  c+=vec3(1.,.9,.7)*.25*(1.-smoothstep(0.,.5,abs(sd+.45))); return vec4(c,a); }
vec4 flameShade(vec2 p,float h,float w,float t,float seed){
  float y=p.y/h; if(y<-.03||y>1.03) return vec4(0.);
  float sway=(vnoise(vec2(y*2.5+seed,t*2.7+seed*3.))-.5)*.9*w*y+sin(t*5.+seed*7.+y*4.)*.12*w*y;
  float prof=w*pow(sat(1.-y),.75)*sat(y*7.+.25)*(1.+.18*sin(y*9.-t*9.+seed));
  float dx=abs(p.x-sway); float a=cov(dx-prof); if(a<.003) return vec4(0.);
  float core=sat(1.-dx/max(prof,.001));
  vec3 c=mix(vec3(1.,.28,.02),vec3(1.,.72,.12),sat(core*1.3+(1.-y)*.4));
  c=mix(c,vec3(1.,.97,.8),pow(core,3.)*(1.-y*.6));
  return vec4(c,a); }
float beat(float ph){ float a=-cos(PI*ph/.55); float b=cos(PI*(ph-.55)/.45); return ph<.55?a:b; }
// asa de penas: 3 camadas (primárias, secundárias, coberteiras); bate de cima para baixo (descida rápida, subida lenta)
vec4 wing(vec2 p,vec2 piv,float sc,float ro,float tt,float amp,vec3 c0,vec3 c1){
  vec2 d=p-piv; vec3 col=vec3(0.); float al=0.;
  if(length(d)>1.12*sc) return vec4(0.);
  for(int L=0;L<3;L++){
    float fl=float(L); float n=7.; float len=.98*sc; float wid=.105*sc; float a0=.95; float a1=-.7;
    if(L==1){ n=6.; len=.66*sc; wid=.095*sc; a0=.8; a1=-.55; }
    if(L==2){ n=6.; len=.36*sc; wid=.07*sc; a0=.75; a1=-.4; }
    for(int i=0;i<7;i++){
      float fi=float(i); if(fi>=n) break;
      float u=fi/(n-1.);
      float ph=fract((tt-fi*.028-fl*.03)*.62);
      float ang=ro+mix(a0,a1,u)+amp*beat(ph)*(.55+.45*(1.-u*.5));
      vec2 pp=rot(-ang)*d;
      vec4 f=leafShade(pp,len*(.9+.1*hash(fi+fl*7.)),wid,.6,mix(c0,c0*.55,fl*.3),c1*(.85+.075*fl),130.);
      over(col,al,f.rgb,f.a);
    }
  }
  return vec4(col,al); }
vec4 dove(vec2 p,float tt,float seed){
  vec3 col=vec3(0.); float al=0.;
  vec3 W0=vec3(.6,.68,.86); vec3 W1=vec3(1.);
  ovpm(col,al,wing(p,vec2(0.,.045),.3,0.,tt+seed,.55,W0*.8,W1*.92));
  float b=cov(sdEll(rot(-.12)*(p-vec2(-.01,0.)),vec2(.17,.07)));
  over(col,al,mix(vec3(.75,.8,.92),vec3(1.),sat(.5+p.y*7.)),b);
  for(int i=0;i<3;i++){ float fi=float(i)-1.; vec2 pp=rot(-(PI+fi*.16))*(p-vec2(-.15,-.01));
    vec4 f=leafShade(pp,.17,.032,.7,vec3(.7,.76,.9),vec3(1.),90.); over(col,al,f.rgb,f.a); }
  over(col,al,vec3(.97,.98,1.),cov(length(p-vec2(.17,.055))-.045));
  over(col,al,vec3(1.,.62,.25),cov(sdSeg(p,vec2(.205,.052),vec2(.245,.044))-.009));
  over(col,al,vec3(.05),cov(length(p-vec2(.185,.065))-.007));
  ovpm(col,al,wing(p,vec2(.02,.05),.34,0.,tt+seed+.06,.6,W0,W1));
  return vec4(col,al); }
float motes(vec2 q,float t,float sd,vec2 dir,float k){
  float s=0.;
  for(int i=0;i<14;i++){
    float fi=float(i)+sd;
    float sp=.06+.1*hash(fi+4.); float ph=fract(t*sp+hash(fi));
    vec2 pos=vec2(hash(fi+1.)-.5,hash(fi+2.)-.5)*2.3+dir*(ph-.5)*2.6;
    pos+=vec2(sin(t*.9+fi*3.1),cos(t*.7+fi*2.3))*.05;
    float tw=.55+.45*sin(t*3.+fi*5.);
    s+=spark(q-pos,k*(.5+hash(fi+9.)))*tw*sin(ph*PI);
  }
  return s; }
float boltD(vec2 q,float x0,float sd,float k){ float bx=x0+(vnoise(vec2(q.y*7.,sd))-.5)*.5*k+(vnoise(vec2(q.y*17.,sd+3.))-.5)*.12; return abs(q.x-bx); }
vec4 braid(float R,float A,float k,float rm){
  float ph=k*2.0944; float c=rm+.055*sin(A*10.+ph); float a=cov(abs(R-c)-.05); if(a<.003) return vec4(0.);
  float x=(R-c)/.05; float grain=fbm(vec2(cos(A),sin(A))*9.+vec2(R*30.,k));
  vec3 cc=mix(vec3(.14,.07,.03),vec3(.45,.27,.11),grain); cc*=.45+.6*sqrt(max(1.-x*x,0.));
  cc+=vec3(.9,.55,.2)*.25*pow(sat(.5+.5*cos(A*10.+ph+x*1.2)),4.);
  return vec4(cc,a); }
vec4 vine(float R,float A,float ph,float rm){
  float c=rm+.07*sin(A*7.+ph); float x=(R-c)/.058; float a=cov(abs(R-c)-.058); if(a<.003) return vec4(0.);
  float bk=fbm(vec2(cos(A),sin(A))*6.+vec2(R*14.,0.)); vec3 cc=mix(vec3(.16,.09,.04),vec3(.52,.34,.17),bk);
  cc*=.55+.55*sqrt(max(1.-x*x,0.)); return vec4(cc,a); }
vec4 lily(vec2 p,float sc){
  vec3 col=vec3(0.); float al=0.; vec2 s=p/sc;
  over(col,al,vec3(.2,.5,.15),cov(sdSeg(s,vec2(0.),vec2(-.08,-.95))-.022));
  for(int k=0;k<5;k++){ float fk=float(k); float ang=(fk<2.?(fk-2.)*.55:(fk-2.)*.55); if(k==2) continue;
    vec2 pp=rot(-(PI*.5+ang*1.05))*s; vec4 f=leafShade(pp,.3,.075,.75,vec3(.92,.9,.72),vec3(1.),30.); over(col,al,f.rgb,f.a); }
  vec4 f2=leafShade(rot(-PI*.5)*s,.34,.08,.75,vec3(.95,.92,.7),vec3(1.),30.); over(col,al,f2.rgb,f2.a);
  over(col,al,vec3(1.,.82,.25),cov(length(s-vec2(0.,.04))-.04)*.85);
  for(int k=0;k<3;k++){ float ang=PI*.5+(float(k)-1.)*.22; vec2 tp=vec2(cos(ang),sin(ang))*.25;
    over(col,al,vec3(.95,.8,.3),cov(sdSeg(s,vec2(0.,.03),tp)-.006)); over(col,al,vec3(.9,.45,.1),cov(length(s-tp)-.016)); }
  return vec4(col,al); }
`;

export const SHOP_MAIN_HEAD = `
void main(){
  vec2 p=(vUv-.5)*2./mix(.7,1.,uIn);
  float r=length(p); float t=uT;
  vec2 q=p/uRout; float R=length(q); float A=atan(q.y,q.x);
  vec2 ad=vec2(cos(A),sin(A));
  float ri=uRin/uRout; float rm=.5*(1.+ri); float th=1.-ri;
  vec2 qm=vec2(abs(q.x),q.y);
  vec3 col=vec3(0.); float al=0.;
`;

export const SHOP_MAIN_TAIL = `
  float inner=smoothstep(ri-.03,ri-.005,R); col*=inner; al*=inner;
  float fade=1.-smoothstep(.93,.995,r); col*=fade; al*=fade;
  float Aa=clamp(max(al,max(col.r,max(col.g,col.b))),0.,1.)*uIn; col*=uIn;
  gl_FragColor=vec4(min(col,vec3(Aa)),Aa);
}
`;

// cada estilo escreve em col/al
export const STYLES = {
1: `// ANEL DE LUZ: halo gravado, ondas de luz que se expandem, colunas de luz e fagulhas que sobem
  float br=.5+.5*sin(t*1.4);
  addl(col,al,vec3(1.,.8,.4),exp(-max(R-1.,0.)*3.)*step(1.,R)*(.3+.12*br));
  for(int i=0;i<3;i++){ float fi=float(i); float ph=fract(t*.2+fi*.3333); float rr=1.05+ph*.85;
    addl(col,al,vec3(1.,.9,.6),exp(-pow((R-rr)*14.,2.))*(1.-ph)*(1.-ph)*.8); }
  float pil=pow(sat(fbm(ad*2.+vec2(t*.25,0.))*1.7-.4),2.)*exp(-max(R-1.,0.)*2.2)*step(1.,R);
  addl(col,al,vec3(1.,.82,.45),pil*.6);
  metalBand(col,al,R,A,ri,1.,GOLD);
  metalBand(col,al,R,A,1.03,1.07,GOLD);
  float cell=TAU/56.; float a2=mod(A+cell*.5,cell)-cell*.5;
  over(col,al,vec3(1.,.97,.82),cov(length(vec2(R-(ri+1.)*.5,a2*R))-.02)*step(ri,R)*step(R,1.));
  cell=TAU/28.; a2=mod(A+cell*.5,cell)-cell*.5;
  over(col,al,vec3(1.,.95,.75),cov(length(vec2(R-1.05,a2*R))-.017));
  addl(col,al,vec3(1.,.9,.6),motes(q,t,0.,vec2(0.,1.),5000.));`,
2: `// PÉROLA DE GRANDE VALOR: concha com a pérola, colar de pérolas iridescentes e bolhas
  addl(col,al,vec3(.6,.82,1.),exp(-max(R-1.,0.)*3.5)*step(1.,R)*.3);
  vec2 sp=q-vec2(0.,-1.28); float sr=length(sp); float sa=atan(sp.x,-sp.y);
  float lim=.62*(1.+.045*cos(sa*13.));
  float fan=max(sr-lim,(abs(sa)-1.15)*sr);
  float ridge=.5+.5*cos(sa*13.);
  vec3 sc=mix(vec3(.95,.72,.7),vec3(1.,.93,.86),ridge);
  sc=mix(sc,vec3(.72,.45,.5),smoothstep(.3,.62,sr/lim)*.5); sc*=.78+.3*ridge*(1.-sr/lim*.4);
  over(col,al,sc,cov(fan));
  over(col,al,vec3(.5,.3,.35),cov(abs(fan+.012)-.012)*.7);
  vec4 pe=pearl(q-vec2(0.,-1.2),.17,3.,t); over(col,al,pe.rgb,pe.a);
  metalBand(col,al,R,A,ri,1.,GOLD);
  float cell=TAU/24.; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float ac=id*cell-PI+cell*.5;
  vec4 pe2=pearl(rot(ac)*vec2(R-1.04,a2*R),.07+.028*mod(id,2.),id,t); over(col,al,pe2.rgb,pe2.a);
  for(int i=0;i<9;i++){ float fi=float(i); float ph=fract(t*(.1+.06*hash(fi))+hash(fi+3.));
    vec2 bp=vec2((hash(fi+1.)-.5)*1.4+sin(t*1.5+fi*2.)*.06,-1.6+ph*2.9); float b2=.035+.03*hash(fi+7.);
    float d=length(q-bp); float rim=cov(abs(d-b2)-.006); float hl=cov(length(q-bp-vec2(-.35,.35)*b2)-b2*.22);
    addl(col,al,vec3(.8,.95,1.),(rim*.55+hl*.8+cov(d-b2)*.08)*sin(ph*PI)*step(1.04,R)); }
  addl(col,al,vec3(.7,.9,1.),motes(q,t,5.,vec2(0.,1.),6000.));`,
3: `// RAMO DE OLIVEIRA: ramo trançado com folhas ao vento, azeitonas, laço e folhas que caem
  addl(col,al,vec3(.55,.8,.4),exp(-max(R-1.,0.)*4.)*step(1.,R)*.18);
  float z=sin(A*7.);
  metalBand(col,al,R+.02*z,A,ri+.02,ri+.1,BRON);
  metalBand(col,al,R-.02*z,A,ri+.06,ri+.14,BRON);
  for(int L=0;L<2;L++){
    float fl=float(L); float n=22.-fl*4.; float cell=TAU/n;
    for(int k=-1;k<=1;k++){
      float i0=floor(A/cell-fl*.5+.5)+float(k); float ac=(i0+fl*.5)*cell; float a=A-ac;
      vec2 lp=R*vec2(cos(a),sin(a))-vec2(rm+.02,0.);
      float sg=mod(i0,2.)<1.?1.:-1.; float sw=sin(t*1.7+i0*.9+fl)*.1;
      vec2 pp=rot(-(sg*(.9+sw)))*lp;
      vec4 lf=leafShade(pp,.36+.06*hash(i0+fl*9.),.085,.85,mix(vec3(.12,.3,.1),vec3(.25,.45,.18),fl),mix(vec3(.55,.75,.45),vec3(.82,.95,.6),fl),55.);
      over(col,al,lf.rgb,lf.a);
      if(L==1 && hash(i0+3.)>.7){ vec4 ol=orb(rot(ac)*(lp-vec2(.02,sg*.09)),.05,vec3(.25,.12,.3),.9); over(col,al,ol.rgb,ol.a); }
    }
  }
  vec2 bp=q-vec2(0.,-1.02);
  float l1=cov(sdEll(rot(.5)*(bp-vec2(.13,.03)),vec2(.14,.065)));
  float l2=cov(sdEll(rot(-.5)*(bp-vec2(-.13,.03)),vec2(.14,.065)));
  float tl=cov(min(sdSeg(bp,vec2(.03,-.04),vec2(.12+.02*sin(t*2.),-.3)),sdSeg(bp,vec2(-.03,-.04),vec2(-.12+.02*sin(t*2.+1.),-.3)))-.03);
  vec3 rb=mix(vec3(.55,.05,.1),vec3(.95,.2,.25),sat(.5+bp.y*3.));
  over(col,al,rb*.85,tl); over(col,al,rb,max(l1,l2));
  vec4 kn=orb(bp,.06,vec3(.8,.1,.15),.8); over(col,al,kn.rgb,kn.a);
  for(int i=0;i<5;i++){ float fi=float(i); float cyc=t*(.06+.03*hash(fi))+hash(fi+2.); float ph=fract(cyc);
    vec2 fp=vec2((hash(fi+5.)-.5)*2.2+sin(cyc*12.+fi)*.15,1.8-ph*3.4);
    vec4 lf=leafShade(rot(-(cyc*8.+fi))*(q-fp)+vec2(.07,0.),.14,.04,.85,vec3(.2,.4,.12),vec3(.7,.9,.45),40.);
    over(col,al,lf.rgb,lf.a*sin(ph*PI)*step(1.04,R)); }
  addl(col,al,vec3(.9,1.,.6),motes(q,t,2.,vec2(0.,1.),6000.)*.7);`,
4: `// ESTRELA DE BELÉM: grande estrela facetada, feixe de luz, céu estrelado e estrelas cadentes
  float tw=.75+.25*sin(t*3.1);
  float neb=fbm(ad*2.+vec2(t*.05,0.))*exp(-max(R-1.,0.)*2.5)*step(1.,R);
  addl(col,al,vec3(.25,.35,.9),neb*.45);
  vec2 g=floor(q*6.5); vec2 f0=fract(q*6.5)-.5; float hs=hash2(g);
  addl(col,al,vec3(.85,.92,1.),spark((f0+(hash22(g)-.5)*.5)/6.5,9000.)*step(.78,hs)*step(1.08,R)*(.4+.6*pow(.5+.5*sin(t*(1.5+3.*hs)+hs*40.),3.)));
  for(int i=0;i<2;i++){ float fi=float(i); float cyc=t*.22+fi*.5; float ph=fract(cyc); float sd=floor(cyc);
    vec2 dr=normalize(vec2(-.6,-.55)); vec2 hp=vec2(-.3+hash(sd+fi*7.)*1.7,1.75)+dr*ph*2.3;
    float u=clamp(dot(q-hp,-dr)/.45,0.,1.); float d=length(q-hp+dr*u*.45);
    addl(col,al,vec3(.9,.95,1.),exp(-pow(d/(.014*(1.-u*.8)+.002),2.))*(1.-u)*sin(ph*PI)*step(1.05,R)*1.3); }
  metalBand(col,al,R,A,ri,1.,SILV);
  metalBand(col,al,R,A,1.02,1.045,SILV);
  vec2 sc=vec2(0.,1.5+.02*sin(t*1.2));
  float bw=.06+(sc.y-q.y)*.1;
  addl(col,al,vec3(1.,.93,.65),exp(-pow(q.x/bw,2.))*step(q.y,sc.y)*step(1.,R)*exp(-(sc.y-q.y)*1.2)*(.4+.1*sin(t*2.)));
  vec2 s2=q-sc; float ay=atan(s2.x,s2.y);
  float s8=sdStar(s2,.17,8.,3.4);
  vec3 c8=mix(vec3(1.,.8,.3),vec3(1.,.98,.85),sat(1.-length(s2)/.22));
  c8*=.86+.16*sign(sin(ay*4.));
  over(col,al,c8,cov(s8));
  addl(col,al,vec3(1.,.95,.75),spark(s2,700.)*tw*.8);
  addl(col,al,vec3(1.,.95,.8),spark(rot(.7854)*s2,2600.)*.5*tw);
  for(int i=0;i<8;i++){ float fi=float(i); float ang=fi*TAU/8.+.4; vec2 sp=vec2(cos(ang),sin(ang))*rm;
    addl(col,al,vec3(.9,.95,1.),spark(q-sp,4000.)*pow(.5+.5*sin(t*(1.2+hash(fi))+fi*5.),4.)*.8); }`,
5: `// ÁGUAS VIVAS: rio que flui em volta, cáusticas subaquáticas, jatos d'água em arco e espuma
  vec2 cq=q*3.2; float c1=fbm(cq+vec2(t*.25,t*.15)); float c2=fbm(cq*1.3-vec2(t*.2,-t*.18)+5.);
  float cl=pow(sat(1.-abs(c1-c2)*3.),4.);
  addl(col,al,vec3(.4,.85,1.),cl*exp(-max(R-1.,0.)*2.5)*step(1.,R)*(1.-smoothstep(1.5,1.95,R))*.6);
  addl(col,al,vec3(.3,.7,1.),exp(-max(R-1.,0.)*5.)*step(1.,R)*.35);
  float Rw=R+.012*sin(A*14.-t*2.4)+.008*sin(A*23.+t*3.1);
  float m=cov(max(ri-Rw,Rw-1.));
  float fl=fbm(ad*5.+vec2(t*.6,R*8.));
  vec3 wc=mix(vec3(.02,.18,.45),vec3(.35,.9,1.),sat(fl*1.5));
  wc+=vec3(1.)*pow(sat(fbm(ad*9.-vec2(t*.9,R*15.))*1.7-.55),3.)*.6;
  float x=clamp((Rw-rm)/(th*.5),-1.,1.);
  wc*=.7+.5*sqrt(1.-x*x); wc+=vec3(.8,.95,1.)*smoothstep(.85,1.,abs(x))*.35;
  over(col,al,wc,m);
  float cell=TAU/40.; float a2=mod(A+cell*.5,cell)-cell*.5; float idf=floor((A+PI+cell*.5)/cell);
  over(col,al,vec3(.9,.98,1.),cov(length(vec2(R-1.01-.015*sin(t*2.+idf),a2*R))-.022)*.9);
  for(int j=0;j<6;j++){ float fj=float(j); float ja=PI*.5+(fj-2.5)*.55; vec2 dO=vec2(cos(ja),sin(ja)); vec2 P0=dO*rm;
    for(int k=0;k<6;k++){ float fk=float(k); float ph=fract(t*.32+fk/6.+hash(fj)*.7);
      vec2 pos=P0+dO*(ph*.62)+vec2(0.,(ph*.9-ph*ph*1.6)*.55);
      addl(col,al,vec3(.7,.93,1.),exp(-dot(q-pos,q-pos)*(900.+400.*hash(fj+fk)))*sin(ph*PI)*1.1*(1.-ph*.6)); } }`,
6: `// ARCO-ÍRIS DA ALIANÇA: sete faixas em arco, nuvens que derivam, chuva fina e brilhos
  vec2 rq=q-vec2(0.,-.12); float rr=length(rq); float up=smoothstep(-.02,.3,rq.y/max(rr,.001));
  for(int k=0;k<7;k++){ float fk=float(k); float rk=1.3+fk*.058;
    vec3 rc=hsv(fk/6.*.78,.85,1.); float sh=.8+.2*sin(atan(rq.y,rq.x)*12.+t*2.+fk);
    float a=cov(abs(rr-rk)-.027)*up*.62*sh;
    over(col,al,rc,a); addl(col,al,rc,exp(-pow((rr-rk)*14.,2.))*up*.12); }
  for(int i=0;i<18;i++){ float fi=float(i); float x=(hash(fi)-.5)*2.6; float y=1.7-fract(t*(.45+.3*hash(fi+1.))+hash(fi+2.))*3.2;
    float s=exp(-pow((q.x-x)*160.,2.))*exp(-pow((q.y-y)*20.,2.));
    addl(col,al,vec3(.7,.85,1.),s*.55*step(1.05,R)*step(rr,1.8)*step(1.2,rr)); }
  for(int k=0;k<2;k++){ vec2 cc=q-vec2(k==0?-1.3:1.3,-.2); float cm=exp(-dot(cc/vec2(.62,.34),cc/vec2(.62,.34)));
    float cd=fbm3(q*3.2+vec2(t*.05,float(k)*5.))+.25*fbm3(q*7.+vec2(-t*.08,3.));
    float dn=sat((cd-.35)*3.2)*cm;
    float lt=fbm3(q*3.2+vec2(t*.05,float(k)*5.)+vec2(0.,.06));
    over(col,al,mix(vec3(.6,.68,.9),vec3(1.),sat(.5+(lt-cd)*8.)),dn*.92); }
  metalBand(col,al,R,A,ri,1.,SILV);
  metalBand(col,al,R,A,1.02,1.045,GOLD);
  for(int i=0;i<7;i++){ float fi=float(i); float ang=PI*(.15+.7*fi/6.); vec4 gm=gem(q-vec2(cos(ang),sin(ang))*1.035,.04,hsv(fi/6.*.78,.9,1.),fi); over(col,al,gm.rgb,gm.a); }
  addl(col,al,vec3(1.,.97,.9),motes(q,t,7.,vec2(0.,1.),6000.)*.8);`,
7: `// VIDEIRA VERDADEIRA: duas hastes entrelaçadas, folhas de uva ao vento e cachos pendentes
  addl(col,al,vec3(.6,.9,.4),exp(-max(R-1.,0.)*4.)*step(1.,R)*.16);
  vec4 v0=vine(R,A,0.,rm); vec4 v1=vine(R,A,PI,rm);
  if(cos(A*7.)>0.){ over(col,al,v1.rgb,v1.a); over(col,al,v0.rgb,v0.a); } else { over(col,al,v0.rgb,v0.a); over(col,al,v1.rgb,v1.a); }
  float cell=TAU/9.;
  for(int k=-1;k<=1;k++){
    float i0=floor(A/cell+.5)+float(k); float ac=i0*cell; float a=A-ac;
    vec2 lp=R*vec2(cos(a),sin(a))-vec2(rm,0.);
    float sg=mod(i0,2.)<1.?1.:-1.; float base=sg*(.8+sin(t*1.8+i0)*.12);
    for(int lb=-1;lb<=1;lb++){ float ang=base+float(lb)*.7; float len=.32-.07*abs(float(lb));
      vec4 lf=leafShade(rot(-ang)*lp,len,.1,.9,vec3(.1,.33,.1),vec3(.55,.82,.28),45.); over(col,al,lf.rgb,lf.a); }
  }
  for(int k=0;k<3;k++){ float aa=k==0?3.6:(k==1?5.82:4.71); vec2 P=vec2(cos(aa),sin(aa))*rm;
    if(length(q-P-vec2(0.,-.22))<.55){
      over(col,al,vec3(.3,.2,.08),cov(sdSeg(q,P,P+vec2(0.,-.1))-.014));
      for(int rw=0;rw<4;rw++){ float fr=float(rw); float n=4.-fr;
        for(int j=0;j<4;j++){ if(float(j)>=n) break;
          vec2 gp=P+vec2((float(j)-(n-1.)*.5)*.1+sin(t*1.3+float(k))*.012*(fr+1.),-.14-fr*.085);
          vec4 gr=orb(q-gp,.053,vec3(.32,.1,.5),.9); over(col,al,gr.rgb,gr.a); } } } }
  addl(col,al,vec3(1.,.95,.6),motes(q,t,3.,vec2(.3,.8),5000.)*.7);`,
8: `// CRUZ RADIANTE: grande cruz de ouro com gema, glória de raios, rubis e safiras no anel
  float pulse=.75+.25*sin(t*2.2);
  float spokes=pow(.5+.5*cos(A*28.),5.)*(.55+.45*fbm(ad*3.+vec2(t*.7,3.)));
  float hem=smoothstep(-.6,.9,q.y);
  addl(col,al,vec3(1.,.82,.45),spokes*hem*exp(-max(R-1.,0.)*1.5)*step(1.,R)*(1.-smoothstep(1.75,1.95,R))*.55);
  addl(col,al,vec3(1.,.75,.3),exp(-max(R-1.,0.)*3.5)*step(1.,R)*.35);
  metalBand(col,al,R,A,ri,1.,GOLD);
  float cell=TAU/12.; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float ac=id*cell-PI+cell*.5;
  vec4 gm=gem(rot(ac)*vec2(R-rm,a2*R),th*.36,mod(id,2.)<1.?vec3(.9,.05,.12):vec3(.1,.25,.9),id); over(col,al,gm.rgb,gm.a);
  vec2 cp=q-vec2(0.,1.5);
  float v=sdBox(cp-vec2(0.,-.02),vec2(.07,.34)); float h=sdBox(cp-vec2(0.,.12),vec2(.22,.07));
  float e1=sdBox(rot(.7854)*(cp-vec2(0.,.34)),vec2(.07)); float e2=sdBox(rot(.7854)*(cp-vec2(0.,-.37)),vec2(.07));
  float e3=sdBox(rot(.7854)*(cp-vec2(-.22,.12)),vec2(.07)); float e4=sdBox(rot(.7854)*(cp-vec2(.22,.12)),vec2(.07));
  float sdc=min(min(min(v,h),min(e1,e2)),min(e3,e4));
  float inn=sat(-sdc/.045); float lt=sat(.5+(cp.x*-.5+cp.y*.5)*1.2);
  vec3 cc=gold(.25+.45*inn+.3*lt);
  float sw=1.-smoothstep(0.,.09,abs((cp.x*.6+cp.y)-(fract(t*.3)*2.4-1.1)));
  cc+=vec3(1.,.97,.85)*sw*.7;
  over(col,al,cc,cov(sdc));
  vec4 cg=gem(cp-vec2(0.,.12),.055,vec3(.9,.05,.12),9.); over(col,al,cg.rgb,cg.a);
  vec2 fq=cp-vec2(0.,.12);
  addl(col,al,vec3(1.,.9,.6),exp(-dot(fq,fq)*28.)*.35*pulse+exp(-abs(fq.y)*55.)*exp(-abs(fq.x)*1.8)*.35*pulse);
  addl(col,al,vec3(1.,.9,.55),motes(q,t,2.,vec2(0.,-1.),4000.));`,
9: `// AURÉOLA DE ANJO: halo dourado flutuando, raios de luz inclinados, penas que caem e nuvens
  float cb=sat((fbm3(q*2.2+vec2(t*.05,1.))-.42)*3.)*(1.-smoothstep(-1.5,-.9,q.y))*step(1.,R)*(1.-smoothstep(1.7,1.95,R));
  over(col,al,mix(vec3(.72,.8,.98),vec3(1.),fbm3(q*4.+3.)),cb*.8);
  float bx=q.x+q.y*.38;
  float bm=pow(sat(.5+.5*sin(bx*7.+1.)),3.)*(.6+.4*fbm(vec2(bx*3.,t*.4)))*smoothstep(0.,1.4,q.y)*step(1.,R)*(1.-smoothstep(1.8,1.95,R));
  addl(col,al,vec3(1.,.93,.7),bm*.4);
  metalBand(col,al,R,A,ri,1.,SILV);
  metalBand(col,al,R,A,1.,1.035,GOLD);
  vec2 hp=q-vec2(0.,1.5+.035*sin(t*1.5));
  float e=sdEll(hp,vec2(.58,.17));
  addl(col,al,vec3(1.,.8,.35),exp(-max(abs(e)-.034,0.)*9.)*.55);
  float xx=e/.034;
  over(col,al,mix(gold(.55),vec3(1.,.98,.85),1.-abs(xx))+vec3(.2,.15,.05)*sat(xx),cov(abs(e)-.034));
  for(int i=0;i<6;i++){ float fi=float(i); float cyc=t*(.07+.03*hash(fi))+hash(fi+2.); float ph=fract(cyc);
    vec2 fp=vec2((hash(fi+5.)-.5)*2.+sin(cyc*12.56+fi)*.18,1.9-ph*3.7);
    vec4 fe=leafShade(rot(-(sin(cyc*9.+fi)*.9+fi))*(q-fp)+vec2(.11,0.),.22,.05,.7,vec3(.8,.85,.95),vec3(1.),110.);
    over(col,al,fe.rgb,fe.a*sin(ph*PI)*step(1.03,R)); }
  addl(col,al,vec3(1.,.95,.8),motes(q,t,4.,vec2(0.,-.4),5000.));`,
10: `// POMBA DO ESPÍRITO: pomba de asas batendo, feixe de luz descendo e duas pombas em voo
  addl(col,al,vec3(.7,.85,1.),exp(-max(R-1.,0.)*3.)*step(1.,R)*.3);
  vec2 dc=vec2(0.,1.5);
  float w=.08+(dc.y-q.y)*.35;
  addl(col,al,vec3(.85,.93,1.),exp(-pow(q.x/w,2.))*step(q.y,dc.y-.08)*step(1.,R)*sat((dc.y-q.y)*2.)*(.7+.3*sin(q.y*18.+t*3.))*.4);
  vec2 dq=q-dc; addl(col,al,vec3(.8,.9,1.),exp(-dot(dq,dq)*3.)*.45);
  metalBand(col,al,R,A,ri,1.,SILV);
  float cell=TAU/22.; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float ac=id*cell-PI+cell*.5;
  vec4 pe=pearl(rot(ac)*vec2(R-1.035,a2*R),.05,id,t); over(col,al,pe.rgb,pe.a);
  float bob=sin(t*1.7)*.03;
  ovpm(col,al,dove((q-dc-vec2(0.,bob))/1.5,t,0.));
  vec2 s1=vec2(-1.45+sin(t*.5)*.1,.55+sin(t*.8)*.12);
  vec2 s2=vec2(1.45+sin(t*.55)*.1,.15+sin(t*.7+1.)*.12);
  ovpm(col,al,dove((q-s1)/.85,t+1.3,.4));
  ovpm(col,al,dove(vec2(-(q.x-s2.x),q.y-s2.y)/.85,t+2.1,.7));
  addl(col,al,vec3(.9,.95,1.),motes(q,t,6.,vec2(0.,-1.),5000.));`,
11: `// SETE CANDEEIROS: sete lâmpadas de ouro com chamas independentes, fumaça e brasas
  addl(col,al,vec3(1.,.55,.15),exp(-max(R-1.,0.)*3.)*step(1.,R)*.2);
  metalBand(col,al,R,A,ri,1.,GOLD);
  float cell=TAU/32.; float a2=mod(A+cell*.5,cell)-cell*.5;
  over(col,al,vec3(1.,.9,.6),cov(length(vec2(R-rm,a2*R))-.02)*step(ri,R)*step(R,1.)*.9);
  for(int i=0;i<7;i++){ float fi=float(i); float la=PI*(.14+.72*fi/6.); vec2 dO=vec2(cos(la),sin(la)); vec2 lb=dO*1.2;
    float hh=.3+.1*(1.-abs(fi-3.)/3.);
    vec2 lp=q-lb;
    addl(col,al,vec3(1.,.6,.15),exp(-dot(lp-vec2(0.,.2),lp-vec2(0.,.2))*4.)*.3);
    over(col,al,gold(.6),cov(sdSeg(q,dO*.99,lb)-.018));
    over(col,al,gold(.5+.4*sat(.5+lp.y*6.)),cov(sdEll(lp,vec2(.075,.034))));
    over(col,al,vec3(.2,.1,.02),cov(sdEll(lp-vec2(0.,.015),vec2(.05,.012))));
    vec4 fs=flameShade(lp-vec2(0.,.02),hh,.05,t,fi*3.1+hash(fi)); over(col,al,fs.rgb,fs.a);
    addl(col,al,vec3(1.,.75,.3),exp(-dot(lp-vec2(0.,.08),lp-vec2(0.,.08))*60.)*.5); }
  float sm=sat(vnoise(vec2(q.x*8.,q.y*3.-t*.8))-.45)*smoothstep(.6,1.2,q.y)*step(1.,R)*(1.-smoothstep(1.7,1.95,R));
  addl(col,al,vec3(.5,.45,.45),sm*.25);
  vec2 b=q-vec2(0.,-1.12);
  over(col,al,gold(.4+.5*sat(.5+b.y*6.)),cov(sdEll(b,vec2(.32,.07))));
  over(col,al,gold(.4+.5*sat(.5+b.x*8.)),cov(sdBox(q-vec2(0.,-1.28),vec2(.06,.12))));
  over(col,al,gold(.35+.5*sat(.5+(q.y+1.42)*8.)),cov(sdEll(q-vec2(0.,-1.42),vec2(.25,.05))));
  addl(col,al,vec3(1.,.6,.2),motes(q,t,8.,vec2(0.,1.),7000.));`,
12: `// COROA DE ESPINHOS: três fios trançados, espinhos longos, brilho de brasa que pulsa como batimento
  float hb=pow(.5+.5*sin(t*2.2),8.)+.5*pow(.5+.5*sin(t*2.2-.7),10.);
  addl(col,al,vec3(.9,.18,.05),exp(-max(R-1.,0.)*3.5)*step(1.,R)*(.22+.28*hb));
  float z0=cos(A*10.); float z1=cos(A*10.+2.0944); float z2=cos(A*10.+4.1888);
  float zmin=min(z0,min(z1,z2)); float zmax=max(z0,max(z1,z2)); float zmid=z0+z1+z2-zmin-zmax;
  for(int pass=0;pass<3;pass++){
    float tg=pass==0?zmin:(pass==2?zmax:zmid);
    for(int k=0;k<3;k++){ float zk=k==0?z0:(k==1?z1:z2);
      if(abs(zk-tg)<.00001){ vec4 s=braid(R,A,float(k),rm); over(col,al,s.rgb,s.a); } } }
  float cell=TAU/20.;
  for(int k=-1;k<=1;k++){
    float i0=floor(A/cell+.5)+float(k); float ac=i0*cell; float a=A-ac;
    vec2 lp=R*vec2(cos(a),sin(a))-vec2(rm,0.);
    float sg=mod(i0,2.)<1.?1.:-1.; float L=.28+.22*hash(i0+1.);
    float ang=sg*(.55+.3*hash(i0));
    vec4 th2=thornShade(rot(-ang)*lp,L,.045,vec3(.2,.1,.05),vec3(.95,.7,.45)); over(col,al,th2.rgb,th2.a);
    float gl=step(.6,hash(i0+7.))*pow(sat(1.-fract(t*.35+hash(i0))*14.),2.);
    vec2 tip=rot(ang)*vec2(L,0.);
    addl(col,al,vec3(1.,.8,.5),spark(lp-tip,6000.)*gl*1.2);
  }
  addl(col,al,vec3(1.,.4,.1),motes(q,t,1.,vec2(.2,1.),6000.)*.8);`,
13: `// SARÇA ARDENTE: galhos secos, folhas verdes e fogo de verdade subindo, brasas e faíscas
  addl(col,al,vec3(1.,.4,.05),exp(-max(R-1.,0.)*2.2)*step(1.,R)*.3);
  metalBand(col,al,R+.03*sin(A*5.+1.)+.015*sin(A*13.),A,ri+.01,ri+.11,vec3(.06,.03,.015),vec3(.28,.16,.07),vec3(.6,.4,.2));
  metalBand(col,al,R+.03*sin(A*6.+3.)+.015*sin(A*11.),A,ri+.07,ri+.17,vec3(.06,.03,.015),vec3(.28,.16,.07),vec3(.6,.4,.2));
  float cell=TAU/26.;
  for(int k=-1;k<=1;k++){
    float i0=floor(A/cell+.5)+float(k); float ac=i0*cell; float a=A-ac;
    vec2 lp=R*vec2(cos(a),sin(a))-vec2(rm,0.);
    float sg=mod(i0,2.)<1.?1.:-1.;
    vec4 lf=leafShade(rot(-(sg*(.8+sin(t*3.+i0)*.1)))*lp,.2,.055,.85,vec3(.08,.2,.05),vec3(.3,.45,.1),40.); over(col,al,lf.rgb,lf.a);
  }
  vec2 w=vec2(q.x*1.7,q.y*1.2-t*1.25);
  float n1=fbm(w+vec2(0.,t*.2)); float n2=fbm(w*1.8+vec2(n1*1.6,-t*2.3));
  float up=smoothstep(-1.4,1.2,q.y);
  float f=sat(n2*1.9-(R-1.)*1.7-.35+.25*up)*step(.98,R)*(1.-smoothstep(1.55,1.98,R))*smoothstep(.98,1.12,R);
  vec3 fc=mix(vec3(.55,.03,0.),vec3(1.,.4,.02),sat(f*1.6)); fc=mix(fc,vec3(1.,.8,.25),sat(f*1.6-.6)); fc=mix(fc,vec3(1.,.97,.8),sat(f*2.-1.4));
  addl(col,al,fc,f*1.5);
  addl(col,al,vec3(1.,.55,.15),motes(q,t,2.,vec2(.15,1.),5000.));
  addl(col,al,vec3(1.,.8,.4),motes(q,t,9.,vec2(-.2,1.),9000.)*.7);`,
14: `// VITRAL DA CATEDRAL: rosácea com painéis em arco chumbados, luz que oscila e flecha gótica
  addl(col,al,vec3(1.,.9,.7),exp(-max(R-1.4,0.)*4.)*step(1.4,R)*.2);
  if(R>ri-.02 && R<1.44){
    float inr=step(R,1.02);
    float n=inr>.5?12.:24.; float cell=TAU/n; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float v=a2*R;
    over(col,al,vec3(.04,.03,.045),cov(max(ri-R,R-1.4)));
    float hw; float u;
    if(inr>.5){ u=sat((R-ri)/(1.02-ri)); hw=.125*pow(sin(PI*u),.7)*(R/1.)+.002; }
    else { u=sat((R-1.04)/.34); hw=(cell*R*.5-.02)*(1.-pow(u,2.5)); }
    float pc=cov(max(abs(v)-hw,max(ri-R,R-1.4)));
    float hu=inr>.5?(mod(id,2.)<1.?.62:.97):hash(id+3.);
    vec3 gc=hsv(fract(hu*.95+.04),.85,.9);
    float lit=.78+.3*sin(t*.8+id*2.1)*.5+.25*fbm(vec2(R*12.,v*12.)+id);
    gc*=lit*(.7+.5*sat(1.-abs(v)/max(hw,.01)));
    over(col,al,gc,pc);
  }
  metalBand(col,al,R,A,1.0,1.04,GOLD);
  metalBand(col,al,R,A,1.4,1.44,GOLD);
  vec2 sq=q-vec2(0.,1.43);
  over(col,al,gold(.4+.5*sat(.5+sq.x*6.)),cov(sdTri(sq,.4,.05)));
  addl(col,al,vec3(1.,.95,.8),spark(q-vec2(0.,1.84),900.)*.8);
  addl(col,al,vec3(1.,.85,.6),motes(q,t,5.,vec2(.2,-.8),5000.)*.8);`,
15: `// LÍNGUAS DE FOGO: nove línguas flutuando em torno da cabeça, anel em brasa e centelhas ao vento
  addl(col,al,vec3(1.,.4,.08),exp(-max(R-1.,0.)*2.6)*step(1.,R)*(.3+.1*sin(t*5.)*sin(t*3.)));
  metalBand(col,al,R,A,ri,1.,vec3(.25,.03,.01),vec3(.95,.3,.04),vec3(1.,.85,.4));
  addl(col,al,vec3(1.,.5,.1),pow(sat(fbm(ad*7.-vec2(t*.5,0.)+R*9.)*1.8-.5),2.)*cov(max(ri-R,R-1.))*.7);
  for(int i=0;i<9;i++){ float fi=float(i); float la=PI*.5+(fi-4.)*.34+sin(t*.6+fi*2.)*.05;
    vec2 dO=vec2(cos(la),sin(la)); float hh=.34+.18*hash(fi+1.)+step(abs(fi-4.),.1)*.1;
    vec2 base=dO*(1.16+.04*sin(t*1.7+fi*1.3));
    vec2 lp=rot(-(la-PI*.5))*(q-base);
    if(length(lp-vec2(0.,hh*.5))<hh*.95){
      float ww=.1+.03*hash(fi+4.);
      vec4 fs=flameShade(lp,hh,ww,t,fi*5.3); over(col,al,fs.rgb,fs.a*.97);
      vec4 fi2=flameShade(lp-vec2(0.,.02),hh*.62,ww*.45,t,fi*5.3+1.); over(col,al,vec3(1.,.96,.8),fi2.a*.8);
      addl(col,al,vec3(1.,.5,.1),exp(-dot(lp-vec2(0.,hh*.4),lp-vec2(0.,hh*.4))*14.)*.35); } }
  addl(col,al,vec3(1.,.5,.15),motes(q,t,2.,vec2(.4,1.),6000.));
  addl(col,al,vec3(1.,.8,.4),motes(q,t,11.,vec2(-.3,.9),9000.)*.7);`,
16: `// MONTE SINAI: montanhas, tempestade com relâmpagos, tábuas da Lei com letras de luz e anel de rocha
  float cld=fbm(q*vec2(1.5,2.)+vec2(t*.08,0.));
  float cd=sat((cld-.38)*3.)*smoothstep(.2,1.3,q.y+.4)*step(1.,R)*(1.-smoothstep(1.7,1.95,R));
  over(col,al,mix(vec3(.12,.1,.2),vec3(.35,.3,.5),cld),cd*.85);
  for(int i=0;i<3;i++){ float fi=float(i); float tk=t*1.5+fi*.77; float slot=floor(tk);
    float on=step(.45,hash(slot*3.1+fi*5.)); float fl=on*pow(sat(1.-fract(tk)*3.5),2.);
    float d=boltD(q,(hash(slot+fi*9.)-.5)*1.5,slot*1.7+fi,1.);
    float rg=smoothstep(1.0,1.15,q.y)*(1.-smoothstep(1.75,1.9,q.y))*step(1.,R);
    addl(col,al,vec3(.85,.9,1.),exp(-pow(d*70.,2.))*rg*fl*2.);
    addl(col,al,vec3(.5,.45,1.),exp(-pow(d*9.,2.))*rg*fl*.35);
    addl(col,al,vec3(.5,.55,1.),fl*.1*step(1.,R)*exp(-max(R-1.,0.))); }
  float mh2=-.78+.42*exp(-pow(q.x-.55,2.)*1.3)+.22*fbm(vec2(q.x*2.6+9.,1.));
  over(col,al,mix(vec3(.2,.17,.32),vec3(.33,.26,.46),sat((q.y+1.7))),cov(q.y-mh2));
  float mh1=-1.12+.5*exp(-q.x*q.x*.9)+.2*fbm(vec2(q.x*2.2,5.));
  over(col,al,mix(vec3(.05,.04,.08),vec3(.14,.11,.16),sat((q.y+1.8)*.6)),cov(q.y-mh1));
  addl(col,al,vec3(1.,.6,.2),cov(abs(q.y-mh1)-.012)*.55);
  addl(col,al,vec3(1.,.55,.15),exp(-dot(q-vec2(0.,-.95),q-vec2(0.,-.95))*3.)*.25);
  metalBand(col,al,R,A,ri,1.,vec3(.1,.08,.14),vec3(.4,.34,.5),vec3(.8,.75,.9));
  float bnd=cov(max(ri-R,R-1.));
  over(col,al,vec3(.08,.06,.1),bnd*.5*fbm(ad*9.+R*25.));
  addl(col,al,vec3(1.,.75,.3),smoothstep(.03,0.,abs(fbm(ad*6.+vec2(R*14.,3.))-.5))*bnd*(.6+.4*sin(t*1.5)));
  float pls=.7+.3*sin(t*2.);
  addl(col,al,vec3(1.,.8,.4),exp(-dot(q-vec2(0.,1.5),q-vec2(0.,1.5))*3.)*.35*pls);
  for(int k=0;k<2;k++){ vec2 tp=q-vec2(k==0?-.17:.17,1.5);
    float d=min(sdBox(tp-vec2(0.,-.06),vec2(.15,.19)),length(tp-vec2(0.,.0))-.15);
    float inn=sat(-d/.03);
    vec3 sc=mix(vec3(.35,.32,.4),vec3(.68,.64,.72),fbm(tp*9.))*(.55+.5*inn);
    over(col,al,sc,cov(d));
    float rn=step(.55,hash2(floor(vec2(tp.x*22.,tp.y*14.))+float(k)*7.))*step(abs(fract(tp.y*14.)-.5),.28)*step(-.22,tp.y)*step(tp.y,.05)*step(abs(tp.x),.11);
    addl(col,al,vec3(1.,.82,.4),rn*pls*.9); }`,
17: `// ASAS DE SERAFIM: três pares de asas de penas (as maiores batem de cima para baixo), fogo e penas douradas
  addl(col,al,vec3(1.,.8,.4),exp(-max(R-1.,0.)*2.5)*step(1.,R)*.28);
  ovpm(col,al,wing(qm,vec2(.55,-.85),.6,-.95,t+.7,.4,vec3(.9,.6,.2),vec3(1.,.95,.75)));
  ovpm(col,al,wing(qm,vec2(.55,.85),.6,.75,t+.35,.4,vec3(.7,.65,.95),vec3(1.)));
  ovpm(col,al,wing(qm,vec2(.98,.1),.8,0.,t,.55,vec3(.95,.62,.2),vec3(1.,.97,.85)));
  metalBand(col,al,R,A,ri,1.,GOLD);
  float cell=TAU/16.; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float ac=id*cell-PI+cell*.5;
  vec4 gm=gem(rot(ac)*vec2(R-rm,a2*R),th*.3,mod(id,2.)<1.?vec3(1.,.45,.1):vec3(1.,.85,.4),id); over(col,al,gm.rgb,gm.a);
  for(int i=0;i<5;i++){ float fi=float(i); float cyc=t*(.06+.03*hash(fi))+hash(fi+2.); float ph=fract(cyc);
    vec2 fp=vec2((hash(fi+5.)-.5)*2.+sin(cyc*12.56+fi)*.16,1.8-ph*3.5);
    vec4 fe=leafShade(rot(-(sin(cyc*9.+fi)*.9+fi))*(q-fp)+vec2(.1,0.),.2,.045,.7,vec3(.95,.7,.3),vec3(1.,.97,.8),110.);
    over(col,al,fe.rgb,fe.a*sin(ph*PI)*step(1.03,R)); }
  addl(col,al,vec3(1.,.8,.4),motes(q,t,3.,vec2(0.,1.),5000.));`,
18: `// COROA DA VIDA: coroa de louros dourados, coroa real com gemas, fitas ondulando e brilhos aleatórios
  metalBand(col,al,R,A,rm-.04,rm+.04,GOLD);
  float cell=TAU/30.; float sd=q.x<0.?-1.:1.;
  for(int k=-1;k<=1;k++){
    float i0=floor(A/cell+.5)+float(k); float ac=i0*cell; float a=A-ac;
    vec2 lp=R*vec2(cos(a),sin(a))-vec2(rm,0.);
    float tk=pow(sat(1.-fract(t*.25+hash(i0)*3.)*8.),2.);
    for(int s=0;s<2;s++){ float g=sd*1.25+(s==0?.35:-.55);
      vec4 lf=leafShade(rot(-g)*lp,.3,.085,.85,gold(.3),gold(.95),50.);
      over(col,al,lf.rgb+vec3(1.,.95,.8)*tk*.6,lf.a); }
    if(hash(i0+4.)>.8){ vec4 bb=orb(lp-vec2(.0,.06),.04,vec3(.9,.08,.12),.9); over(col,al,bb.rgb,bb.a); }
  }
  for(int s=-1;s<=1;s+=2){ float fs=float(s); vec2 b0=vec2(0.,-rm);
    vec2 p1=b0+vec2(fs*.18,-.2); vec2 p2=p1+vec2(fs*.12+.05*sin(t*2.+fs),-.22);
    float d=min(sdSeg(q,b0,p1),sdSeg(q,p1,p2))-.045;
    over(col,al,mix(vec3(.5,.04,.08),vec3(.95,.2,.25),sat(.5+sin(q.y*30.+t*3.)*.2+q.x*fs)),cov(d)); }
  vec4 kn=orb(q-vec2(0.,-rm),.06,vec3(.85,.1,.15),.8); over(col,al,kn.rgb,kn.a);
  vec2 cp=q-vec2(0.,1.5);
  over(col,al,vec3(.55,.05,.1)*(.6+.5*sat(.5+cp.y*3.)),cov(sdEll(cp-vec2(0.,.2),vec2(.3,.17))));
  for(int k=0;k<5;k++){ float fk=float(k)-2.; float x=fk*.17; float hh=k==2?.36:.26;
    vec2 sp=cp-vec2(x,.12); float d=sdTri(sp,hh,.075);
    over(col,al,gold(.3+.5*sat(-d/.04)+.2*sat(.5+sp.y*3.)),cov(d));
    vec4 orbG=orb(cp-vec2(x,.12+hh+.03),.035,vec3(1.,.8,.3),1.); over(col,al,orbG.rgb,orbG.a); }
  float bd=sdBox(cp-vec2(0.,.06),vec2(.36,.065));
  over(col,al,gold(.3+.5*sat(-bd/.04)+.25*sat(.5+(cp.y-.06)*6.)),cov(bd));
  for(int k=0;k<5;k++){ float fk=float(k)-2.; vec3 gc=k==2?vec3(.9,.05,.12):(mod(float(k),2.)<.5?vec3(.1,.7,.3):vec3(.1,.25,.9));
    vec4 gm=gem(cp-vec2(fk*.17,.06),.042,gc,float(k)); over(col,al,gm.rgb,gm.a);
    addl(col,al,vec3(1.),spark(cp-vec2(fk*.17,.06),6000.)*pow(.5+.5*sin(t*(1.5+hash(float(k)))+float(k)*4.),6.)*.9); }
  over(col,al,gold(.8),cov(min(sdBox(cp-vec2(0.,.62),vec2(.015,.06)),sdBox(cp-vec2(0.,.64),vec2(.045,.015)))));
  addl(col,al,vec3(1.,.9,.6),motes(q,t,5.,vec2(0.,1.),5000.)*.8);`,
19: `// RESSURREIÇÃO: sol nascendo, pedra removida, lírios, ondas de luz que explodem e luz que sobe
  vec2 sq=q-vec2(0.,-1.32);
  float ra=atan(sq.x,sq.y);
  float spokes=pow(.5+.5*cos(ra*14.),4.)*(.5+.5*fbm(vec2(ra*2.,t*.5)))*(1.-smoothstep(1.2,1.7,abs(ra)))*exp(-length(sq)*.9);
  addl(col,al,vec3(1.,.8,.4),spokes*.6*step(1.,R));
  over(col,al,mix(vec3(1.,.55,.15),vec3(1.,.95,.7),sat(1.-length(sq)/.5)),cov(length(sq)-.5)*step(sq.y,.2));
  addl(col,al,vec3(1.,.7,.3),exp(-length(sq)*1.6)*.5*step(1.,R));
  { vec2 d=q-vec2(-1.35,-.95); float L=length(d); float a=cov(L-.42);
    vec2 nn=d/.42; float zz=sqrt(max(1.-dot(nn,nn),0.)); vec3 n=vec3(nn,zz);
    float dif=sat(dot(n,normalize(vec3(.4,-.5,.7))));
    vec3 c=mix(vec3(.3,.28,.27),vec3(.62,.59,.55),fbm(d*9.))*(.35+.8*dif)+vec3(1.,.7,.3)*pow(1.-zz,2.)*.6*sat(-nn.y+.2);
    over(col,al,c,a); }
  metalBand(col,al,R,A,ri,1.,vec3(.5,.38,.2),vec3(.95,.85,.6),vec3(1.));
  ovpm(col,al,lily(q-vec2(1.15,-1.0),1.));
  ovpm(col,al,lily(q-vec2(1.55,-.8),.7));
  float ph=fract(t*.22); float rr=1.04+ph*.85;
  addl(col,al,vec3(1.,.93,.7),(exp(-pow((R-rr)*30.,2.))+exp(-pow((R-rr)*7.,2.))*.25)*(1.-ph)*(1.-ph));
  for(int i=0;i<20;i++){ float fi=float(i); float aa=fi/20.*TAU+hash(fi); float r2=1.04+ph*(.7+.5*hash(fi+2.));
    addl(col,al,vec3(1.,.9,.6),spark(q-vec2(cos(aa),sin(aa))*r2,6000.)*(1.-ph)*.9); }
  addl(col,al,vec3(1.,.95,.75),motes(q,t,4.,vec2(0.,1.),5000.));`,
20: `// TRONO DA GLÓRIA: luz do trono, arco-íris de esmeralda, mar de cristal, 24 coroas e relâmpagos
  vec2 oc=vec2(0.,1.5); vec2 oq=q-oc; float oa=atan(oq.x,-oq.y);
  float fan=pow(.5+.5*cos(oa*18.),3.)*(.55+.45*fbm(vec2(oa*3.,t*.5)))*exp(-length(oq)*.8)*(1.-smoothstep(.9,1.3,abs(oa)));
  addl(col,al,vec3(1.,.9,.6),fan*.5*step(1.,R));
  float rg=smoothstep(1.0,1.15,q.y)*(1.-smoothstep(1.75,1.9,q.y))*step(1.,R);
  for(int i=0;i<2;i++){ float fi=float(i); float tk=t*1.2+fi*.9; float slot=floor(tk);
    float fl=step(.55,hash(slot*2.3+fi))*pow(sat(1.-fract(tk)*3.),2.);
    float d=boltD(q,(fi-.5)*1.7,slot+fi*5.,.8);
    addl(col,al,vec3(.85,.9,1.),exp(-pow(d*70.,2.))*rg*fl*1.8); }
  float seaM=(1.-smoothstep(-1.5,-1.2,q.y))*step(1.,R)*(1.-smoothstep(1.75,1.95,R));
  float lines=pow(sat(1.-abs(fbm(q*5.+vec2(t*.1,0.))-.5)*2.),6.);
  over(col,al,mix(vec3(.15,.55,.75),vec3(.8,.97,1.),lines),seaM*.65);
  addl(col,al,vec3(1.),spark((fract(q*8.)-.5)/8.,9000.)*step(.88,hash2(floor(q*8.)))*pow(.5+.5*sin(t*2.+hash2(floor(q*8.))*30.),4.)*seaM);
  float x=sat((R-1.09)/.11);
  vec3 rc=hsv(mix(.62,0.,x),.7,1.); rc=mix(rc,vec3(.1,.9,.55),.35);
  over(col,al,rc*(.8+.3*fbm(ad*6.+vec2(t*.3,0.))),cov(abs(R-1.145)-.055)*.85);
  metalBand(col,al,R,A,ri,ri+.5*th,vec3(0.,.12,.07),vec3(.05,.55,.3),vec3(.6,1.,.8));
  metalBand(col,al,R,A,ri+.5*th,1.,GOLD);
  float cell0=TAU/8.; float id0=floor((A+PI)/cell0); float a0=mod(A+PI,cell0)-cell0*.5; float ac0=id0*cell0-PI+cell0*.5;
  vec4 gm=gem(rot(ac0)*vec2(R-rm,a0*R),th*.28,vec3(.1,.8,.4),id0); over(col,al,gm.rgb,gm.a);
  float cell=TAU/24.; float id=floor((A+PI)/cell); float a2=mod(A+PI,cell)-cell*.5; float ac=id*cell-PI+cell*.5;
  if(abs(R-1.52)<.14){ vec2 d=rot(ac)*vec2(R-1.52,a2*R); float sdd=sdStar(d,.055,5.,2.4);
    float tw=pow(.5+.5*sin(t*(1.1+hash(id)*1.3)+id*7.),5.);
    over(col,al,gold(.5+.5*tw),cov(sdd)); addl(col,al,vec3(1.,.95,.7),spark(d,5000.)*tw); }
  vec2 fq=q-oc;
  addl(col,al,vec3(1.,.95,.8),spark(fq,300.)*.7+exp(-abs(fq.y)*40.)*exp(-abs(fq.x)*2.)*.4);`,
};

export function shopFragment(n) {
  return SHOP_LIB + SHOP_MAIN_HEAD + '#if STYLE == ' + n + '\n' + (STYLES[n] || '') + '\n#endif\n' + SHOP_MAIN_TAIL;
}
