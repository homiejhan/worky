/* The backdrop behind everything and its particles (theme.js → themeBackdrop,
 * js/particles.js), after homiejhan.github.io/portfolio: each theme's gradient
 * goes only as far as its text still reads; particles drift up while Focus is in
 * use and rest otherwise; none in the desktop overlay or over a background
 * image. jsdom has no canvas: a stand-in 2D context for the particles' canvas
 * counts frames and keeps the colours drawn with (the lights' canvas gets none:
 * tests/test_ambient.js is theirs).
 * Run: npm test -- particles (or node --experimental-vm-modules tests/test_particles.js) */
const fs = require('fs');
const path = require('path');
const { loadApp, ROOT } = require('./load-app');

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; console.log('  ✓', msg); } else { fail++; console.log('  ✗', msg); } }
function eq(a, b, msg) { ok(a === b, `${msg} (got ${JSON.stringify(a)})`); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const BOOT = { 'focus-tour-done': '1' };

/* WCAG contrast, worked out here on its own */
const lum = hex => {
  const n = parseInt(hex.slice(1), 16);
  return [16, 8, 0].map(s => ((n >> s) & 255) / 255)
    .map(x => (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4))
    .reduce((sum, x, i) => sum + x * [0.2126, 0.7152, 0.0722][i], 0);
};
const contrast = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const rootVar = (w, name) => w.document.documentElement.style.getPropertyValue(name).trim();
const stops = w => rootVar(w, '--backdrop').match(/#[0-9a-f]{6}/gi) || [];

/* a window with a 2D canvas for the particles, in front (focused) unless said otherwise */
function withParticles(state, { reduce = false, overlay = false } = {}) {
  return w => {
    state.frames = 0; state.dots = 0; state.colors = new Set();
    w.HTMLCanvasElement.prototype.getContext = function () {
      if (this.id !== 'particles') return null;
      return {
        setTransform() {}, clearRect() { state.frames++; }, beginPath() {}, fill() {},
        arc() { state.dots++; },
        createRadialGradient() { return { addColorStop() {} }; },
        set fillStyle(v) { if (typeof v === 'string') state.colors.add(v.replace(/,\s*[\d.]+\)$/, ')')); },
        get fillStyle() { return ''; },
      };
    };
    w.matchMedia = q => ({ matches: reduce && /reduce/.test(q), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} });
    state.focused = true;
    w.document.hasFocus = () => state.focused;
    let hidden = false;
    Object.defineProperty(w.document, 'hidden', { get: () => hidden, configurable: true });
    state.hide = on => { hidden = on; w.document.dispatchEvent(new w.Event('visibilitychange')); };
    w.HTMLElement.prototype.scrollIntoView = function () {};
    if (overlay) {
      let st = 'icon';
      const lay = () => ({ state: st, side: 'right', buttonTop: 0 });
      w.focusOverlay = {
        state: () => Promise.resolve(st), layout: () => Promise.resolve(lay()), onLayout() {},
        expand: () => { st = 'panel'; return Promise.resolve(st); }, collapse: () => { st = 'icon'; return Promise.resolve(st); },
        clocks: () => Promise.resolve(lay()), dragStart() {}, dragMove() {}, dragEnd() {}, menu() {}, signIn() {}, onSignIn() {},
      };
    }
  };
}
async function frames(state, ms) { const n = state.frames; await sleep(ms); return state.frames - n; }

(async () => {
  console.log('\n── 1. Every theme: a gradient down the screen, only as far as its text reads ──');
  {
    const { w, errors } = await loadApp({ storage: BOOT });
    for (const id of ['black', 'darkgrey', 'grey', 'lightgrey', 'white']) {
      w.themeApplyPreset(id);
      const p = w.eval(`themePreset(${JSON.stringify(id)})`);
      const s = stops(w), top = s[0], end = s[s.length - 1];
      const light = lum(p.ink) < lum(p.bg);
      ok(s.length >= 5 && top !== end, `${p.name}: ${top} at the top to ${end} at the bottom`);
      ok(light ? lum(end) < lum(top) : lum(end) > lum(top), `${p.name}: ${light ? 'darker' : 'lighter'} down the screen`);
      /* the text at 7:1, secondary text at 4.5:1, faint text at 2.5:1, or as well as on the theme's own background where that is less (Grey's) */
      const reads = (ink, min) => contrast(ink, end) >= Math.min(min, contrast(ink, p.bg)) - 1e-9;
      ok(reads(p.ink, 7) && reads(p.ink2, 4.5) && reads(p.ink3, 2.5),
        `${p.name}: at the bottom its text still reads (${contrast(p.ink, end).toFixed(1)}, ${contrast(p.ink2, end).toFixed(1)}, ${contrast(p.ink3, end).toFixed(1)} : 1)`);
      ok(contrast(p.ink, top) >= contrast(p.ink, p.bg), `${p.name}: and at the top, a shade deeper than the background, better than before`);
      eq(rootVar(w, '--particle-rgb'), p.ink.slice(1).match(/../g).map(h => parseInt(h, 16)).join(','), `${p.name}: particles in its text colour`);
      eq(`${rootVar(w, '--particle-accent-rgb')} ${rootVar(w, '--particle-accent2-rgb')} ${rootVar(w, '--particle-alpha')}`,
        light ? '5,150,105 37,99,235 0.55' : '70,232,176 92,176,255 1', `${p.name}: and green and blue (${light ? 'deeper and fainter on a light theme' : 'bright'})`);
      ok(/radial-gradient/.test(rootVar(w, '--glow')) && rootVar(w, '--glow').includes(light ? 'rgba(16,185,129,0.08)' : 'rgba(52,211,153,0.17)'), `${p.name}: a faint green and blue glow along the top`);
    }
    w.themeApplyPreset('black');
    eq(stops(w)[0], '#000000', 'Black starts from black, as the portfolio does');
    /* a theme of your own: the same rule, worked out from its colours */
    Object.assign(w.themeGet(), { preset: '', bg: '#14213d', surface: '#14213d', ink: '#e5e5e5', ink2: '#b8c0cc', ink3: '#7d8796' });
    w.applyTheme();
    const s = stops(w), end = s[s.length - 1];
    ok(lum(end) > lum(s[0]) && contrast('#e5e5e5', end) >= 7 && contrast('#b8c0cc', end) >= 4.5 && contrast('#7d8796', end) >= 2.5,
      `a custom navy theme: ${s[0]} to ${end}, its text reading all the way down`);
    eq(errors.length, 0, 'without a canvas (jsdom): the gradient, no particles, no errors');
  }

  console.log('\n── 2. The particles drift up while Focus is in use ──');
  {
    const S = {};
    const { w, d } = await loadApp({ storage: BOOT, before: withParticles(S) });
    await sleep(300);
    const n = await frames(S, 1000);
    ok(n >= 10, `moving: ${n} frames in a second`);
    ok(n <= 36, 'at most 30 a second');
    const dots = w.eval('parts.length');
    ok(dots >= 36 && dots <= 150, `${dots} particles for a ${w.innerWidth}×${w.innerHeight} window`);
    const ys = () => w.eval('parts.map(p => p.y)');
    const before = ys(); await sleep(400); const after = ys();
    ok(after.filter((y, i) => y < before[i]).length > after.length * 0.8, 'rising (most are higher than a moment ago)');
    const cols = [...S.colors].join(' ');
    ok(cols.includes('rgba(70,232,176)') && cols.includes('rgba(92,176,255)') && cols.includes('rgba(242,242,242)'), 'green, blue and the text colour (Black)');
    ok(d.getElementById('backdrop').compareDocumentPosition(d.getElementById('desktopApp')) & 4 && d.getElementById('particles').compareDocumentPosition(d.getElementById('desktopApp')) & 4,
      'the backdrop and the particles\' canvas come before the app (under it)');

    console.log('\n── 3. …and rest otherwise ──');
    S.hide(true);
    eq(await frames(S, 500), 0, 'hidden (another tab, the phone locked): still');
    S.hide(false);
    ok(await frames(S, 500) >= 4, 'shown again: moving');
    w.eval('PARTICLES_IDLE_MS = 300');
    await sleep(500);
    eq(await frames(S, 400), 0, 'left alone (five minutes; shorter here): still');
    w.dispatchEvent(new w.Event('pointerdown'));
    ok(await frames(S, 400) >= 3, 'a touch or a click: moving again');
    w.eval('PARTICLES_IDLE_MS = 5 * 60 * 1000; PARTICLES_HOVER_MS = 300');
    S.focused = false; w.dispatchEvent(new w.Event('blur'));
    await sleep(450);
    eq(await frames(S, 400), 0, 'another app in front: still');
    S.focused = true; w.dispatchEvent(new w.Event('focus'));
    ok(await frames(S, 400) >= 3, 'Focus in front again: moving');
    w.eval('PARTICLES_DIALOG_MS = 100');
    d.getElementById('settingsModal').classList.add('show');
    await sleep(150);
    eq(await frames(S, 400), 0, 'under a dialog: still');
    d.getElementById('settingsModal').classList.remove('show');
    ok(await frames(S, 500) >= 3, 'the dialog closed: moving');
    const sw = d.getElementById('themeMotionToggle');
    sw.checked = false; sw.dispatchEvent(new w.Event('change'));
    await sleep(100);
    eq(await frames(S, 500), 0, 'Moving background off: still');
    ok(S.dots > 0, 'but still there, where they were');
    sw.checked = true; sw.dispatchEvent(new w.Event('change'));
    ok(await frames(S, 500) >= 3, 'on again: moving');
    w.themeApplyPreset('white');
    S.colors.clear();
    await sleep(300);
    const lc = [...S.colors].join(' ');
    ok(lc.includes('rgba(5,150,105)') && lc.includes('rgba(37,99,235)') && lc.includes('rgba(17,17,17)'), 'White: deeper green, blue and its dark text');
    d.getElementById('thBgUrl').value = 'https://example.com/pic.jpg';
    d.getElementById('thBgUseUrl').click();
    await sleep(100);
    ok(d.getElementById('themeBg').classList.contains('on') && rootVar(w, '--backdrop') === 'none' && rootVar(w, '--glow') === 'none', 'a background image: no gradient or glow');
    eq(await frames(S, 400), 0, 'and no particles moving over it');
  }

  console.log('\n── 4. Reduce motion, the overlay, and Settings ──');
  {
    const R = {};
    const r = await loadApp({ storage: BOOT, before: withParticles(R, { reduce: true }) });
    await sleep(300);
    ok(R.frames >= 1 && R.dots > 0, 'Reduce motion: the particles are drawn');
    eq(await frames(R, 600), 0, 'and stay still');
    eq(r.errors.length, 0, 'no errors');

    const O = {};
    const o = await loadApp({ storage: BOOT, before: withParticles(O, { overlay: true }) });
    await sleep(300);
    ok(o.d.documentElement.classList.contains('overlay-app'), 'the desktop overlay');
    eq(await frames(O, 600), 0, 'draws no particles');
    const css = fs.readFileSync(path.join(ROOT, 'style.css'), 'utf8');
    ok(/html\.overlay-app \.backdrop, html\.overlay-app \.particles \{ display: none; \}/.test(css), 'and shows neither the gradient nor the particles');
    ok(/\.theme-bg\.on ~ \.backdrop, \.theme-bg\.on ~ \.particles \{ display: none; \}/.test(css), 'a background image hides both');

    const { d } = await loadApp({ storage: BOOT });
    ok(d.querySelector('.settings-motion-row').style.display !== 'none' && d.getElementById('themeMotionHint').style.display !== 'none',
      'Settings → Appearance offers Moving background in every theme: the particles move in all of them');
    ok(/Particles drift up behind everything/.test(d.getElementById('themeMotionHint').textContent), 'and says what it moves');
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
