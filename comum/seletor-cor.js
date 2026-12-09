/**
 * Seletor de cor do portal (visual no estilo do "Color Picker" do reui.io): área de saturação/brilho, barra de matiz,
 * campo HEX, conta-gotas (onde o navegador oferece) e cores prontas. Sem dependência.
 * Troca o seletor nativo de qualquer <input type="color"> da página: o campo continua sendo a fonte do valor e recebe
 * os eventos `input` (enquanto arrasta) e `change` (ao fechar), então o código que já ouvia o campo não muda.
 * Uso: <script src="comum/seletor-cor.js"></script> (e o .css). Desligar num campo: data-native-color.
 */
(function (global) {
  'use strict';
  const PRESETS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899'];
  const clamp = (n, min = 0, max = 1) => Math.min(max, Math.max(min, n));
  const EYE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m2 22 1-1h3l9-9"/><path d="M3 21v-3l9-9"/><path d="m15 6 3.4-3.4a2.1 2.1 0 1 1 3 3L18 9l.4.4a2.1 2.1 0 1 1-3 3l-3.8-3.8a2.1 2.1 0 1 1 3-3z"/></svg>';
  const COPY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15H4a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v1"/></svg>';

  function hexToRgb(hex) { const m = /^#?([0-9a-f]{6})$/i.exec(hex || ''); if (!m) return null; const n = parseInt(m[1], 16); return [n >> 16 & 255, n >> 8 & 255, n & 255]; }
  function rgbToHex([r, g, b]) { return '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join(''); }
  function rgbToHsv([r, g, b]) {
    r /= 255; g /= 255; b /= 255; const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min; let h = 0;
    if (d) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, max ? d / max : 0, max];
  }
  function hsvToRgb([h, s, v]) {
    const i = Math.floor(h * 6), f = h * 6 - i, p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
    return [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6].map(x => x * 255);
  }
  // aceita #abc, abc e #aabbcc
  function normalizeHex(text) {
    let t = String(text || '').trim().replace(/^#/, '').toLowerCase();
    if (/^[0-9a-f]{3}$/.test(t)) t = t.split('').map(c => c + c).join('');
    return /^[0-9a-f]{6}$/.test(t) ? '#' + t : null;
  }

  let pop = null, current = null; // current: { input, hsv, startValue }

  function close(refocus) {
    if (!pop) return;
    const { input, startValue } = current;
    pop.remove(); pop = null; current = null;
    document.removeEventListener('pointerdown', onOutside, true); document.removeEventListener('keydown', onKey, true);
    removeEventListener('resize', place); removeEventListener('scroll', onScroll, true);
    if (input.value !== startValue) input.dispatchEvent(new Event('change', { bubbles: true }));
    if (refocus === true) input.focus({ preventScroll: true });
  }
  const onOutside = event => { if (pop && !pop.contains(event.target) && event.target !== current.input) close(false); };
  const onScroll = event => { if (pop && !pop.contains(event.target)) close(false); };
  const onKey = event => { if (event.key === 'Escape') { event.stopPropagation(); event.preventDefault(); close(true); } };

  // posição: abaixo do campo, ou acima quando não cabe; sempre dentro da janela
  function place() {
    if (!pop) return;
    const box = current.input.getBoundingClientRect(), width = pop.offsetWidth, height = pop.offsetHeight;
    pop.style.left = clamp(box.left, 8, innerWidth - width - 8) + 'px';
    pop.style.top = (box.bottom + 8 + height > innerHeight - 8 ? Math.max(8, box.top - height - 8) : box.bottom + 8) + 'px';
  }

  function open(input) {
    if (pop && current.input === input) return close(true);
    close(false);
    const rgb = hexToRgb(input.value) || [0, 0, 0];
    current = { input, hsv: rgbToHsv(rgb), startValue: input.value };
    pop = document.createElement('div'); pop.className = 'cp'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Escolher cor');
    pop.innerHTML = '<div class="cp-area" tabindex="0" role="slider" aria-label="Saturação e brilho"><div class="cp-thumb"></div></div>'
      + '<div class="cp-row">' + (global.EyeDropper ? '<button type="button" class="cp-icon" data-eye title="Conta-gotas" aria-label="Conta-gotas">' + EYE + '</button>' : '')
      + '<div class="cp-hue" tabindex="0" role="slider" aria-label="Matiz" aria-valuemin="0" aria-valuemax="360"><div class="cp-thumb"></div></div>'
      + '<button type="button" class="cp-icon" data-copy title="Copiar o código" aria-label="Copiar o código">' + COPY + '</button></div>'
      + '<label class="cp-hex"><span>HEX</span><input maxlength="7" spellcheck="false" autocomplete="off" aria-label="Código hexadecimal"></label>'
      + '<div class="cp-swatches">' + PRESETS.map(c => '<button type="button" class="cp-swatch" data-color="' + c + '" style="background:' + c + '" title="' + c + '" aria-label="Cor ' + c + '"></button>').join('') + '</div>';
    (input.closest('dialog[open]') || document.body).appendChild(pop); /* dentro de um <dialog> modal, o seletor precisa estar na mesma camada para aparecer */
    const area = pop.querySelector('.cp-area'), hue = pop.querySelector('.cp-hue'), hex = pop.querySelector('.cp-hex input');

    function paint(fromHex) {
      const [h, s, v] = current.hsv, value = rgbToHex(hsvToRgb(current.hsv));
      area.style.background = 'linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent),hsl(' + Math.round(h * 360) + ' 100% 50%)';
      const thumb = area.firstChild; thumb.style.left = s * 100 + '%'; thumb.style.top = (1 - v) * 100 + '%'; thumb.style.background = value;
      hue.firstChild.style.left = h * 100 + '%'; hue.firstChild.style.background = 'hsl(' + Math.round(h * 360) + ' 100% 50%)'; hue.setAttribute('aria-valuenow', Math.round(h * 360));
      if (!fromHex) hex.value = value.slice(1); /* sem o #, como no modelo */
      return value;
    }
    function apply(fromHex) { const value = paint(fromHex); if (input.value !== value) { input.value = value; input.dispatchEvent(new Event('input', { bubbles: true })); } }
    function setHex(text, typing) { const n = normalizeHex(text); if (!n) return false; current.hsv = rgbToHsv(hexToRgb(n)); apply(!!typing); return true; } /* typing: não reescreve o campo enquanto a pessoa digita */
    function drag(el, move) {
      el.addEventListener('pointerdown', event => {
        event.preventDefault(); el.focus({ preventScroll: true }); el.setPointerCapture(event.pointerId);
        const go = e => { const r = el.getBoundingClientRect(); move(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)); apply(); };
        go(event); el.onpointermove = go; el.onpointerup = el.onpointercancel = () => { el.onpointermove = el.onpointerup = el.onpointercancel = null; };
      });
    }
    drag(area, (x, y) => { current.hsv[1] = x; current.hsv[2] = 1 - y; });
    drag(hue, x => { current.hsv[0] = x >= 1 ? .999 : x; });
    const arrows = (el, index, big) => el.addEventListener('keydown', event => {
      const step = event.shiftKey ? .1 : .01, dir = { ArrowRight: [1, 0], ArrowLeft: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key]; if (!dir) return;
      event.preventDefault(); const hsv = current.hsv;
      if (index === 'area') { hsv[1] = clamp(hsv[1] + dir[0] * step); hsv[2] = clamp(hsv[2] + dir[1] * step); } else hsv[0] = clamp(hsv[0] + (dir[0] || dir[1]) * step, 0, .999);
      apply();
    });
    arrows(area, 'area'); arrows(hue, 'hue');
    hex.addEventListener('input', () => { if (normalizeHex(hex.value) && hex.value.replace('#', '').length >= 6) setHex(hex.value, true); });
    hex.addEventListener('change', () => { if (!setHex(hex.value)) hex.value = rgbToHex(hsvToRgb(current.hsv)).slice(1); });
    hex.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); if (setHex(hex.value)) close(true); } });
    pop.querySelectorAll('.cp-swatch').forEach(button => button.onclick = () => setHex(button.dataset.color));
    const eye = pop.querySelector('[data-eye]'); if (eye) eye.onclick = () => new global.EyeDropper().open().then(result => setHex(result.sRGBHex)).catch(() => { });
    const copy = pop.querySelector('[data-copy]'); copy.onclick = () => { navigator.clipboard?.writeText(rgbToHex(hsvToRgb(current.hsv))); copy.classList.add('is-done'); setTimeout(() => copy.classList.remove('is-done'), 900); };

    paint();
    place();
    document.addEventListener('pointerdown', onOutside, true); document.addEventListener('keydown', onKey, true);
    addEventListener('resize', place); addEventListener('scroll', onScroll, true);
    area.focus({ preventScroll: true });
  }

  // troca o seletor nativo (clique, Enter ou Espaço no campo)
  document.addEventListener('click', event => {
    const input = event.target.closest && event.target.closest('input[type=color]');
    if (!input || input.disabled || input.hasAttribute('data-native-color')) return;
    event.preventDefault(); open(input);
  }, true);
  document.addEventListener('keydown', event => {
    const input = event.target.closest && event.target.closest('input[type=color]');
    if (input && event.key === 'Enter' && !input.disabled && !input.hasAttribute('data-native-color')) { event.preventDefault(); open(input); }
  }, true);

  global.ColorPicker = { open, close, normalizeHex };
})(window);
