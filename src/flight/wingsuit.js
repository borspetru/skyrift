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
const _a = v3(), _b = v3(), _c = v3(), _d = v3(), _p = v3(), _u = v3(), _w = v3(), _n = v3();

/** Point on a smooth bend through three joints; `mid` is the parameter of the middle joint. */
function bend(p0, p1, p2, t, mid, out) {
  // Quadratic that passes through p1 at `mid`, blended with the straight limb so it follows the bones closely.
  const l0 = (t - mid) * (t - 1) / (mid), l1 = t * (t - 1) / (mid * (mid - 1)), l2 = t * (t - mid) / (1 - mid);
  _u.copy(p0).multiplyScalar(l0).addScaledVector(p1, l1).addScaledVector(p2, l2);
  if (t < mid) out.lerpVectors(p0, p1, t / mid); else out.lerpVectors(p1, p2, (t - mid) / (1 - mid));
  return out.lerp(_u, 0.35);
}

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

  /** Writes mid-surface point and half thickness for a grid vertex. */
  set(i, j, p, half) {
    const k = i * (NV + 1) + j;
    this.mid[k * 3] = p.x; this.mid[k * 3 + 1] = p.y; this.mid[k * 3 + 2] = p.z;
    this.half[k] = half;
  }

  /** Builds both skins and their normals from the mid surface. The first skin is on the pilot's back. */
  finish() {
    const { flip, mid, half, position, normal, count } = this, W = NV + 1;
    // Skins first...
    for (let i = 0; i <= NS; i++) {
      for (let j = 0; j <= NV; j++) {
        const k = i * W + j;
        this.#tangents(mid, 0, i, j);
        _n.crossVectors(_w, _u);
        if (flip) _n.negate();
        if (_n.lengthSq() < 1e-14) _n.set(0, 1, 0); else _n.normalize();
        const h = half[k];
        for (let layer = 0; layer < 2; layer++) {
          const o = (layer * count + k) * 3, s = layer ? -0.75 * h : h;
          position[o] = mid[k * 3] + _n.x * s; position[o + 1] = mid[k * 3 + 1] + _n.y * s; position[o + 2] = mid[k * 3 + 2] + _n.z * s;
        }
      }
    }
    // ...then normals of the finished skins, so folds and ribs catch the light.
    for (let layer = 0; layer < 2; layer++) {
      const base = layer * count;
      for (let i = 0; i <= NS; i++) {
        for (let j = 0; j <= NV; j++) {
          this.#tangents(position, base, i, j);
          _n.crossVectors(_w, _u);
          if (flip !== (layer === 1)) _n.negate();
          if (_n.lengthSq() < 1e-14) _n.set(0, layer ? -1 : 1, 0); else _n.normalize();
          _n.toArray(normal, (base + i * W + j) * 3);
        }
      }
    }
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.attributes.normal.needsUpdate = true;
  }

  /** Surface directions at a grid vertex: _u along the span, _w along the chord. `a` holds a grid starting at `base`. */
  #tangents(a, base, i, j) {
    const W = NV + 1, row = base + i * W;
    _u.fromArray(a, (base + Math.min(NS, i + 1) * W + j) * 3).sub(_p.fromArray(a, (base + Math.max(0, i - 1) * W + j) * 3));
    _w.fromArray(a, (row + Math.min(NV, j + 1)) * 3).sub(_p.fromArray(a, (row + Math.max(0, j - 1)) * 3));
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
   * @param pose { time, tuck, wind (0..1 with speed), pull, turn, crash (0..1: no air in the cells, cloth hangs loose) }
   */
  update(rig, pose) {
    this.#arm(rig, 'L', this.left, this.tipL, pose);
    this.#arm(rig, 'R', this.right, this.tipR, pose);
    this.#leg(rig, pose);
  }

  #arm(rig, side, panel, tip, { time, tuck, wind, turn, crash = 0 }) {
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
    tip.z += 0.24 - tuck * 0.14;
    const loaded = 1 + turn * s * 0.35;                 // the outer wing carries more in a turn
    const billow = (0.055 + 0.05 * wind) * loaded * (1 - 0.35 * tuck) * (1 - 1.5 * crash);
    const flutter = 0.004 + 0.02 * wind * wind + 0.01 * wind;
    const seed = s * 1.7;
    for (let i = 0; i <= NS; i++) {
      const u = i / NS;
      bend(shoulder, elbow, wrist, u, 0.53, _a);                       // leading edge
      _c.lerpVectors(cornerBody, tip, u);                               // trailing edge, cut in like a real suit
      const cut = Math.sin(u * Math.PI);
      _c.z -= cut * 0.07 * (1 - tuck); _c.y += cut * billow * 0.35;
      const cell = Math.abs(Math.sin(u * RIBS * Math.PI));
      const spanFade = Math.min(1, u * 5) * Math.min(1, (1 - u) * 6 + 0.12);
      for (let j = 0; j <= NV; j++) {
        const v = j / NV;
        bend(armpit, hip, cornerBody, v, 0.6, _b);                     // body side
        _d.lerpVectors(wrist, tip, v);                                  // tip side
        const e = (1 - u) * (1 - v), f = (1 - u) * v, g = u * (1 - v), h = u * v;
        _p.copy(_a).multiplyScalar(1 - v).addScaledVector(_c, v).addScaledVector(_b, 1 - u).addScaledVector(_d, u)
          .addScaledVector(shoulder, -e).addScaledVector(cornerBody, -f).addScaledVector(wrist, -g).addScaledVector(tip, -h);
        const fold = crash * (0.05 * Math.sin(v * 11 + u * 6 + time * 9 + seed) + 0.035 * Math.sin(u * 19 - v * 5 - time * 13));
        const belly = Math.sin(Math.min(1, v * 1.08) * Math.PI) ** 0.8;
        const wave = Math.sin(v * 9 - time * 41 + u * 7 + seed) * 0.6 + Math.sin(v * 5 - time * 63 + u * 13 + seed * 2) * 0.4;
        _p.y += spanFade * (billow * belly + flutter * wave * v * v + 0.012 * tuck * Math.sin(v * 14 + u * 9 - time * 18) + fold * Math.sqrt(v));
        // Thickness: wraps the arm at the front, tapers to nothing at the trailing edge.
        const taper = (1 - v) * (0.046 + 0.05 * Math.sqrt(v)) * (0.62 + 0.38 * (1 - u)) * (1 - 0.6 * crash);
        panel.set(i, j, _p, taper + cell * 0.011 * (1 - crash) * Math.sin(v * Math.PI) + 0.0015);
      }
    }
    panel.finish();
  }

  #leg(rig, { time, tuck, wind, pull, crash = 0 }) {
    const [hipL, kneeL, footL, hipR, kneeR, footR] = this.points;
    for (let n = 0; n < 2; n++) {
      const side = n ? 'R' : 'L', s = n ? 1 : -1, hip = this.points[n * 3], knee = this.points[n * 3 + 1], foot = this.points[n * 3 + 2];
      hip.copy(rig.joint(`thigh${side}`)); hip.x -= s * 0.045; hip.z += 0.05;
      knee.copy(rig.joint(`shin${side}`)); foot.copy(rig.joint(`foot${side}`));
      foot.z += 0.05;
    }
    const billow = (0.04 + 0.045 * wind) * (1 + pull * 0.4) * (1 - 0.6 * tuck) * (1 - 1.5 * crash);
    const flutter = 0.003 + 0.022 * wind * wind;
    for (let i = 0; i <= NS; i++) {
      const u = i / NS, across = Math.sin(u * Math.PI);
      const cell = Math.abs(Math.sin(u * RIBS * Math.PI));
      for (let j = 0; j <= NV; j++) {
        const v = j / NV;
        bend(hipL, kneeL, footL, v, 0.5, _a); bend(hipR, kneeR, footR, v, 0.5, _b);
        _p.lerpVectors(_a, _b, u);
        _p.z += across * 0.07 * v * (1 - tuck);
        const wave = Math.sin(v * 8 - time * 47 + u * 5) * 0.6 + Math.sin(v * 4 - time * 71 - u * 9) * 0.4;
        _p.y += across * (billow * Math.sin(Math.min(1, v * 1.05) * Math.PI) + flutter * wave * v * v
          + crash * v * (0.06 * Math.sin(v * 9 + u * 8 + time * 10) + 0.04 * Math.sin(u * 17 - time * 12)));
        const taper = ((1 - v) * 0.075 + 0.02 * (1 - across) * (1 - v)) * (1 - 0.55 * crash);
        this.legs.set(i, j, _p, taper + cell * 0.009 * across * (1 - v * 0.6) + 0.0015);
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
