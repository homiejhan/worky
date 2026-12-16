/* particles.js — Particles drifting up behind everything, over the backdrop
 * (theme.js → themeBackdrop), as on homiejhan.github.io/portfolio: small dots
 * rising at different speeds with a gentle sway, fading in near the bottom and
 * out near the top, then starting again below; about half of them green or
 * blue, the rest in the theme's text colour; the nearer ones larger, faster and
 * brighter, the largest with a soft glow; all shifting a little with the mouse.
 *
 * They move only while Focus is in use, as the colours behind do (ambient.js):
 * they rest, where they are, while Focus is hidden, in the background (another
 * app has the focus and the pointer hasn't moved over Focus lately), left alone
 * for five minutes, under a dialog, with the system's Reduce motion, or with
 * Moving background off (Settings → Appearance, each device its own). Input sets
 * them going again. At most 30 frames a second. None in the desktop overlay, nor
 * over a background image. Without a 2D canvas (an older browser, the tests'
 * jsdom) there are none. */
import { $ } from './util.js';
import { ambientMotionOn } from './ambient.js';

let PARTICLES_FPS = 30;
let PARTICLES_IDLE_MS = 5 * 60 * 1000;    // Focus in front, no input for this long: rest
let PARTICLES_HOVER_MS = 15 * 1000;       // another app in front: move while the pointer moved over Focus lately
let PARTICLES_DIALOG_MS = 1000;           // under a dialog: look again this often

let pcanvas = null, pctx = null;
let dpr = 1, pw = 0, ph = 0;
let parts = [];
let pcolors = { neutral: '242,242,242', accent: '70,232,176', accent2: '92,176,255', alpha: 1 };
const pointer = { x: 0, y: 0, tx: 0, ty: 0 };
let pclock = 0;                // ms the particles have moved so far
let plastFrame = 0;            // performance.now() of the last frame drawn while moving (0: resting)
let plastInput = Date.now();
let prafId = 0, pwaitTimer = 0, presizeTimer = 0;
let preduced = null;
let pstarted = null;           // null: not tried yet; false: no canvas here

const rand = (a, b) => a + Math.random() * (b - a);

function spawn(p, anywhere) {
  const depth = Math.random();                    // 0: far, 1: near
  p.depth = 0.35 + depth * 0.65;
  p.r = 0.5 + depth * depth * 1.9;                // far ones are tiny
  p.vy = 7 + depth * 22 + rand(0, 6);             // px a second, upward
  p.x = Math.random() * pw;
  p.y = anywhere ? Math.random() * ph : ph + rand(4, 40);
  p.amp = rand(6, 26) * p.depth;                  // sideways sway, px
  p.freq = rand(0.15, 0.55);
  p.phase = Math.random() * Math.PI * 2;
  p.base = 0.16 + depth * 0.46;
  p.accent = Math.random() < 0.55 ? (Math.random() < 0.5 ? 1 : 2) : 0;   // 0 the text colour, 1 green, 2 blue
  p.glow = p.r > 1.8;
  return p;
}
function build() {
  dpr = Math.min(window.devicePixelRatio || 1, 2);
  pw = window.innerWidth;
  ph = window.innerHeight;
  pcanvas.width = Math.round(pw * dpr);
  pcanvas.height = Math.round(ph * dpr);
  pctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const count = Math.round(Math.max(36, Math.min(150, (pw * ph) / 11000)));
  parts = [];
  for (let i = 0; i < count; i++) parts.push(spawn({}, true));
}
/* 0 at the very bottom and top, 1 through the middle */
function edgeFade(y) {
  return Math.max(0, Math.min(1, (ph - y) / (ph * 0.14), y / (ph * 0.22)));
}
function step(dt) {
  for (const p of parts) {
    p.y -= p.vy * dt * 0.001;
    if (p.y < -12) spawn(p, false);
  }
  pointer.x += (pointer.tx - pointer.x) * 0.04;
  pointer.y += (pointer.ty - pointer.y) * 0.04;
}
function draw() {
  pctx.clearRect(0, 0, pw, ph);
  const t = pclock * 0.001;
  for (const p of parts) {
    const x = p.x + Math.sin(t * p.freq + p.phase) * p.amp - pointer.x * 18 * p.depth;
    const y = p.y - pointer.y * 10 * p.depth;
    const a = p.base * edgeFade(p.y) * pcolors.alpha;
    if (a <= 0.004) continue;
    const rgb = p.accent === 1 ? pcolors.accent : p.accent === 2 ? pcolors.accent2 : pcolors.neutral;
    if (p.glow) {
      const g = pctx.createRadialGradient(x, y, 0, x, y, p.r * 3);
      g.addColorStop(0, `rgba(${rgb},${(a * 0.28).toFixed(3)})`);
      g.addColorStop(1, `rgba(${rgb},0)`);
      pctx.fillStyle = g;
      pctx.beginPath();
      pctx.arc(x, y, p.r * 3, 0, Math.PI * 2);
      pctx.fill();
    }
    pctx.fillStyle = `rgba(${rgb},${a.toFixed(3)})`;
    pctx.beginPath();
    pctx.arc(x, y, p.r, 0, Math.PI * 2);
    pctx.fill();
  }
}

/* On screen at all, and moving now? */
function particlesShown() {
  if (!pctx || document.documentElement.classList.contains('overlay-app')) return false;
  const bg = $('themeBg');
  return !(bg && bg.classList.contains('on'));     // a background image takes the backdrop's place
}
function particlesMoving() {
  if (!particlesShown() || !ambientMotionOn() || (preduced && preduced.matches) || document.hidden) return false;
  const focused = typeof document.hasFocus === 'function' ? document.hasFocus() : true;
  return Date.now() - plastInput < (focused ? PARTICLES_IDLE_MS : PARTICLES_HOVER_MS);
}

function frame(now) {
  prafId = 0;
  if (!particlesMoving()) { plastFrame = 0; return; }        // rests: input, the focus or the page coming back wakes them
  if (document.querySelector('.modal-overlay.show')) {      // a dialog covers them (and blurs what is behind: costly to redo)
    plastFrame = 0;
    pwaitTimer = setTimeout(particlesWake, PARTICLES_DIALOG_MS);
    return;
  }
  if (plastFrame && now - plastFrame < 1000 / PARTICLES_FPS - 2) { prafId = requestAnimationFrame(frame); return; }
  const dt = plastFrame ? Math.min(now - plastFrame, 50) : 0;   // (from where they stopped: no jump after a rest)
  plastFrame = now;
  pclock += dt;
  step(dt);
  draw();
  prafId = requestAnimationFrame(frame);
}
function particlesWake() {
  pwaitTimer = 0;
  if (!prafId && particlesMoving()) prafId = requestAnimationFrame(frame);
}
function particlesInput() { plastInput = Date.now(); particlesWake(); }
function particlesStop() {
  if (prafId) cancelAnimationFrame(prafId);
  clearTimeout(pwaitTimer);
  prafId = 0; pwaitTimer = 0; plastFrame = 0;
}

function particlesStart() {
  pcanvas = $('particles');
  if (!pcanvas) return false;
  try { pctx = pcanvas.getContext('2d', { alpha: true }); } catch (e) { pctx = null; }
  if (!pctx) return false;
  const opts = { passive: true, capture: true };
  ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'].forEach(type => window.addEventListener(type, particlesInput, opts));
  window.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && pw && ph) { pointer.tx = e.clientX / pw - 0.5; pointer.ty = e.clientY / ph - 0.5; }
    particlesInput();
  }, opts);
  window.addEventListener('focus', particlesInput);
  window.addEventListener('blur', () => { plastInput = 0; });   // another app: move on only while the pointer moves over Focus
  document.addEventListener('visibilitychange', () => { if (!document.hidden) particlesInput(); });
  window.addEventListener('resize', () => {
    clearTimeout(presizeTimer);
    presizeTimer = setTimeout(() => { build(); if (particlesShown()) draw(); }, 150);
  });
  /* Moving background (Settings → Appearance): after ambient.js has saved it */
  $('themeMotionToggle')?.addEventListener('change', () => queueMicrotask(particlesRefresh));
  try {
    preduced = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
    if (preduced && preduced.addEventListener) preduced.addEventListener('change', particlesRefresh);
    else if (preduced && preduced.addListener) preduced.addListener(particlesRefresh);
  } catch (e) { preduced = null; }
  build();
  return true;
}

/* The theme changed (theme.js → applyTheme), or Moving background, or Reduce
 * motion: the particles' colours again, drawn now (still, if they rest), and
 * moving if they may. */
export function particlesRefresh() {
  if (pstarted === null) pstarted = particlesStart();
  if (!pstarted) return;
  const style = document.documentElement.style;
  const v = (name, was) => style.getPropertyValue(name).trim() || was;
  pcolors = {
    neutral: v('--particle-rgb', pcolors.neutral),
    accent: v('--particle-accent-rgb', pcolors.accent),
    accent2: v('--particle-accent2-rgb', pcolors.accent2),
    alpha: parseFloat(v('--particle-alpha', String(pcolors.alpha))) || 1,
  };
  if (!particlesShown()) { particlesStop(); pctx.clearRect(0, 0, pw, ph); return; }
  draw();
  if (particlesMoving()) particlesWake(); else particlesStop();
}
