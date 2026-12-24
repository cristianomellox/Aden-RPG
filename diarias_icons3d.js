// Ícones 3D (three.js) das Missões Diárias, no padrão do Emaús: um só renderer, copiado para canvas 2D.
// Sem WebGL ou sem internet, o conteúdo original (SVG) continua na tela.
(async () => {
    let T, R, env = null;
    const S = 192;
    try {
        T = await import('three');
        R = new T.WebGLRenderer({ alpha: true, antialias: true });
        R.setSize(S, S, false); R.toneMapping = T.ACESFilmicToneMapping;
    } catch (_) { return; }
    try {
        const { RoomEnvironment } = await import('three/addons/environments/RoomEnvironment.js');
        env = new T.PMREMGenerator(R).fromScene(new RoomEnvironment(), .04).texture;
    } catch (_) {}

    const mat = (color, metalness = 1, roughness = .28, glow = 0) =>
        new T.MeshStandardMaterial({ color, metalness, roughness, emissive: glow ? color : 0, emissiveIntensity: glow });
    const GOLD = mat(0xd9b45a), STEEL = mat(0xcfd8e0), PEARL = mat(0xf5efe0, .05, .45), DARK = mat(0x1b2142, .4, .5),
        ICE = mat(0x9fe3ff, .3, .2, .35), RED = mat(0xe5334f, .35, .3, .15), PURPLE = mat(0x7a55d0, .4, .35, .15), FIRE = mat(0xffc24a, .2, .4, .9);
    const me = (g, m, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
        const o = new T.Mesh(g, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz); return o;
    };
    const G = (...c) => { const g = new T.Group(); g.add(...c); return g; };
    const box = (w, h, d) => new T.BoxGeometry(w, h, d), cyl = (a, b, h, s = 28) => new T.CylinderGeometry(a, b, h, s);
    const ball = (r) => new T.SphereGeometry(r, 28, 20), ring = (r, t, arc) => new T.TorusGeometry(r, t, 14, 48, arc);
    const extrude = (s) => new T.ExtrudeGeometry(s, { depth: .22, bevelThickness: .05, bevelSize: .05 }).center();
    const sword = (a) => G(me(box(.17, 1.3, .07), STEEL, 0, .3), me(box(.6, .12, .14), GOLD, 0, -.38), me(cyl(.07, .07, .34), DARK, 0, -.6), me(ball(.11), GOLD, 0, -.82))
        .rotateZ(a);

    // cada modelo devolve um grupo; o giro e a flutuação são comuns a todos
    const BUILD = {
        mestre: () => G(me(new T.IcosahedronGeometry(.62), new T.MeshStandardMaterial({ color: 0xd9b45a, metalness: .9, roughness: .3, flatShading: true })),
            me(ring(.98, .035), GOLD, 0, 0, 0, 1.25), me(ring(1.12, .02), ICE, 0, 0, 0, 1.9, .5)),
        comum: () => G(sword(.7), sword(-.7)),
        frio: () => G(...[0, 1, 2].map((i) => G(me(box(.1, 1.9, .1), ICE), ...[-1, 1].map((s) => me(ring(.22, .045, Math.PI / 2), ICE, 0, s * .72, 0, 0, 0, s > 0 ? Math.PI / 4 : -Math.PI * .75))).rotateZ(i * Math.PI / 3)), me(ball(.2), PEARL)),
        fe_crista: () => G(me(box(.24, 1.8, .2), GOLD), me(box(1.15, .24, .2), GOLD, 0, .36), me(ring(.5, .04), FIRE, 0, .36)),
        fenda_temporal: () => G(me(ring(.85, .13), PURPLE), me(ring(.62, .05), ICE), me(ring(.4, .04), PEARL), me(new T.OctahedronGeometry(.24), FIRE)),
        assassino: () => G(me(ring(.55, .11), GOLD, -.2, .25), me(new T.CircleGeometry(.52, 40), new T.MeshStandardMaterial({ color: 0x9fd0ff, transparent: true, opacity: .3, side: T.DoubleSide }), -.2, .25),
            me(cyl(.12, .14, .85), DARK, .45, -.5, 0, 0, 0, .72)),
        intriga: () => {
            const s = new T.Shape().moveTo(-.95, .25).quadraticCurveTo(-.5, .65, 0, .35).quadraticCurveTo(.5, .65, .95, .25).quadraticCurveTo(.8, -.55, 0, -.6).quadraticCurveTo(-.8, -.55, -.95, .25);
            [-.4, .4].forEach((x) => s.holes.push(new T.Path().absellipse(x, .02, .23, .14, 0, Math.PI * 2)));
            return G(me(extrude(s), PURPLE), me(new T.OctahedronGeometry(.17), FIRE, 0, .62));
        },
        infiltracao: () => G(me(box(1.15, .9, .45), DARK, 0, -.3), me(ring(.38, .1, Math.PI), STEEL, 0, .22), me(cyl(.14, .14, .05), GOLD, 0, -.22, .25, Math.PI / 2), me(box(.09, .3, .05), GOLD, 0, -.42, .25)),
        maldicao: () => G(me(new T.CapsuleGeometry(.55, .55, 8, 28), PEARL, 0, .12), ...[-.36, 0, .36].map((x) => me(new T.ConeGeometry(.19, .42, 18), PEARL, x, -.82, 0, Math.PI)),
            ...[-.2, .2].map((x) => me(ball(.11), DARK, x, .28, .5))),
        salao_amor: () => {
            const s = new T.Shape().moveTo(0, -.8).bezierCurveTo(-1.45, .1, -.75, 1.15, 0, .45).bezierCurveTo(.75, 1.15, 1.45, .1, 0, -.8);
            return G(me(extrude(s), RED));
        },
        personalizado: () => G(me(box(1.15, 1.5, .1), PEARL), ...[.4, .12, -.16, -.44].map((y) => me(box(.75, .07, .04), DARK, 0, y, .07)),
            G(me(cyl(.09, .09, 1.1), GOLD), me(new T.ConeGeometry(.09, .24, 20), DARK, 0, -.67, 0, Math.PI)).translateX(.55).translateZ(.25).rotateZ(-.65)),
    };

    const cache = {};
    const make = (key) => {
        if (cache[key]) return cache[key];
        const scene = new T.Scene(), cam = new T.PerspectiveCamera(30, 1, .1, 50), model = BUILD[key](), cv = document.createElement('canvas');
        const sun = new T.DirectionalLight(0xfff0d0, 2.2); sun.position.set(2, 3, 4);
        scene.environment = env; scene.add(new T.AmbientLight(0xffffff, env ? .4 : 1.2), sun, model);
        cam.position.z = 4.6; cv.width = cv.height = S; cv.setAttribute('aria-hidden', 'true');
        return (cache[key] = { scene, cam, model, cv, ctx: cv.getContext('2d') });
    };

    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let last = 0;
    const frame = (now) => {
        requestAnimationFrame(frame);
        if (document.hidden || now - last < 33) return;
        last = now;
        const t = still ? 0 : now / 1000;
        document.querySelectorAll('.ic3[data-i3]').forEach((n, i) => {
            const r = n.getBoundingClientRect();
            if (!r.width || r.bottom < 0 || r.top > innerHeight || !BUILD[n.dataset.i3] || n.closest('.view:not(.active)')) return;
            const it = make(n.dataset.i3);
            it.model.rotation.y = Math.sin(t * .9 + i) * .55;
            it.model.position.y = Math.sin(t * 1.6 + i) * .05;
            R.render(it.scene, it.cam);
            it.ctx.clearRect(0, 0, S, S); it.ctx.drawImage(R.domElement, 0, 0);
            if (it.cv.parentNode !== n) n.replaceChildren(it.cv);
        });
    };
    requestAnimationFrame(frame);
})();
