const SUPABASE_URL = 'https://nkpgicevcwabylvrxekj.supabase.co';
const SUPABASE_ANON_KEY = 'sb_publishable_1hS_0hP5zwKc42Sv56POmw_V9P7qyl9';

const supabaseClient = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Имена файлов статуэток по id номинации
const STATUETTE_FILES_BY_ID = {
    'syrok': 'statuette-syrok.jpg',
    'meme': 'statuette-meme.jpg',
    'event': 'statuette-event.jpg',
    'zavoz': 'statuette-zavoz.jpg',
    'travel': 'statuette-travel.jpg',
    'couple': 'statuette-couple.jpg',
    'alkash': 'statuette-alkash.jpg',
    'vodila': 'statuette-vodila.jpg',
    'ship': 'statuette-ship.jpg',
    'style': 'statuette-style.jpg',
    'charisma': 'statuette-charisma.jpg',
    'charisma-r2': 'statuette-charisma.jpg',
    'zavoz-r2': 'statuette-zavoz.jpg'
};

// Запасное сопоставление по названию номинации (если id в базе отличается)
const STATUETTE_FILES_BY_TITLE = {
    'сырок года': 'statuette-syrok.jpg',
    'человек-мем года': 'statuette-meme.jpg',
    'ивент года': 'statuette-event.jpg',
    'завоз года': 'statuette-zavoz.jpg',
    'travel года': 'statuette-travel.jpg',
    'пара года': 'statuette-couple.jpg',
    'алкаш года': 'statuette-alkash.jpg',
    'водила года': 'statuette-vodila.jpg',
    'шип года': 'statuette-ship.jpg',
    'стиль года': 'statuette-style.jpg',
    'харизма года': 'statuette-charisma.jpg'
};

const DEFAULT_STATUETTE_FILE = 'statuette.jpg';

// Дата окончания голосования (25 декабря 2026, 00:00 по МСК)
const VOTING_DEADLINE_ISO = '2026-12-25T12:00:00+03:00';
const CACHE_STORAGE_KEY = 'aggy_public_cache_v1';

let currentUser = null;
let isRegisterMode = false;
let nominationsData = [];
let nomineesData = [];
let votesData = [];
let suggestionsData = [];
let suggestedNominationsData = [];
let adminVotersSummary = [];
let activeNominationId = null;
let poolCenterIndex = 0;
let isPoolAnimating = false;
let isVotingBusy = false;
let isVotingClosed = false;
let isRound2Active = false;
const videoThumbnailCache = new Map();

function isAdmin() {
    if (!currentUser) return false;
    const uname = currentUser.user_metadata?.username || '';
    return uname.trim().toLowerCase() === 'admin';
}

function isRound2Nomination(nom) {
    return Boolean(nom && typeof nom.id === 'string' && nom.id.endsWith('-r2'));
}

function getMainNominations() {
    return nominationsData.filter(n => !isRound2Nomination(n));
}

function getRound2Nominations() {
    return nominationsData.filter(n => isRound2Nomination(n));
}

function getStatuetteSrc(nom) {
    if (nom && STATUETTE_FILES_BY_ID[nom.id]) {
        return STATUETTE_FILES_BY_ID[nom.id];
    }
    const normalizedTitle = (nom?.title || '').trim().toLowerCase();
    if (normalizedTitle && STATUETTE_FILES_BY_TITLE[normalizedTitle]) {
        return STATUETTE_FILES_BY_TITLE[normalizedTitle];
    }
    return DEFAULT_STATUETTE_FILE;
}

function isGrandPrixNomination(nom) {
    const title = (nom?.title || '').trim().toLowerCase();
    return nom?.id === 'syrok' || title.includes('сырок');
}

function isUploadedToStorage(url) {
    return Boolean(url) && url.includes('/storage/v1/object/public/bgs-media/');
}

function isVideoPlatformUrl(url) {
    return Boolean(url) && /^(https?:\/\/)?(www\.|m\.)?(youtube\.com|youtu\.be|vk\.com|vkvideo\.ru|tiktok\.com|vm\.tiktok\.com|twitch\.tv|clips\.twitch\.tv|t\.me|rutube\.ru|vimeo\.com|kick\.com)/i.test(url);
}

function isDirectVideoUrl(url, type) {
    return Boolean(url) && (/\.(mp4|webm|ogg|mov)(\?|$)/i.test(url) || (type === 'video' && !isVideoPlatformUrl(url)));
}

function isVideoByLink(url, type) {
    return Boolean(url) && !isUploadedToStorage(url) && (isVideoPlatformUrl(url) || isDirectVideoUrl(url, type));
}

function getYouTubeVideoId(url) {
    if (!url) return null;
    const match = url.match(
        /(?:youtube\.com\/(?:watch\?(?:.*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/i
    );
    return match ? match[1] : null;
}

function getDirectVideoThumbnail(url) {
    const ytId = getYouTubeVideoId(url);
    if (ytId) {
        return `https://img.youtube.com/vi/${ytId}/hqdefault.jpg`;
    }
    if (videoThumbnailCache.has(url)) {
        return videoThumbnailCache.get(url);
    }
    return null;
}

async function fetchExternalVideoThumbnail(url) {
    if (videoThumbnailCache.has(url)) {
        return videoThumbnailCache.get(url);
    }

    const endpoints = [];
    if (/tiktok\.com/i.test(url)) {
        endpoints.push(`https://www.tiktok.com/oembed?url=${encodeURIComponent(url)}`);
    } else if (/vimeo\.com/i.test(url)) {
        endpoints.push(`https://vimeo.com/api/oembed.json?url=${encodeURIComponent(url)}`);
    }
    endpoints.push(`https://noembed.com/embed?url=${encodeURIComponent(url)}`);

    for (const endpoint of endpoints) {
        try {
            const res = await fetch(endpoint);
            if (!res.ok) continue;
            const data = await res.json();
            if (data && data.thumbnail_url) {
                videoThumbnailCache.set(url, data.thumbnail_url);
                return data.thumbnail_url;
            }
        } catch (_err) {
            // Игнорируем CORS/сетевые ошибки и пробуем следующий источник
        }
    }

    videoThumbnailCache.set(url, null);
    return null;
}

function hydrateAsyncThumbnails(container) {
    container.querySelectorAll('[data-async-thumb]').forEach(async (placeholder) => {
        const url = placeholder.dataset.asyncThumb;
        const altText = placeholder.dataset.alt || 'Видео';
        const thumbUrl = await fetchExternalVideoThumbnail(url);
        if (!thumbUrl || !placeholder.isConnected) return;

        const img = document.createElement('img');
        img.src = thumbUrl;
        img.alt = altText;
        img.className = 'nominee-img';
        img.loading = 'lazy';
        img.decoding = 'async';
        img.addEventListener('error', () => {
            img.replaceWith(placeholder);
        });
        placeholder.replaceWith(img);
    });
}

function renderNomineeName(name, url, type) {
    const safeName = escapeHtml(name);
    if (isVideoByLink(url, type)) {
        return `
            <a
                href="${escapeHtml(url)}"
                target="_blank"
                rel="noopener noreferrer"
                class="nominee-name-link"
                title="Открыть видео по ссылке">
                <span>${safeName}</span>
                <span class="nominee-link-arrow">↗</span>
            </a>
        `;
    }
    return safeName;
}

function translitSlug(str) {
    const map = {
        'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh',
        'з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o',
        'п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts',
        'ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'
    };
    const base = (str || '')
        .toLowerCase()
        .split('')
        .map(char => map[char] !== undefined ? map[char] : char)
        .join('')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 28);
    const suffix = Math.random().toString(36).substring(2, 6);
    return `${base || 'nom'}-${suffix}`;
}

function pluralizeRu(n, one, few, many) {
    const mod10 = n % 10;
    const mod100 = n % 100;
    if (mod10 === 1 && mod100 !== 11) return one;
    if (mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14)) return few;
    return many;
}

// Быстрое восстановление кэша для мгновенного показа пула
function hydrateFromCache() {
    try {
        const raw = localStorage.getItem(CACHE_STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.nominations) && parsed.nominations.length > 0) {
            nominationsData = parsed.nominations;
            nomineesData = Array.isArray(parsed.nominees) ? parsed.nominees : [];
            renderStatuettePool(true);
        }
    } catch (_err) {
        // Кэш недоступен — игнорируем
    }
}

function saveToCache() {
    try {
        localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify({
            nominations: nominationsData,
            nominees: nomineesData,
            savedAt: Date.now()
        }));
    } catch (_err) {
        // Игнорируем переполнение или приватный режим
    }
}

// Таймер обратного отсчёта до 24 декабря 2026 года
function initVotingCountdown() {
    const daysEl = document.getElementById('cdDays');
    const hoursEl = document.getElementById('cdHours');
    const minutesEl = document.getElementById('cdMinutes');
    const secondsEl = document.getElementById('cdSeconds');
    const daysLbl = document.getElementById('cdDaysLabel');
    const hoursLbl = document.getElementById('cdHoursLabel');
    const minutesLbl = document.getElementById('cdMinutesLabel');
    const secondsLbl = document.getElementById('cdSecondsLabel');
    const titleEl = document.getElementById('countdownTitle');

    if (!daysEl || !hoursEl || !minutesEl || !secondsEl) return;

    const targetMs = new Date(VOTING_DEADLINE_ISO).getTime();

    const update = () => {
        const diff = targetMs - Date.now();
        if (diff <= 0) {
            daysEl.textContent = '00';
            hoursEl.textContent = '00';
            minutesEl.textContent = '00';
            secondsEl.textContent = '00';
            if (titleEl && !isVotingClosed) titleEl.textContent = 'Голосование завершено';
            return false;
        }

        const totalSec = Math.floor(diff / 1000);
        const days = Math.floor(totalSec / 86400);
        const hours = Math.floor((totalSec % 86400) / 3600);
        const minutes = Math.floor((totalSec % 3600) / 60);
        const seconds = totalSec % 60;

        daysEl.textContent = String(days).padStart(2, '0');
        hoursEl.textContent = String(hours).padStart(2, '0');
        minutesEl.textContent = String(minutes).padStart(2, '0');
        secondsEl.textContent = String(seconds).padStart(2, '0');

        if (daysLbl) daysLbl.textContent = pluralizeRu(days, 'день', 'дня', 'дней');
        if (hoursLbl) hoursLbl.textContent = pluralizeRu(hours, 'час', 'часа', 'часов');
        if (minutesLbl) minutesLbl.textContent = pluralizeRu(minutes, 'минута', 'минуты', 'минут');
        if (secondsLbl) secondsLbl.textContent = pluralizeRu(seconds, 'секунда', 'секунды', 'секунд');

        return true;
    };

    if (update()) {
        const timerId = setInterval(() => {
            if (!update()) clearInterval(timerId);
        }, 1000);
    }
}

document.addEventListener('DOMContentLoaded', async () => {
    initVotingCountdown();
    setupEventListeners();
    hydrateFromCache();

    // Запускаем лёгкие визуальные эффекты после первичной отрисовки
    if ('requestIdleCallback' in window) {
        requestIdleCallback(() => initAmbientEffects(), { timeout: 600 });
    } else {
        setTimeout(initAmbientEffects, 120);
    }

    await checkSession();
    await loadAllData();
});

// Оптимизированные фоновые эффекты: спрайты искр + точный золотой свет под курсором
function initAmbientEffects() {
    const heroLogoWrap = document.getElementById('heroLogoWrap');
    if (heroLogoWrap) {
        attachInteractiveGlint(heroLogoWrap, true, true);
    }

    const heroTextWrap = document.getElementById('heroTextWrap');
    if (heroTextWrap) {
        attachInteractiveGlint(heroTextWrap, false);
    }

    const prefersReduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    // Точный золотой отблеск сцены под курсором (только на устройствах с мышью)
    if (window.matchMedia('(hover: hover)').matches) {
        let pointerRaf = null;
        window.addEventListener('pointermove', (e) => {
            if (pointerRaf) return;
            const cx = e.clientX;
            const cy = e.clientY;
            pointerRaf = requestAnimationFrame(() => {
                document.documentElement.style.setProperty('--cursor-x', `${cx}px`);
                document.documentElement.style.setProperty('--cursor-y', `${cy}px`);
                pointerRaf = null;
            });
        }, { passive: true });

        window.addEventListener('pointerleave', () => {
            document.documentElement.style.setProperty('--cursor-x', '-999px');
            document.documentElement.style.setProperty('--cursor-y', '-999px');
        });
    }

    // Плавающие искры с предрендеренными спрайтами (без пересоздания градиентов каждый кадр)
    const canvas = document.createElement('canvas');
    canvas.className = 'ambient-sparks-canvas';
    document.body.prepend(canvas);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = 0;
    let height = 0;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const resize = () => {
        width = window.innerWidth;
        height = window.innerHeight;
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });

    const palette = [
        'rgba(255, 213, 90, ',
        'rgba(218, 165, 32, ',
        'rgba(247, 199, 174, ',
        'rgba(255, 71, 87, '
    ];

    const spriteSize = 24;
    const sprites = palette.map((color) => {
        const off = document.createElement('canvas');
        off.width = spriteSize;
        off.height = spriteSize;
        const octx = off.getContext('2d');
        const half = spriteSize / 2;
        const grad = octx.createRadialGradient(half, half, 0, half, half, half);
        grad.addColorStop(0, `${color}1)`);
        grad.addColorStop(0.45, `${color}0.45)`);
        grad.addColorStop(1, `${color}0)`);
        octx.fillStyle = grad;
        octx.fillRect(0, 0, spriteSize, spriteSize);
        return off;
    });

    const sparkCount = width < 768 ? 16 : 30;

    const createSpark = (randomY = false) => ({
        x: Math.random() * width,
        y: randomY ? Math.random() * height : height + Math.random() * 60,
        size: 7 + Math.random() * 14,
        vy: 0.16 + Math.random() * 0.4,
        vx: (Math.random() - 0.5) * 0.22,
        phase: Math.random() * Math.PI * 2,
        twinkleSpeed: 0.012 + Math.random() * 0.022,
        baseAlpha: 0.22 + Math.random() * 0.5,
        sprite: sprites[Math.floor(Math.random() * sprites.length)]
    });

    const sparks = Array.from({ length: sparkCount }, () => createSpark(true));
    let rafId = null;

    const draw = () => {
        ctx.clearRect(0, 0, width, height);
        for (let i = 0; i < sparks.length; i++) {
            const s = sparks[i];
            s.y -= s.vy;
            s.phase += s.twinkleSpeed;
            s.x += s.vx + Math.sin(s.phase) * 0.16;

            if (s.y < -20 || s.x < -30 || s.x > width + 30) {
                Object.assign(s, createSpark(false));
            }

            ctx.globalAlpha = s.baseAlpha * (0.45 + 0.55 * Math.sin(s.phase));
            const half = s.size * 0.5;
            ctx.drawImage(s.sprite, s.x - half, s.y - half, s.size, s.size);
        }
        ctx.globalAlpha = 1;
        rafId = requestAnimationFrame(draw);
    };

    const startLoop = () => {
        if (!rafId && !document.hidden) {
            rafId = requestAnimationFrame(draw);
        }
    };

    const stopLoop = () => {
        if (rafId) {
            cancelAnimationFrame(rafId);
            rafId = null;
        }
    };

    document.addEventListener('visibilitychange', () => {
        if (document.hidden) stopLoop();
        else startLoop();
    });

    startLoop();
}

// Интерактивный золотой блик в точных пикселях и лёгкий 3D-наклон при наведении
function attachInteractiveGlint(el, withTilt = false, centerZoneOnly = false) {
    if (!window.matchMedia('(hover: hover)').matches) return;

    el.addEventListener('pointermove', (e) => {
        const rect = el.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const localX = e.clientX - rect.left;
        const localY = e.clientY - rect.top;

        el.style.setProperty('--glint-x', `${localX.toFixed(1)}px`);
        el.style.setProperty('--glint-y', `${localY.toFixed(1)}px`);

        if (withTilt) {
            const px = localX / rect.width;
            const py = localY / rect.height;
            if (centerZoneOnly && (Math.abs(px - 0.5) > 0.3 || Math.abs(py - 0.5) > 0.35)) {
                el.style.setProperty('--tilt-x', '0deg');
                el.style.setProperty('--tilt-y', '0deg');
                return;
            }
            const tiltY = (px - 0.5) * 9;
            const tiltX = (0.5 - py) * 9;
            el.style.setProperty('--tilt-x', `${tiltX.toFixed(2)}deg`);
            el.style.setProperty('--tilt-y', `${tiltY.toFixed(2)}deg`);
        }
    }, { passive: true });

    el.addEventListener('pointerleave', () => {
        el.style.setProperty('--glint-x', '-999px');
        el.style.setProperty('--glint-y', '-999px');
        if (withTilt) {
            el.style.setProperty('--tilt-x', '0deg');
            el.style.setProperty('--tilt-y', '0deg');
        }
    });
}

async function checkSession() {
    const { data: { session } } = await supabaseClient.auth.getSession();
    currentUser = session ? session.user : null;
    updateAuthUI();

    supabaseClient.auth.onAuthStateChange(async (event, session) => {
        if (event === 'INITIAL_SESSION') return;

        const nextUser = session ? session.user : null;
        const prevId = currentUser ? currentUser.id : null;
        const nextId = nextUser ? nextUser.id : null;

        currentUser = nextUser;
        updateAuthUI();

        if (prevId !== nextId) {
            await loadAllData();
        }
    });
}

function updateAuthUI() {
    const authControls = document.getElementById('authControls');
    if (currentUser) {
        const displayName = currentUser.user_metadata?.username || currentUser.email.split('@')[0];
        const adminClass = isAdmin() ? 'is-admin' : '';
        const adminTag = isAdmin() ? ' [ADMIN]' : '';
        authControls.innerHTML = `
            <span class="user-badge ${adminClass}">♛ ${escapeHtml(displayName)}${adminTag}</span>
            <button class="btn-outline" id="logoutBtn">Выйти</button>
        `;
        document.getElementById('logoutBtn').addEventListener('click', async () => {
            await supabaseClient.auth.signOut();
        });
    } else {
        authControls.innerHTML = `
            <button class="btn-copper" id="openAuthBtn">Войти в Банду</button>
        `;
        document.getElementById('openAuthBtn').addEventListener('click', () => {
            openModal('authModal');
        });
    }
}

function updateVotingStatusUI() {
    const toggleBtn = document.getElementById('toggleVotingBtn');
    const toggleRound2Btn = document.getElementById('toggleRound2Btn');
    const countdownTitle = document.getElementById('countdownTitle');
    const poolSection = document.getElementById('nominationsPoolSection');

    if (toggleBtn) {
        if (isVotingClosed) {
            toggleBtn.textContent = '🔓 Открыть голосование';
            toggleBtn.classList.remove('btn-crimson');
            toggleBtn.classList.add('btn-outline');
        } else {
            toggleBtn.textContent = '🔒 Закрыть голосование';
            toggleBtn.classList.remove('btn-outline');
            toggleBtn.classList.add('btn-crimson');
        }
    }

    if (toggleRound2Btn) {
        if (isRound2Active) {
            toggleRound2Btn.textContent = '🔥 2й раунд: ВКЛ';
            toggleRound2Btn.classList.remove('btn-copper');
            toggleRound2Btn.classList.add('btn-outline');
        } else {
            toggleRound2Btn.textContent = '⛓️ 2й раунд';
            toggleRound2Btn.classList.remove('btn-outline');
            toggleRound2Btn.classList.add('btn-copper');
        }
    }

    // Цепь на основном пуле висит только во время активного 2-го раунда,
    // а при закрытии голосования снимается
    if (poolSection) {
        const shouldShowChains = isRound2Active && !isVotingClosed;
        poolSection.classList.toggle('pool-chained', shouldShowChains);
    }

    if (countdownTitle) {
        if (isVotingClosed) {
            countdownTitle.textContent = '🔒 Голосование закрыто';
        } else if (isRound2Active) {
            countdownTitle.textContent = '🔥 Идёт 2-й раунд голосования';
        } else {
            countdownTitle.textContent = 'До конца голосования осталось';
        }
    }
}

async function loadAllData() {
    const adminMode = isAdmin();
    const queries = [
        supabaseClient.from('nominations').select('id,title,description,sort_order').order('sort_order', { ascending: true }),
        supabaseClient.from('nominees').select('id,nomination_id,name,subtitle,image_url,media_type,created_at').order('created_at', { ascending: true }),
        supabaseClient.from('app_settings').select('key,value')
    ];

    if (adminMode) {
        queries.push(
            supabaseClient.from('votes').select('id,user_id,nomination_id,nominee_id'),
            supabaseClient.from('suggested_nominees').select('*').order('created_at', { ascending: false }),
            supabaseClient.from('suggested_nominations').select('*').order('created_at', { ascending: false }),
            supabaseClient.rpc('get_admin_voters_summary')
        );
    } else if (currentUser) {
        queries.push(
            supabaseClient.from('votes').select('id,user_id,nomination_id,nominee_id').eq('user_id', currentUser.id)
        );
    }

    const results = await Promise.all(queries);
    const nomRes = results[0];
    const candRes = results[1];
    const settingsRes = results[2];
    const voteRes = results[3];
    const sugRes = results[4];
    const nomSugRes = results[5];
    const votersSummaryRes = results[6];

    if (nomRes.error) {
        if (nominationsData.length === 0) {
            document.getElementById('poolTrack').innerHTML =
                `<div class="empty-state">Ошибка подключения к базе: ${nomRes.error.message}</div>`;
        }
        return;
    }

    nominationsData = nomRes.data || [];
    nomineesData = candRes.data || [];

    const settingsMap = new Map();
    if (settingsRes && !settingsRes.error && Array.isArray(settingsRes.data)) {
        settingsRes.data.forEach(row => settingsMap.set(row.key, Boolean(row.value)));
    }
    isVotingClosed = settingsMap.get('voting_closed') || false;
    isRound2Active = settingsMap.get('round2_active') || false;

    votesData = (voteRes && !voteRes.error && voteRes.data) ? voteRes.data : [];
    suggestionsData = (adminMode && sugRes && !sugRes.error && sugRes.data) ? sugRes.data : [];
    suggestedNominationsData = (adminMode && nomSugRes && !nomSugRes.error && nomSugRes.data) ? nomSugRes.data : [];
    adminVotersSummary = (adminMode && votersSummaryRes && !votersSummaryRes.error && Array.isArray(votersSummaryRes.data))
        ? votersSummaryRes.data
        : [];

    saveToCache();

    updateVotingStatusUI();
    renderRound2Section();
    renderAdminSuggestions();
    renderAdminNominationSuggestions();
    renderAdminStats();
    renderAdminVotersList();
    renderStatuettePool();

    if (activeNominationId) {
        renderNominationModalContent(activeNominationId);
    }
}

// Рендер блока 2-го раунда (Суперфинал)
function renderRound2Section() {
    const section = document.getElementById('round2Section');
    const container = document.getElementById('round2Container');
    const subtitleEl = document.getElementById('round2Subtitle');

    if (!section || !container) return;

    const adminMode = isAdmin();
    const round2Noms = getRound2Nominations();

    // Показываем блок, если это админ (по умолчанию для настройки) или если 2-й раунд включён
    if (!adminMode && !isRound2Active) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';

    if (subtitleEl) {
        if (adminMode && !isRound2Active) {
            subtitleEl.innerHTML = `Добавь финалистов и нажми <b>«⛓️ 2й раунд»</b> сверху, чтобы открыть этот блок для участников.<div><span class="round2-preview-badge">Предпросмотр Admin (скрыто от участников)</span></div>`;
        } else if (isVotingClosed) {
            subtitleEl.innerHTML = `Решающее голосование в номинациях, где лидеры 1-го тура разделили первое место.<div><span class="voting-closed-badge">🔒 Голосование закрыто</span></div>`;
        } else {
            subtitleEl.textContent = 'Решающее голосование в номинациях, где лидеры 1-го тура разделили первое место.';
        }
    }

    if (round2Noms.length === 0) {
        container.innerHTML = `<div class="empty-state">Номинации 2-го раунда ещё не добавлены в базу (выполни SQL-скрипт в Supabase).</div>`;
        return;
    }

    const votingDisabled = adminMode || isVotingClosed || !isRound2Active;

    container.innerHTML = round2Noms.map(nom => {
        const nomNominees = nomineesData.filter(n => n.nomination_id === nom.id);
        const nomVotes = votesData.filter(v => v.nomination_id === nom.id);
        const userVote = (currentUser && !adminMode) ? nomVotes.find(v => v.user_id === currentUser.id) : null;

        const cardsHtml = nomNominees.map(cand => {
            const isVotedByMe = !adminMode && userVote && userVote.nominee_id === cand.id;
            const mediaHtml = renderMediaElement(cand.image_url, cand.media_type, cand.name, cand.subtitle);
            const cardRoleClass = votingDisabled ? 'admin-view-card' : 'selectable-card';

            return `
                <div
                    class="nominee-card ${cardRoleClass} ${isVotedByMe ? 'voted' : ''}"
                    data-nomination="${nom.id}"
                    data-nominee="${cand.id}">
                    ${adminMode ? `
                        <div class="admin-card-controls">
                            <button type="button" class="edit-nominee-btn" data-id="${cand.id}" data-nom-title="${escapeHtml(nom.title)}" title="Редактировать номинанта">✎</button>
                            <button type="button" class="delete-nominee-btn" data-id="${cand.id}" title="Удалить кандидата">✕</button>
                        </div>
                    ` : ''}
                    ${isVotedByMe ? '<div class="voted-ribbon">✓ ВЫБРАНО</div>' : ''}
                    <div class="square-photo-box">
                        ${mediaHtml}
                        <div class="photo-caption-overlay">
                            <div class="nominee-name">${renderNomineeName(cand.name, cand.image_url, cand.media_type)}</div>
                            ${cand.subtitle ? `<div class="nominee-subtitle">${escapeHtml(cand.subtitle)}</div>` : ''}
                        </div>
                    </div>
                </div>
            `;
        }).join('');

        const addCardHtml = adminMode ? `
            <div
                class="nominee-card add-variant-square-card"
                data-id="${nom.id}"
                data-title="${escapeHtml(nom.title)}">
                <div class="add-square-inner">
                    <div class="add-plus-emblem">+</div>
                    <div class="add-square-label">Добавить вариант</div>
                </div>
            </div>
        ` : '';

        return `
            <div class="round2-nom-block">
                <div class="round2-nom-header">
                    <h3>${escapeHtml(nom.title)}</h3>
                    ${nom.description ? `<p>${escapeHtml(nom.description)}</p>` : ''}
                </div>
                <div class="nominees-grid">
                    ${cardsHtml}${addCardHtml}
                </div>
            </div>
        `;
    }).join('');

    container.querySelectorAll('.nominee-card').forEach(card => attachInteractiveGlint(card, false));
    attachVideoPreviewListeners(container);
    hydrateAsyncThumbnails(container);

    if (!votingDisabled) {
        container.querySelectorAll('.selectable-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.video-play-btn') || e.target.closest('.nominee-name-link')) return;
                handleVote(card.dataset.nomination, card.dataset.nominee);
            });
        });
    }

    if (adminMode) {
        container.querySelectorAll('.edit-nominee-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const cand = nomineesData.find(n => String(n.id) === String(btn.dataset.id));
                if (!cand) return;
                openEditNomineeModal(cand, btn.dataset.nomTitle || '2-й раунд');
            });
        });

        container.querySelectorAll('.delete-nominee-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (!confirm('Точно удалить этого номинанта из 2-го раунда?')) return;
                await supabaseClient.from('nominees').delete().eq('id', btn.dataset.id);
                await loadAllData();
            });
        });

        container.querySelectorAll('.add-variant-square-card').forEach(card => {
            card.addEventListener('click', () => {
                document.getElementById('addNomineeForm').reset();
                document.getElementById('editNomineeId').value = '';
                document.getElementById('targetNominationId').value = card.dataset.id;
                document.getElementById('addNomineeCategoryTitle').textContent = `Категория: ${card.dataset.title}`;
                document.getElementById('nomineeModalTitle').textContent = 'Добавить номинанта';
                document.getElementById('submitNomineeBtn').textContent = 'Опубликовать сразу';
                document.getElementById('uploadStatus').textContent = '';
                openModal('addNomineeModal');
            });
        });
    }
}

function renderMediaElement(url, type, altText, subtitle = '') {
    if (!url) {
        return `<div class="nominee-placeholder">AGGY<span>AWARDS</span></div>`;
    }
    if (isVideoPlatformUrl(url)) {
        const directThumb = getDirectVideoThumbnail(url);
        return directThumb
            ? `<img src="${escapeHtml(directThumb)}" alt="${escapeHtml(altText)}" class="nominee-img" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=\\'nominee-placeholder\\'>▶<span>ВИДЕО ПО ССЫЛКЕ</span></div>'">`
            : `<div class="nominee-placeholder" data-async-thumb="${escapeHtml(url)}" data-alt="${escapeHtml(altText)}">▶<span>ВИДЕО ПО ССЫЛКЕ</span></div>`;
    }
    if (isDirectVideoUrl(url, type)) {
        return `
            <video src="${escapeHtml(url)}" class="nominee-video" muted playsinline preload="metadata"></video>
            <button
                type="button"
                class="video-play-btn"
                data-video-url="${escapeHtml(url)}"
                data-video-title="${escapeHtml(altText)}"
                data-video-subtitle="${escapeHtml(subtitle || '')}"
                title="Открыть и посмотреть видео">
                <span class="video-play-icon">▶</span>
                <span>Видео</span>
            </button>
        `;
    }
    return `<img src="${escapeHtml(url)}" alt="${escapeHtml(altText)}" class="nominee-img" loading="lazy" decoding="async" onerror="this.outerHTML='<div class=\\'nominee-placeholder\\'>♛<span>AGGY</span></div>'">`;
}

function attachVideoPreviewListeners(container) {
    container.querySelectorAll('button.video-play-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openVideoPreview(
                btn.dataset.videoUrl,
                btn.dataset.videoTitle,
                btn.dataset.videoSubtitle
            );
        });
    });
}

function openVideoPreview(url, title, subtitle) {
    if (!url) return;
    const player = document.getElementById('videoModalPlayer');
    const titleEl = document.getElementById('videoModalTitle');
    const subtitleEl = document.getElementById('videoModalSubtitle');

    titleEl.textContent = title || 'Видео номинанта';
    if (subtitle) {
        subtitleEl.textContent = subtitle;
        subtitleEl.style.display = 'block';
    } else {
        subtitleEl.textContent = '';
        subtitleEl.style.display = 'none';
    }

    player.src = url;
    player.currentTime = 0;
    openModal('videoPreviewModal');
    player.play().catch(() => {});
}

// Панель модерации предложенных номинантов для Admin
function renderAdminSuggestions() {
    const section = document.getElementById('adminSuggestionsSection');
    const grid = document.getElementById('suggestionsGrid');
    const countBadge = document.getElementById('suggestionsCount');

    if (!isAdmin()) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    countBadge.textContent = suggestionsData.length;

    if (suggestionsData.length === 0) {
        grid.innerHTML = `<div class="empty-state">Новых заявок от участников пока нет.</div>`;
        return;
    }

    grid.innerHTML = suggestionsData.map(sug => {
        const nomObj = nominationsData.find(n => n.id === sug.nomination_id);
        const nomTitle = nomObj ? nomObj.title : sug.nomination_id;
        const mediaHtml = renderMediaElement(sug.media_url, sug.media_type, sug.name, sug.subtitle);

        return `
            <div class="nominee-card">
                <div class="square-photo-box">
                    ${mediaHtml}
                    <div class="photo-caption-overlay">
                        <div class="nominee-name">${renderNomineeName(sug.name, sug.media_url, sug.media_type)}</div>
                        ${sug.subtitle ? `<div class="nominee-subtitle">${escapeHtml(sug.subtitle)}</div>` : ''}
                    </div>
                </div>
                <div class="suggestion-info-bar">
                    <div class="suggestion-meta">
                        ${escapeHtml(nomTitle)} • ${escapeHtml(sug.suggested_by_name || 'Аноним')}
                    </div>
                    <div class="admin-actions">
                        <button class="btn-approve approve-sug-btn" data-id="${sug.id}">✓ Одобрить</button>
                        <button class="btn-reject reject-sug-btn" data-id="${sug.id}">✕</button>
                    </div>
                </div>
            </div>
        `;
    }).join('');

    grid.querySelectorAll('.nominee-card').forEach(card => attachInteractiveGlint(card, false));
    attachVideoPreviewListeners(grid);
    hydrateAsyncThumbnails(grid);

    document.querySelectorAll('.approve-sug-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const sug = suggestionsData.find(s => s.id === btn.dataset.id);
            if (!sug) return;

            btn.disabled = true;
            btn.textContent = '...';

            const { error: insertErr } = await supabaseClient.from('nominees').insert({
                nomination_id: sug.nomination_id,
                name: sug.name,
                subtitle: sug.subtitle,
                image_url: sug.media_url,
                media_type: sug.media_type || 'image',
                created_by: currentUser.id
            });

            if (insertErr) {
                alert('Ошибка при одобрении: ' + insertErr.message);
                btn.disabled = false;
                return;
            }

            await supabaseClient.from('suggested_nominees').delete().eq('id', sug.id);
            await loadAllData();
        });
    });

    document.querySelectorAll('.reject-sug-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (!confirm('Удалить эту заявку?')) return;
            await supabaseClient.from('suggested_nominees').delete().eq('id', btn.dataset.id);
            await loadAllData();
        });
    });
}

// Панель модерации предложенных номинаций для Admin
function renderAdminNominationSuggestions() {
    const section = document.getElementById('adminNominationSuggestionsSection');
    const grid = document.getElementById('nomSuggestionsGrid');
    const countBadge = document.getElementById('nomSuggestionsCount');

    if (!section || !grid) return;

    if (!isAdmin()) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    countBadge.textContent = suggestedNominationsData.length;

    if (suggestedNominationsData.length === 0) {
        grid.innerHTML = `<div class="empty-state">Новых предложений по номинациям пока нет.</div>`;
        return;
    }

    grid.innerHTML = suggestedNominationsData.map(item => {
        const candidates = Array.isArray(item.candidates) ? item.candidates : [];
        const candListHtml = candidates.map(c => `<li>${escapeHtml(String(c))}</li>`).join('');

        return `
            <div class="nom-suggestion-card">
                <div class="suggestion-meta">От: ${escapeHtml(item.suggested_by_name || 'Аноним')}</div>
                <div class="nom-suggestion-title">${escapeHtml(item.title)}</div>
                <ul class="nom-suggestion-candidates">${candListHtml}</ul>
                <div class="admin-actions">
                    <button class="btn-approve approve-nom-sug-btn" data-id="${item.id}">✓ Одобрить</button>
                    <button class="btn-reject reject-nom-sug-btn" data-id="${item.id}">✕</button>
                </div>
            </div>
        `;
    }).join('');

    grid.querySelectorAll('.approve-nom-sug-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            const item = suggestedNominationsData.find(s => String(s.id) === String(btn.dataset.id));
            if (!item) return;

            btn.disabled = true;
            btn.textContent = '...';

            const newNomId = translitSlug(item.title);
            const mainNoms = getMainNominations();
            const maxSort = mainNoms.reduce((acc, n) => Math.max(acc, Number(n.sort_order) || 0), 0);

            const { error: nomErr } = await supabaseClient.from('nominations').insert({
                id: newNomId,
                title: item.title,
                description: '',
                sort_order: maxSort + 1
            });

            if (nomErr) {
                alert('Ошибка при создании номинации: ' + nomErr.message);
                btn.disabled = false;
                btn.textContent = '✓ Одобрить';
                return;
            }

            const candidates = Array.isArray(item.candidates) ? item.candidates.filter(Boolean) : [];
            if (candidates.length > 0) {
                const rows = candidates.map(name => ({
                    nomination_id: newNomId,
                    name: String(name).trim(),
                    subtitle: null,
                    image_url: null,
                    media_type: 'image',
                    created_by: currentUser.id
                }));
                const { error: candErr } = await supabaseClient.from('nominees').insert(rows);
                if (candErr) {
                    alert('Номинация создана, но кандидаты не добавились: ' + candErr.message);
                }
            }

            await supabaseClient.from('suggested_nominations').delete().eq('id', item.id);
            await loadAllData();
        });
    });

    grid.querySelectorAll('.reject-nom-sug-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
            if (!confirm('Удалить эту предложенную номинацию?')) return;
            await supabaseClient.from('suggested_nominations').delete().eq('id', btn.dataset.id);
            await loadAllData();
        });
    });
}

// Инициализация 3 обязательных полей кандидатур в форме предложения номинации
function resetSuggestNominationForm() {
    const form = document.getElementById('suggestNominationForm');
    const list = document.getElementById('suggestCandidatesList');
    const errorBox = document.getElementById('suggestNomError');
    if (!form || !list) return;

    form.reset();
    errorBox.textContent = '';
    list.innerHTML = '';

    for (let i = 1; i <= 3; i++) {
        appendCandidateInputRow(i, false);
    }
}

function appendCandidateInputRow(indexNum, removable = true) {
    const list = document.getElementById('suggestCandidatesList');
    const row = document.createElement('div');
    row.className = 'candidate-input-row';

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'suggest-candidate-input';
    input.placeholder = `Кандидатура ${indexNum}`;
    input.required = !removable;

    row.appendChild(input);

    if (removable) {
        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'remove-candidate-btn';
        removeBtn.title = 'Убрать поле';
        removeBtn.textContent = '✕';
        removeBtn.addEventListener('click', () => row.remove());
        row.appendChild(removeBtn);
    }

    list.appendChild(row);
}

// Анонимная статистика голосов по каждой номинации и верхний счётчик (только для Admin)
function renderAdminStats() {
    const section = document.getElementById('adminStatsSection');
    const grid = document.getElementById('adminStatsGrid');
    const totalBadge = document.getElementById('totalVotesCount');
    const summaryEl = document.getElementById('adminStatsSummary');
    const votersBanner = document.getElementById('adminVotersBanner');
    const votersCountEl = document.getElementById('adminVotersCount');

    if (!section || !grid) return;

    if (!isAdmin()) {
        section.style.display = 'none';
        if (votersBanner) votersBanner.style.display = 'none';
        return;
    }

    section.style.display = 'block';

    const totalVotes = votesData.length;
    const uniqueVoters = new Set(votesData.map(v => v.user_id).filter(Boolean)).size;

    if (votersBanner && votersCountEl) {
        votersBanner.style.display = 'flex';
        votersCountEl.textContent = uniqueVoters;
    }

    totalBadge.textContent = totalVotes;
    summaryEl.textContent = `Всего голосов: ${totalVotes} • Проголосовавших участников: ${uniqueVoters} (анонимная сводка без отображения, кто за кого голосовал).`;

    if (nominationsData.length === 0) {
        grid.innerHTML = `<div class="empty-state">Номинации пока не добавлены.</div>`;
        return;
    }

    grid.innerHTML = nominationsData.map(nom => {
        const nomNominees = nomineesData.filter(n => n.nomination_id === nom.id);
        const nomVotes = votesData.filter(v => v.nomination_id === nom.id);
        const nomTotal = nomVotes.length;

        const countsByNominee = new Map();
        nomVotes.forEach(v => {
            const key = String(v.nominee_id);
            countsByNominee.set(key, (countsByNominee.get(key) || 0) + 1);
        });

        const ranked = nomNominees
            .map(cand => ({
                name: cand.name,
                votes: countsByNominee.get(String(cand.id)) || 0
            }))
            .sort((a, b) => b.votes - a.votes || a.name.localeCompare(b.name, 'ru'));

        const maxVotes = ranked.length > 0 ? ranked[0].votes : 0;

        const rowsHtml = ranked.length === 0
            ? `<div class="stats-empty">Кандидатов пока нет</div>`
            : ranked.map(item => {
                const percent = nomTotal > 0 ? Math.round((item.votes / nomTotal) * 100) : 0;
                const isLeader = maxVotes > 0 && item.votes === maxVotes;
                return `
                    <div class="stats-row ${isLeader ? 'is-leader' : ''}">
                        <div class="stats-row-top">
                            <span class="stats-cand-name">${isLeader ? '♛ ' : ''}${escapeHtml(item.name)}</span>
                            <span class="stats-cand-count">${item.votes} (${percent}%)</span>
                        </div>
                        <div class="stats-bar-track">
                            <div class="stats-bar-fill" style="width: ${percent}%"></div>
                        </div>
                    </div>
                `;
            }).join('');

        return `
            <div class="stats-nomination-card">
                <div class="stats-nom-header">
                    <div class="stats-nom-title">${escapeHtml(nom.title)}</div>
                    <div class="stats-nom-total">Голосов: ${nomTotal}</div>
                </div>
                <div class="stats-list">
                    ${rowsHtml}
                </div>
            </div>
        `;
    }).join('');
}

// Список проголосовавших участников и количество их голосов (только для Admin)
function renderAdminVotersList() {
    const section = document.getElementById('adminVotersListSection');
    const grid = document.getElementById('adminVotersListGrid');
    const countBadge = document.getElementById('votersListCount');

    if (!section || !grid) return;

    if (!isAdmin()) {
        section.style.display = 'none';
        return;
    }

    section.style.display = 'block';
    countBadge.textContent = adminVotersSummary.length;

    if (adminVotersSummary.length === 0) {
        grid.innerHTML = `<div class="empty-state">Пока никто не проголосовал.</div>`;
        return;
    }

    const totalNoms = nominationsData.length;

    grid.innerHTML = adminVotersSummary.map(item => {
        const count = Number(item.votes_count) || 0;
        const countText = totalNoms > 0
            ? `${count} из ${totalNoms}`
            : `${count} ${pluralizeRu(count, 'голос', 'голоса', 'голосов')}`;

        return `
            <div class="voter-row-card">
                <span class="voter-name">♛ ${escapeHtml(item.username)}</span>
                <span class="voter-votes-pill">${countText}</span>
            </div>
        `;
    }).join('');
}

function getPosClassByOffset(offset) {
    const abs = Math.abs(offset);
    if (abs === 0) return 'pos-center';
    if (abs === 1) return 'pos-inner';
    if (abs === 2) return 'pos-edge';
    return 'pos-hidden';
}

// Рендер пула из 5 видимых статуэток (только основные номинации, без 2-го раунда)
function renderStatuettePool(disableTransition = false) {
    const track = document.getElementById('poolTrack');
    const mainNoms = getMainNominations();

    if (mainNoms.length === 0) {
        track.innerHTML = `<div class="empty-state">Номинации пока не добавлены.</div>`;
        return;
    }

    if (disableTransition) {
        track.classList.add('no-transition');
    }

    const total = mainNoms.length;
    const normalizedCenter = ((poolCenterIndex % total) + total) % total;
    const visibleOffsets = [-3, -2, -1, 0, 1, 2, 3];
    const adminMode = isAdmin();

    track.innerHTML = visibleOffsets.map((offset) => {
        const idx = ((normalizedCenter + offset) % total + total) % total;
        const nom = mainNoms[idx];
        const hasVote = (currentUser && !adminMode)
            ? votesData.some(v => v.user_id === currentUser.id && v.nomination_id === nom.id)
            : false;
        const statuetteSrc = getStatuetteSrc(nom);
        const isGrandPrix = isGrandPrixNomination(nom);
        const posClass = getPosClassByOffset(offset);

        return `
            <div class="statuette-slot ${posClass}" data-nom-id="${nom.id}" data-offset="${offset}" style="--offset: ${offset}">
                <div class="statuette-pedestal-box">
                    ${hasVote ? '<div class="statuette-vote-dot">✓ ГОЛОС</div>' : ''}
                    <img
                        src="${escapeHtml(statuetteSrc)}"
                        alt="${escapeHtml(nom.title)}"
                        class="statuette-img"
                        decoding="async"
                        onerror="if (!this.dataset.fallbackDefault) { this.dataset.fallbackDefault = '1'; this.src = '${DEFAULT_STATUETTE_FILE}'; } else { this.style.display = 'none'; this.nextElementSibling.style.display = 'flex'; }">
                    <div class="statuette-fallback" style="display: none;">
                        <div class="statuette-crown">${isGrandPrix ? '♛' : '✦'}</div>
                        <div class="statuette-plaque">${escapeHtml(nom.title)}</div>
                    </div>
                </div>
                <div class="statuette-caption-below">
                    <div class="statuette-nomination-title">${escapeHtml(nom.title)}</div>
                </div>
            </div>
        `;
    }).join('');

    track.querySelectorAll('.statuette-slot').forEach(slot => {
        const pedestal = slot.querySelector('.statuette-pedestal-box');
        if (pedestal) {
            attachInteractiveGlint(pedestal, true);
        }
        slot.addEventListener('click', () => {
            if (isPoolAnimating) return;
            if (isRound2Active && !isVotingClosed) return;
            openNominationWindow(slot.dataset.nomId);
        });
    });

    if (disableTransition) {
        void track.offsetWidth;
        track.classList.remove('no-transition');
    }
}

function shiftPool(delta) {
    const mainNoms = getMainNominations();
    if (mainNoms.length === 0 || isPoolAnimating) return;
    if (isRound2Active && !isVotingClosed) return;

    const track = document.getElementById('poolTrack');
    const slots = track.querySelectorAll('.statuette-slot');
    if (slots.length === 0) return;

    isPoolAnimating = true;

    slots.forEach(slot => {
        const currentOffset = Number(slot.dataset.offset);
        const nextOffset = currentOffset - delta;
        slot.dataset.offset = String(nextOffset);
        slot.style.setProperty('--offset', String(nextOffset));
        slot.classList.remove('pos-hidden', 'pos-edge', 'pos-inner', 'pos-center');
        slot.classList.add(getPosClassByOffset(nextOffset));
    });

    poolCenterIndex += delta;

    setTimeout(() => {
        renderStatuettePool(true);
        isPoolAnimating = false;
    }, 470);
}

function openNominationWindow(nominationId) {
    activeNominationId = nominationId;
    renderNominationModalContent(nominationId);
    openModal('nominationDropdownModal');
}

function openEditNomineeModal(cand, nomTitle) {
    const form = document.getElementById('addNomineeForm');
    form.reset();

    document.getElementById('editNomineeId').value = cand.id;
    document.getElementById('targetNominationId').value = cand.nomination_id;
    document.getElementById('nomineeName').value = cand.name || '';
    document.getElementById('nomineeSubtitle').value = cand.subtitle || '';
    document.getElementById('nomineeImage').value = cand.image_url || '';
    document.getElementById('addNomineeCategoryTitle').textContent = `Категория: ${nomTitle}`;
    document.getElementById('nomineeModalTitle').textContent = 'Редактировать номинанта';
    document.getElementById('submitNomineeBtn').textContent = 'Сохранить изменения';
    document.getElementById('uploadStatus').textContent = '';

    openModal('addNomineeModal');
}

function renderNominationModalContent(nominationId) {
    const nom = nominationsData.find(n => n.id === nominationId);
    if (!nom) return;

    const adminMode = isAdmin();
    const votingDisabled = adminMode || isVotingClosed || (isRound2Active && !isRound2Nomination(nom));
    const isGrandPrix = isGrandPrixNomination(nom);
    const nomNominees = nomineesData.filter(n => n.nomination_id === nom.id);
    const nomVotes = votesData.filter(v => v.nomination_id === nom.id);
    const userVote = (currentUser && !adminMode) ? nomVotes.find(v => v.user_id === currentUser.id) : null;

    document.getElementById('modalNominationKicker').textContent = isGrandPrix
        ? '♛ ГЛАВНЫЙ ТРОФЕЙ ЦЕРЕМОНИИ AGGY'
        : 'НОМИНАЦИЯ AGGY';
    document.getElementById('modalNominationTitle').textContent = nom.title;

    const baseDesc = nom.description || '';
    const descEl = document.getElementById('modalNominationDesc');
    if (adminMode) {
        descEl.textContent = baseDesc
            ? `${baseDesc} • Режим управления (${isVotingClosed ? 'голосование закрыто' : 'голосование отключено для Admin'})`
            : `Режим управления (${isVotingClosed ? 'голосование закрыто' : 'голосование отключено для Admin'})`;
    } else if (isVotingClosed) {
        descEl.innerHTML = `${escapeHtml(baseDesc)}<div><span class="voting-closed-badge">🔒 Голосование закрыто</span></div>`;
    } else if (isRound2Active && !isRound2Nomination(nom)) {
        descEl.innerHTML = `${escapeHtml(baseDesc)}<div><span class="voting-closed-badge">⛓️ Идёт 2-й раунд • 1-й тур закрыт</span></div>`;
    } else {
        descEl.textContent = baseDesc;
    }

    const candidateCardsHtml = nomNominees.map(cand => {
        const isVotedByMe = !adminMode && userVote && userVote.nominee_id === cand.id;
        const mediaHtml = renderMediaElement(cand.image_url, cand.media_type, cand.name, cand.subtitle);
        const cardRoleClass = votingDisabled ? 'admin-view-card' : 'selectable-card';

        return `
            <div
                class="nominee-card ${cardRoleClass} ${isVotedByMe ? 'voted' : ''}"
                data-nomination="${nom.id}"
                data-nominee="${cand.id}">
                ${adminMode ? `
                    <div class="admin-card-controls">
                        <button type="button" class="edit-nominee-btn" data-id="${cand.id}" title="Редактировать номинанта">✎</button>
                        <button type="button" class="delete-nominee-btn" data-id="${cand.id}" title="Удалить кандидата">✕</button>
                    </div>
                ` : ''}
                ${isVotedByMe ? '<div class="voted-ribbon">✓ ВЫБРАНО</div>' : ''}
                <div class="square-photo-box">
                    ${mediaHtml}
                    <div class="photo-caption-overlay">
                        <div class="nominee-name">${renderNomineeName(cand.name, cand.image_url, cand.media_type)}</div>
                        ${cand.subtitle ? `<div class="nominee-subtitle">${escapeHtml(cand.subtitle)}</div>` : ''}
                    </div>
                </div>
            </div>
        `;
    }).join('');

    const addSquareLabel = adminMode ? 'Добавить вариант' : 'Предложить вариант';
    const addSquareCardHtml = `
        <div
            class="nominee-card add-variant-square-card"
            data-id="${nom.id}"
            data-title="${escapeHtml(nom.title)}">
            <div class="add-square-inner">
                <div class="add-plus-emblem">+</div>
                <div class="add-square-label">${addSquareLabel}</div>
            </div>
        </div>
    `;

    const grid = document.getElementById('modalNomineesGrid');
    grid.innerHTML = candidateCardsHtml + addSquareCardHtml;

    grid.querySelectorAll('.nominee-card').forEach(card => attachInteractiveGlint(card, false));
    attachVideoPreviewListeners(grid);
    hydrateAsyncThumbnails(grid);

    if (!votingDisabled) {
        grid.querySelectorAll('.selectable-card').forEach(card => {
            card.addEventListener('click', (e) => {
                if (e.target.closest('.video-play-btn') || e.target.closest('.nominee-name-link')) return;
                handleVote(card.dataset.nomination, card.dataset.nominee);
            });
        });
    }

    if (adminMode) {
        grid.querySelectorAll('.edit-nominee-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                e.stopPropagation();
                const cand = nomineesData.find(n => String(n.id) === String(btn.dataset.id));
                if (!cand) return;
                openEditNomineeModal(cand, nom.title);
            });
        });

        grid.querySelectorAll('.delete-nominee-btn').forEach(btn => {
            btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (!confirm('Точно удалить этого номинанта из голосования?')) return;
                await supabaseClient.from('nominees').delete().eq('id', btn.dataset.id);
                await loadAllData();
            });
        });
    }

    grid.querySelectorAll('.add-variant-square-card').forEach(card => {
        card.addEventListener('click', () => {
            if (!currentUser) {
                openModal('authModal');
                return;
            }
            document.getElementById('addNomineeForm').reset();
            document.getElementById('editNomineeId').value = '';
            document.getElementById('targetNominationId').value = card.dataset.id;
            document.getElementById('addNomineeCategoryTitle').textContent = `Категория: ${card.dataset.title}`;
            document.getElementById('nomineeModalTitle').textContent = adminMode ? 'Добавить номинанта' : 'Предложить номинанта';
            document.getElementById('submitNomineeBtn').textContent = adminMode ? 'Опубликовать сразу' : 'Отправить на проверку Admin';
            document.getElementById('uploadStatus').textContent = '';
            openModal('addNomineeModal');
        });
    });
}

// Быстрое голосование без перезагрузки всей базы
async function handleVote(nominationId, nomineeId) {
    if (isVotingClosed) {
        alert('Голосование закрыто.');
        return;
    }

    const isR2Nom = typeof nominationId === 'string' && nominationId.endsWith('-r2');
    if (isRound2Active && !isR2Nom) {
        alert('Сейчас идёт 2-й раунд! Голосование в основных номинациях заблокировано.');
        return;
    }
    if (!isRound2Active && isR2Nom) {
        return;
    }

    if (!currentUser) {
        openModal('authModal');
        return;
    }

    if (isAdmin() || isVotingBusy) {
        return;
    }

    isVotingBusy = true;

    try {
        const existingVote = votesData.find(v => v.user_id === currentUser.id && v.nomination_id === nominationId);

        if (existingVote && existingVote.nominee_id === nomineeId) {
            const { error } = await supabaseClient.from('votes').delete().eq('id', existingVote.id);
            if (error) {
                alert('Ошибка при снятии голоса: ' + error.message);
                return;
            }
            votesData = votesData.filter(v => v.id !== existingVote.id);
        } else {
            const { data, error } = await supabaseClient
                .from('votes')
                .upsert({
                    user_id: currentUser.id,
                    nomination_id: nominationId,
                    nominee_id: nomineeId
                }, { onConflict: 'user_id,nomination_id' })
                .select('id,user_id,nomination_id,nominee_id')
                .single();

            if (error) {
                alert('Ошибка при голосовании: ' + error.message);
                return;
            }

            if (data) {
                votesData = votesData.filter(v => !(v.user_id === currentUser.id && v.nomination_id === nominationId));
                votesData.push(data);
            } else {
                await loadAllData();
                return;
            }
        }

        renderRound2Section();
        renderStatuettePool(true);
        if (activeNominationId) {
            renderNominationModalContent(activeNominationId);
        }
    } finally {
        isVotingBusy = false;
    }
}

async function uploadMediaFile(file) {
    const fileExt = file.name.split('.').pop();
    const safeFileName = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}.${fileExt}`;
    const filePath = `uploads/${safeFileName}`;

    const { error: uploadError } = await supabaseClient.storage
        .from('bgs-media')
        .upload(filePath, file);

    if (uploadError) {
        throw uploadError;
    }

    const { data } = supabaseClient.storage
        .from('bgs-media')
        .getPublicUrl(filePath);

    const mediaType = file.type.startsWith('video/') ? 'video' : 'image';
    return { url: data.publicUrl, mediaType };
}

function usernameToEmail(username) {
    const map = {
        'а':'a','б':'b','в':'v','г':'g','д':'d','е':'e','ё':'yo','ж':'zh',
        'з':'z','и':'i','й':'y','к':'k','л':'l','м':'m','н':'n','о':'o',
        'п':'p','р':'r','с':'s','т':'t','у':'u','ф':'f','х':'kh','ц':'ts',
        'ч':'ch','ш':'sh','щ':'shch','ъ':'','ы':'y','ь':'','э':'e','ю':'yu','я':'ya'
    };
    const translit = username
        .toLowerCase()
        .split('')
        .map(char => map[char] !== undefined ? map[char] : char)
        .join('')
        .replace(/[^a-z0-9._-]/g, '');

    const safeLogin = translit.length >= 2 ? translit : 'user_' + Math.abs(hashCode(username));
    return `${safeLogin}@bgs-awards.com`;
}

function hashCode(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
        hash = ((hash << 5) - hash) + str.charCodeAt(i);
        hash |= 0;
    }
    return hash;
}

function setupEventListeners() {
    const toggleRound2Btn = document.getElementById('toggleRound2Btn');
    if (toggleRound2Btn) {
        toggleRound2Btn.addEventListener('click', async () => {
            if (!isAdmin()) return;

            const nextRound2 = !isRound2Active;
            const confirmText = nextRound2
                ? 'Запустить 2-й раунд? Блок 2-го раунда откроется для всех, а основной пул номинаций заблокируется цепью.'
                : 'Отключить 2-й раунд? Блок скроется от участников, а цепь с основного пула снимется.';

            if (!confirm(confirmText)) return;

            toggleRound2Btn.disabled = true;
            try {
                const { error } = await supabaseClient
                    .from('app_settings')
                    .upsert({ key: 'round2_active', value: nextRound2 }, { onConflict: 'key' });

                if (error) throw error;

                isRound2Active = nextRound2;
                updateVotingStatusUI();
                renderRound2Section();
                if (activeNominationId) {
                    renderNominationModalContent(activeNominationId);
                }
            } catch (err) {
                alert('Ошибка при переключении 2-го раунда: ' + err.message);
            } finally {
                toggleRound2Btn.disabled = false;
            }
        });
    }

    const toggleVotingBtn = document.getElementById('toggleVotingBtn');
    if (toggleVotingBtn) {
        toggleVotingBtn.addEventListener('click', async () => {
            if (!isAdmin()) return;

            const nextClosed = !isVotingClosed;
            const confirmText = nextClosed
                ? 'Закрыть голосование? Участники не смогут голосовать и менять выбор, цепь с основного пула снимется, а блок 2-го раунда останется видимым.'
                : 'Снова открыть голосование для участников?';

            if (!confirm(confirmText)) return;

            toggleVotingBtn.disabled = true;
            try {
                const { error } = await supabaseClient
                    .from('app_settings')
                    .upsert({ key: 'voting_closed', value: nextClosed }, { onConflict: 'key' });

                if (error) throw error;

                isVotingClosed = nextClosed;
                updateVotingStatusUI();
                renderRound2Section();
                if (activeNominationId) {
                    renderNominationModalContent(activeNominationId);
                }
            } catch (err) {
                alert('Ошибка при изменении статуса голосования: ' + err.message);
            } finally {
                toggleVotingBtn.disabled = false;
            }
        });
    }

    document.getElementById('poolPrevBtn').addEventListener('click', () => {
        shiftPool(-1);
    });

    document.getElementById('poolNextBtn').addEventListener('click', () => {
        shiftPool(1);
    });

    document.getElementById('openSuggestNominationBtn').addEventListener('click', () => {
        if (isRound2Active && !isVotingClosed) return;
        if (!currentUser) {
            openModal('authModal');
            return;
        }
        resetSuggestNominationForm();
        openModal('suggestNominationModal');
    });

    document.getElementById('addCandidateFieldBtn').addEventListener('click', () => {
        const list = document.getElementById('suggestCandidatesList');
        const nextIndex = list.querySelectorAll('.candidate-input-row').length + 1;
        appendCandidateInputRow(nextIndex, true);
    });

    document.getElementById('suggestNominationForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser) return;

        const title = document.getElementById('suggestNomTitle').value.trim();
        const errorBox = document.getElementById('suggestNomError');
        const submitBtn = document.getElementById('submitSuggestNomBtn');
        errorBox.textContent = '';

        const candidates = Array.from(document.querySelectorAll('.suggest-candidate-input'))
            .map(input => input.value.trim())
            .filter(Boolean);

        if (title.length < 2) {
            errorBox.textContent = 'Введи название номинации.';
            return;
        }

        if (candidates.length < 3) {
            errorBox.textContent = 'Укажи минимум 3 кандидатуры.';
            return;
        }

        submitBtn.disabled = true;

        try {
            const senderName = currentUser.user_metadata?.username || currentUser.email.split('@')[0];
            const { error } = await supabaseClient.from('suggested_nominations').insert({
                title: title,
                candidates: candidates,
                suggested_by: currentUser.id,
                suggested_by_name: senderName
            });

            if (error) throw error;

            alert('Твоя номинация отправлена Admin на рассмотрение!');
            closeModal('suggestNominationModal');
            resetSuggestNominationForm();
            await loadAllData();
        } catch (err) {
            errorBox.textContent = 'Ошибка отправки: ' + err.message;
        } finally {
            submitBtn.disabled = false;
        }
    });

    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
            const modalOrder = ['videoPreviewModal', 'suggestNominationModal', 'addNomineeModal', 'authModal', 'nominationDropdownModal'];
            for (const modalId of modalOrder) {
                const modalEl = document.getElementById(modalId);
                if (modalEl && modalEl.classList.contains('active')) {
                    closeModal(modalId);
                    return;
                }
            }
            return;
        }
        if (document.querySelector('.modal-backdrop.active')) return;
        if (e.key === 'ArrowLeft') shiftPool(-1);
        if (e.key === 'ArrowRight') shiftPool(1);
    });

    const poolViewport = document.getElementById('poolViewport');
    let touchStartX = 0;
    poolViewport.addEventListener('touchstart', (e) => {
        touchStartX = e.changedTouches[0].clientX;
    }, { passive: true });
    poolViewport.addEventListener('touchend', (e) => {
        const diffX = e.changedTouches[0].clientX - touchStartX;
        if (Math.abs(diffX) > 45) {
            shiftPool(diffX < 0 ? 1 : -1);
        }
    }, { passive: true });

    document.querySelectorAll('.modal-close').forEach(btn => {
        btn.addEventListener('click', () => closeModal(btn.dataset.close));
    });

    document.querySelectorAll('.modal-backdrop').forEach(backdrop => {
        backdrop.addEventListener('click', (e) => {
            if (e.target === backdrop) closeModal(backdrop.id);
        });
    });

    document.getElementById('toggleAuthModeBtn').addEventListener('click', () => {
        isRegisterMode = !isRegisterMode;
        document.getElementById('authModalTitle').textContent = isRegisterMode ? 'Регистрация в Банде' : 'Вход для своих';
        document.getElementById('authSubmitBtn').textContent = isRegisterMode ? 'Создать аккаунт' : 'Войти';
        document.getElementById('authSwitchText').textContent = isRegisterMode ? 'Уже есть аккаунт?' : 'Впервые на премии?';
        document.getElementById('toggleAuthModeBtn').textContent = isRegisterMode ? 'Войти' : 'Зарегистрироваться';
        document.getElementById('authError').textContent = '';
    });

    document.getElementById('authForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawUsername = document.getElementById('authUsername').value.trim();
        const password = document.getElementById('authPassword').value;
        const errorBox = document.getElementById('authError');
        errorBox.textContent = '';

        const fakeEmail = usernameToEmail(rawUsername);

        if (isRegisterMode) {
            const { error } = await supabaseClient.auth.signUp({
                email: fakeEmail,
                password: password,
                options: { data: { username: rawUsername } }
            });
            if (error) {
                errorBox.textContent = 'Ошибка регистрации: ' + error.message;
            } else {
                closeModal('authModal');
                e.target.reset();
            }
        } else {
            const { error } = await supabaseClient.auth.signInWithPassword({
                email: fakeEmail,
                password: password
            });
            if (error) {
                errorBox.textContent = 'Неверный логин или пароль';
            } else {
                closeModal('authModal');
                e.target.reset();
            }
        }
    });

    document.getElementById('addNomineeForm').addEventListener('submit', async (e) => {
        e.preventDefault();
        if (!currentUser) return;

        const nominationId = document.getElementById('targetNominationId').value;
        const editNomineeId = document.getElementById('editNomineeId').value.trim();
        const name = document.getElementById('nomineeName').value.trim();
        const subtitle = document.getElementById('nomineeSubtitle').value.trim();
        const manualUrl = document.getElementById('nomineeImage').value.trim();
        const fileInput = document.getElementById('nomineeFile');
        const statusEl = document.getElementById('uploadStatus');
        const submitBtn = document.getElementById('submitNomineeBtn');

        submitBtn.disabled = true;

        try {
            let finalMediaUrl = manualUrl || null;
            let mediaType = 'image';
            const existingCand = editNomineeId
                ? nomineesData.find(n => String(n.id) === String(editNomineeId))
                : null;

            if (fileInput.files && fileInput.files.length > 0) {
                statusEl.textContent = 'Загрузка файла в базу AGGY...';
                const uploaded = await uploadMediaFile(fileInput.files[0]);
                finalMediaUrl = uploaded.url;
                mediaType = uploaded.mediaType;
            } else if (finalMediaUrl && (/\.(mp4|webm|ogg|mov)(\?|$)/i.test(finalMediaUrl) || isVideoPlatformUrl(finalMediaUrl))) {
                mediaType = 'video';
            } else if (existingCand && finalMediaUrl && finalMediaUrl === existingCand.image_url) {
                mediaType = existingCand.media_type || 'image';
            }

            if (editNomineeId && isAdmin()) {
                const { data, error } = await supabaseClient
                    .from('nominees')
                    .update({
                        name: name,
                        subtitle: subtitle || null,
                        image_url: finalMediaUrl,
                        media_type: mediaType
                    })
                    .eq('id', editNomineeId)
                    .select();
                if (error) throw error;
                if (!data || data.length === 0) {
                    throw new Error('База не сохранила изменения — проверь политику UPDATE (RLS) для таблицы nominees в Supabase.');
                }
            } else if (isAdmin()) {
                const { error } = await supabaseClient.from('nominees').insert({
                    nomination_id: nominationId,
                    name: name,
                    subtitle: subtitle || null,
                    image_url: finalMediaUrl,
                    media_type: mediaType,
                    created_by: currentUser.id
                });
                if (error) throw error;
            } else {
                const senderName = currentUser.user_metadata?.username || currentUser.email.split('@')[0];
                const { error } = await supabaseClient.from('suggested_nominees').insert({
                    nomination_id: nominationId,
                    name: name,
                    subtitle: subtitle || null,
                    media_url: finalMediaUrl,
                    media_type: mediaType,
                    suggested_by: currentUser.id,
                    suggested_by_name: senderName
                });
                if (error) throw error;
                alert('Твой вариант отправлен Admin на модерацию!');
            }

            closeModal('addNomineeModal');
            e.target.reset();
            document.getElementById('editNomineeId').value = '';
            await loadAllData();
        } catch (err) {
            alert('Ошибка: ' + err.message);
        } finally {
            submitBtn.disabled = false;
            statusEl.textContent = '';
        }
    });
}

function openModal(id) {
    document.getElementById(id).classList.add('active');
}

function closeModal(id) {
    const modalEl = document.getElementById(id);
    if (!modalEl) return;
    modalEl.classList.remove('active');

    if (id === 'videoPreviewModal') {
        const player = document.getElementById('videoModalPlayer');
        if (player) {
            player.pause();
            player.removeAttribute('src');
            player.load();
        }
    }
}

function escapeHtml(str) {
    if (!str) return '';
    return str.replace(/[&<>"']/g, m => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
}