/** Tiny element builder: h('div.card', { onclick }, child, 'text', [more]). */
export function h(tag, props, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (v == null || v === false) continue;
      if (k === 'html') el.innerHTML = v;
      else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
  }
  append(el, children);
  return el;
}

function append(el, children) {
  for (const c of children) {
    if (c == null || c === false) continue;
    if (Array.isArray(c)) append(el, c);
    else el.append(c);
  }
}

/** Turns trusted, locally built markup into one element. */
export function svg(markup) {
  const t = document.createElement('template');
  t.innerHTML = markup.trim();
  return t.content.firstElementChild;
}

/** 83.456 -> "1:23.45" */
export function formatTime(seconds) {
  if (!Number.isFinite(seconds)) return '--:--.--';
  const cs = Math.floor(seconds * 100 + 1e-6);
  const m = Math.floor(cs / 6000), s = Math.floor(cs / 100) % 60, c = cs % 100;
  return `${m}:${String(s).padStart(2, '0')}.${String(c).padStart(2, '0')}`;
}

/** Signed difference with a real minus sign: "+0.42" or "−1.20". */
export const formatDelta = (d) => `${d < 0 ? '\u2212' : '+'}${Math.abs(d).toFixed(2)}`;

const grouped = new Intl.NumberFormat('en-GB');
export const formatScore = (n) => (Number.isFinite(n) ? grouped.format(Math.round(n)) : '-');

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
