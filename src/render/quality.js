/** GPU timing with EXT_disjoint_timer_query_webgl2. One query per frame normally; one per pass when profiling. */
export class GpuTimer {
  constructor(gl) {
    this.gl = gl;
    this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    this.free = []; this.pending = [];
    this.profile = false;
    this.frameMs = 0; this.samples = 0;
    this.passes = {};
    this.active = false; this.open = false;
  }
  get available() { return !!this.ext; }
  #start(name) {
    const q = this.free.pop() ?? this.gl.createQuery();
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, q);
    this.pending.push({ q, name }); this.open = true;
  }
  #stop() { if (this.open) { this.gl.endQuery(this.ext.TIME_ELAPSED_EXT); this.open = false; } }
  frameBegin() {
    if (!this.ext) return;
    this.n = (this.n ?? 0) + 1;
    if (this.pending.length) this.#collect();
    this.active = this.profile ? this.pending.length < 60 : this.pending.length < 4 && this.n % 3 === 0; // a sample every third frame is plenty
    if (this.active && !this.profile) this.#start('frame');
  }
  frameEnd() { if (this.active && !this.profile) this.#stop(); this.active = false; }
  begin(name) { if (this.profile && this.active) this.#start(name); }
  end() { if (this.profile && this.active) this.#stop(); }
  #collect() {
    const { gl, ext } = this;
    const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
    while (this.pending.length) {
      const { q, name } = this.pending[0];
      if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) break;
      const ms = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6;
      this.pending.shift(); this.free.push(q);
      if (disjoint || ms > 1000 || !name) continue;
      if (name === 'frame') { this.frameMs = this.samples ? this.frameMs + (Math.min(ms, this.frameMs * 2 + 2) - this.frameMs) * 0.12 : ms; this.samples++; } else {
        const p = this.passes[name] ??= { ms: 0, n: 0 };
        p.n++; p.ms += (ms - p.ms) / Math.min(p.n, 60);
      }
    }
  }
  /** Forgets everything measured so far, including queries still in flight. */
  reset() { this.passes = {}; this.samples = 0; for (const p of this.pending) p.name = null; }
  /** After a lost context every query object is gone. */
  restore(gl) { this.gl = gl; this.ext = gl.getExtension('EXT_disjoint_timer_query_webgl2'); this.free = []; this.pending = []; this.open = this.active = false; }
}

/** Details that follow from the individual settings (the UI writes a preset's values into those settings). */
export function resolveQuality(s) {
  const tier = { low: 0, medium: 1, high: 2, ultra: 3 }[s.preset] ?? Math.min(3, Math.max(s.shadows ?? 2, 1));
  return {
    tier,
    shadows: s.shadows ?? 2,
    ao: !!s.ao, aoHalf: tier < 3, aoSamples: tier < 3 ? [8, 4] : [16, 8],
    reflections: !!s.reflections, reflectionScale: tier < 2 ? 0.35 : tier < 3 ? 0.5 : 0.75,
    volumetrics: !!s.volumetrics, volSteps: [6, 8, 12, 20][tier],
    motionBlur: !!s.motionBlur, mbStrength: s.motionBlurStrength ?? 0.5, mbTaps: [5, 6, 8, 14][tier],
    bloom: !!s.bloom, sss: !!s.sss, particles: s.particles ?? 1, antialias: !!s.antialias,
    autoResolution: s.autoResolution !== false, maxScale: s.maxRenderScale ?? 1,
  };
}

const STEP = 0.1, MIN = 0.6;

/**
 * Chooses the render scale. Drops quickly when the GPU misses its budget, climbs back only when the
 * predicted cost at the next step leaves headroom, and remembers steps that failed so it cannot oscillate.
 */
export class AutoResolution {
  constructor() { this.scale = 1; this.budget = 13.4; this.reset(); }
  reset() { this.over = 0; this.under = 0; this.cool = 60; this.blocked = 9; this.blockT = 0; this.penalty = 8; }

  /** @returns {number} scale to use for this frame */
  update(dt, gpuMs, frameMs, enabled, max, cpuMs = 0) {
    if (!enabled) { this.scale = max; return this.scale; }
    if (this.scale > max) { this.scale = max; this.cool = 60; }
    if (dt <= 0) return this.scale;
    this.blockT -= dt; if (this.blockT <= 0) this.blocked = 9;
    if (this.cool-- > 0) return this.scale;
    const load = gpuMs > 0 ? gpuMs : frameMs * 0.82; // without GPU timers a 60 Hz frame counts as "just in budget"
    const next = Math.min(max, this.scale + STEP);
    // Fewer pixels only help when the GPU is what makes frames late, not when the CPU is
    const helps = frameMs > 17.4 && !(gpuMs > 0 && cpuMs > gpuMs * 1.15);
    this.over = helps && load > this.budget * 1.05 ? this.over + (load > this.budget * 1.35 ? 3 : 1) : Math.max(0, this.over - 2);
    const predicted = load * (0.25 + 0.75 * (next / this.scale) ** 2);
    const canClimb = next > this.scale + 0.001 && next < this.blocked - 0.001 && predicted < this.budget * 0.9;
    this.under = canClimb ? this.under + 1 : 0;
    if (this.over > 24 && this.scale > MIN + 0.001) {
      if (this.climbed) { this.blocked = this.scale; this.blockT = this.penalty; this.penalty = Math.min(120, this.penalty * 2.5); this.climbed = false; }
      const want = this.scale * Math.sqrt(this.budget * 0.95 / load); // jump straight to a step that should fit
      this.scale = Math.max(MIN, Math.min(this.scale - STEP, Math.floor(want / STEP + 0.3) * STEP));
      this.over = this.under = 0; this.cool = 40;
    } else if (this.under > 100) {
      this.scale = next; this.climbed = true; this.over = this.under = 0; this.cool = 40;
    }
    this.scale = Math.round(Math.max(MIN, Math.min(max, this.scale)) * 100) / 100;
    return this.scale;
  }
}
