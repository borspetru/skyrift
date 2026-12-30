import { PROTOCOL, MAX_PLAYERS, cleanLaunch, cleanLook, cleanResult, cleanRoom, decodePose, encodePose, stampPose } from './protocol.js';

const PING_EVERY = 2;       // seconds
const SILENCE = 12;         // seconds without any sign of life before somebody counts as gone
const LOAD_PATIENCE = 45;   // seconds the others wait for a slow PC before the round starts without it
const POSES_PER_SECOND = 90; // from one player; a broken or nasty game cannot flood the others
const HOST = 0;

/**
 * One online room, seen from this PC. The host's game keeps the list and passes messages on; guests only talk to the host.
 * It knows nothing about the internet: `link` (see PeerLink.js) hands it peers with { send(object), sendPose(buffer), close() }
 * and calls their onmessage, onpose and onclose.
 *
 * Bus events: net:room {} (something changed), net:launch {round, courseId, mode} (load this course), net:go {round, wait}
 * (start in `wait` seconds), net:lobby {} (back to the room), net:closed {why}, net:joined {name}, net:left {name}.
 */
export class Room {
  /** @param {{bus, link, code:string, host:boolean, me:{name, suit, trail}, course?:{courseId, mode}, now?:() => number}} o */
  constructor({ bus, link, code, host, me, course = { courseId: 'cloud-gardens', mode: 'time' }, now = () => performance.now() / 1000 }) {
    Object.assign(this, { bus, link, code, host, now });
    this.id = host ? HOST : null;
    this.round = 0;
    this.stage = 'lobby';
    this.courseId = course.courseId;
    this.mode = course.mode;
    this.players = host ? [{ id: HOST, ...cleanLook(me), phase: 'lobby', result: null }] : [];
    this.me = cleanLook(me);
    this.peers = new Map(); // host only: id -> peer
    this.closed = false;
    this.pings = 0;
    this.nextPing = 0;
    this.started = this.now();
    /** Called with (pose) for every pose of another player. The object is reused. */
    this.onpose = null;
    this.pose = undefined;
    if (host) link.onpeer = (peer) => this.#arrive(peer);
    else this.#follow(link.peer);
  }

  get self() { return this.players.find((p) => p.id === this.id) ?? null; }
  get others() { return this.players.filter((p) => p.id !== this.id); }
  player(id) { return this.players.find((p) => p.id === id) ?? null; }
  /** This PC's clock as poses carry it. */
  get clock() { return this.now() - this.started; }

  // ---- what the player does ----

  /** Host: choose what is flown next. */
  choose({ courseId = this.courseId, mode = this.mode }) {
    if (!this.host || this.stage !== 'lobby') return;
    this.courseId = courseId; this.mode = mode;
    this.#changed();
  }

  /** Host: everybody loads the course. */
  launch() {
    if (!this.host || this.closed || this.stage === 'loading') return;
    this.round = (this.round + 1) % 256;
    this.stage = 'loading';
    this.loadEnd = this.now() + LOAD_PATIENCE;
    for (const p of this.players) { p.phase = 'loading'; p.result = null; }
    this.#changed();
    const launch = { round: this.round, courseId: this.courseId, mode: this.mode };
    this.#toAll({ k: 'launch', ...launch });
    this.bus.emit('net:launch', launch);
  }

  /** The course is on screen here. */
  ready(round) {
    if (this.closed || round !== this.round) return;
    if (this.host) this.#isReady(this.self);
    else this.#toHost({ k: 'ready', round });
  }

  finish(result) {
    if (this.closed) return;
    const clean = cleanResult(result);
    if (this.host) this.#hasFinished(this.self, clean);
    else {
      const me = this.self;
      if (me) { me.phase = 'finished'; me.result = clean; } // shown at once; the host confirms it
      this.#toHost({ k: 'finish', round: this.round, result: clean });
      this.bus.emit('net:room', {});
    }
  }

  /** Host: everybody goes back to the room. */
  toLobby() {
    if (!this.host || this.stage === 'lobby') return;
    this.stage = 'lobby';
    for (const p of this.players) p.phase = 'lobby';
    this.#toAll({ k: 'lobby' });
    this.#changed();
    this.bus.emit('net:lobby', {});
  }

  setLook(look) { this.me = cleanLook({ ...this.me, ...look }); }

  /** `t`: when it was, on this PC's clock. */
  sendPose(pose, t = this.clock) {
    if (this.closed || this.id === null) return;
    pose.id = this.id; pose.round = this.round; pose.t = t;
    if (this.host && !this.peers.size) return;
    const bytes = encodePose(pose);
    if (this.host) for (const peer of this.peers.values()) peer.sendPose(bytes);
    else this.peer.sendPose(bytes);
  }

  leave() { this.#toHost({ k: 'bye' }); this.#close(null); }

  /** Call often (a few times a second is enough): signs of life, and not waiting forever for a slow PC. */
  update() {
    if (this.closed) return;
    const now = this.now();
    if (!this.host) { if (now - this.heard > SILENCE) this.#close('lost'); return; }
    if (now >= this.nextPing) {
      this.nextPing = now + PING_EVERY;
      this.pings = (this.pings + 1) % 1e6;
      this.pingSent = now;
      this.#toAll({ k: 'ping', n: this.pings });
    }
    for (const [id, peer] of [...this.peers]) if (now - peer.heard > SILENCE) this.#drop(id);
    if (this.stage === 'loading' && now > this.loadEnd) this.#go();
  }

  // ---- host ----

  #arrive(peer) {
    peer.heard = this.now(); peer.lag = 0.03; peer.id = null; peer.budget = 0; peer.budgetAt = 0;
    peer.onmessage = (m) => { peer.heard = this.now(); this.#fromGuest(peer, m); };
    peer.onpose = (bytes) => this.#passOn(peer, bytes);
    peer.onclose = () => { if (peer.id !== null && this.peers.get(peer.id) === peer) this.#drop(peer.id); };
  }

  #fromGuest(peer, m) {
    if (this.closed || !m || typeof m !== 'object') return;
    if (m.k === 'hello' && peer.id === null) { this.#admit(peer, m); return; }
    const p = this.player(peer.id);
    if (!p) return;
    if (m.k === 'pong' && m.n === this.pings) peer.lag += (Math.min(1, (this.now() - this.pingSent) / 2) - peer.lag) * 0.5;
    else if (m.k === 'ready' && m.round === this.round) this.#isReady(p);
    else if (m.k === 'finish' && m.round === this.round && p.phase === 'flying') this.#hasFinished(p, cleanResult(m.result));
    else if (m.k === 'bye') this.#drop(p.id);
  }

  #admit(peer, m) {
    const why = m.v !== PROTOCOL ? 'version' : this.players.length >= MAX_PLAYERS ? 'full' : null;
    if (why) { peer.send({ k: 'refuse', why }); setTimeout(() => peer.close(), 1000); return; }
    let id = 1;
    while (this.player(id)) id++;
    peer.id = id;
    this.peers.set(id, peer);
    const look = cleanLook(m);
    this.players.push({ id, ...look, phase: 'lobby', result: null });
    peer.send({ k: 'welcome', id });
    this.#changed();
    this.bus.emit('net:joined', { name: look.name });
  }

  #drop(id) {
    const peer = this.peers.get(id), p = this.player(id);
    this.peers.delete(id);
    this.players = this.players.filter((o) => o.id !== id);
    peer?.close();
    if (!p || this.closed) return;
    this.#changed();
    this.bus.emit('net:left', { name: p.name });
    this.#checkReady();
  }

  #isReady(p) {
    if (!p || p.phase !== 'loading') return;
    p.phase = 'ready';
    if (this.stage === 'racing') this.#send(p, 0); // was too slow for the common start: may still fly
    this.#changed();
    this.#checkReady();
  }

  #checkReady() { if (this.stage === 'loading' && this.players.every((p) => p.phase !== 'loading')) this.#go(); }

  /** Whoever hears it later is told to wait less, so everybody starts at the same moment. */
  #go() {
    this.stage = 'racing';
    const slowest = Math.min(0.5, Math.max(0, ...[...this.peers.values()].map((p) => p.lag)));
    for (const p of this.players) if (p.phase === 'ready') this.#send(p, slowest);
    this.#changed();
  }

  #send(p, slowest) {
    p.phase = 'flying';
    const peer = this.peers.get(p.id), wait = Math.max(0, slowest - (peer?.lag ?? 0));
    if (peer) peer.send({ k: 'go', round: this.round, wait });
    else this.bus.emit('net:go', { round: this.round, wait });
  }

  #hasFinished(p, result) {
    if (!p || !result || p.result) return;
    p.phase = 'finished'; p.result = result;
    this.#changed();
  }

  #passOn(peer, bytes) {
    if (peer.id === null || !stampPose(bytes, peer.id)) return;
    const now = this.now();
    peer.heard = now;
    if (now - peer.budgetAt > 1) { peer.budgetAt = now; peer.budget = 0; }
    if (++peer.budget > POSES_PER_SECOND) return;
    for (const [id, other] of this.peers) if (id !== peer.id) other.sendPose(bytes);
    this.#see(bytes);
  }

  /** Tells everybody how the room looks now. */
  #changed() {
    this.#toAll({ k: 'room', stage: this.stage, round: this.round, courseId: this.courseId, mode: this.mode, players: this.players });
    this.bus.emit('net:room', {});
  }

  #toAll(m) { for (const peer of this.peers.values()) peer.send(m); }

  // ---- guest ----

  #follow(peer) {
    this.peer = peer;
    this.heard = this.now();
    peer.onmessage = (m) => { this.heard = this.now(); this.#fromHost(m); };
    peer.onpose = (bytes) => { this.heard = this.now(); this.#see(bytes); };
    peer.onclose = () => this.#close('lost');
    peer.send({ k: 'hello', v: PROTOCOL, ...this.me });
  }

  #fromHost(m) {
    if (this.closed || !m || typeof m !== 'object') return;
    if (m.k === 'ping') { this.#toHost({ k: 'pong', n: m.n }); return; }
    if (m.k === 'refuse') { this.#close(['full', 'version'].includes(m.why) ? m.why : 'lost'); return; }
    if (m.k === 'welcome') { this.id = Number.isInteger(m.id) ? m.id : null; return; }
    if (this.id === null) return;
    if (m.k === 'room') {
      const room = cleanRoom(m);
      if (!room) return;
      const before = this.players;
      Object.assign(this, room);
      if (before.length) {
        for (const p of room.players) if (!before.some((o) => o.id === p.id)) this.bus.emit('net:joined', { name: p.name });
        for (const p of before) if (!room.players.some((o) => o.id === p.id)) this.bus.emit('net:left', { name: p.name });
      }
      this.bus.emit('net:room', {});
    } else if (m.k === 'launch') {
      const launch = cleanLaunch(m);
      if (!launch) return;
      Object.assign(this, launch);
      this.bus.emit('net:launch', launch);
    } else if (m.k === 'go') {
      if (m.round === this.round) this.bus.emit('net:go', { round: m.round, wait: Math.min(1, Math.max(0, Number(m.wait) || 0)) });
    } else if (m.k === 'lobby') this.bus.emit('net:lobby', {});
  }

  #toHost(m) { if (!this.host && !this.closed) this.peer.send(m); }

  // ---- both ----

  #see(bytes) {
    const pose = (this.pose = decodePose(bytes, this.pose ?? undefined) ?? this.pose);
    if (pose && pose.id !== this.id && pose.round === this.round && this.player(pose.id)) this.onpose?.(pose);
  }

  #close(why) {
    if (this.closed) return;
    this.closed = true;
    for (const peer of this.peers.values()) peer.close();
    this.peers.clear();
    this.link.close();
    this.bus.emit('net:closed', { why });
  }
}
