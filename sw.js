// sw.js

const CACHE_NAME = 'aden-rpg-assets-v93'; // Mude isso quando alterar a lista de precache (UI essencial)
const CACHE_ZIP_ASSETS = 'aden-rpg-zip-assets-v1'; // CACHE BLINDADO: nunca mude esse nome, ele guarda os assets extraídos dos zips + os marcadores de versão de cada pacote

// Caches da página de cifras (modelo do separador, scripts onnxruntime, áudios baixados). Nomes começam com 'cifras-'.
// NUNCA apagar no activate: antes cada nova versão do SW apagava tudo isso e o separador/áudios deixavam de funcionar offline.
const CACHE_CIFRAS_LIB = 'cifras-scripts-v1';
const isCifrasCache = key => key.startsWith('cifras-') || key.startsWith('emaus-');

const ASSET_PREFIX = '/assets/';
const CLOUDINARY_HOST = 'res.cloudinary.com';

// Pastas/arquivos que NUNCA devem ser tratados por este SW (nem cache-forever, nem zip).
// Itens continuam sendo atualizados direto pelo repositório/Cloudflare Pages.
const BLOCKED_PATHS = ['/assets/itens/', '/assets/missions/'];

const ALLOWED_EXTENSIONS = [
    '.webp', '.webm', '.mp3', '.mp4',
    '.png', '.jpg', '.jpeg', '.gif', '.svg'
];

// Assets da tela offline: são os MAIS importantes de todos. Cacheados
// separadamente e primeiro, pra garantir que entrem no cache mesmo que
// algum outro arquivo da lista abaixo falhe.
const CRITICAL_OFFLINE_ASSETS = [
    '/offline.html',
    '/assets/offline.webp',
];

// Página de cifras (ferramenta do músico): funciona offline via cache.
const CIFRAS_PAGE = '/cifras.html';
const isCifrasPath = p => p === '/cifras' || p === '/cifras.html';
// Reconstitui a Response (sem a marca "redirected") antes de cachear, igual ao offline.html.
async function cachePageNormalized(cache, key, response) {
    const body = await response.blob();
    await cache.put(key, new Response(body, {
        status: response.status, statusText: response.statusText, headers: response.headers
    }));
}

// Página do Emaús (app do grupo da igreja): mesma lógica das cifras — rede primeiro, cópia salva offline.
const EMAUS_PAGE = '/emaus.html';
const isEmausPath = p => p === '/emaus' || p === '/emaus.html';

// Demais arquivos essenciais de UI que continuam existindo no repositório (não são zipados).
const ASSETS_TO_PRECACHE = [
    '/assets/pibm.png',
    '/assets/pibmlogo.png',
    '/cifras_skybox.js',
    '/demucs-core.js',
    '/cifras_llm_worker.js',
    '/postfx.js',
    '/assets/goldcoin.webp',
    '/assets/cristais.webp',
    '/assets/botao.webp',
    '/assets/aden_ini.webp',
    '/manifest.json',
    '/assets/icon-192.png',
    '/assets/icon-512.png',
    '/assets/notification-icon-192.png',
    '/assets/badge-icon.png',
    '/cifras.webmanifest',
    '/emaus.webmanifest',
    '/emaus_skybox.js',
    '/emaus_skyfx.js',
    '/emaus_cenarios.js',
    '/emaus_cenarios.css',
    '/emaus_fx.js',
    '/emaus_fx.css',
    '/emaus_fx_frames.js',
    '/emaus_licoes.js',
    '/emaus_reunioes.js',
    '/emaus_reunioes.css',
    '/emaus_eventos.js',
    '/emaus_eventos.css',
    '/emaus_cineminha.js',
    '/emaus_cineminha.css',
    '/emaus_notif.js',
    '/emaus_rec.js',
    '/assets/emauslogo.png',
    '/assets/emaussky.png',
    '/assets/emaus-icon-192.png',
    '/assets/emaus-icon-512.png',
    '/assets/emaus-notification-icon-192.png',
    '/assets/emaus-badge-icon.png',
    '/assets/cifras-icon-192.png',
    '/assets/cifras-icon-512.png',
    '/assets/cifras-notification-icon-192.png',
    '/assets/cifras-badge-icon.png',
];

// =========================================================
// >>> RANGE REQUESTS (vídeo/áudio servidos do cache) <<<
// =========================================================
// <video>/<audio> pedem o arquivo com o cabeçalho "Range". O Cache API ignora esse cabeçalho e
// devolveria o arquivo inteiro com status 200. Alguns navegadores (Safari/iOS, e o Chrome em certos
// casos) não aceitam isso e o vídeo simplesmente não toca (ex.: vídeo de fundo da skin).
// Aqui respondemos com 206 + o trecho pedido, e em QUALQUER dúvida devolvemos a resposta como antes.
async function respondWithRange(request, cachedResponse) {
    try {
        const rangeHeader = request.headers.get('range');
        if (!rangeHeader || !cachedResponse || cachedResponse.status !== 200) return cachedResponse;

        const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
        if (!m || (m[1] === '' && m[2] === '')) return cachedResponse;

        const buf = await cachedResponse.clone().arrayBuffer();
        const size = buf.byteLength;
        let start, end;
        if (m[1] === '') {                       // "bytes=-N": últimos N bytes
            start = Math.max(0, size - parseInt(m[2], 10));
            end = size - 1;
        } else {
            start = parseInt(m[1], 10);
            end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
        }
        if (start >= size || start > end) {
            return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
        }

        const headers = new Headers(cachedResponse.headers);
        headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
        headers.set('Content-Length', String(end - start + 1));
        headers.set('Accept-Ranges', 'bytes');
        return new Response(buf.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers });
    } catch (err) {
        return cachedResponse;
    }
}

self.addEventListener('install', event => {
    self.skipWaiting();
    event.waitUntil(
        (async () => {
            const cache = await caches.open(CACHE_NAME);

            // 1) Assets críticos da tela offline: se QUALQUER um destes falhar,
            //    cancelamos a instalação inteira (deixamos o erro propagar).
            //    É proposital: é melhor manter o Service Worker anterior
            //    funcionando do que ativar uma versão nova sem offline.html.
            //    cache: 'reload' ignora qualquer cópia guardada no cache HTTP
            //    do navegador/CDN, forçando buscar os bytes atuais da rede.
            await Promise.all(
                CRITICAL_OFFLINE_ASSETS.map(async url => {
                    const response = await fetch(url, { cache: 'reload' });
                    if (!response.ok) {
                        throw new Error(`HTTP ${response.status} ao buscar asset crítico: ${url}`);
                    }

                    // IMPORTANTE: se esse fetch passou por QUALQUER redirecionamento
                    // (normalização de URL, http->https, barra final, etc.), o Chrome
                    // marca a Response como "redirected". Uma Response redirecionada
                    // NÃO pode, depois, ser usada pra responder a uma NAVEGAÇÃO — o
                    // Chrome recusa com "a redirected response was used for a request
                    // whose redirect mode is not follow" e cai no erro padrão do
                    // navegador (era exatamente o nosso bug). Por isso reconstituímos
                    // a resposta do zero (mesmo corpo/status/headers, sem a marcação
                    // de redirecionamento) antes de guardar no cache.
                    const body = await response.blob();
                    const cacheableResponse = new Response(body, {
                        status: response.status,
                        statusText: response.statusText,
                        headers: response.headers
                    });

                    await cache.put(url, cacheableResponse);
                    console.log(
                        `✅ [SW] Offline asset cacheado: ${url}` +
                        (response.redirected ? ' (era redirecionado — normalizado antes de cachear)' : '')
                    );
                })
            );

            // 2) Demais arquivos essenciais de UI. Aqui sim, uma falha isolada
            //    NÃO derruba os outros nem cancela a instalação — não são
            //    críticos pra tela offline funcionar.
            await Promise.all(
                ASSETS_TO_PRECACHE.map(url =>
                    cache.add(url).catch(err =>
                        console.warn(`⚠️ [SW] Falha ao precachear ${url}:`, err)
                    )
                )
            );

            // 3) Página de cifras (não crítica: falha aqui não cancela a instalação).
            try {
                const r = await fetch(CIFRAS_PAGE, { cache: 'reload' });
                if (r.ok) await cachePageNormalized(cache, CIFRAS_PAGE, r);
            } catch (err) {
                console.warn('⚠️ [SW] Falha ao precachear cifras.html:', err);
            }

            // 3b) Página do Emaús (não crítica).
            try {
                const r = await fetch(EMAUS_PAGE, { cache: 'reload' });
                if (r.ok) await cachePageNormalized(cache, EMAUS_PAGE, r);
            } catch (err) {
                console.warn('⚠️ [SW] Falha ao precachear emaus.html:', err);
            }

            console.log('🔥 [SW] Precache concluído.');
        })().catch(err => {
            console.error('🚨 [SW] Instalação CANCELADA — asset crítico não pôde ser cacheado:', err);
            throw err; // propaga: SW novo fica "redundant", o anterior continua ativo
        })
    );
});

self.addEventListener('activate', event => {
    event.waitUntil(
        caches.keys().then(keys =>
            Promise.all(
                keys.map(key => {
                    // PROTEÇÃO MÁXIMA: apaga caches velhos, mas nunca o atual nem o dos ZIPs/versões!
                    if (key !== CACHE_NAME && key !== CACHE_ZIP_ASSETS && !isCifrasCache(key)) {
                        console.log('🗑️ [SW] Apagando cache antigo:', key);
                        return caches.delete(key);
                    }
                })
            )
        ).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', event => {
    const { request } = event;

    if (request.method !== 'GET') return;

    const url = new URL(request.url);

    // =========================================================
    // >>> LÓGICA 0: NAVEGAÇÃO SEM INTERNET → PÁGINA OFFLINE <<<
    // =========================================================
    // "Navigate" = o navegador está carregando uma página HTML inteira
    // (abrir/recarregar o jogo, trocar de página no MPA). Se a rede falhar
    // (sem conexão), mostramos a offline.html pré-cacheada em vez do erro
    // padrão do navegador. A URL na barra de endereço continua sendo a
    // página que o jogador tentou abrir, então o botão "Recarregar" da
    // offline.html tenta essa mesma página de novo.
    if (request.mode === 'navigate') {
        event.respondWith((async () => {
            const showOfflinePage = async () => {
                const cache = await caches.open(CACHE_NAME);
                const offlinePage = await cache.match('/offline.html');
                if (!offlinePage) {
                    console.error('🚨 [SW] offline.html NÃO estava no cache! Verifique o precache no install.');
                }
                return offlinePage || new Response('Sem conexão com a internet.', {
                    status: 503,
                    headers: { 'Content-Type': 'text/plain; charset=utf-8' }
                });
            };

            // Cifras: rede primeiro (sempre atualiza o cache); sem rede, abre a cópia salva.
            if (isCifrasPath(url.pathname)) {
                try {
                    const response = await fetch(request);
                    if (response.ok) {
                        const c = await caches.open(CACHE_NAME);
                        await cachePageNormalized(c, CIFRAS_PAGE, response.clone());
                    }
                    if (response.status < 500) return response;
                } catch (err) {
                    console.warn('📡 [SW] Cifras offline, usando cache.', err);
                }
                const c = await caches.open(CACHE_NAME);
                return (await c.match(CIFRAS_PAGE)) || await showOfflinePage();
            }

            // Emaús: rede primeiro (sempre atualiza o cache); sem rede, abre a cópia salva.
            if (isEmausPath(url.pathname)) {
                try {
                    const response = await fetch(request);
                    if (response.ok) {
                        const c = await caches.open(CACHE_NAME);
                        await cachePageNormalized(c, EMAUS_PAGE, response.clone());
                    }
                    if (response.status < 500) return response;
                } catch (err) {
                    console.warn('📡 [SW] Emaús offline, usando cache.', err);
                }
                const c = await caches.open(CACHE_NAME);
                return (await c.match(EMAUS_PAGE)) || await showOfflinePage();
            }

            try {
                const response = await fetch(request);
                // Servidor respondeu, mas com erro (ex: 500/502/503) — trata
                // como "sem conexão" também, não só falha total de rede.
                if (response.status >= 500) {
                    console.warn(`📡 [SW] Servidor retornou ${response.status} na navegação.`);
                    return await showOfflinePage();
                }
                return response;
            } catch (err) {
                console.warn('📡 [SW] Navegação falhou (provavelmente offline):', err);
                return await showOfflinePage();
            }
        })());
        return;
    }

    // Skybox das cifras: JS próprio (rede primeiro, cache offline) e three.js do CDN (cache primeiro)
    if (url.origin === self.location.origin && (url.pathname === '/cifras_skybox.js' || url.pathname === '/emaus_skybox.js' || url.pathname === '/emaus_skyfx.js' || url.pathname === '/emaus_cenarios.js' || url.pathname === '/emaus_cenarios.css' || url.pathname === '/emaus_fx.js' || url.pathname === '/emaus_fx.css' || url.pathname === '/emaus_fx_frames.js' || url.pathname === '/emaus_licoes.js' || url.pathname === '/emaus_reunioes.js' || url.pathname === '/emaus_reunioes.css' || url.pathname === '/emaus_eventos.js' || url.pathname === '/emaus_eventos.css' || url.pathname === '/emaus_cineminha.js' || url.pathname === '/emaus_cineminha.css' || url.pathname === '/emaus_notif.js' || url.pathname === '/emaus_rec.js' || url.pathname === '/postfx.js' || url.pathname === '/demucs-core.js' || url.pathname === '/cifras_llm_worker.js')) {
        event.respondWith(fetch(request).then(r => {
            if (r && r.status === 200) { const c = r.clone(); caches.open(CACHE_NAME).then(ch => ch.put(request, c)); }
            return r;
        }).catch(() => caches.match(request)));
        return;
    }
    if (url.hostname === 'cdn.jsdelivr.net') {
        // onnxruntime-web (separador de instrumentos) vai para o cache protegido; o resto (three.js etc.) para o cache normal
        const target = url.pathname.includes('/onnxruntime-web') ? CACHE_CIFRAS_LIB : CACHE_NAME;
        event.respondWith(caches.match(request).then(hit => hit || fetch(request).then(r => {
            if (r && r.status === 200) { const c = r.clone(); caches.open(target).then(ch => ch.put(request, c)); }
            return r;
        })));
        return;
    }

    // =========================================================
    // >>> LÓGICA 1: CLOUDINARY (AVATARES/GUILDA) <<<
    // =========================================================
    if (url.hostname === CLOUDINARY_HOST) {
        event.respondWith(
            caches.match(request).then(cachedResponse => {
                if (cachedResponse) {
                    return cachedResponse;
                }

                return fetch(request).then(networkResponse => {
                    if (!networkResponse || networkResponse.status !== 200) {
                        return networkResponse;
                    }
                    const responseToCache = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(request, responseToCache);
                    });
                    return networkResponse;
                }).catch(err => {
                    console.warn("Erro ao buscar imagem no Cloudinary:", err);
                });
            })
        );
        return;
    }

    // =========================================================
    // >>> LÓGICA 2: ASSETS LOCAIS (precache + zips extraídos) <<<
    // =========================================================
    const isAsset = url.pathname.includes(ASSET_PREFIX);
    const isBlocked = BLOCKED_PATHS.some(blockedPath => url.pathname.includes(blockedPath));
    const hasValidExtension = ALLOWED_EXTENSIONS.some(ext => url.pathname.toLowerCase().endsWith(ext));

    if (isAsset && !isBlocked && hasValidExtension) {
        event.respondWith(
            // Procura em TODOS os caches abertos (acha tanto o precache quanto os extraídos do zip)
            caches.match(request).then(cachedResponse => {
                if (cachedResponse) return respondWithRange(request, cachedResponse);

                // Não achou no cache (ex: algo que ainda não foi baixado). Tenta buscar na origem.
                // Isso só funciona para arquivos que ainda existem no repositório/Cloudflare Pages —
                // arquivos movidos exclusivamente para os zips vão dar 404 aqui se pedidos cedo demais.
                return fetch(request).then(networkResponse => {
                    if (!networkResponse || networkResponse.status !== 200 || networkResponse.type !== 'basic') {
                        return networkResponse;
                    }

                    const responseToCache = networkResponse.clone();
                    caches.open(CACHE_NAME).then(cache => {
                        cache.put(request, responseToCache);
                    });

                    return networkResponse;
                });
            })
        );
    }
});

// =========================================================
// >>> PUSH NOTIFICATIONS <<<
// =========================================================
self.addEventListener('push', event => {
    let payload = { title: 'Aden RPG Online', body: 'Você tem uma novidade no jogo!', url: '/index.html' };

    if (event.data) {
        try {
            payload = { ...payload, ...event.data.json() };
        } catch (e) {
            payload.body = event.data.text() || payload.body;
        }
    }

    const options = {
        body: payload.body,
        icon: payload.icon || (payload.app === 'emaus' ? '/assets/emaus-notification-icon-192.png' : payload.app === 'cifras' ? '/assets/cifras-notification-icon-192.png' : '/assets/notification-icon-192.png'),
        badge: payload.app === 'emaus' ? '/assets/emaus-badge-icon.png' : payload.app === 'cifras' ? '/assets/cifras-badge-icon.png' : '/assets/badge-icon.png',
        data: { url: payload.url || '/index.html' },
        vibrate: [200, 100, 200],
        silent: false,
        requireInteraction: false,
    };

    if (payload.image) {
        options.image = payload.image;
    }

    event.waitUntil(Promise.all([
        self.registration.showNotification(payload.title, options),
        // avisa o app aberto (se houver) para atualizar o sino na hora
        payload.app === 'emaus'
            ? clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => list.forEach(c => c.postMessage({ type: 'emaus-push' })))
            : Promise.resolve()
    ]));
});

self.addEventListener('notificationclick', event => {
    event.notification.close();
    const targetUrl = (event.notification.data && event.notification.data.url) || '/index.html';

    event.waitUntil(
        clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
            // Destino com #hash (cifras): reaproveita a janela aberta e manda a rota por mensagem.
            const norm = (u) => u.split('#')[0].split('?')[0].replace(/\.html$/, '');
            const targetPath = norm(targetUrl);
            for (const client of clientList) {
                if (client.url.includes(targetUrl) && 'focus' in client) {
                    return client.focus();
                }
                if (targetPath.length > 1 && norm(client.url).endsWith(targetPath) && 'focus' in client) {
                    if (targetUrl.includes('#')) client.postMessage({ type: targetPath.endsWith('/emaus') ? 'emaus-nav' : 'cifras-nav', url: targetUrl });
                    return client.focus();
                }
            }
            if (clients.openWindow) return clients.openWindow(targetUrl);
        })
    );
});
