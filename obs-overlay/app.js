/**
 * DualShock 4 OBS overlay: WebSocket client, capture-delay buffer, simulator, presets, input history.
 * Drawing lives in retro.js.
 */
(function () {
  'use strict';

  const config = { delayMs: 0, deadzone: 0.06, deviceKind: null, shadow: 0, fps: 60, trigger: 'level', bulge: true, squish: false, names: true, opacity: 100, calm: false, theme: 'default', trail: false, autohide: false, hideAfter: 8, shake: false, history: false, sound: false, soundUp: true, volume: 40 };
  // Every look field: what the bridge stores, what Export and presets save, and what this browser remembers.
  const LOOK_KEYS = ['style', 'coat', 'tone', 'layout', 'pad', 'controller', 'source', 'shadow', 'fps', 'trigger', 'bulge', 'squish', 'names', 'opacity', 'calm', 'theme', 'trail', 'autohide', 'hideAfter', 'shake', 'history', 'sound', 'soundUp', 'volume'];
  const DEFAULT_LOOK = { style: 'classic', coat: 'pumpkin', tone: 'default', layout: 'normal', pad: true, controller: 'auto', source: 'auto', shadow: 0, fps: 60, trigger: 'level', bulge: true, squish: false, names: true, opacity: 100, calm: false, theme: 'default', trail: false, autohide: false, hideAfter: 8, shake: false, history: false, sound: false, soundUp: true, volume: 40 };
  const snapshot = () => Object.fromEntries(LOOK_KEYS.map((k) => [k, config[k]]));
  const storeKey = (k) => 'pad' + k[0].toUpperCase() + k.slice(1);
  const stateQueue = []; // FIFO buffer that delays input to match capture-card lag
  let lastActive = performance.now(); // last time a button or stick or trigger moved (auto-hide counts from here)

  const $ = (id) => document.getElementById(id);
  const statusBadge = $('connectionStatus');
  const statusText = $('statusText');
  const settingsPanel = $('settingsPanel');
  const delayInput = $('delayInput');
  const delayVal = $('delayVal');
  const deadzoneInput = $('deadzoneInput');
  const deadzoneVal = $('deadzoneVal');
  const simulatorToggle = $('simulatorToggle');
  const mashToggle = $('mashToggle');
  const shakePreviewBtn = $('shakePreviewBtn');
  const styleInput = $('styleInput');
  const coatInput = $('coatInput');
  const coatRow = $('coatRow');
  const toneInput = $('toneInput');
  const toneRow = $('toneRow');
  const themeInput = $('themeInput');
  const layoutInput = $('layoutInput');
  const padToggle = $('padToggle');
  const padLabel = $('padLabel');
  const controllerInput = $('controllerInput');
  const sourceInput = $('sourceInput');
  const shadowInput = $('shadowInput');
  const shadowVal = $('shadowVal');
  const stageCanvas = $('retroCanvas');
  const fpsInput = $('fpsInput');
  const fpsVal = $('fpsVal');
  const opacityInput = $('opacityInput');
  const opacityVal = $('opacityVal');
  const hideAfterInput = $('hideAfterInput');
  const hideAfterVal = $('hideAfterVal');
  const volumeInput = $('volumeInput');
  const volumeVal = $('volumeVal');
  const squeezeToggle = $('squeezeToggle');
  const bulgeToggle = $('bulgeToggle');
  const squishToggle = $('squishToggle');
  const namesToggle = $('namesToggle');
  const hideAfterRow = $('hideAfterRow');
  const historyBox = $('history');
  const statLine = $('statLine');

  // Segmented buttons mirror each <select data-seg>: the select stays the source of truth.
  const COAT_DOT = {
    pumpkin: '#d9822b', shadow: '#2b2b33', snowball: '#e6e6ee', smokey: '#7d8794', mittens: '#e3d2b2',
    redfox: '#d9651e', snowfox: '#eef2f7', silverfox: '#8f98a6', fennec: '#e8c9a0',
    golden: '#d9a24a', chocolate: '#7a4a2e', husky: '#9aa5b5', corgi: '#e0903c',
    greywolf: '#6c7a8e', blackwolf: '#2e3140', whitewolf: '#e3e9f1', timberwolf: '#8a6d4f'
  };
  // The names shown on the coat buttons.
  const COAT_SETS = window.RetroPad.coats; // retro.js owns the list: each furry style's coats, the first being its default
  const COAT_NAME = { pumpkin: 'Pumpkin', shadow: 'Shadow', snowball: 'Snowball', smokey: 'Smokey', mittens: 'Mittens', redfox: 'Red', snowfox: 'Snow', silverfox: 'Silver', fennec: 'Fennec', golden: 'Golden', chocolate: 'Chocolate', husky: 'Husky', corgi: 'Corgi', greywolf: 'Grey', blackwolf: 'Black', whitewolf: 'White', timberwolf: 'Timber' };
  let coatMemory = {};
  try { coatMemory = JSON.parse(localStorage.getItem('padCoats')) || {}; } catch (e) { /* storage blocked or never saved */ }
  const coatStyleOf = (coat) => Object.keys(COAT_SETS).find((st) => COAT_SETS[st].includes(coat));
  coatInput.replaceChildren(...Object.values(COAT_SETS).flat().map((c) => new Option(COAT_NAME[c], c)));
  const segSelects = [...document.querySelectorAll('select[data-seg]')];
  segSelects.forEach((sel) => {
    const box = document.createElement('div');
    box.className = `seg ${sel.dataset.seg}`;
    box.setAttribute('role', 'radiogroup');
    const lbl = sel.closest('.field').querySelector('.lbl');
    lbl.id = lbl.id || `${sel.id}Label`;
    box.setAttribute('aria-labelledby', lbl.id);
    [...sel.options].forEach((o) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.v = o.value;
      btn.hidden = false;
      btn.setAttribute('role', 'radio');
      if (sel.dataset.seg) { // a tiny portrait: one per style, or this style's animal in each coat colour
        const coat = COAT_DOT[o.value] ? ` style="--coat:${COAT_DOT[o.value]}"` : '';
        btn.innerHTML = `<svg viewBox="0 0 16 14" aria-hidden="true"${coat}><use href="#face-${coatStyleOf(o.value) || o.value}"/></svg>`;
      }
      btn.append(o.textContent);
      btn.addEventListener('click', () => {
        if (sel.value !== o.value) { sel.value = o.value; sel.dispatchEvent(new Event('change')); }
      });
      box.append(btn);
    });
    sel.after(box);
    sel.hidden = true;
    sel.seg = box;
  });
  const syncSegs = () => segSelects.forEach((sel) => [...sel.seg.children].forEach((b) => {
    b.setAttribute('aria-checked', b.dataset.v === sel.value);
    if (sel === coatInput) b.hidden = !(COAT_SETS[config.style] || []).includes(b.dataset.v); // only this style's coats
  }));

  // Status badge: bridge link, then whether the PS4 is actually sending.
  const link = { bridge: false, ps4: false, local: null, active: null };
  function showStatus() {
    statusBadge.classList.toggle('connected', link.bridge && (link.ps4 || link.active === 'local' || simulatorToggle.checked));
    statusText.textContent = !link.bridge ? 'Bridge offline'
      : simulatorToggle.checked ? (mashToggle.checked ? 'Button mash' : 'Test mode')
      : link.active === 'local' ? `Controller: ${link.local.name}`
      : link.ps4 ? 'PS4 live' : 'Waiting for PS4';
  }

  function setDelay(ms) {
    config.delayMs = ms;
    delayInput.value = ms;
    delayVal.textContent = `${ms} ms`;
    updateSummaries();
  }

  // One look = style + coat/tone + layout + touchpad + controller type. applyLook merges a partial change and redraws.
  // Controller type 'auto' follows the connected pad (PlayStation pads and "no pad" -> PlayStation look, anything else -> Xbox look).
  const effectiveController = () => (config.controller !== 'auto' ? config.controller : ['playstation', null].includes(config.deviceKind) ? 'ps' : 'xbox');
  function applyLook(patch) {
    const l = { ...snapshot(), ...patch };
    config.style = ['fine', 'bun', 'cat', 'fox', 'dog', 'wolf'].includes(l.style) ? l.style : 'classic';
    const coats = COAT_SETS[config.style] || COAT_SETS.cat;
    // A coat from another style falls back to the coat this style had last time (kept in this browser), else its first.
    config.coat = coats.includes(l.coat) ? l.coat : coats.includes(coatMemory[config.style]) ? coatMemory[config.style] : coats[0];
    if (COAT_SETS[config.style] && coatMemory[config.style] !== config.coat) {
      coatMemory[config.style] = config.coat;
      try { localStorage.setItem('padCoats', JSON.stringify(coatMemory)); } catch (e) { /* storage blocked */ }
    }
    config.tone = l.tone === 'midnight' ? 'midnight' : 'default';
    config.layout = l.layout === 'wide' ? 'wide' : 'normal';
    config.pad = l.pad !== false && l.pad !== 'false' && l.pad !== '0';
    config.controller = ['ps', 'xbox'].includes(l.controller) ? l.controller : 'auto';
    config.source = ['ps4', 'local'].includes(l.source) ? l.source : 'auto'; // bridge-side: which input to show
    config.trigger = l.trigger === 'squeeze' ? 'squeeze' : 'level'; // L2/R2 look: level meter with readout, or squeeze
    config.bulge = l.bulge !== false && l.bulge !== 'false'; // Bun / Cat only: squeezed triggers bulge out (on by default)
    config.squish = l.squish === true || l.squish === 'true'; // Bun / Cat only: pressed buttons squish and bulge (off by default)
    config.names = l.names !== false && l.names !== 'false'; // button names on the controller: LT / RT or L2 / R2 (on by default)
    config.calm = l.calm === true || l.calm === 'true'; // no motion at all
    config.theme = ['contrast', 'night', 'pastel'].includes(l.theme) ? l.theme : 'default';
    config.trail = l.trail === true || l.trail === 'true'; // faint dots behind the stick caps
    config.autohide = l.autohide === true || l.autohide === 'true'; // fade out after a quiet spell
    config.shake = l.shake === true || l.shake === 'true'; // optional: a hard shake makes the pad bounce (off by default)
    setHideAfter(Math.min(60, Math.max(2, Math.round(Number(l.hideAfter) || 8)))); // seconds of no input before that fade, 2-60
    config.history = l.history === true || l.history === 'true'; // last few presses in the corner
    config.sound = l.sound === true || l.sound === 'true'; // a click sound for every button press (off by default)
    config.soundUp = l.soundUp !== false && l.soundUp !== 'false'; // the quiet tick on release (on by default)
    setVolume(Math.min(100, Math.max(0, Math.round(l.volume == null ? 40 : Number(l.volume) || 0))));
    setShadow(Math.min(100, Math.max(0, Math.round(Number(l.shadow) || 0))));
    setFps(Math.min(60, Math.max(5, Math.round(Number(l.fps) || 60))));
    setOpacity(Math.min(100, Math.max(10, Math.round(Number(l.opacity) || 100))));
    const ctrl = effectiveController();
    styleInput.value = config.style; coatInput.value = config.coat; toneInput.value = config.tone; themeInput.value = config.theme;
    layoutInput.value = config.layout; controllerInput.value = config.controller; sourceInput.value = config.source; padToggle.checked = config.pad; squeezeToggle.checked = config.trigger === 'squeeze'; bulgeToggle.checked = config.bulge; squishToggle.checked = config.squish; namesToggle.checked = config.names;
    document.querySelectorAll('input[data-look]').forEach((el) => { el.checked = !!config[el.dataset.look]; });
    coatRow.hidden = !COAT_SETS[config.style];
    hideAfterRow.hidden = !config.autohide;
    toneRow.hidden = config.style !== 'fine';
    padLabel.textContent = ctrl === 'xbox' ? 'Guide button' : 'Touchpad';
    syncSegs();
    window.RetroPad.setStyle(config.style, config.coat, config.tone, config.layout, config.pad, ctrl, config.trigger, config.bulge, config.squish, config.names, { calm: config.calm, theme: config.theme, trail: config.trail });
    try { for (const k of LOOK_KEYS) localStorage.setItem(storeKey(k), config[k]); } catch (e) { /* storage blocked */ }
    if (!config.history) historyBox.hidden = true;
    updateSummaries();
  }

  function setDeadzone(fraction) {
    config.deadzone = fraction;
    deadzoneInput.value = Math.round(fraction * 100);
    deadzoneVal.textContent = `${Math.round(fraction * 100)}%`;
  }

  // Shadow behind the controller, for busy game backgrounds: a CSS drop shadow on the canvas. 0 = off.
  function setShadow(pct) {
    config.shadow = pct;
    shadowInput.value = pct;
    shadowVal.textContent = pct ? `${pct}%` : 'Off';
    stageCanvas.style.filter = pct ? `drop-shadow(0 4px ${6 + pct / 25}px rgba(0,0,0,${pct / 100}))` : ''; // blur widens 6px -> 10px at max
  }

  // Frame-rate cap for the overlay, 5 to 60 fps: fewer redraws (less CPU) or a choppy, stylised look.
  function setFps(fps) {
    config.fps = fps;
    fpsInput.value = fps;
    fpsVal.textContent = `${fps} fps`;
  }

  // Opacity of the controller, 10 to 100%: see through it, or fade it into a busy scene. 100 = no opacity style at all.
  function setOpacity(pct) {
    config.opacity = pct;
    opacityInput.value = pct;
    opacityVal.textContent = `${pct}%`;
    refreshStage();
  }

  function setVolume(pct) {
    config.volume = pct;
    volumeInput.value = pct;
    volumeVal.textContent = `${pct}%`;
  }

  // Button sounds: short, soft synthesized sounds (no sound files). Each style has three voices and picks one at random for every
  // press (never the same twice running), with a hair of random pitch so no two clicks are identical. Every button has its own
  // note on one pentatonic scale, so a mash always sounds pleasant, and letting go plays a quieter "tick". Everything goes
  // through a low-pass filter and a compressor to keep it gentle. A page can only make sound once the browser allows it (OBS does).
  // Voice fields: type = wave, mult = pitch against the button's note, glide = pitch at start / middle / end (x note), dur = seconds,
  // vol = loudness, part = level of a soft second tone an octave up, vib = [Hz, depth] wobble, lp = softness (filter at lp x pitch), twice = a second quick blip.
  const VOICES = {
    classic: [{ type: 'triangle', mult: 1, glide: [1, 1, 0.98], dur: 0.11, vol: 1, part: 0.2 }, { type: 'sine', mult: 1, glide: [1.25, 1, 0.9], dur: 0.12, vol: 1 }, { type: 'triangle', mult: 2, glide: [1, 1, 1], dur: 0.06, vol: 0.8 }],
    fine: [{ type: 'sine', mult: 2, glide: [1, 1, 1], dur: 0.09, vol: 0.9, part: 0.25 }, { type: 'triangle', mult: 1.5, glide: [1, 1.03, 1], dur: 0.08, vol: 0.9 }, { type: 'sine', mult: 2, glide: [0.9, 1, 1], dur: 0.07, vol: 0.9 }],
    bun: [{ type: 'sine', mult: 2, glide: [0.8, 1.05, 1], dur: 0.12, vol: 1.1 }, { type: 'sine', mult: 2, glide: [1, 1.5, 1.2], dur: 0.16, vol: 0.9, part: 0.25 }, { type: 'sine', mult: 3, glide: [1.1, 1, 0.95], dur: 0.09, vol: 0.8 }],
    cat: [{ type: 'triangle', mult: 1.5, glide: [0.85, 1.25, 1], dur: 0.2, vol: 0.95 }, { type: 'sine', mult: 2, glide: [1, 1.6, 1.3], dur: 0.1, vol: 0.9 }, { type: 'triangle', mult: 1, glide: [1, 1.1, 0.8], dur: 0.17, vol: 0.9, vib: [14, 0.015] }],
    fox: [{ type: 'sine', mult: 1, glide: [0.9, 1.15, 1.04], dur: 0.11, vol: 1.1, part: 0.12, lp: 2.5 }, { type: 'sine', mult: 1, glide: [1, 1.12, 1], dur: 0.075, vol: 1, twice: true, lp: 2.5 }, { type: 'triangle', mult: 1.5, glide: [0.95, 1.12, 1], dur: 0.09, vol: 0.8, lp: 2 }],
    dog: [{ type: 'sine', mult: 0.5, glide: [1.6, 1, 0.8], dur: 0.14, vol: 1.3, part: 0.3 }, { type: 'triangle', mult: 0.75, glide: [1.4, 1, 0.85], dur: 0.1, vol: 1.1 }, { type: 'sine', mult: 1, glide: [1.3, 1.1, 0.9], dur: 0.08, vol: 1, twice: true }],
    wolf: [{ type: 'sine', mult: 0.5, glide: [0.8, 1.3, 1.1], dur: 0.32, vol: 1.2, vib: [6, 0.012], part: 0.2 }, { type: 'sine', mult: 0.75, glide: [1, 1.2, 0.85], dur: 0.24, vol: 1.1 }, { type: 'triangle', mult: 0.5, glide: [1, 1.05, 0.9], dur: 0.2, vol: 1.1, vib: [9, 0.02] }]
  };
  // Semitones above the style's root, all inside one major pentatonic scale.
  const SEMITONE = { cross: 0, circle: 2, square: 4, triangle: 7, dpad_up: 9, dpad_right: 12, dpad_down: 14, dpad_left: 16, l1: -5, r1: -3, l3: -8, r3: -10, share: -12, options: -15, touchpad: -17 };
  const ROOT = 440;
  let actx = null, master = null, lastVoice = -1;
  function audioOut() {
    if (!actx) {
      actx = new (window.AudioContext || window.webkitAudioContext)();
      master = actx.createDynamicsCompressor(); // keeps a fast mash from clipping
      master.connect(actx.destination);
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  // One tone: wave -> soft attack -> fade -> low-pass -> master.
  function tone(a, v, f, t, level) {
    const osc = a.createOscillator(), amp = a.createGain(), lp = a.createBiquadFilter();
    osc.type = v.type;
    osc.frequency.setValueAtTime(f * v.glide[0], t);
    osc.frequency.linearRampToValueAtTime(f * v.glide[1], t + v.dur * 0.4);
    osc.frequency.linearRampToValueAtTime(f * v.glide[2], t + v.dur);
    lp.type = 'lowpass'; lp.frequency.value = Math.min(4200, f * (v.lp || 4)); // lp: how bright the voice is (lower = softer) lp.Q.value = 0.4;
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.linearRampToValueAtTime(level, t + 0.008); // a soft start, so it never clicks
    amp.gain.exponentialRampToValueAtTime(0.0001, t + v.dur);
    osc.connect(amp).connect(lp).connect(master);
    osc.start(t); osc.stop(t + v.dur + 0.03);
    if (v.vib) { // a slow wobble on the pitch (the howl, the purr)
      const lfo = a.createOscillator(), depth = a.createGain();
      lfo.frequency.value = v.vib[0]; depth.gain.value = f * v.vib[1];
      lfo.connect(depth).connect(osc.frequency); lfo.start(t); lfo.stop(t + v.dur + 0.03);
    }
    if (v.part) { // a quiet tone an octave up gives it a little sparkle
      const o2 = a.createOscillator(), g2 = a.createGain();
      o2.type = 'sine'; o2.frequency.setValueAtTime(f * 2 * v.glide[0], t); o2.frequency.linearRampToValueAtTime(f * 2 * v.glide[2], t + v.dur);
      g2.gain.setValueAtTime(0.0001, t); g2.gain.linearRampToValueAtTime(level * v.part, t + 0.008); g2.gain.exponentialRampToValueAtTime(0.0001, t + v.dur * 0.7);
      o2.connect(g2).connect(lp); o2.start(t); o2.stop(t + v.dur + 0.03);
    }
  }
  // up: the quieter tick when a button is let go. force: the Test sound button plays even while the switch is off.
  function playClick(button, force, up) {
    if ((!config.sound && !force) || !config.volume || (up && !config.soundUp && !force)) return;
    try {
      const a = audioOut(), t = a.currentTime + 0.005;
      const list = VOICES[config.style] || VOICES.classic;
      let pick = Math.floor(Math.random() * list.length);
      if (pick === lastVoice) pick = (pick + 1) % list.length; // never the same voice twice in a row
      const level = (config.volume / 100) * 0.22;
      const f = ROOT * 2 ** ((SEMITONE[button] || 0) / 12) * 2 ** ((Math.random() * 2 - 1) * 0.02); // up to about 35 cents either way
      if (up) { tone(a, { type: 'sine', glide: [1.2, 1.1, 1], dur: 0.045 }, f * 2, t, level * 0.3); return; }
      lastVoice = pick;
      const v = list[pick], base = f * v.mult;
      tone(a, v, base, t, level * v.vol);
      if (v.twice) tone(a, v, base * 1.26, t + 0.07, level * v.vol * 0.8);
    } catch (e) { /* no audio on this page */ }
  }

  // Seconds of no input before auto-hide fades the controller out, 2 to 60 s (8 by default).
  function setHideAfter(sec) {
    config.hideAfter = sec;
    hideAfterInput.value = sec;
    hideAfterVal.textContent = `${sec} s`;
  }

  // The controller's opacity, or 0 while auto-hide has it faded out after a quiet spell. Only the value that changed is written.
  let stageTarget = null;
  function refreshStage() {
    const hidden = config.autohide && performance.now() - lastActive > config.hideAfter * 1000;
    const target = hidden ? '0' : config.opacity < 100 ? String(config.opacity / 100) : '';
    if (target === stageTarget) return;
    stageTarget = target;
    stageCanvas.style.transition = 'opacity 0.6s ease';
    stageCanvas.style.opacity = target;
  }

  // A short line on each closed group says what is on inside it (the line hides while the group is open).
  const sums = Object.fromEntries([...document.querySelectorAll('[data-sum]')].map((el) => [el.dataset.sum, el]));
  const listOn = (pairs) => pairs.filter(([, on]) => on).map(([name]) => name).join(' · ') || 'All off';
  const picked = (sel) => sel.selectedOptions[0].textContent;
  function updateSummaries() {
    sums.look.textContent = listOn([[picked(styleInput), true], [picked(coatInput), !coatRow.hidden], [picked(toneInput), config.tone !== 'default' && !toneRow.hidden], [picked(themeInput), config.theme !== 'default'], [`${config.opacity}%`, config.opacity < 100]]);
    sums.motion.textContent = listOn([['Calm', config.calm], ['Shake', config.shake], ['Squeeze', config.trigger === 'squeeze'], ['Bulge', config.bulge], ['Squish', config.squish], ['Trail', config.trail]]);
    sums.sound.textContent = config.sound ? `On · ${config.volume}%` : 'Off';
    sums.show.textContent = listOn([['Names', config.names], [padLabel.textContent, config.pad], ['History', config.history], [`Hide ${config.hideAfter} s`, config.autohide], ['Shadow', config.shadow > 0], [`${config.fps} fps`, config.fps < 60], ['Wide', config.layout === 'wide']]);
    sums.signal.textContent = listOn([[picked(sourceInput), true], ['Test mode', simulatorToggle.checked], [`${config.delayMs} ms delay`, config.delayMs > 0]]);
    const n = Object.keys(readPresets()).length;
    sums.presets.textContent = n ? `${n} saved` : 'None saved';
  }

  // Settings groups: Appearance starts open, the rest closed. Which ones are open is remembered per browser, not sent to OBS.
  const groups = [...document.querySelectorAll('details.grp')];
  let openGroups = null;
  try { openGroups = JSON.parse(localStorage.getItem('padGroups')); } catch (e) { /* storage blocked or never saved */ }
  if (Array.isArray(openGroups)) groups.forEach((g) => { g.open = openGroups.includes(g.dataset.grp); });
  groups.forEach((g) => g.addEventListener('toggle', () => {
    try { localStorage.setItem('padGroups', JSON.stringify(groups.filter((x) => x.open).map((x) => x.dataset.grp))); } catch (e) { /* storage blocked */ }
  }));

  // URL params: hideUI=1 (or obs), delay=0..500, deadzone=0..0.5, layout=normal|wide, touchpad=0, controller=auto|ps|xbox, preset=classic|fine|bun|fox|dog|wolf|fine-midnight|any coat name (pumpkin, redfox, golden, greywolf ...), style=classic|fine|bun|cat|fox|dog|wolf, cat=<coat name> (any furry's coat works), demo=1 (or sim=1), look=<base64 look from Copy look URL>.
  // Any other param (e.g. an old theme=) is ignored.
  function parseUrlParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.get('hideUI') === '1' || params.get('hideui') === '1' || params.has('obs')) {
      document.body.classList.add('hide-ui');
    }
    const d = parseInt(params.get('delay'), 10);
    if (d >= 0 && d <= 500) config.delayMs = d;
    const dz = parseFloat(params.get('deadzone'));
    if (dz >= 0 && dz <= 0.5) config.deadzone = dz;
    if (params.get('demo') === '1' || params.get('sim') === '1') {
      simulatorToggle.checked = true;
    }
    setDelay(config.delayMs);
    setDeadzone(config.deadzone);
    const saved = {};
    try { for (const k of LOOK_KEYS) saved[k] = localStorage.getItem(storeKey(k)); } catch (e) { /* storage blocked */ }
    // ?preset=pumpkin (or classic / fine / bun) is a one-word shortcut; ?style= / ?cat= still work. Any of them pins this page.
    const preset = params.get('preset');
    const isCoat = (p) => !!coatStyleOf(p);
    const fineMidnight = preset === 'fine-midnight';
    const urlStyle = preset ? (isCoat(preset) ? coatStyleOf(preset) : fineMidnight ? 'fine' : preset) : params.get('style');
    const urlLayout = params.get('layout'), urlPad = params.get('touchpad'), urlController = params.get('controller');
    config.pinned = !!(urlStyle || urlLayout || urlPad || urlController); // a URL-pinned page ignores the live look from the bridge
    applyLook({
      ...saved,
      style: urlStyle || saved.style,
      coat: (isCoat(preset) ? preset : params.get('cat')) || saved.coat,
      tone: fineMidnight ? 'midnight' : (urlStyle ? params.get('tone') : saved.tone),
      layout: urlLayout || saved.layout,
      pad: urlPad !== null ? urlPad : saved.pad,
      controller: urlController || saved.controller
    });
    // ?look= is a whole look from a copied link, for one OBS scene. It pins the page to that look.
    const look = params.get('look');
    if (look) {
      try { applyLook(JSON.parse(atob(look))); config.pinned = true; } catch (e) { /* a broken link keeps the saved look */ }
    }
  }

  $('settingsToggleBtn').addEventListener('click', () => { settingsPanel.classList.add('open'); $('closePanelBtn').focus(); }); // hidden while the panel is open
  $('closePanelBtn').addEventListener('click', () => { settingsPanel.classList.remove('open'); $('settingsToggleBtn').focus(); });
  delayInput.addEventListener('input', (e) => setDelay(parseInt(e.target.value, 10)));
  // Every look control: apply the change here, then tell the bridge so OBS follows.
  const bind = (el, key) => el.addEventListener('change', () => { applyLook({ [key]: el === padToggle ? el.checked : el.value }); sendLook(); });
  [[styleInput, 'style'], [coatInput, 'coat'], [toneInput, 'tone'], [layoutInput, 'layout'], [padToggle, 'pad'], [controllerInput, 'controller'], [sourceInput, 'source'], [themeInput, 'theme']].forEach(([el, key]) => bind(el, key));
  deadzoneInput.addEventListener('input', (e) => setDeadzone(parseInt(e.target.value, 10) / 100));
  shadowInput.addEventListener('input', (e) => applyLook({ shadow: e.target.value })); // live preview while dragging
  shadowInput.addEventListener('change', () => sendLook()); // send once on release, so OBS follows
  fpsInput.addEventListener('input', (e) => applyLook({ fps: e.target.value }));
  fpsInput.addEventListener('change', () => sendLook());
  opacityInput.addEventListener('input', (e) => applyLook({ opacity: e.target.value })); // live preview while dragging
  opacityInput.addEventListener('change', () => sendLook()); // send once on release, so OBS follows
  volumeInput.addEventListener('input', (e) => applyLook({ volume: e.target.value }));
  volumeInput.addEventListener('change', () => sendLook());
  $('soundTestBtn').addEventListener('click', () => ['cross', 'circle', 'triangle'].forEach((b, i) => setTimeout(() => playClick(b, true), i * 110)));
  hideAfterInput.addEventListener('input', (e) => applyLook({ hideAfter: e.target.value }));
  hideAfterInput.addEventListener('change', () => sendLook());
  squeezeToggle.addEventListener('change', () => { applyLook({ trigger: squeezeToggle.checked ? 'squeeze' : 'level' }); sendLook(); });
  bulgeToggle.addEventListener('change', () => { applyLook({ bulge: bulgeToggle.checked }); sendLook(); });
  squishToggle.addEventListener('change', () => { applyLook({ squish: squishToggle.checked }); sendLook(); });
  namesToggle.addEventListener('change', () => { applyLook({ names: namesToggle.checked }); sendLook(); });
  // Switches marked data-look (calm, trail, auto-hide, history) follow the same path: apply, then send.
  document.querySelectorAll('input[data-look]').forEach((el) => el.addEventListener('change', () => { applyLook({ [el.dataset.look]: el.checked }); sendLook(); }));

  // Test mode runs on the bridge so every client (including OBS) receives it.
  // The chosen look lives on the bridge, so every page (OBS included) follows it with no URL changes.
  const sendLook = () => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'look', ...snapshot() }));
  };
  const sendSim = () => {
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'sim', on: simulatorToggle.checked }));
  };
  simulatorToggle.addEventListener('change', () => {
    if (!simulatorToggle.checked) { mashToggle.checked = false; setMash(false); }
    sendSim(); showStatus(); updateSummaries();
  });

  // Button mash (preview only): this page makes its own random presses at random moments, some only one frame long, so the
  // squish gets busy input. Turning it on also turns Test mode on, and while it runs this page ignores the bridge's test pattern.
  const MASH_BUTTONS = ['cross', 'circle', 'triangle', 'square', 'l1', 'r1', 'l3', 'r3', 'dpad_up', 'dpad_down', 'dpad_left', 'dpad_right', 'share', 'options', 'touchpad'];
  const mashLeft = {}; // button -> ticks it is still pressed
  let mashTimer = null;
  function mashTick() {
    if (Math.random() < 0.25) { // about 15 presses a second on the 60 Hz tick
      const free = MASH_BUTTONS.filter((n) => !mashLeft[n]);
      if (free.length) mashLeft[free[Math.floor(Math.random() * free.length)]] = 1 + Math.floor(Math.random() * 8); // held 1 to 8 ticks
    }
    const buttons = {};
    for (const n of MASH_BUTTONS) { buttons[n] = mashLeft[n] > 0; if (mashLeft[n] > 0) mashLeft[n]--; }
    stateQueue.push({ localTime: performance.now(), state: { type: 'pad_state', buttons, axes: {}, triggers: {}, touch: { active: false } } });
    if (stateQueue.length > 600) stateQueue.shift();
  }
  function setMash(on) {
    if (on && !mashTimer) mashTimer = setInterval(mashTick, 16);
    if (!on && mashTimer) { clearInterval(mashTimer); mashTimer = null; MASH_BUTTONS.forEach((n) => { mashLeft[n] = 0; }); }
  }
  shakePreviewBtn.addEventListener('click', () => window.RetroPad.shake()); // this page only: OBS shakes on a real shake
  mashToggle.addEventListener('change', () => {
    if (mashToggle.checked && !simulatorToggle.checked) { simulatorToggle.checked = true; sendSim(); }
    setMash(mashToggle.checked); showStatus(); updateSummaries();
  });

  // Radial deadzone with rescaling so the stick still reaches +/-1.
  function applyDeadzone(x, y, deadzone) {
    const mag = Math.hypot(x, y);
    if (mag < deadzone) return { x: 0, y: 0 };
    const scaled = Math.min(1, (mag - deadzone) / (1 - deadzone));
    return { x: (x / mag) * scaled, y: (y / mag) * scaled };
  }

  function renderState(state) {
    const axes = state.axes || {};
    window.RetroPad.draw(
      state,
      applyDeadzone(axes.lx_norm || 0, axes.ly_norm || 0, config.deadzone),
      applyDeadzone(axes.rx_norm || 0, axes.ry_norm || 0, config.deadzone)
    );
  }

  // Input history and signal stats. A press is a button that went from up to down between two states.
  const LABELS_PS = { cross: 'CROSS', circle: 'CIRCLE', triangle: 'TRIANGLE', square: 'SQUARE', l1: 'L1', r1: 'R1', l3: 'L3', r3: 'R3', share: 'SHARE', options: 'OPTIONS', touchpad: 'TOUCHPAD', dpad_up: 'UP', dpad_down: 'DOWN', dpad_left: 'LEFT', dpad_right: 'RIGHT' };
  const LABELS_XBOX = { ...LABELS_PS, cross: 'A', circle: 'B', square: 'X', triangle: 'Y', l1: 'LB', r1: 'RB', l3: 'LS', r3: 'RS', share: 'VIEW', options: 'MENU', touchpad: 'GUIDE' };
  const pressLog = [];
  let prevPressed = {};
  let packets = 0, presses = 0, lastPacket = 0;
  function noteInput(state) {
    const b = state.buttons || {};
    const names = effectiveController() === 'xbox' ? LABELS_XBOX : LABELS_PS;
    for (const k of Object.keys(b)) {
      if (b[k] && !prevPressed[k]) { presses++; pressLog.push(names[k] || k.toUpperCase()); playClick(k); if (pressLog.length > 7) pressLog.shift(); }
      else if (!b[k] && prevPressed[k]) playClick(k, false, true);
    }
    prevPressed = b;
    const a = state.axes || {}, t = state.triggers || {};
    const moved = Math.abs(a.lx_norm || 0) + Math.abs(a.ly_norm || 0) + Math.abs(a.rx_norm || 0) + Math.abs(a.ry_norm || 0) + (t.l2_norm || 0) + (t.r2_norm || 0);
    if (moved > 0.05 || Object.values(b).some(Boolean)) lastActive = performance.now();
    historyBox.hidden = !config.history;
    if (config.history) historyBox.textContent = pressLog.join('  ·  ');
    noteMotion(state.motion);
  }

  // Shake detection (optional, off by default): a hard shake is a run of acceleration samples above SHAKE_LEVEL.
  // The PS4 SDK's acceleration isn't in g: a resting pad reads under 1, a hard shake reads about 7 to 18 (measured 2026-10-09).
  const SHAKE_LEVEL = 4, SHAKE_SAMPLES = 4, SHAKE_GAP_MS = 1500;
  let shakeRun = 0, lastShake = -Infinity;
  function noteMotion(m) {
    if (!config.shake || config.calm || !m || !m.accel) return;
    const [x, y, z] = m.accel;
    shakeRun = Math.hypot(x, y, z) > SHAKE_LEVEL ? shakeRun + 1 : 0;
    if (shakeRun >= SHAKE_SAMPLES && performance.now() - lastShake > SHAKE_GAP_MS) {
      lastShake = performance.now(); shakeRun = 0;
      window.RetroPad.shake();
    }
  }
  setInterval(() => {
    statLine.textContent = lastPacket ? `${packets}/s · last ${Math.round(performance.now() - lastPacket)} ms ago · ${presses} presses/s` : 'no packets yet';
    packets = 0; presses = 0;
  }, 1000);

  let lastFrame = 0;
  function animationLoop() {
    const now = performance.now();
    // Frame-rate cap (the 2 ms slack absorbs vsync jitter). Skipped frames leave their states queued, so the newest one is still drawn.
    if (now - lastFrame >= 1000 / config.fps - 2) {
      lastFrame = now;
      let due = null; // several states can arrive per frame: only the newest one is worth drawing
      while (stateQueue.length && now - stateQueue[0].localTime >= config.delayMs) {
        if (due) window.RetroPad.latch(due.buttons); // a skipped state still counts: a tap shorter than a frame still squashes
        due = stateQueue.shift().state;
        noteInput(due);
      }
      if (due) renderState(due);
      window.RetroPad.tick(); // keeps the squish springs moving between pad states, on the same frame-rate cap
    }
    refreshStage(); // auto-hide checks the clock every frame, so a fade starts on time
    requestAnimationFrame(animationLoop);
  }

  let ws = null;
  let reconnectDelay = 1000;
  function connectWebSocket() {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(`${protocol}//${window.location.host || 'localhost:8080'}`);

    ws.onopen = () => {
      link.bridge = true; reconnectDelay = 1000; sendSim(); showStatus();
      if (!document.body.classList.contains('hide-ui') && !config.pinned) sendLook();
    };
    ws.onmessage = (event) => {
      let data;
      try { data = JSON.parse(event.data); } catch (e) { return; }
      if (data.type === 'welcome' && data.ips && data.ips.length) {
        $('detectedIp').textContent = `${data.ips.map(i => i.address).join(' or ')}:${data.udpPort || 9999}`;
      } else if (data.type === 'look') {
        if (!config.pinned) applyLook(data);
      } else if (data.type === 'status') {
        link.ps4 = !!data.ps4;
        link.local = data.local || null;
        link.active = data.active || null;
        const kind = link.local ? link.local.kind : null;
        if (kind !== config.deviceKind) { config.deviceKind = kind; applyLook({}); } // 'auto' controller type follows the pad
        showStatus();
      } else if (data.type === 'pad_state') {
        packets++; lastPacket = performance.now(); // counts what the bridge sends, for the Signal line
        if (mashTimer) return; // the bridge's test pattern would fight the button mash on this page
        stateQueue.push({ localTime: performance.now(), state: data });
        if (stateQueue.length > 600) stateQueue.shift(); // frames stop while the source is hidden: don't grow forever
      }
    };
    ws.onclose = () => {
      link.bridge = link.ps4 = false;
      showStatus();
      setTimeout(connectWebSocket, reconnectDelay = Math.min(reconnectDelay * 1.5, 8000));
    };
    ws.onerror = () => ws.close();
  }

  // Button text flashes for a moment after a copy or save, then goes back to what it said.
  const flash = (btn, text) => {
    const old = btn.textContent;
    btn.textContent = text;
    setTimeout(() => { btn.textContent = old; }, 1500);
  };
  const copyBtn = $('copyObsUrlBtn');
  copyBtn.addEventListener('click', () => {
    navigator.clipboard.writeText(`http://${window.location.host}/?hideUI=1`).then(() => {
      copyBtn.textContent = 'Copied!';
      copyBtn.classList.add('copied');
      setTimeout(() => {
        copyBtn.textContent = 'Copy OBS URL';
        copyBtn.classList.remove('copied');
      }, 2000);
    });
  });
  $('lookUrlBtn').addEventListener('click', () => {
    const url = `${window.location.origin}/?hideUI=1&look=${btoa(JSON.stringify(snapshot()))}`;
    navigator.clipboard.writeText(url).then(() => flash($('lookUrlBtn'), 'Copied!'));
  });

  // Presets: named whole looks, kept in this browser.
  const presetName = $('presetName'), presetSelect = $('presetSelect');
  const readPresets = () => { try { return JSON.parse(localStorage.getItem('padPresets')) || {}; } catch (e) { return {}; } };
  const writePresets = (p) => { try { localStorage.setItem('padPresets', JSON.stringify(p)); } catch (e) { /* storage blocked */ } };
  function refreshPresets(selected) {
    const names = Object.keys(readPresets());
    presetSelect.replaceChildren(...(names.length ? names.map((n) => new Option(n, n)) : [new Option('(none saved)', '')]));
    if (selected && names.includes(selected)) presetSelect.value = selected;
    updateSummaries();
  }
  $('savePresetBtn').addEventListener('click', (e) => {
    const name = presetName.value.trim();
    if (!name) return;
    const p = readPresets(); p[name] = snapshot(); writePresets(p);
    refreshPresets(name); presetName.value = '';
    flash(e.currentTarget, 'Saved');
  });
  $('loadPresetBtn').addEventListener('click', () => {
    const look = readPresets()[presetSelect.value];
    if (look) { applyLook(look); sendLook(); }
  });
  $('deletePresetBtn').addEventListener('click', () => {
    const p = readPresets(); delete p[presetSelect.value]; writePresets(p); refreshPresets();
  });

  // Export and import: the same look as a JSON file, for backups or sharing.
  $('exportBtn').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(snapshot(), null, 2)], { type: 'application/json' }));
    a.download = 'pawpad-look.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
  const importFile = $('importFile');
  $('importBtn').addEventListener('click', () => importFile.click());
  importFile.addEventListener('change', async () => {
    const file = importFile.files[0];
    if (!file) return;
    try { applyLook(JSON.parse(await file.text())); sendLook(); } catch (e) { /* not a PawPad look file: keep the current look */ }
    importFile.value = '';
  });

  // Reset: back to the default look, delay and deadzone. Test mode is left alone.
  $('resetBtn').addEventListener('click', () => {
    applyLook(DEFAULT_LOOK); setDelay(0); setDeadzone(0.06); sendLook();
  });

  refreshPresets();
  parseUrlParams();
  if (!document.body.classList.contains('hide-ui')) settingsPanel.classList.add('open');
  connectWebSocket();
  requestAnimationFrame(animationLoop);
})();
