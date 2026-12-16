/* Synthesized Web Audio API sound effects for Domino Çayxana (zero dependencies) */
window.DominoSound = (() => {
  let ctx = null;
  let enabled = localStorage.getItem('domino_sound') !== '0';

  function ensureCtx() {
    if (!enabled) return null;
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) ctx = new AC();
    }
    if (ctx && ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
  }

  function setEnabled(v) {
    enabled = Boolean(v);
    localStorage.setItem('domino_sound', enabled ? '1' : '0');
  }

  function isEnabled() {
    return enabled;
  }

  // Crisp ivory-on-wood domino clack
  function playClack(isDouble = false) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;

    // Short filtered noise burst for wood/bone tap
    const bufSize = Math.floor(c.sampleRate * 0.055);
    const buf = c.createBuffer(1, bufSize, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < bufSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (c.sampleRate * 0.012));
    }
    const noise = c.createBufferSource();
    noise.buffer = buf;

    const filter = c.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = isDouble ? 1450 : 1150;
    filter.Q.value = 2.2;

    const gain = c.createGain();
    gain.gain.setValueAtTime(0.45, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(c.destination);
    noise.start(now);

    // Subtle wooden thud body
    const osc = c.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(isDouble ? 240 : 190, now);
    osc.frequency.exponentialRampToValueAtTime(75, now + 0.06);
    const og = c.createGain();
    og.gain.setValueAtTime(0.28, now);
    og.gain.exponentialRampToValueAtTime(0.001, now + 0.065);
    osc.connect(og);
    og.connect(c.destination);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  function playDraw() {
    const c = ensureCtx();
    if (!c) return;
    playClack(false);
    setTimeout(() => playClack(false), 90);
  }

  function playPass() {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    [0, 0.11].forEach((offset) => {
      const osc = c.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(160, now + offset);
      osc.frequency.exponentialRampToValueAtTime(90, now + offset + 0.07);
      const g = c.createGain();
      g.gain.setValueAtTime(0.25, now + offset);
      g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.08);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(now + offset);
      osc.stop(now + offset + 0.085);
    });
  }

  function playTelefonScore(pts = 5) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const notes = pts >= 20 ? [523.25, 659.25, 783.99, 1046.5] : [523.25, 659.25, 783.99];
    notes.forEach((freq, i) => {
      const osc = c.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.065);
      const g = c.createGain();
      g.gain.setValueAtTime(0.18, now + i * 0.065);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.065 + 0.22);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(now + i * 0.065);
      osc.stop(now + i * 0.065 + 0.24);
    });
  }

  function playWin(isBig = false) {
    const c = ensureCtx();
    if (!c) return;
    const now = c.currentTime;
    const notes = isBig ? [523, 659, 784, 1046, 1318] : [440, 554, 659, 880];
    notes.forEach((freq, i) => {
      const osc = c.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + i * 0.09);
      const g = c.createGain();
      g.gain.setValueAtTime(0.22, now + i * 0.09);
      g.gain.exponentialRampToValueAtTime(0.001, now + i * 0.09 + 0.35);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(now + i * 0.09);
      osc.stop(now + i * 0.09 + 0.38);
    });
  }

  return { setEnabled, isEnabled, playClack, playDraw, playPass, playTelefonScore, playWin };
})();
