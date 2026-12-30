/**
 * Wingsuit fabric: two arm wings and a leg wing. Each is a Coons patch stretched between the pilot's joints and
 * rebuilt every frame, with an upper and a lower skin so it has the thickness of a real ram-air suit.
 */
import {
  BufferAttribute, BufferGeometry, CanvasTexture, Color, DoubleSide, DynamicDrawUsage, Mesh, MeshPhysicalMaterial,
  RepeatWrapping, SRGBColorSpace, Vector3,
} from 'three';

const NS = 24, NV = 14;            // across the span, along the chord
const RIBS = 6;
const SSS = 0.7;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const v3 = () => new Vector3();
const _w = v3();

/**
 * How much each of three joints counts for a point `t` along a limb whose middle joint is at `mid`: a quadratic through all
 * three, blended with the straight limb so it follows the bones closely. Constant, so it is worked out once.
 */
function bend(t, mid) {
  const l = [(t - mid) * (t - 1) / mid, t * (t - 1) / (mid * (mid - 1)), t * (t - mid) / (1 - mid)];
  const k = t < mid ? t / mid : (t - mid) / (1 - mid), straight = t < mid ? [1 - k, k, 0] : [0, 1 - k, k];
  return l.map((x, i) => 0.35 * x + 0.65 * straight[i]);
}
const along = (n, fn) => Array.from({ length: n + 1 }, (_, i) => fn(i / n));
/** sin and cos of `k v` down the chord. A ripple sin(k v + phase) then needs one sin and cos per column instead of per point. */
const ripple = (k) => [Float64Array.from(along(NV, (v) => Math.sin(k * v))), Float64Array.from(along(NV, (v) => Math.cos(k * v)))];

const LEADING = along(NS, (u) => bend(u, 0.53)), BODY = along(NV, (v) => bend(v, 0.6)), LEG = along(NV, (v) => bend(v, 0.5));
const CELL = along(NS, (u) => Math.abs(Math.sin(u * RIBS * Math.PI)));
const ARM_BELLY = along(NV, (v) => Math.sin(Math.min(1, v * 1.08) * Math.PI) ** 0.8), LEG_BELLY = along(NV, (v) => Math.sin(Math.min(1, v * 1.05) * Math.PI));
const CHORD_SIN = along(NV, (v) => Math.sin(v * Math.PI)), ROOT = along(NV, Math.sqrt);
const [S9, C9] = ripple(9), [S5, C5] = ripple(5), [S14, C14] = ripple(14), [S8, C8] = ripple(8), [S4, C4] = ripple(4);
/** Two edges of the patch, sampled down the chord. */
const _e0 = new Float64Array((NV + 1) * 3), _e1 = new Float64Array((NV + 1) * 3), _skin = new Float32Array((NS + 1) * (NV + 1) * 3);

class Panel {
  /** `flip`: the span runs right to left, so winding and normals are mirrored. */
  constructor(material, flip) {
    this.flip = flip;
    const count = (NS + 1) * (NV + 1);
    this.count = count;
    this.position = new Float32Array(count * 6);
    this.normal = new Float32Array(count * 6);
    this.mid = new Float32Array(count * 3);
    this.half = new Float32Array(count);
    const uv = new Float32Array(count * 4), index = [];
    for (let layer = 0; layer < 2; layer++) {
      for (let i = 0; i <= NS; i++) {
        for (let j = 0; j <= NV; j++) {
          const k = layer * count + i * (NV + 1) + j;
          uv[k * 2] = i / NS; uv[k * 2 + 1] = 1 - j / NV;
          if (i < NS && j < NV) {
            const a = k, b = k + 1, c = k + NV + 1, d = c + 1;
            if ((layer === 1) !== flip) index.push(a, c, b, b, c, d); else index.push(a, b, c, b, d, c);
          }
        }
      }
    }
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(this.position, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('normal', new BufferAttribute(this.normal, 3).setUsage(DynamicDrawUsage));
    g.setAttribute('uv', new BufferAttribute(uv, 2));
    g.setIndex(index);
    this.geometry = g;
    this.mesh = new Mesh(g, material);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
  }

  /** Builds both skins and their normals from the mid surface. The first skin is on the pilot's back. */
  finish() {
    const { flip, mid, half, position, normal, count } = this, sign = flip ? -1 : 1;
    // Skins first...
    normals(mid, 0, sign, 1, _skin, 0);
    for (let k = 0, o = 0, q = count * 3; k < count; k++) {
      const h = half[k], g = -0.75 * h;
      for (let n = 0; n < 3; n++, o++, q++) { position[o] = mid[o] + _skin[o] * h; position[q] = mid[o] + _skin[o] * g; }
    }
    // ...then normals of the finished skins, so folds and ribs catch the light.
    normals(position, 0, sign, 1, normal, 0);
    normals(position, count * 3, -sign, -1, normal, count * 3);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }
}

/** Normals of the grid in `a` from index `base` on, by the neighbours of each vertex. `up`: y where the cloth is folded to nothing. */
function normals(a, base, sign, up, out, to) {
  const W = (NV + 1) * 3;
  for (let i = 0; i <= NS; i++) {
    const row = base + i * W, next = i < NS ? W : 0, last = i > 0 ? W : 0;
    for (let j = 0; j <= NV; j++, to += 3) {
      const o = row + j * 3, u1 = o + next, u0 = o - last, w1 = j < NV ? o + 3 : o, w0 = j > 0 ? o - 3 : o;
      const ux = a[u1] - a[u0], uy = a[u1 + 1] - a[u0 + 1], uz = a[u1 + 2] - a[u0 + 2];
      const wx = a[w1] - a[w0], wy = a[w1 + 1] - a[w0 + 1], wz = a[w1 + 2] - a[w0 + 2];
      const x = wy * uz - wz * uy, y = wz * ux - wx * uz, z = wx * uy - wy * ux, d = x * x + y * y + z * z;
      if (d < 1e-14) { out[to] = 0; out[to + 1] = up; out[to + 2] = 0; continue; }
      const k = sign / Math.sqrt(d);
      out[to] = x * k; out[to + 1] = y * k; out[to + 2] = z * k;
    }
  }
}

/** Fabric pattern: panels, seams and a trailing accent band. White-ish areas take no tint, so it is drawn in colour. */
function paint(canvas, suit, accent, leg) {
  const g = canvas.getContext('2d'), S = canvas.width;
  const c = new Color(), hsl = {};
  const shade = (color, k) => {
    c.set(color).getHSL(hsl);
    return `#${c.setHSL(hsl.h, hsl.s, clamp(hsl.l * k, 0, 1)).getHexString()}`;
  };
  g.fillStyle = shade(suit, 1);
  g.fillRect(0, 0, S, S);
  // Alternate cells are slightly darker, so the structure reads even from the chase camera.
  for (let i = 0; i < RIBS; i++) if (i % 2) { g.fillStyle = shade(suit, 0.86); g.fillRect((i / RIBS) * S, 0, S / RIBS, S); }
  // Leading edge reinforcement (arm side is v = 0, drawn at the top).
  g.fillStyle = shade(suit, 0.45);
  g.fillRect(0, 0, S, S * (leg ? 0.08 : 0.13));
  g.fillStyle = accent;
  if (leg) {
    g.beginPath(); g.moveTo(0, S * 0.62); g.lineTo(S / 2, S * 0.8); g.lineTo(S, S * 0.62); g.lineTo(S, S * 0.74); g.lineTo(S / 2, S * 0.92); g.lineTo(0, S * 0.74);
    g.fill();
  } else {
    g.beginPath(); g.moveTo(S * 0.18, S); g.lineTo(S, S * 0.3); g.lineTo(S, S * 0.68); g.lineTo(S * 0.52, S); g.fill();
    g.fillStyle = shade(accent, 1.35);
    g.beginPath(); g.moveTo(S * 0.6, S); g.lineTo(S, S * 0.75); g.lineTo(S, S * 0.83); g.lineTo(S * 0.73, S); g.fill();
  }
  // Seams.
  g.strokeStyle = 'rgba(0,0,0,0.38)'; g.lineWidth = S / 170;
  for (let i = 1; i < RIBS; i++) { g.beginPath(); g.moveTo((i / RIBS) * S, 0); g.lineTo((i / RIBS) * S, S); g.stroke(); }
  g.strokeStyle = 'rgba(0,0,0,0.55)'; g.lineWidth = S / 50;
  g.beginPath(); g.moveTo(0, S); g.lineTo(S, S); g.stroke();
}

export class Wingsuit {
  constructor(materials) {
    this.sssColor = new Color('#ff8a4a');
    this.textures = [];
    const make = (leg) => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 512;
      const map = new CanvasTexture(canvas);
      map.colorSpace = SRGBColorSpace;
      map.wrapS = map.wrapT = RepeatWrapping;
      map.anisotropy = 8;
      this.textures.push({ canvas, map, leg });
      const m = new MeshPhysicalMaterial({
        map, roughness: 0.62, metalness: 0, sheen: 0.5, sheenRoughness: 0.5, side: DoubleSide,
      });
      m.name = leg ? 'wing-leg' : 'wing-arm';
      return materials?.prepare?.(m, { noise: 0, sharp: true, sss: { color: this.sssColor, strength: SSS, thickness: 0.3 } }) ?? m;
    };
    const arm = make(false), leg = make(true);
    this.left = new Panel(arm, true); this.right = new Panel(arm, false); this.legs = new Panel(leg, false);
    this.panels = [this.left, this.right, this.legs];
    this.materials = [arm, leg];
    this.library = materials;
    this.tipL = v3(); this.tipR = v3();
    this.points = Array.from({ length: 9 }, v3);
    this.setStyle('#e2572b', '#ffd23f');
  }

  setStyle(suit, accent) {
    const c = this.sssColor.set(suit).lerp(_white, 0.25);
    for (const m of this.materials) this.library?.uniforms?.(m)?.skSss?.value.set(c.r, c.g, c.b, SSS);
    for (const { canvas, map, leg } of this.textures) { paint(canvas, suit, accent, leg); map.needsUpdate = true; }
  }

  /**
   * @param rig solved PilotRig
   * @param pose { time, tuck, wind (0..1 with speed), pull, turn, crash (0..1: no air in the cells, cloth hangs loose),
   *   gather (0..1: limbs drawn in, cloth folded between them), air (-1..1: blown from the back .. from the belly) }
   */
  update(rig, pose) {
    this.#arm(rig, 'L', this.left, this.tipL, pose);
    this.#arm(rig, 'R', this.right, this.tipR, pose);
    this.#leg(rig, pose);
  }

  #arm(rig, side, panel, tip, { time, tuck, wind, turn, crash = 0, gather = 0, air = 0 }) {
    const s = side === 'R' ? 1 : -1;
    const [shoulder, elbow, wrist, armpit, hip, knee, cornerBody] = this.points;
    shoulder.copy(rig.joint(`upperArm${side}`)); elbow.copy(rig.joint(`foreArm${side}`)); wrist.copy(rig.joint(`hand${side}`));
    // The fabric is anchored on the outside of the body, not at the joint centres.
    armpit.copy(shoulder); armpit.x -= s * 0.03; armpit.y -= 0.02;
    hip.copy(rig.joint(`thigh${side}`)); hip.x += s * 0.055; hip.z -= 0.04;
    knee.copy(rig.joint(`shin${side}`)); knee.x += s * 0.03;
    cornerBody.lerpVectors(hip, knee, 0.97);
    // Wing tip: just past the hand and behind it.
    tip.copy(wrist).sub(elbow).normalize().multiplyScalar(0.1).add(wrist);
    tip.z += (0.24 - tuck * 0.14) * (1 - gather);
    if (gather > 0) tip.addScaledVector(_w.subVectors(hip, wrist).normalize(), 0.09 * gather); // slack, hanging towards the hip
    const loaded = 1 + turn * s * 0.35;                 // the outer wing carries more in a turn
    const billow = (0.055 + 0.05 * wind) * loaded * (1 - 0.35 * tuck) * (1 - 1.5 * crash) * (1 - 0.75 * gather) + 0.11 * air * (1 - 0.6 * gather);
    const flutter = (0.004 + 0.02 * wind * wind + 0.01 * wind) * (1 + gather);
    const seed = s * 1.7;
    for (let j = 0, o = 0; j <= NV; j++, o += 3) {
      const v = j / NV, [b0, b1, b2] = BODY[j];
      _e0[o] = armpit.x * b0 + hip.x * b1 + cornerBody.x * b2; _e0[o + 1] = armpit.y * b0 + hip.y * b1 + cornerBody.y * b2; _e0[o + 2] = armpit.z * b0 + hip.z * b1 + cornerBody.z * b2; // body side
      _e1[o] = wrist.x + (tip.x - wrist.x) * v; _e1[o + 1] = wrist.y + (tip.y - wrist.y) * v; _e1[o + 2] = wrist.z + (tip.z - wrist.z) * v;                                             // tip side
    }
    const { mid, half } = panel;
    for (let i = 0, k = 0, o = 0; i <= NS; i++) {
      const u = i / NS, [a0, a1, a2] = LEADING[i];
      // Leading edge...
      const ax = shoulder.x * a0 + elbow.x * a1 + wrist.x * a2, ay = shoulder.y * a0 + elbow.y * a1 + wrist.y * a2, az = shoulder.z * a0 + elbow.z * a1 + wrist.z * a2;
      // ...and trailing edge, cut in like a real suit.
      const cut = Math.sin(u * Math.PI);
      const cx = cornerBody.x + (tip.x - cornerBody.x) * u, cy = cornerBody.y + (tip.y - cornerBody.y) * u + cut * billow * 0.35, cz = cornerBody.z + (tip.z - cornerBody.z) * u - cut * 0.07 * (1 - tuck) * (1 - gather);
      const spanFade = Math.min(1, u * 5) * Math.min(1, (1 - u) * 6 + 0.12);
      const p1 = u * 7 - time * 41 + seed, p2 = u * 13 - time * 63 + seed * 2, p3 = u * 9 - time * 18;
      const s1 = Math.sin(p1), c1 = Math.cos(p1), s2 = Math.sin(p2), c2 = Math.cos(p2), s3 = Math.sin(p3), c3 = Math.cos(p3);
      for (let j = 0, q = 0; j <= NV; j++, k++, o += 3, q += 3) {
        const v = j / NV, r = 1 - u, w = 1 - v, e = r * w, f = r * v, g = u * w, h = u * v;
        const wave = (S9[j] * c1 + C9[j] * s1) * 0.6 + (S5[j] * c2 + C5[j] * s2) * 0.4;
        const fold = crash > 0 ? crash * (0.05 * Math.sin(v * 11 + u * 6 + time * 9 + seed) + 0.035 * Math.sin(u * 19 - v * 5 - time * 13)) : 0;
        mid[o] = ax * w + cx * v + _e0[q] * r + _e1[q] * u - shoulder.x * e - cornerBody.x * f - wrist.x * g - tip.x * h;
        mid[o + 1] = ay * w + cy * v + _e0[q + 1] * r + _e1[q + 1] * u - shoulder.y * e - cornerBody.y * f - wrist.y * g - tip.y * h
          + spanFade * (billow * ARM_BELLY[j] + flutter * wave * v * v + 0.012 * tuck * (S14[j] * c3 + C14[j] * s3) + fold * ROOT[j]);
        mid[o + 2] = az * w + cz * v + _e0[q + 2] * r + _e1[q + 2] * u - shoulder.z * e - cornerBody.z * f - wrist.z * g - tip.z * h;
        // Thickness: wraps the arm at the front, tapers to nothing at the trailing edge.
        half[k] = w * (0.046 + 0.05 * ROOT[j]) * (0.62 + 0.38 * r) * (1 - 0.6 * crash) + CELL[i] * 0.011 * (1 - crash) * CHORD_SIN[j] + 0.0015;
      }
    }
    panel.finish();
  }

  #leg(rig, { time, tuck, wind, pull, crash = 0, gather = 0, air = 0 }) {
    const [hipL, kneeL, footL, hipR, kneeR, footR] = this.points;
    for (let n = 0; n < 2; n++) {
      const side = n ? 'R' : 'L', s = n ? 1 : -1, hip = this.points[n * 3], knee = this.points[n * 3 + 1], foot = this.points[n * 3 + 2];
      hip.copy(rig.joint(`thigh${side}`)); hip.x -= s * 0.045; hip.z += 0.05 * (1 - gather);
      knee.copy(rig.joint(`shin${side}`)); foot.copy(rig.joint(`foot${side}`));
      if (gather > 0) hip.addScaledVector(_w.subVectors(knee, hip).normalize(), 0.1 * gather); // between the thighs, not behind them
      foot.z += 0.05 * (1 - gather);
      if (gather > 0) foot.addScaledVector(_w.subVectors(foot, knee).normalize(), 0.05 * gather);
    }
    const billow = (0.04 + 0.045 * wind) * (1 + pull * 0.4) * (1 - 0.6 * tuck) * (1 - 1.5 * crash) * (1 - gather) + 0.09 * air * (1 - 0.6 * gather);
    const flutter = 0.003 + 0.022 * wind * wind;
    for (let j = 0, o = 0; j <= NV; j++, o += 3) {
      const [b0, b1, b2] = LEG[j];
      _e0[o] = hipL.x * b0 + kneeL.x * b1 + footL.x * b2; _e0[o + 1] = hipL.y * b0 + kneeL.y * b1 + footL.y * b2; _e0[o + 2] = hipL.z * b0 + kneeL.z * b1 + footL.z * b2;
      _e1[o] = hipR.x * b0 + kneeR.x * b1 + footR.x * b2; _e1[o + 1] = hipR.y * b0 + kneeR.y * b1 + footR.y * b2; _e1[o + 2] = hipR.z * b0 + kneeR.z * b1 + footR.z * b2;
    }
    const { mid, half } = this.legs;
    for (let i = 0, k = 0, o = 0; i <= NS; i++) {
      const u = i / NS, across = Math.sin(u * Math.PI);
      const p1 = u * 5 - time * 47, p2 = -u * 9 - time * 71, s1 = Math.sin(p1), c1 = Math.cos(p1), s2 = Math.sin(p2), c2 = Math.cos(p2);
      for (let j = 0, q = 0; j <= NV; j++, k++, o += 3, q += 3) {
        const v = j / NV, wave = (S8[j] * c1 + C8[j] * s1) * 0.6 + (S4[j] * c2 + C4[j] * s2) * 0.4;
        const fold = crash > 0 ? crash * v * (0.06 * Math.sin(v * 9 + u * 8 + time * 10) + 0.04 * Math.sin(u * 17 - time * 12)) : 0;
        mid[o] = _e0[q] + (_e1[q] - _e0[q]) * u;
        mid[o + 1] = _e0[q + 1] + (_e1[q + 1] - _e0[q + 1]) * u + across * (billow * LEG_BELLY[j] + flutter * wave * v * v + fold);
        mid[o + 2] = _e0[q + 2] + (_e1[q + 2] - _e0[q + 2]) * u + across * 0.07 * v * (1 - tuck) * (1 - gather);
        half[k] = ((1 - v) * 0.075 + 0.02 * (1 - across) * (1 - v)) * (1 - 0.55 * crash) + CELL[i] * 0.009 * across * (1 - v * 0.6) + 0.0015;
      }
    }
    this.legs.finish();
  }

  dispose() {
    for (const p of this.panels) p.geometry.dispose();
    for (const m of this.materials) m.dispose();
    for (const t of this.textures) t.map.dispose();
  }
}
const _white = new Color(1, 1, 1);
