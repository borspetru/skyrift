/**
 * Original poster art for each course, the wingsuit figure and the medals, all drawn here as SVG.
 * Posters work at any proportion, so the same drawing fills a tall card or a wide loading screen.
 */
let uid = 0;
const n1 = (v) => Math.round(v * 10) / 10;

function random(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const poly = (pts, fill, extra = '') => `<path d="M${pts.map((p) => `${n1(p[0])} ${n1(p[1])}`).join('L')}Z" fill="${fill}" ${extra}/>`;
const gradient = (id, stops, attrs = 'x1="0" y1="0" x2="0" y2="1"') =>
  `<linearGradient id="${id}" ${attrs}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`;

const FIGURE = {
  body: 'M50 3c4.500 0 7 3.500 7 8l3 5 5 6-2 25 6 32-9 3-9-22h-2l-9 22-9-3 6-32-2-25 5-6 3-5c0-4.500 2.500-8 7-8z',
  wings: 'M54 17l43 12-1 7L61 62H39L4 36l-1-7L46 17z',
  tail: 'M39 56h22l5 21-16-6-16 6z',
};
const TRAILING = 'M96 36L61 62l-.500-6L95 32zM4 36l35 26 .500-6L5 32z';

/** Wingsuit seen from above: suit colour all over, with stripes in the trail colour, as on the pilot. */
export function figure({ primary, accent }, stripe = '#f3f7f6', cls = '') {
  return `<svg class="${cls}" viewBox="0 0 100 86" aria-hidden="true"><path d="${FIGURE.wings}" fill="${primary}"/><path d="${FIGURE.tail}" fill="${primary}"/><path d="${TRAILING}" fill="${stripe}"/><path d="${FIGURE.body}" fill="${primary}" stroke="${accent}" stroke-width="1.800" stroke-linejoin="round"/><path d="M41 25l9 6 9-6v6l-9 6-9-6z" fill="${stripe}"/><path d="M40 47h20l.500 4h-21z" fill="${accent}"/><circle cx="50" cy="10" r="7" fill="${accent}"/><path d="M44.500 8.500a6.500 6.500 0 0 1 11 0l-1.500 3.500h-8z" fill="#f3f7f6" opacity=".9"/></svg>`;
}

const glider = (x, y, s, rot, color) =>
  `<g transform="translate(${n1(x)} ${n1(y)}) rotate(${rot}) scale(${n1(s * 100) / 10000}) translate(-50 -40)" fill="${color}">${Object.values(FIGURE).map((d) => `<path d="${d}"/>`).join('')}</g>`;

function flightLine(w, h, color) {
  const u = Math.min(w, h * 0.9);
  const cx = w * 0.56, cy = h * 0.36;
  return `<path d="M${n1(-u * 0.05)} ${n1(cy - u * 0.34)}C${n1(w * 0.2)} ${n1(cy - u * 0.1)} ${n1(w * 0.3)} ${n1(cy + u * 0.16)} ${n1(cx - u * 0.05)} ${n1(cy + u * 0.02)}" fill="none" stroke="${color}" stroke-width="${n1(u * 0.006)}" stroke-linecap="round" opacity=".85"/>${glider(cx, cy, u * 0.17, 62, color)}`;
}

function cloudBank(r, w, y, size, fill, opacity) {
  let d = `M${n1(-size)} ${n1(y + size)}`, x = -size;
  while (x < w + size) {
    const s = size * (0.5 + r() * 0.8);
    d += `a${n1(s * 0.55)} ${n1(s * 0.45)} 0 0 1 ${n1(s)} ${n1((r() - 0.5) * size * 0.16)}`;
    x += s;
  }
  return `<path d="${d}V${n1(y + size * 30)}H${n1(-size)}Z" fill="${fill}" opacity="${opacity}"/>`;
}

function island(r, x, y, s, water) {
  const under = [[x - s, y]];
  const steps = 9;
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    under.push([x - s + 2 * s * t, y + s * (0.25 + Math.sin(t * Math.PI) ** 1.4 * 0.95 * (0.75 + r() * 0.4))]);
  }
  under.push([x + s, y]);
  let out = water ? `<rect x="${n1(x + s * 0.34)}" y="${n1(y)}" width="${n1(s * 0.16)}" height="${n1(s * 2.6)}" fill="url(#${water})"/>` : '';
  out += poly(under, '#7d5a48');
  out += poly(under.map(([px, py], i) => [px < x ? px : x + (px - x) * 0.98, i % 2 ? py * 0.45 + y * 0.55 : y]), '#9a7258');
  out += `<path d="M${n1(x - s * 1.04)} ${n1(y + s * 0.05)}Q${n1(x)} ${n1(y - s * 0.34)} ${n1(x + s * 1.04)} ${n1(y + s * 0.05)}Q${n1(x + s * 0.5)} ${n1(y + s * 0.2)} ${n1(x)} ${n1(y + s * 0.11)}T${n1(x - s * 1.04)} ${n1(y + s * 0.05)}Z" fill="#4f9d5d"/>`;
  for (let i = 0; i < 6; i++) {
    const tx = x + (r() - 0.55) * s * 1.2, ts = s * (0.12 + r() * 0.12), ty = y - s * 0.1;
    out += `<path d="M${n1(tx)} ${n1(ty)}v${n1(-ts)}" stroke="#5c4033" stroke-width="${n1(s * 0.035)}"/><ellipse cx="${n1(tx)}" cy="${n1(ty - ts * 1.4)}" rx="${n1(ts * 0.75)}" ry="${n1(ts)}" fill="${i % 2 ? '#2f7d4f' : '#3d8f58'}"/>`;
  }
  return out;
}

const SCENES = {
  'cloud-gardens'(w, h, r, id) {
    const u = Math.min(w, h);
    return `<defs>${gradient(`${id}s`, [[0, '#58b1dc'], [0.55, '#bfe3ea'], [1, '#ffe6bd']])}${gradient(`${id}f`, [[0, '#ffffff', 0.95], [1, '#ffffff', 0]])}</defs>
      <rect width="${w}" height="${h}" fill="url(#${id}s)"/><circle cx="${n1(w * 0.74)}" cy="${n1(h * 0.2)}" r="${n1(u * 0.15)}" fill="#fff7dd"/>
      ${cloudBank(r, w, h * 0.52, u * 0.16, '#ffffff', 0.45)}
      ${island(r, w * 0.16, h * 0.33, u * 0.11, null)}${island(r, w * 0.86, h * 0.47, u * 0.16, `${id}f`)}
      ${cloudBank(r, w, h * 0.7, u * 0.22, '#ffffff', 0.7)}
      ${island(r, w * 0.3, h * 0.62, u * 0.3, `${id}f`)}
      ${cloudBank(r, w, h * 0.86, u * 0.3, '#fffaf0', 0.95)}`;
  },

  'red-canyon'(w, h, r, id) {
    const u = Math.min(w, h);
    const layer = (y, size, color, strata) => {
      const pts = [[-10, h + 10]];
      let x = -10;
      while (x < w + size) {
        const top = y - size * (0.2 + r() * 0.9), width = size * (0.5 + r() * 0.9), step = size * 0.09;
        pts.push([x, y], [x + step, y], [x + step * 1.4, (y + top) / 2], [x + step * 2.2, (y + top) / 2], [x + step * 2.6, top],
          [x + step * 2.6 + width, top], [x + step * 3 + width, (y + top) / 2 + size * 0.06], [x + step * 3.8 + width, (y + top) / 2 + size * 0.06], [x + step * 4.2 + width, y]);
        x += step * 4.2 + width + size * r() * 0.5;
      }
      pts.push([w + size * 3, h + 10]);
      const clip = `${id}c${Math.round(y)}`;
      let lines = '';
      for (let i = 0; i < 9; i++) lines += `<rect x="0" y="${n1(y - size + i * size * 0.26)}" width="${w}" height="${n1(size * (0.03 + r() * 0.05))}" fill="${strata}"/>`;
      return `<clipPath id="${clip}">${poly(pts, '#000')}</clipPath>${poly(pts, color)}<g clip-path="url(#${clip})" opacity=".5">${lines}</g>`;
    };
    const ax = w * 0.5, ay = h * 1.02, as = u * 0.52;
    return `<defs>${gradient(`${id}s`, [[0, '#f8b56b'], [0.5, '#ffdca6'], [1, '#f7a06a']])}</defs>
      <rect width="${w}" height="${h}" fill="url(#${id}s)"/><circle cx="${n1(w * 0.28)}" cy="${n1(h * 0.24)}" r="${n1(u * 0.13)}" fill="#fff0cf"/>
      ${layer(h * 0.56, u * 0.22, '#e58a5a', '#d97849')}${layer(h * 0.68, u * 0.32, '#c95f3c', '#b54f31')}
      <path fill-rule="evenodd" d="M${n1(ax - as * 1.5)} ${n1(ay)}L${n1(ax - as * 1.25)} ${n1(ay - as * 0.75)}L${n1(ax - as * 0.8)} ${n1(ay - as * 0.98)}L${n1(ax + as * 0.1)} ${n1(ay - as * 1.06)}L${n1(ax + as * 0.7)} ${n1(ay - as * 0.92)}L${n1(ax + as * 1.05)} ${n1(ay - as * 0.55)}L${n1(ax + as * 1.4)} ${n1(ay)}ZM${n1(ax - as * 0.62)} ${n1(ay + 5)}C${n1(ax - as * 0.7)} ${n1(ay - as * 0.8)} ${n1(ax + as * 0.55)} ${n1(ay - as)} ${n1(ax + as * 0.6)} ${n1(ay + 5)}Z" fill="#8e3524"/>
      <path d="M${n1(ax - as * 1.25)} ${n1(ay - as * 0.75)}L${n1(ax - as * 0.8)} ${n1(ay - as * 0.98)}L${n1(ax + as * 0.1)} ${n1(ay - as * 1.06)}L${n1(ax + as * 0.7)} ${n1(ay - as * 0.92)}L${n1(ax + as * 0.5)} ${n1(ay - as * 0.86)}L${n1(ax - as * 0.3)} ${n1(ay - as * 0.93)}Z" fill="#b34a30"/>
      ${poly([[-5, h + 5], [-5, h * 0.74], [u * 0.12, h * 0.77], [u * 0.17, h * 0.88], [u * 0.3, h * 0.93], [u * 0.34, h + 5]], '#5e2018')}`;
  },

  'neon-city'(w, h, r, id) {
    const u = Math.min(w, h), floor = h * 0.86;
    const towers = (base, tall, wide, color, lit, signs) => {
      let out = '', x = -wide * r();
      while (x < w) {
        const tw = wide * (0.6 + r() * 0.7), top = base - tall * (0.45 + r() * 0.75);
        out += `<rect x="${n1(x)}" y="${n1(top)}" width="${n1(tw)}" height="${n1(base - top)}" fill="${color}"/>`;
        if (r() > 0.5) out += `<rect x="${n1(x + tw * 0.44)}" y="${n1(top - tall * 0.13)}" width="${n1(Math.max(1, tw * 0.05))}" height="${n1(tall * 0.14)}" fill="${color}"/>`;
        const cell = tw / 6;
        if (lit) {
          for (let wy = top + cell; wy < base - cell; wy += cell * 1.5) {
            for (let c = 1; c < 5; c++) if (r() < lit) out += `<rect x="${n1(x + cell * (c + 0.15))}" y="${n1(wy)}" width="${n1(cell * 0.7)}" height="${n1(cell * 0.75)}" fill="${r() > 0.35 ? '#ffd796' : '#9fe6ee'}" opacity="${n1(0.45 + r() * 0.55)}"/>`;
          }
        }
        if (signs && r() > 0.45) {
          const c = ['#ff5a7a', '#3fd8d0', '#ffb13d'][Math.floor(r() * 3)];
          out += `<rect x="${n1(x + tw * 0.98)}" y="${n1(top + tall * 0.12)}" width="${n1(tw * 0.17)}" height="${n1(tall * 0.34)}" fill="#1a1435"/><rect x="${n1(x + tw * 1.02)}" y="${n1(top + tall * 0.135)}" width="${n1(tw * 0.09)}" height="${n1(tall * 0.31)}" fill="${c}"/>`;
        }
        x += tw + wide * r() * 0.35;
      }
      return out;
    };
    let wet = '';
    for (let i = 0; i < 26; i++) {
      const ww = u * (0.05 + r() * 0.22);
      wet += `<rect x="${n1(r() * w)}" y="${n1(floor + r() * (h - floor))}" width="${n1(ww)}" height="${n1(u * 0.006)}" fill="${['#ff5a7a', '#3fd8d0', '#ffd796'][i % 3]}" opacity="${n1(0.25 + r() * 0.5)}"/>`;
    }
    return `<defs>${gradient(`${id}s`, [[0, '#17193f'], [0.45, '#45306f'], [0.8, '#d0627c'], [1, '#f0a07a']])}${gradient(`${id}m`, [[0, '#d0627c', 0], [1, '#d0627c', 0.55]])}</defs>
      <rect width="${w}" height="${h}" fill="url(#${id}s)"/>
      ${towers(floor, h * 0.42, u * 0.13, '#5b3c78', 0, false)}<rect y="${n1(h * 0.4)}" width="${w}" height="${n1(h * 0.46)}" fill="url(#${id}m)"/>
      ${towers(floor, h * 0.36, u * 0.19, '#322556', 0.28, false)}${towers(floor + 2, h * 0.27, u * 0.27, '#1a1435', 0.42, true)}
      <rect y="${n1(floor)}" width="${w}" height="${n1(h - floor)}" fill="#120e28"/>${wet}`;
  },

  'frost-caverns'(w, h, r, id) {
    const u = Math.min(w, h);
    const spikes = (up, count, len, dark, light) => {
      let out = '';
      const base = up ? h + 5 : -5, dir = up ? -1 : 1;
      for (let i = 0; i < count; i++) {
        const x = ((i + 0.2 + r() * 0.6) / count) * w, s = (w / count) * (0.75 + r() * 0.7);
        const edge = Math.abs(x / w - 0.5) * 2;
        const l = len * (0.35 + edge * 0.75) * (0.7 + r() * 0.5), tip = x + (r() - 0.5) * s * 0.3;
        out += poly([[x - s * 0.7, base], [x + s * 0.7, base], [x + s * 0.25, base + dir * l * 0.45], [tip, base + dir * l], [x - s * 0.3, base + dir * l * 0.4]], dark);
        out += poly([[x - s * 0.7, base], [x - s * 0.05, base], [tip, base + dir * l], [x - s * 0.3, base + dir * l * 0.4]], light);
      }
      return out;
    };
    return `<defs><radialGradient id="${id}s" cx=".54" cy=".4" r=".75"><stop offset="0" stop-color="#f6fffd"/><stop offset=".28" stop-color="#bdeaf0"/><stop offset=".62" stop-color="#5fb0cc"/><stop offset="1" stop-color="#1f5f83"/></radialGradient></defs>
      <rect width="${w}" height="${h}" fill="url(#${id}s)"/>
      ${spikes(false, Math.round(w / (u * 0.13)), h * 0.34, '#86cbdc', '#a9dde8')}${spikes(true, Math.round(w / (u * 0.15)), h * 0.3, '#7cc3d8', '#a4dbe6')}
      ${spikes(false, Math.round(w / (u * 0.21)), h * 0.3, '#3a8db0', '#5aa9c6')}${spikes(true, Math.round(w / (u * 0.23)), h * 0.34, '#317fa4', '#58a5c3')}
      ${spikes(false, Math.round(w / (u * 0.34)), h * 0.17, '#174e70', '#226488')}${spikes(true, Math.round(w / (u * 0.36)), h * 0.24, '#123f5e', '#1e5a7e')}`;
  },

  'storm-spire'(w, h, r, id) {
    const u = Math.min(w, h), cx = w * 0.62, top = h * 0.2;
    let swirl = '';
    for (let i = 0; i < 16; i++) {
      const rx = u * (0.14 + i * 0.085), o = r() * 60;
      swirl += `<ellipse cx="${n1(cx)}" cy="${n1(top + i * u * 0.012)}" rx="${n1(rx)}" ry="${n1(rx * 0.3)}" fill="none" stroke="${i % 2 ? '#8d8aa6' : '#3b3e5b'}" stroke-width="${n1(u * (0.012 + r() * 0.03))}" stroke-dasharray="${n1(rx * (1.6 + r() * 1.5))} ${n1(rx * (0.3 + r() * 0.6))}" stroke-dashoffset="${n1(o)}" opacity=".55"/>`;
    }
    const left = [], right = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12, half = u * (0.012 + t * t * 0.24), y = top + (h * 1.02 - top) * t;
      left.push([cx - half * (0.85 + r() * 0.35), y], [cx - half * (1.1 + r() * 0.3), y + h * 0.03]);
      right.push([cx + half * (0.85 + r() * 0.35), y], [cx + half * (1.1 + r() * 0.3), y + h * 0.03]);
    }
    const mid = left.map(([x, y], i) => [x + (right[i][0] - x) * (0.4 + (i % 3) * 0.06), y]);
    const bolt = (x, y, len, s) => {
      const pts = [[x, y]];
      for (let i = 1; i <= 11; i++) pts.push([x + (r() - 0.55 - i * 0.03) * s * 0.55, y + (len * (i + r() * 0.5)) / 11]);
      const d = `M${pts.map((p) => p.map(n1).join(' ')).join('L')}`;
      return `<path d="${d}" fill="none" stroke="#fff6c4" stroke-width="${n1(u * 0.03)}" opacity=".25" stroke-linejoin="round"/><path d="${d}" fill="none" stroke="#fffbe0" stroke-width="${n1(u * 0.009)}" stroke-linejoin="bevel"/>`;
    };
    let rain = '';
    for (let i = 0; i < 70; i++) {
      const x = r() * w * 1.1, y = r() * h, l = u * (0.03 + r() * 0.05);
      rain += `M${n1(x)} ${n1(y)}l${n1(-l * 0.3)} ${n1(l)}`;
    }
    return `<defs>${gradient(`${id}s`, [[0, '#23263c'], [0.5, '#5a5d7d'], [1, '#c3aaa6']])}</defs>
      <rect width="${w}" height="${h}" fill="url(#${id}s)"/>${swirl}${bolt(w * 0.24, h * 0.14, h * 0.5, u * 0.22)}
      ${poly([...left, ...right.reverse()], '#20222f')}${poly([...left, ...mid.reverse()], '#474a61')}
      ${cloudBank(r, w, h * 0.84, u * 0.26, '#8f8b9f', 0.75)}${cloudBank(r, w, h * 0.93, u * 0.3, '#3a3c52', 0.95)}
      <path d="${rain}" stroke="#dfe4ee" stroke-width="${n1(u * 0.0035)}" opacity=".45"/>`;
  },
};

const SEEDS = { 'cloud-gardens': 11, 'red-canyon': 27, 'neon-city': 5, 'frost-caverns': 42, 'storm-spire': 8 };

/** Poster for a course as SVG markup. */
export function poster(courseId, w = 300, h = 460) {
  const scene = SCENES[courseId];
  if (!scene) return '';
  const id = `pa${uid++}`;
  const line = courseId === 'frost-caverns' ? '#0c3550' : courseId === 'red-canyon' ? '#4a1710' : '#ffffff';
  return `<svg class="poster" viewBox="0 0 ${w} ${h}" preserveAspectRatio="xMidYMid slice" aria-hidden="true">${scene(w, h, random(SEEDS[courseId]), id)}${flightLine(w, h, line)}</svg>`;
}

const MEDAL = { gold: ['#f3bd3c', '#6b4700'], silver: ['#cfd9de', '#33434d'], bronze: ['#d08a4e', '#4b2608'] };
export const MEDAL_NAMES = { gold: 'Gold', silver: 'Silver', bronze: 'Bronze' };

/** A cut disc with one, two or three wing stripes, so rank never depends on colour alone. */
export function medal(tier, cls = 'medal') {
  if (!tier) return `<svg class="${cls} is-empty" viewBox="0 0 40 40" aria-hidden="true"><circle cx="20" cy="20" r="16.500" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 4" opacity=".55"/></svg>`;
  const [fill, ink] = MEDAL[tier];
  const count = { bronze: 1, silver: 2, gold: 3 }[tier];
  let marks = '';
  for (let i = 0; i < count; i++) {
    const y = 20 + (i - (count - 1) / 2) * 7;
    marks += `<path d="M9 ${y + 3}L20 ${y - 3}L31 ${y + 3}" fill="none" stroke="${ink}" stroke-width="3.400"/>`;
  }
  return `<svg class="${cls}" viewBox="0 0 40 40" role="img" aria-label="${MEDAL_NAMES[tier]} medal"><circle cx="20" cy="20" r="19" fill="${fill}"/><circle cx="20" cy="20" r="16.500" fill="none" stroke="${ink}" stroke-opacity=".35" stroke-width="1.500"/>${marks}</svg>`;
}

export const lockIcon = '<svg class="lock" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 11V8a5 5 0 0 1 10 0v3" fill="none" stroke="currentColor" stroke-width="2.600"/><rect x="4" y="11" width="16" height="11" fill="currentColor"/></svg>';
export const checkIcon = '<svg class="check" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l5 5L20 6" fill="none" stroke="currentColor" stroke-width="3.500"/></svg>';
