'use strict';
const byId = id => document.getElementById(id);
const THEMES = ['Default', 'Dark', 'Pastel', 'Neon'];
const MODES = {
    standard: ['Standard', 'Build streaks and earn speed bonuses.'],
    ladder: ['Prize Ladder', 'Climb ten steps. Every third step is safe. No clock.'],
    stars: ['Star Hunt', 'Collect five stars. Try again as often as you like.']
};
const prizes = [0, 100, 250, 500, 750, 1000, 1500, 2500, 4000, 6000, 10000];
const graphics = NarbeGraphics.openGame('triviamaster');
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
const defaults = {
    mode:'standard', reduceMotion:motionPreference.matches, theme:'Default',
    contrast:false, sound:true, pressNext:false
};
// Only Trivia owns these display preferences. The shared managers own voice and scanning.
const preferenceKey = 'bennys-trivia-presentation-v1';
function readStore(key, fallback) {
    try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}
function readJSON(key, fallback) {
    try { return JSON.parse(readStore(key, 'null')) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
    try { localStorage.setItem(key, value); return true; } catch { return false; }
}
const preferences = readJSON(preferenceKey, {});
const settings = {...defaults};
for (const key of Object.keys(settings)) {
    if (typeof preferences[key] === typeof settings[key]) settings[key] = preferences[key];
}
if (!Object.hasOwn(MODES, settings.mode)) settings.mode = defaults.mode;
if (!THEMES.includes(settings.theme)) settings.theme = defaults.theme;

settings.gamesSource = readStore('trivia_games_source', 'ALL');
if (!['ALL','Local','Online'].includes(settings.gamesSource)) settings.gamesSource = 'ALL';
const state = {
    settings, score:0, streak:0, level:1, currentCategory:null, questions:[], currentQuestionIndex:0,
    categoryPage:0, gamePage:0, answerLocked:false, replayFeedback:false, isPaused:false,
    timers:{}, rung:0, gameStartTime:0, questionStartTime:0, activeElements:[], currentIndex:-1
};
let TRIVIA_DATA = {};
const CATS_PAGE_FIRST = 7, CATS_PAGE_OTHER = 7, GAMES_PAGE_FIRST = 7, GAMES_PAGE_OTHER = 7;
const LEVEL_THRESHOLD = 5;
const screens = document.querySelectorAll('.screen');
const scoreEl = byId('score'), streakEl = byId('streak');
const currentQEl = byId('current-q'), totalQEl = byId('total-q');
const header = byId('game-header');
function speak(text) {
    return adapter.active ? adapter.announce(text) : NarbeVoiceManager.speak(text);
}

// Questions and feedback are part of the quiz, independent of the scan-label
// preference. Hold only automatic scanning. Switch and pointer input still work.
let narration = null;
function clearNarration() {
    if (!narration) return;
    clearTimeout(narration.timer);
    narration = null;
    updateHeld();
}
function narrate(text, advance = false) {
    clearNarration();
    const current = narration = {reading:true};
    const began = performance.now();
    updateHeld();
    const ticket = speak(text);
    function settled(result) {
        if (narration !== current) return;
        const elapsed = performance.now() - began;
        // The shared voice manager may time out while a slow native voice is
        // still speaking. Give it time to finish, bounded for broken engines.
        if (result?.reason === 'timeout' && result.started &&
            window.speechSynthesis?.speaking && elapsed < 60000) {
            current.timer = setTimeout(() => settled(result), 120);
            return;
        }
        current.reading = false;
        if (!advance) return clearNarration();

        // Keep the original 1.5 s minimum and a small gap after spoken feedback.
        const gap = result?.started && ['end','timeout'].includes(result.reason) ? 400 : 0;
        const delay = Math.max(1500 - elapsed, gap);
        current.timer = setTimeout(() => {
            if (narration !== current) return;
            clearNarration();
            if (state.isPaused || !state.answerLocked || settings.pressNext) return;
            // A slower reading voice must not reduce the end-of-round bonus.
            state.gameStartTime += Math.max(0, elapsed + delay - 1500);
            nextQuestion();
        }, delay);
    }
    Promise.resolve(ticket?.finished).then(settled, () => settled());
}

function showScreen(screenId) {
    clearNarration();
    screens.forEach(s => s.classList.toggle('active', s.id === screenId));
    header.classList.toggle('hidden', screenId !== 'game-screen');
    document.body.dataset.screen = screenId;
    if (screenId === 'main-menu' || screenId === 'category-selection') resetTheme();
    const target = byId(screenId);
    target.scrollTop = 0;
    resetScanning();
    const title = target.querySelector('h1,h2');
    if (title && screenId !== 'end-screen') {
        const parts = [title.getAttribute('aria-label') || title.innerText];
        if (screenId === 'main-menu') parts.push(MODES[settings.mode][0]+' mode');
        speak(parts.join('. '));
    }
}

function applyTheme() {
    document.body.dataset.theme = settings.theme;
    document.body.classList.toggle('contrast', settings.contrast);
    document.body.classList.toggle('still', settings.reduceMotion);
    document.body.classList.add('immersive');
    if (settings.reduceMotion) byId('particles').replaceChildren();
    triviaStudio.update(settings, graphics);
}

function resetTheme() {
    document.body.style.removeProperty('--category');
}

// Sample a small local cover instead of relying on the old CDN palette script.
// Its accent is decorative only. The player's text and focus colours always win.
function applyCategoryTheme(imageUrl) {
    resetTheme();
    const category = state.currentCategory;
    const img = new Image();
    img.onload = () => {
        if (category !== state.currentCategory || !byId('game-screen').classList.contains('active')) return;
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = 8;
        const ctx = canvas.getContext('2d');
        try {
            ctx.drawImage(img, 0, 0, 8, 8);
            const data = ctx.getImageData(0, 0, 8, 8).data;
            const sum = [0,0,0];
            for (let i = 0; i < data.length; i += 4) sum.forEach((_,c) => sum[c] += data[i+c]);
            document.body.style.setProperty('--category','rgb('+sum.map(v => Math.round(v/64)).join(',')+')');
        } catch { /* Keep the default palette for opaque cross-origin media. */ }
    };
    img.src = imageUrl;
}
function updateSettingsUI() {
    const voice = NarbeVoiceManager, scan = NarbeScanManager.getSettings();
    const onOff = on => on ? 'On' : 'Off';
    byId('mode-label').textContent = MODES[settings.mode][0];
    byId('mode-summary').textContent = MODES[settings.mode][1];
    document.querySelector('.mode-btn').ariaLabel = 'Mode. '+MODES[settings.mode].join('. ');
    byId('tts-status').textContent = onOff(voice.getSettings().ttsEnabled);
    byId('voice-status').textContent = voice.getVoiceDisplayName(voice.getCurrentVoice()) || 'Default';
    byId('motion-status').textContent = onOff(settings.reduceMotion);
    byId('contrast-status').textContent = onOff(settings.contrast);
    byId('theme-status').textContent = settings.theme;
    byId('feedback-status').textContent = settings.pressNext ? 'Press Next' : 'Automatic';
    byId('effects-status').textContent = onOff(settings.sound);
    byId('quality-status').textContent = graphics.label().replace('Graphics quality: ','');
    byId('games-source-status').textContent = {ALL:'All', Local:'Saved', Online:'Built-in'}[settings.gamesSource];
    byId('speed-status').textContent = scan.scanInterval/1000+' s';
    const {scan:advance, select} = window.NarbeSwitchInput.hints();
    byId('trivia-switch-guide').textContent = window.NarbeSwitchInput.menuHint() +
        ' Pause comes after the answers. Video clues come first. ' + (scan.autoScan
          ? select + ' continues past a clue.'
          : advance + ' moves on. ' + select + ' replays a clue or chooses an answer.');
    byId('autoscan-status').textContent = scan.autoScan ? 'On · One Switch' : 'Off · Two Switches';
}
function savePreferences() {
    save(preferenceKey, JSON.stringify(settings, Object.keys(defaults)));
    updateSettingsUI();
    applyTheme();
}
const adjustments = {
    'cycle-mode'() {
        const modes = Object.keys(MODES);
        settings.mode = modes[(modes.indexOf(settings.mode)+1)%modes.length];
    },
    'toggle-tts'() { NarbeVoiceManager.toggleTTS(); },
    'cycle-voice'() { NarbeVoiceManager.cycleVoice(); },
    'toggle-motion'() { settings.reduceMotion = !settings.reduceMotion; },
    'toggle-contrast'() { settings.contrast = !settings.contrast; },
    'toggle-effects'() { settings.sound = !settings.sound; },
    'toggle-feedback'() { settings.pressNext = !settings.pressNext; },
    'cycle-quality'() { graphics.cycle(); },
    'toggle-autoscan'() { NarbeScanManager.toggleAutoScan(); },
    'cycle-speed'() { NarbeScanManager.cycleScanSpeed(); },
    'cycle-theme'() { settings.theme = THEMES[(THEMES.indexOf(settings.theme)+1)%THEMES.length]; },
    'toggle-games-source'() {
        const sources = ['ALL','Local','Online'];
        settings.gamesSource = sources[(sources.indexOf(settings.gamesSource)+1)%sources.length];
        save('trivia_games_source',settings.gamesSource);
    }
};

// Audio Manager
const audio = {
    ctx: new (window.AudioContext || window.webkitAudioContext)(),

    // level scales the tone (1 = as designed).
    playTone: function(freq, type, duration, level = 1) {
        if (!settings.sound) return;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime);

        gain.gain.setValueAtTime(0.1 * level, this.ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01 * level, this.ctx.currentTime + duration);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start();
        osc.stop(this.ctx.currentTime + duration);
    },

    playScan: () => audio.playTone(400, 'sine', 0.1), // "Bloop"
    playSelect: () => audio.playTone(600, 'square', 0.1),
    playCorrect: () => {
        audio.playTone(600, 'sine', 0.1);
        setTimeout(() => audio.playTone(800, 'sine', 0.2), 100);
        setTimeout(() => audio.playTone(1200, 'sine', 0.4), 200);
    },
    playWrong: () => {
        audio.playTone(300, 'sawtooth', 0.3);
        setTimeout(() => audio.playTone(200, 'sawtooth', 0.4), 200);
    },
    playFanfare: () => {
        // Simple arpeggio
        [440, 554, 659, 880].forEach((freq, i) => {
            // under the TTS voice (2026-12-08): level was 1
            setTimeout(() => audio.playTone(freq, 'square', 0.2, 0.68), i * 100);
        });
    }
};

// A still is part of its existing scan target. Never put a second player in
// the question or answer card, since that restarts playback on selection.
function youtubeStill(clip, className) {
    const img = document.createElement('img');
    img.alt = '';
    img.className = className;
    img.draggable = false;
    img.referrerPolicy = 'no-referrer';
    img.style.visibility = 'hidden';
    // Prefer an extracted frame for the clue over a title graphic that might
    // give away the answer. Some videos only publish a default thumbnail.
    const clue = className === 'clue-still';
    const base = 'https://i.ytimg.com/vi/' + clip.id + '/';
    const files = clue ? ['hq1.jpg','hqdefault.jpg'] : ['0.jpg'];
    if (clip.portrait) img.classList.add('short');
    function next() {
        if (files.length) {
            img.src = base + files.shift();
        } else if (clue) {
            img.remove(); // The Watch video label remains available offline.
        } else {
            const fallback = document.createElement('span');
            fallback.textContent = '▶';
            fallback.setAttribute('aria-hidden','true');
            img.replaceWith(fallback);
        }
    }
    img.onerror = () => { if (img.isConnected) next(); };
    img.onload = () => {
        if (!img.isConnected) return;
        if (img.naturalWidth <= 120 && files.length) next();
        else img.style.visibility = '';
    };
    next();
    return img;
}

// Set permissions and URL before insertion so playback starts only once.
function createPlayer(src, type, title) {
    // Keep switch focus on the game's Replay, Choose and Next actions.
    // Native fullscreen controls and embedded site links can capture a switch.
    const desktop = !!window.NarbeSwitchInput?.desktop;
    if (type === 'file') {
        const video = document.createElement('video');
        video.src = src;
        video.autoplay = video.loop = video.playsInline = true;
        video.controls = !desktop;
        if (desktop) video.inert = true;
        return video;
    }
    const frame = document.createElement('iframe');
    if (desktop) {
        frame.inert = true;
        frame.style.pointerEvents = 'none';
    }
    frame.title = title;
    frame.tabIndex = -1;
    frame.allow = desktop ? 'autoplay; encrypted-media' : 'autoplay; encrypted-media; picture-in-picture; fullscreen';
    frame.referrerPolicy = 'strict-origin-when-cross-origin';
    if (type === 'youtube') {
        const clip = youtubeClip(src);
        const url = new URL('https://www.youtube.com/embed/'+clip.id);
        url.search = new URLSearchParams({autoplay:'1',playsinline:'1',rel:'0',disablekb:'1',controls:'1'});
        if (clip.start) url.searchParams.set('start',clip.start);
        frame.classList.toggle('portrait',clip.portrait);
        frame.src = url.href;
    } else if (type === 'vimeo') {
        frame.src = 'https://player.vimeo.com/video/'+getVimeoId(src)+'?autoplay=1';
    } else {
        frame.src = 'https://drive.google.com/file/d/'+getGoogleDriveId(src)+'/preview?autoplay=1';
    }
    return frame;
}

function playLocalClip(clip, automatic) {
    const replay = byId('video-replay');
    replay.textContent = 'Replay';
    replay.ariaLabel = 'Replay video';
    delete clip.dataset.needsPlay;
    if (!automatic) clip.currentTime = 0;
    clip.play().catch(error => {
        if (!clip.isConnected || error.name === 'AbortError') return;
        // Give Select one explicit playback attempt on an autoplay refusal.
        // A failed manual attempt must still allow the next choice or answer.
        if (automatic && error.name === 'NotAllowedError') {
            clip.dataset.needsPlay = 'true';
            replay.textContent = 'Play';
            replay.ariaLabel = 'Play video';
            speak('Select to play the video.');
        } else speak('Video unavailable.');
    });
}
function replayLocalClip(onlyIfBlocked) {
    const clip = byId('popup-video-container').querySelector('video');
    if (!window.NarbeSwitchInput?.desktop || !clip || (onlyIfBlocked && !clip.dataset.needsPlay)) return false;
    playLocalClip(clip, false);
    return true;
}
function updateImagePopup(el) {
    const popup = byId('image-popup-overlay');
    const image = byId('popup-image');
    const player = byId('popup-video-container');
    const bar = byId('video-tools');
    clearTimeout(state.timers.preview);
    // Removing the only player also stops sound when stepping away, pausing or quitting.
    player.replaceChildren();
    popup.classList.add('hidden');
    player.classList.add('hidden');
    image.classList.add('hidden');
    bar.hidden = true;
    if (!el) return;

    const question = el.id === 'media-container';
    const media = question ? el.firstElementChild : el.querySelector('img.answer-img');
    if (el.dataset.videoSrc) {
        const {videoSrc,videoType,letter} = el.dataset;
        const title = question ? 'Video clue' : 'Answer '+letter;
        byId('video-choose').hidden = question;
        byId('video-choose').textContent = question ? '' : 'Choose '+letter;
        byId('video-next').textContent = question ? 'Back to quiz' : 'Next';
        byId('video-replay').textContent = 'Replay';
        byId('video-replay').ariaLabel = 'Replay '+title;
        bar.hidden = false;
        popup.classList.remove('hidden');
        player.classList.remove('hidden');
        const clip = createPlayer(videoSrc,videoType,title);
        player.append(clip);
        if (window.NarbeSwitchInput?.desktop && videoType === 'file') playLocalClip(clip, true);
        // A one-second Auto Scan interval can expire before a video answer
        // even starts. Allow a preview, then continue without requiring a choice.
        if (!question && NarbeScanManager.getSettings().autoScan) {
            input.mediaRest = true;
            updateHeld();
            state.timers.preview = setTimeout(() => {
                input.mediaRest = false;
                updateHeld();
            }, 10000);
        }
    } else if (media?.tagName === 'AUDIO') {
        if (NarbeScanManager.getSettings().autoScan) media.play().catch(()=>speak('Audio unavailable'));
    } else if (media?.tagName === 'IMG') {
        image.src = media.src;
        image.classList.remove('hidden');
        popup.classList.remove('hidden');
    }
}

// The same semantic buttons drive both scenes. Answer IDs never depend on a visual effect.
// The Hub owns Auto, Parking, Space brake, Wait for speech and the sensitivity guard.
const statusHost = document.createElement('div');
statusHost.id = 'classic-scan-status';
statusHost.hidden = true;
const input = {space:false, enter:false, brake:false, reverse:false, mediaRest:false};
let highlighted = null;
function activePanel() {
    return ['editor-warning-overlay','load-game-warning-overlay','pause-overlay']
        .map(byId).find(el => !el.classList.contains('hidden')) || document.querySelector('.screen.active');
}
function getScannables() {
    const panel = activePanel();
    if (!panel) return [];
    let items;
    if (panel === byId('game-screen')) {
        const actions = [...document.querySelectorAll('#answers-container .scannable'),byId('next-question-btn'),byId('pause-btn')];
        const clues = [...document.querySelectorAll('#question-container .scannable')];
        // Offer a video clue before its answers, including on the first Auto Scan pass.
        items = byId('media-container').dataset.videoSrc && !state.answerLocked
            ? [...clues,...actions] : [...actions,...clues];
    } else items = [...panel.querySelectorAll('.scannable')];
    return items.filter(el => !el.disabled && el.getClientRects().length);
}

function updateHeld() {
    adapter.setInputHeld(input.enter || (input.space && !input.brake) || input.mediaRest || !!narration);
}
function isReadout(element) {
    return element?.id === 'media-container' || element?.id === 'question-text-wrapper';
}
const adapter = NarbeChoiceScanAdapter.create({
    stateHost:document.body, holdThreshold:3000,
    speak:text => NarbeVoiceManager.speak(text),
    onHighlight(item, status) {
        statusHost.hidden = !status.parked;
        state.currentIndex = item?.nativeIndex ?? -1;
        const el = item?.element || null;
        if (el === highlighted) return;
        highlighted?.classList.remove('scanned');
        if (highlighted?.id === 'media-container') highlighted.querySelector('audio')?.pause();
        highlighted = el;
        input.mediaRest = isReadout(el) && NarbeScanManager.getSettings().autoScan;
        updateImagePopup(el);
        if (el) {
            el.classList.add('scanned');
            el.scrollIntoView({block:'nearest'});
            audio.playScan();
        } else if (document.activeElement?.matches('.scannable')) document.activeElement.blur();
        updateHeld();
    },
    onSelect(item) {
        if (item.element.dataset.videoSrc && replayLocalClip(true)) return;
        if (input.mediaRest && isReadout(item.element)) {
            // Auto pauses at each media/readout stop until Enter advances once.
            input.mediaRest = false;
            updateHeld();
            adapter.step(1);
            return;
        }
        if (item.element.id === 'media-container' && item.element.dataset.videoSrc) {
            updateImagePopup(item.element); // Manual Enter replays, Space moves on.
            return;
        }
        item.element.click();
    }
});
function resetScanning(options) {
    const panel = activePanel();
    if (!panel) return;
    if (statusHost.parentElement !== panel) panel.prepend(statusHost);
    let key = panel.id;
    if (panel.id === 'game-screen') key += ':' + state.currentCategory + ':' + state.currentQuestionIndex + (state.answerLocked ? ':result' : '');
    if (panel.id === 'category-selection') key += ':' + state.categoryPage;
    if (panel.id === 'game-selection') key += ':' + state.gamePage;
    // A turn or page can change while a switch is still down. Do not carry
    // that release or its reverse-scan timer into a new set of choices.
    if (adapter.context?.key !== key && (input.enter || input.space)) cancelPress();
    state.activeElements = getScannables();
    const items = state.activeElements.map((element,nativeIndex) => ({
        id:key+':'+(element.id || element.dataset.action)+':'+(element.dataset.category ?? element.dataset.index ?? element.dataset.path ?? nativeIndex),
        label:element.getAttribute('aria-label') || element.innerText.trim().replace(/\n+/g,'. ') || 'Answer',
        nativeIndex, element
    }));
    adapter.sync({key,items,statusHost},options);
}
window.classicChoice = {
    getState:()=>({...adapter.getState(),mediaRest:input.mediaRest}),
    getItems:()=>adapter.context?.items.map(({id,label})=>({id,label}))||[],sync:resetScanning
};
function cancelPress() {
    clearTimeout(state.timers.reverse);
    clearInterval(state.timers.repeat);
    input.space = input.enter = input.reverse = input.brake = false;
    adapter.cancelInput();
    updateHeld();
}
function showTriviaWarning(editor) {
    const overlay = byId(editor ? 'editor-warning-overlay' : 'load-game-warning-overlay');
    const message = (editor ? 'The Trivia Editor opens in another window and needs a mouse and keyboard.' :
        'The file picker opens to choose a custom quiz.') +
        ' Switch scanning stops there. You may need help to return to the game.';
    overlay.querySelector('p').textContent = message;
    overlay.querySelector('[data-action="' + (editor ? 'open-editor' : 'proceed-load-game') + '"]').textContent =
        editor ? 'Open Trivia Editor' : 'Choose Quiz File';
    overlay.classList.remove('hidden');
    resetScanning({fresh:true});
    const ticket = NarbeVoiceManager.speak(message, {force:true});
    NarbeChoiceScanAdapter.holdForSpeech(ticket, message);
}
function cancelTriviaWarning(e) {
    if (!['Escape','BrowserBack','Backspace'].includes(e.code)) return false;
    const panel = activePanel();
    if (!['editor-warning-overlay','load-game-warning-overlay'].includes(panel?.id)) return false;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (!e.repeat) panel.querySelector('[data-action^="cancel-"]').click();
    return true;
}
function setupEventListeners() {
    document.addEventListener('keydown',e => {
        if (cancelTriviaWarning(e)) return;
        if (!['Space','Enter','NumpadEnter'].includes(e.code)) return;
        e.preventDefault();
        if (e.repeat) return;
        if (audio.ctx.state === 'suspended') audio.ctx.resume();
        if (e.code === 'Space') {
            if (input.space) return;
            input.space = true;
            input.brake = !!adapter.brakePress();
            if (!input.brake) state.timers.reverse = setTimeout(() => {
                input.reverse = true;
                adapter.step(-1);
                state.timers.repeat = setInterval(()=>adapter.step(-1), NarbeScanManager.getScanInterval());
            }, 3000);
        } else input.enter = true;
        updateHeld();
    });
    document.addEventListener('keyup',e => {
        if (e.code === 'Space' && input.space) {
            clearTimeout(state.timers.reverse);
            clearInterval(state.timers.repeat);
            input.space = false;
            if (input.brake) adapter.brakeRelease();
            else if (!input.reverse) adapter.step(1);
            input.brake = input.reverse = false;
        } else if ((e.code === 'Enter'||e.code === 'NumpadEnter') && input.enter) {
            input.enter = false;
            adapter.select();
        } else return;
        e.preventDefault();
        updateHeld();
    });
    byId('video-replay').addEventListener('click',()=>{
        if (!replayLocalClip(false)) updateImagePopup(highlighted);
    });
    byId('video-next').addEventListener('click',()=>adapter.step(1));
    byId('video-choose').addEventListener('click',()=>{
        if (highlighted?.dataset.action === 'answer') highlighted.click();
    });
    window.addEventListener('blur',()=>{
        cancelPress();
        // A native player click must not strand the next switch inside a remote iframe.
        requestAnimationFrame(()=>{
            const frame = byId('popup-video-container').querySelector('iframe');
            if (frame && document.activeElement===frame && document.hasFocus()) byId('video-next').focus({preventScroll:true});
        });
    });
    document.addEventListener('visibilitychange',()=>{
        if (document.hidden && !byId('video-tools').hidden && !state.isPaused) togglePause();
    });
    document.addEventListener('narbe-input-cancelled',cancelPress);
    document.body.addEventListener('click', e => {
        const target = e.target.closest('.scannable');
        if (!target || !getScannables().includes(target)) return;
        if (audio.ctx.state === 'suspended') audio.ctx.resume();
        const preview = target.dataset.videoSrc && target.dataset.action === 'answer' && target !== highlighted;
        const item = adapter.context?.items.find(item=>item.element === target);
        if (item) adapter.align(item.id);
        if (preview) return; // Let a pointer user watch an answer before choosing it.
        audio.playSelect();
        const action = target.dataset.action;
        if (Object.hasOwn(adjustments,action)) {
            adjustments[action]();
            savePreferences();
            resetScanning();
            adapter.announce();
            return;
        }
        if (action === 'how-to') showScreen('instructions');
        else if (action === 'read') speak(target.innerText);
        else if (action === 'view-media') {
            const media = target.querySelector('audio');
            if (media) media.play().catch(()=>speak('Audio unavailable'));
        } else if (action === 'select-game' || action === 'show-all-games') {
            if (action === 'show-all-games') {
                settings.gamesSource = 'ALL';
                save('trivia_games_source','ALL');
                updateSettingsUI();
            }
            state.gamePage = 0; // Reset game page
            allGamesCache = []; // Clear cache to reload
            showScreen('game-selection');
            loadGamesList();
        } else if (action === 'load-game') {
            loadGameFile(target.dataset.path);
        } else if (action === 'start-category') {
            state.categoryPage = 0; // Reset page
            loadCategories();
            showScreen('category-selection');
        } else if (action === 'pause-game') {
            togglePause();
        } else if (action === 'resume') {
            togglePause();
        } else if (action === 'quit') {
            state.replayFeedback = false;
            state.isPaused = false;
            byId('pause-overlay').classList.add('hidden');
            byId('media-container').replaceChildren();
            showScreen('main-menu');
        } else if (action === 'help') {
            // Pause-menu Help item: just speak for the caregiver, do NOT close the pause overlay or change any other state
            NarbeCommunicationSpeech.help(() => NarbeVoiceManager.speak('I need help',{force:true}));
        } else if (action === 'settings') {
            // Check if coming from pause menu
            if (state.isPaused) {
                state.previousScreen = 'game-screen';
                // Hide pause overlay temporarily
                document.getElementById('pause-overlay').classList.add('hidden');
            } else {
                state.previousScreen = 'main-menu';
            }
            updateSettingsUI();
            showScreen('settings-screen');
        } else if (action === 'exit-game') {
            clearNarration();
            speak("Exiting to Hub");
            setTimeout(() => {
                if (window.parent && window.parent !== window) {
                    window.parent.postMessage({ action: 'focusBackButton' }, '*');
                } else {
                    window.location.href = '/bennyshub/index.html';
                }
            }, 500);
        } else if (action === 'back-to-menu') {
            showScreen('main-menu');
        } else if (action === 'back-to-game-select') {
            state.gamePage = 0; // Reset game page
            allGamesCache = []; // Clear cache to reload
            showScreen('game-selection');
            loadGamesList(); // Load after showing screen (async)
        } else if (action === 'settings-back') {
            if (state.previousScreen === 'game-screen') {
                // Return to game and re-open pause overlay
                showScreen('game-screen');
                document.getElementById('pause-overlay').classList.remove('hidden');
                state.isPaused = true; // Ensure paused state
                resetScanning(); // Scan pause menu items
            } else {
                showScreen('main-menu');
            }
        } else if (action === 'load-local-game') {
             const index = Number(target.dataset.index);
             const lib = readJSON('trivia_game_library',[]);
             loadGameData(lib?.[index]);
        } else if (action === 'select-category') {
            startGame(target.dataset.category);
        } else if (action === 'answer') {
            handleAnswer(target);
        } else if (action === 'next-question') {
            nextQuestion();
        } else if (action === 'open-editor-confirm') {
            showTriviaWarning(true);
        } else if (action === 'cancel-editor') {
            document.getElementById('editor-warning-overlay').classList.add('hidden');
            resetScanning();
        } else if (action === 'open-editor') {
            document.getElementById('editor-warning-overlay').classList.add('hidden');
            window.open('trivia editor/index.html', '_blank', 'noopener');
            resetScanning();
        } else if (action === 'open-load-game-warning') {
            showTriviaWarning(false);
        } else if (action === 'cancel-load-game') {
            document.getElementById('load-game-warning-overlay').classList.add('hidden');
            resetScanning();
        } else if (action === 'clear-custom-games') {
            const overlay = document.getElementById('editor-warning-overlay');
            const original = overlay.innerHTML;
            overlay.innerHTML = '<div class="pause-content"><h2>Clear saved games?</h2><p>This deletes custom games saved in this browser. This cannot be undone.</p><button class="scannable" data-action="cancel-clear">Cancel</button><button class="scannable" data-action="confirm-clear">Clear saved games</button></div>';
            const close = () => { overlay.classList.add('hidden'); overlay.innerHTML = original; resetScanning(); };
            overlay.querySelector('[data-action="cancel-clear"]').onclick = close;
            overlay.querySelector('[data-action="confirm-clear"]').onclick = () => {
                close();
                try {
                    localStorage.removeItem('trivia_game_library');
                    localStorage.removeItem('trivia_custom_games');
                } catch {
                    speak('Saved games could not be cleared.');
                    return;
                }
                TRIVIA_DATA = {};
                speak('All custom games cleared. Reloading.');
                setTimeout(() => window.location.reload(), 1000);
            };
            overlay.classList.remove('hidden');
            resetScanning();
            speak('Clear custom saved games? This cannot be undone.');
        } else if (action === 'proceed-load-game') {
            document.getElementById('load-game-warning-overlay').classList.add('hidden');
            triggerFileLoad();
            resetScanning();
        } else if (action === 'next-page') {
            const total = Object.keys(TRIVIA_DATA).length;
            let maxPage = 0;
            if (total > CATS_PAGE_FIRST) {
                maxPage = Math.ceil((total - CATS_PAGE_FIRST) / CATS_PAGE_OTHER);
            }
            state.categoryPage = state.categoryPage >= maxPage ? 0 : state.categoryPage + 1;
            loadCategories();
        } else if (action === 'prev-page') {
            const total = Object.keys(TRIVIA_DATA).length;
            let maxPage = 0;
            if (total > CATS_PAGE_FIRST) {
                maxPage = Math.ceil((total - CATS_PAGE_FIRST) / CATS_PAGE_OTHER);
            }
            state.categoryPage = state.categoryPage <= 0 ? maxPage : state.categoryPage - 1;
            loadCategories();
        } else if (action === 'next-game-page') {
            const total = allGamesCache.length;
            let maxPage = 0;
            if (total > GAMES_PAGE_FIRST) {
                maxPage = Math.ceil((total - GAMES_PAGE_FIRST) / GAMES_PAGE_OTHER);
            }
            state.gamePage = state.gamePage >= maxPage ? 0 : state.gamePage + 1;
            loadGamesList();
        } else if (action === 'prev-game-page') {
            const total = allGamesCache.length;
            let maxPage = 0;
            if (total > GAMES_PAGE_FIRST) {
                maxPage = Math.ceil((total - GAMES_PAGE_FIRST) / GAMES_PAGE_OTHER);
            }
            state.gamePage = state.gamePage <= 0 ? maxPage : state.gamePage - 1;
            loadGamesList();
        } else if (action === 'repeat-question') {
            const q = state.questions[state.currentQuestionIndex];
            narrate(q.question, state.answerLocked && !settings.pressNext);
        } else if (action === 'play-again') {
            startGame(state.currentCategory);
        }
    });
}

// Quiz titles and media paths can come from a caregiver's file. They are data, never HTML.
function appendCard(btn,name,cover,score) {
    if (cover) {
        const img = document.createElement('img');
        img.src = cover;
        img.alt = '';
        img.className = 'category-img';
        btn.append(img);
    }
    const caption = document.createElement('span');
    caption.textContent = name;
    btn.append(caption);
    if (score > 0) {
        const best = document.createElement('small');
        best.textContent = 'Best: '+score;
        btn.append(best);
    }
}
// Game Logic
// Store all games for pagination
let allGamesCache = [];
let libraryRequest = 0;
let quizRequest = 0;

// Keep this fallback in sync with the public quiz manifest. Personal collections stay on the PC.
const shippedQuizzes = ["Geography","History","Math","Pop Culture","Science","Sports","TV"];
function playableQuestion(q) {
    return typeof q?.question === 'string' && q.question.trim().length > 0 &&
        Array.isArray(q.choices) && q.choices.length > 0;
}
function playableCategories(json) {
    const source = json?.categories ?? json;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return {};
    return Object.fromEntries(Object.entries(source).filter(([label,category]) => {
        const questions = Array.isArray(category) ? category : category?.questions;
        return label.trim() && Array.isArray(questions) && questions.some(playableQuestion);
    }));
}
function savedQuizzes() {
    const records = readJSON('trivia_game_library',[]);
    if (!Array.isArray(records)) return [];
    // Retain original array indices. Skipping a draft must not open another file.
    const entries = [];
    records.forEach((game,index) => {
        if (!Object.keys(playableCategories(game)).length) return;
        entries.push({type:'local',index,name:game.meta?.title || game.name || 'Custom Game',image:game.meta?.image});
    });
    return entries;
}
async function builtInQuizzes() {
    try {
        const response = await fetch('games_manifest.json',{cache:'no-cache'});
        if (!response.ok) throw Error('Quiz list unavailable');
        const data = await response.json();
        // Older cached manifests can still contain retired collections. Only ship general quizzes.
        const allowed = new Set(shippedQuizzes.map(file=>'trivia_games/'+file+'.json'));
        const entries = data.filter(game=>allowed.has(game?.path) && game.name);
        if (entries.length) return entries.map(({name,path,image})=>({type:'online',name,path,image}));
    } catch { /* The on-disk index below also works without cover images. */ }
    return shippedQuizzes.map(file=>({
        type:'online',name:file.replaceAll('_',' '),path:'trivia_games/'+file+'.json'
    }));
}
function libraryNotice(message) {
    const note = byId('library-message');
    note.textContent = message;
    note.hidden = !message;
}
function showLibraryError(message) {
    libraryNotice(message);
    byId('game-selection').scrollTop = 0;
    speak(message);
}
async function loadGamesList() {
    const grid = byId('games-list');
    const request = ++libraryRequest;
    ++quizRequest;
    const source = settings.gamesSource;
    if (!allGamesCache.length) {
        const saved = source === 'Online' ? [] : savedQuizzes();
        const savedOnly = source === 'Local' && saved.length > 0;
        const fallback = source === 'Local' && !saved.length;
        // A saved-only preference can outlive the local library. Keep the
        // preference and show the built-ins until a playable quiz is saved.
        libraryNotice(fallback ? 'No saved quizzes yet. Showing built-in games.' : '');
        byId('header-load-file-btn').hidden = source === 'Online';
        byId('show-all-games').hidden = !savedOnly;
        grid.textContent = 'Loading games…';
        const builtIn = savedOnly ? [] : await builtInQuizzes();
        if (request !== libraryRequest) return;
        allGamesCache = [...builtIn,...saved];
    }
    grid.replaceChildren();
    const total = allGamesCache.length;
    const start = state.gamePage === 0 ? 0 : GAMES_PAGE_FIRST + (state.gamePage - 1) * GAMES_PAGE_OTHER;
    const pageGames = allGamesCache.slice(start,start+(state.gamePage===0?GAMES_PAGE_FIRST:GAMES_PAGE_OTHER));
    const pageButton = (action,label) => {
        if (total <= GAMES_PAGE_FIRST) return;
        const btn = document.createElement('button');
        btn.className = 'scannable category-card';
        btn.dataset.action = action;
        btn.textContent = label;
        grid.append(btn);
    };
    pageButton('prev-game-page','← Previous');
    for (const game of pageGames) {
        const btn = document.createElement('button');
        btn.className = 'scannable category-card';
        if (game.type === 'online') {
            btn.dataset.action = 'load-game';
            btn.dataset.path = game.path;
        } else {
            btn.dataset.action = 'load-local-game';
            btn.dataset.index = game.index;
            btn.style.border = '2px solid #4a90e2';
        }
        appendCard(btn,game.name,game.image);
        grid.append(btn);
    }
    pageButton('next-game-page','Next →');
    resetScanning();
}

function saveToLibrary(json, filename) {
    const lib = readJSON('trivia_game_library',[]);

    // Check duplicates by title or filename
    const title = json.meta?.title || filename.replace('.json', '');
    const idx = lib.findIndex(g => (g?.meta?.title === title) || (g?.name === title));

    const entry = {
        name: title,
        meta: json.meta || { title: title },
        categories: json.categories || json,
        added: Date.now()
    };

    if (idx >= 0) {
        lib[idx] = entry; // Update
    } else {
        lib.push(entry);
    }

    localStorage.setItem('trivia_game_library', JSON.stringify(lib));
    speak("Game Saved to Library");
}

function triggerFileLoad() {
    let input = document.getElementById('game-file-input');
    if (!input) {
        input = document.createElement('input');
        input.type = 'file';
        input.id = 'game-file-input';
        input.accept = '.json';
        input.style.display = 'none';
        document.body.appendChild(input);
    }

    // Always re-assign the onchange handler to ensure it fires
    input.onchange = async (e) => {
        const file = e.target.files[0];
        if (file) {
            const reader = new FileReader();
            reader.onload = async (ev) => {
                try {
                    const json = JSON.parse(ev.target.result);
                    // New Behavior: Save to Library, Validate UI
                    if (Object.keys(playableCategories(json.categories)).length) {
                        saveToLibrary(json, file.name);
                        allGamesCache = [];
                        state.gamePage = 0;
                        await loadGamesList();
                        speak("Game added successfully!");
                    } else {
                        showLibraryError('This file has no playable questions. Choose another quiz.');
                    }
                } catch (ex) {
                    showLibraryError('This file could not be loaded. Choose a quiz in JSON format.');
                }
            };
            reader.onerror = () => showLibraryError('This quiz could not be read. Choose another file.');
            reader.readAsText(file);
        }
        // Reset the input value so the same file can be selected again
        input.value = '';
    };

    input.click();
}

function loadGameData(json) {
    ++quizRequest;
    const categories = playableCategories(json);
    if (!Object.keys(categories).length) {
        showLibraryError('This quiz has no playable categories. Choose another quiz.');
        return;
    }
    TRIVIA_DATA = categories;
    state.categoryPage = 0;
    loadCategories();
    showScreen('category-selection');
}

async function loadGameFile(path) {
    const request = ++quizRequest;
    libraryNotice('Opening quiz…');
    try {
        const response = await fetch(path,{cache:'no-cache'});
        if (!response.ok) throw new Error('Failed to load game file');
        const json = await response.json();
        if (request === quizRequest && activePanel().id === 'game-selection') loadGameData(json);
        // Screen switch happens inside loadGameData now
    } catch (e) {
        if (request === quizRequest && activePanel().id === 'game-selection')
            showLibraryError('This quiz could not open. Try it again or choose another.');
    }
}

function loadCategories() {
    const grid = document.getElementById('category-grid');
    grid.innerHTML = '';
    // Sort alphabetically
    const allCategories = Object.keys(TRIVIA_DATA).sort((a, b) => a.localeCompare(b));

    let start, end;
    if (state.categoryPage === 0) {
        start = 0;
        end = CATS_PAGE_FIRST;
    } else {
        start = CATS_PAGE_FIRST + (state.categoryPage - 1) * CATS_PAGE_OTHER;
        end = start + CATS_PAGE_OTHER;
    }

    const pageCategories = allCategories.slice(start, end);

    // Load category scores
    const categoryScores = readJSON(scoreKey(),{});

    // Previous wraps to the last page.
    const prevBtn = document.createElement('button');
    prevBtn.className = 'scannable category-card';
    prevBtn.dataset.action = 'prev-page';
    prevBtn.innerHTML = '← Previous';
    if (allCategories.length > CATS_PAGE_FIRST) grid.appendChild(prevBtn);

    pageCategories.forEach(cat => {
        const btn = document.createElement('button');
        btn.className = 'scannable category-card';
        btn.dataset.action = 'select-category';
        btn.dataset.category = cat;

        appendCard(btn,cat,TRIVIA_DATA[cat]?.image,categoryScores[cat]);
        grid.appendChild(btn);
    });

    // Pagination Controls - Next (Last)
    // Skip redundant stops for a short list of categories.
    const nextBtn = document.createElement('button');
    nextBtn.className = 'scannable category-card';
    nextBtn.dataset.action = 'next-page';
    nextBtn.innerHTML = 'Next →';
    if (allCategories.length > CATS_PAGE_FIRST) grid.appendChild(nextBtn);

    resetScanning();
}

/* Helper Functions for Question Usage Tracking */
function getQuestionUsage() {
    return readJSON('trivia_question_usage',{});
}

function updateQuestionUsage(questionsToUpdate) {
    const usage = getQuestionUsage();
    questionsToUpdate.forEach(q => {
        if (q.question) {
            const key = q.question.trim();
            usage[key] = (usage[key] || 0) + 1;
        }
    });
    save('trivia_question_usage', JSON.stringify(usage));
}

function startGame(category) {
    state.currentCategory = category;

    // Handle new structure (Object vs Array)
    let catData = TRIVIA_DATA[category];
    let catImage = null;

    if (catData && !Array.isArray(catData)) {
        if (catData.image) catImage = catData.image;
        catData = catData.questions;
    }

    // Apply Theme from Image
    if (catImage) {
        applyCategoryTheme(catImage);
    } else {
        resetTheme();
    }

    // Deduplicate questions based on question text
    const uniqueQuestions = [];
    const seenQuestions = new Set();

    if (catData && Array.isArray(catData)) {
        catData.forEach(q => {
            if (playableQuestion(q) && !seenQuestions.has(q.question)) {
                seenQuestions.add(q.question);
                uniqueQuestions.push(q);
            }
        });
    }

    // --- NEW LOGIC: Usage Balanced Shuffle ---
    const usageData = getQuestionUsage();
    const usageGroups = Object.create(null);

    uniqueQuestions.forEach(q => {
        const key = q.question.trim();
        const count = Number(usageData[key]) || 0;
        if (!usageGroups[count]) usageGroups[count] = [];
        usageGroups[count].push(q);
    });

    let balancedQuestions = [];
    // Sort usage counts ascending (0, 1, 2...)
    const counts = Object.keys(usageGroups).sort((a,b) => parseInt(a) - parseInt(b));

    counts.forEach(c => {
        const group = usageGroups[c];
        // Shuffle within the group
        for (let i = group.length - 1; i > 0; i--) {
            const j = Math.floor(Math.random() * (i + 1));
            [group[i], group[j]] = [group[j], group[i]];
        }
        balancedQuestions = balancedQuestions.concat(group);
    });

    state.questions = balancedQuestions;
    // -----------------------------------------

    const limit = {standard:20,ladder:10,stars:5}[settings.mode];
    state.questions = state.questions.slice(0, limit);
    if (!state.questions.length) { speak('No questions here. Choose another category.'); return; }
    state.rung = 0;
    state.level = 1;
    state.answerLocked = state.replayFeedback = false;

    // Track usage for selected questions
    updateQuestionUsage(state.questions);

    state.score = 0;
    state.streak = 0;
    state.currentQuestionIndex = 0;
    state.gameStartTime = Date.now();

    updateHUD();
    showScreen('game-screen');
    loadQuestion();
}

function loadQuestion() {
    if (state.currentQuestionIndex >= state.questions.length) {
        byId('media-container').replaceChildren();
        endGame();
        return;
    }

    byId('feedback').hidden = byId('next-question-btn').hidden = true;
    const q = state.questions[state.currentQuestionIndex];
    document.getElementById('question-text').innerText = q.question;

    // Handle Media
    const mediaContainer = document.getElementById('media-container');
    mediaContainer.replaceChildren();
    delete mediaContainer.dataset.videoSrc;
    delete mediaContainer.dataset.videoType;
    mediaContainer.classList.remove('scannable');
    mediaContainer.removeAttribute('aria-label');

    if (typeof q.media?.src === 'string' && q.media.src) {
        mediaContainer.classList.add('scannable');
        mediaContainer.setAttribute('aria-label', 'Question Media');
        let mediaEl;
        if (q.media.type === 'image') {
            mediaEl = document.createElement('img');
            mediaEl.src = q.media.src;
            mediaEl.className = 'question-media';
        } else if (q.media.type === 'audio') {
            mediaEl = document.createElement('audio');
            mediaEl.src = q.media.src;
            mediaEl.controls = true;
            mediaEl.className = 'question-media';
            // Auto-play audio if desired, or let user play
            // mediaEl.autoplay = true;
        } else if (q.media.type === 'video' || youtubeClip(q.media.src)) {
            const src = q.media.src;
            const clip = youtubeClip(src);
            const type = clip ? 'youtube' : getVimeoId(src) ? 'vimeo' : getGoogleDriveId(src) ? 'gdrive' : 'file';
            mediaContainer.dataset.videoSrc = src;
            mediaContainer.dataset.videoType = type;
            mediaContainer.setAttribute('aria-label','Watch video clue');
            if (clip) mediaContainer.append(youtubeStill(clip,'clue-still'));
            mediaEl = document.createElement('span');
            mediaEl.className = 'watch-label';
            mediaEl.textContent = 'Watch video';
        }

        if (mediaEl) {
            mediaContainer.appendChild(mediaEl);
        }
    }

    const container = document.getElementById('answers-container');
    container.innerHTML = '';

    // Create array of choice objects with correctness flag
    // User specified that the first answer in the list is always the correct one
    let choices = q.choices.map((choice, index) => {
        let text = choice;
        let image = null;

        if (typeof choice === 'object' && choice !== null) {
            text = choice.text;
            image = choice.image;
        }

        return {
            text: text,
            image: image,
            isCorrect: index === 0
        };
    });

    // Shuffle choices
    choices.sort(() => Math.random() - 0.5);

    choices.forEach((choiceObj, index) => {
        const btn = document.createElement('button');
        btn.className = 'scannable answer-btn';
        btn.dataset.action = 'answer';
        btn.dataset.isCorrect = choiceObj.isCorrect;

        const letter = String.fromCharCode(65+index);
        btn.dataset.letter = letter;
        btn.dataset.index = index;
        btn.ariaLabel = letter + (choiceObj.text ? '. '+choiceObj.text : '. Media');
        const uri = choiceObj.image;
        if (typeof uri === 'string' && uri) {
            const yt = youtubeClip(uri), vm = getVimeoId(uri), drive = getGoogleDriveId(uri);
            const video = yt || vm || drive || /\.(mp4|webm|ogg)$/i.test(uri);
            if (video) {
                btn.dataset.videoSrc = uri;
                btn.dataset.videoType = yt ? 'youtube' : vm ? 'vimeo' : drive ? 'gdrive' : 'file';
            }
            if (yt) {
                btn.append(youtubeStill(yt,'answer-img'));
            } else if (video) {
                const icon = document.createElement('span');
                icon.textContent = '▶';
                btn.append(icon);
            } else {
                const thumbnail = document.createElement('img');
                thumbnail.src = uri;
                thumbnail.alt = '';
                thumbnail.className = 'answer-img';
                btn.append(thumbnail);
            }
            btn.classList.add('has-image');
        }
        if (choiceObj.text) {
            const span = document.createElement('span');
            span.className = 'answer-text';
            span.textContent = choiceObj.text;
            btn.append(span);
        }
        container.append(btn);
    });
    currentQEl.textContent = state.currentQuestionIndex+1;
    totalQEl.textContent = state.questions.length;
    state.answerLocked = false;
    state.questionStartTime = Date.now();
    adjustQuestionFontSize();
    resetScanning();
    narrate(q.question);
}
function animateScoreUpdate(points) {
    const hud = document.getElementById('score-display');
    const floatEl = document.createElement('div');
    floatEl.className = 'score-float';
    floatEl.innerText = `+${points}`;
    hud.appendChild(floatEl);

    setTimeout(() => floatEl.remove(), 1000);
}

// Visual Effects
function triggerConfetti() {
    const colors = ['#f3ac4a','#ffe97a','#7bffff','#fff5cf','#9a85ff'];
    for (let i = 0; i < 24; i++) {
        const conf = document.createElement('div');
        conf.className = 'confetti';
        conf.style.left = Math.random() * 100 + 'vw';
        conf.style.backgroundColor = colors[Math.floor(Math.random() * colors.length)];
        conf.style.animationDuration = (Math.random() * 2 + 1) + 's';
        document.getElementById('particles').appendChild(conf);

        setTimeout(() => conf.remove(), 3000);
    }
}

function youtubeClip(src) {
    let url;
    try { url = new URL(src); } catch { return null; }
    if (!/^https?:$/.test(url.protocol)) return null;
    const [,kind,part] = url.pathname.split('/');
    let id;
    if (/^(www\.)?youtu\.be$/.test(url.hostname)) id = kind;
    else if (/(^|\.)youtube(-nocookie)?\.com$/.test(url.hostname)) {
        id = ['shorts','embed','v','live'].includes(kind) ? part : url.searchParams.get('v');
    }
    if (!id || !/^[\w-]{11}$/.test(id)) return null;
    const t = url.searchParams.get('start') || url.searchParams.get('t') || '';
    const time = /^(?:(\d+)h)?(?:(\d+)m)?(\d+)?s?$/.exec(t);
    const start = time ? (+time[1]||0)*3600 + (+time[2]||0)*60 + (+time[3]||0) : 0;
    return {id, portrait:kind==='shorts', start:Number.isSafeInteger(start) ? start : 0};
}

function getVimeoId(url) {
    const regExp = /vimeo\.com\/(?:channels\/(?:\w+\/)?|groups\/(?:[^\/]*)\/videos\/|album\/(?:\d+)\/video\/|video\/|)(\d+)(?:$|\/|\?)/;
    const match = url.match(regExp);
    return match ? match[1] : null;
}

function getGoogleDriveId(url) {
    const regExp = /\/file\/d\/([a-zA-Z0-9_-]+)\/|\?id=([a-zA-Z0-9_-]+)/;
    const match = url.match(regExp);
    return match ? (match[1] || match[2]) : null;
}

function handleAnswer(btn) {
    if (state.answerLocked || state.isPaused || btn.disabled) return;
    const buttons = Array.from(document.querySelectorAll('.answer-btn'));
    const right = buttons.find(b=>b.dataset.isCorrect === 'true');
    const correct = btn === right;
    const feedback = byId('feedback-message');
    byId('feedback').hidden = false;
    if (!correct && settings.mode === 'stars') {
        // This mode is intentionally untimed. One miss removes just that answer.
        btn.classList.add('wrong');
        btn.disabled = true;
        audio.playWrong();
        resetScanning();
        feedback.textContent = 'Try again. Your stars are safe.';
        narrate(feedback.textContent);
        return;
    }

    state.answerLocked = true;
    byId('media-container').querySelectorAll('audio,video').forEach(el=>el.pause());
    right.classList.add('correct');
    if (!correct) btn.classList.add('wrong');
    buttons.forEach(button => button.disabled = true);
    if (correct) {
        state.streak++;
        audio.playCorrect();
    } else {
        audio.playWrong();
        state.streak = 0;
    }
    const formerScore = state.score;
    let message = correct ? 'Correct!' : 'Answer: '+right.ariaLabel;
    if (settings.mode === 'ladder') {
        state.rung = correct ? state.rung + 1 : Math.floor(state.rung/3)*3;
        state.score = prizes[state.rung];
        message += ' · '+state.score.toLocaleString()+' points';
        if (correct && state.rung%3===0) { message += ' locked in'; audio.playFanfare(); }
    } else if (settings.mode === 'stars') {
        state.score++;
        message = 'Star earned! '+state.score+' of '+state.questions.length;
    } else if (correct) {
        // Preserve Standard's legacy scoring, streak multiplier and time bonuses.
        const elapsed = (Date.now()-state.questionStartTime)/1000;
        let points = elapsed < 5 ? 150 : elapsed < 10 ? 120 : 100;
        points *= Math.min(state.streak,5);
        if (state.streak % LEVEL_THRESHOLD === 0) {
            points += 500 * ++state.level;
            audio.playFanfare();
            message += ' Level up!';
        }
        state.score += points;
        message += ' +'+points+' points';
    }
    if (state.score > formerScore && !settings.reduceMotion) animateScoreUpdate(state.score-formerScore);
    if (correct && !settings.reduceMotion) triggerConfetti();
    triviaStudio.result(correct);
    feedback.textContent = message;
    updateHUD();
    const next = byId('next-question-btn');
    next.hidden = !settings.pressNext;
    next.textContent = state.currentQuestionIndex+1===state.questions.length ? 'See Results' : 'Next Question';
    resetScanning();
    narrate(message, !settings.pressNext);
}
function nextQuestion() {
    if (!state.answerLocked || state.isPaused) return;
    clearNarration();
    state.replayFeedback = false;
    state.currentQuestionIndex++;
    loadQuestion();
}
function scoreKey() {
    return settings.mode === 'standard' ? 'trivia_category_scores' : 'trivia_category_scores_'+settings.mode;
}
function endGame() {
    let timeBonus = 0;
    if (settings.mode === 'standard') {
        const saved = state.questions.length*30 - (Date.now()-state.gameStartTime)/1000;
        timeBonus = Math.max(0,Math.floor(saved/10)*10);
        state.score += timeBonus;
        const highscores = readJSON('trivia_highscores', []);
        if (Array.isArray(highscores)) {
            highscores.push({ score: state.score, date: new Date().toLocaleDateString() });
            highscores.sort((a,b) => b.score-a.score);
            save('trivia_highscores',JSON.stringify(highscores.slice(0,5)));
        }
    }
    const scores = readJSON(scoreKey(), {});
    const best = Number(scores[state.currentCategory]) || 0;
    const record = state.score > best;
    if (record) save(scoreKey(),JSON.stringify({...scores,[state.currentCategory]:state.score}));
    const stars = settings.mode === 'stars', perfect = state.rung === state.questions.length;
    const title = stars ? 'All stars collected!' : perfect ? 'Top prize!' : 'Round complete!';
    const final = state.score.toLocaleString()+(stars ? ' stars' : ' points');
    byId('result-title').textContent = title;
    byId('result-label').textContent = MODES[settings.mode][0]+' · '+state.currentCategory;
    byId('final-score').textContent = final;
    byId('new-highscore-msg').textContent = (record ? 'New best!' : 'Best so far: '+best.toLocaleString())+
        (timeBonus ? ' · Includes '+timeBonus+' bonus points' : '');
    showScreen('end-screen');
    audio.playFanfare();
    narrate(title+' '+final+(record ? '. New best.' : ''));
}

function updateHUD() {
    const ladder = settings.mode === 'ladder', stars = settings.mode === 'stars';
    scoreEl.textContent = state.score.toLocaleString();
    byId('score-label').textContent = ladder ? 'Prize' : stars ? 'Stars' : 'Score';
    byId('streak-label').textContent = ladder ? 'Safe at' : stars ? 'Goal' : 'Streak';
    streakEl.textContent = ladder ? prizes[Math.floor(state.rung/3)*3].toLocaleString()
        : stars ? state.questions.length : state.streak;
    byId('round-mode').textContent = MODES[settings.mode][0];
    byId('round-category').textContent = state.currentCategory;
    const track = byId('track');
    track.hidden = !(ladder || stars);
    track.replaceChildren();
    if (track.hidden) return;
    for (let step = 1; step <= state.questions.length; step++) {
        const slot = document.createElement('span');
        const safe = step%3===0 && ladder, reached = step <= (stars ? state.score : state.rung);
        slot.textContent = stars ? reached ? '★' : '☆' : prizes[step].toLocaleString();
        slot.classList.toggle('earned',reached);
        slot.classList.toggle('safe',safe);
        slot.ariaLabel = (stars?'Star '+step:prizes[step]+' points')+(reached?', earned':'')+(safe?', safe step':'');
        track.append(slot);
    }
    track.classList.toggle('stars',stars);
}

function togglePause() {
    state.isPaused = !state.isPaused;
    byId('pause-overlay').classList.toggle('hidden',!state.isPaused);
    if (state.isPaused) {
        byId('media-container').querySelectorAll('audio,video').forEach(el=>el.pause());
        state.replayFeedback = state.answerLocked && !!narration?.reading && NarbeVoiceManager.getSettings().ttsEnabled;
        clearNarration();
        state.pausedAt = Date.now();
        resetScanning();
        speak('Game Paused');
        return;
    }
    // Settings and requests for help must not cost the player a speed bonus.
    const paused = Date.now()-state.pausedAt;
    state.gameStartTime += paused;
    state.questionStartTime += paused;
    if (state.answerLocked) {
        byId('next-question-btn').hidden = !settings.pressNext;
        if (state.replayFeedback && NarbeVoiceManager.getSettings().ttsEnabled) {
            state.replayFeedback = false;
            resetScanning();
            narrate(byId('feedback-message').textContent, !settings.pressNext);
            return;
        }
        if (!settings.pressNext) return nextQuestion();
    }
    resetScanning();
    speak('Game Resumed');
}

function start() {
    setupEventListeners();
    updateSettingsUI();
    applyTheme();
    showScreen('main-menu');
    NarbeScanManager.subscribe(() => {
        if (!NarbeScanManager.getSettings().autoScan) input.mediaRest = false;
        updateHeld();
        updateSettingsUI();
        resetScanning();
    });
    graphics.subscribe(() => { applyTheme(); updateSettingsUI(); });
    NarbeVoiceManager.onSettingsChange(updateSettingsUI);
    window.addEventListener('resize', adjustQuestionFontSize);
}
function adjustQuestionFontSize() {
    const title = byId('question-text');
    title.classList.toggle('long', title.innerText.length > 80);
}
start();
