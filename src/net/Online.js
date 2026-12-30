import { MAX_FRAME_DT } from '../core/constants.js';
import { Pilot } from '../flight/Pilot.js';
import { Remotes } from './Remotes.js';
import { Room } from './Room.js';
import { POSE_HZ, makeCode, makePose, ranking } from './protocol.js';

/** The order before anybody has moved: the same on every PC. */
const byNumber = (list) => list.sort((a, b) => a.id - b.id);
const LOOK_AFTER = 400; // ms between two looks at the connections; a timer, because frames stop while the window is hidden

/**
 * Playing with friends, as the game sees it: opens and joins rooms, starts rounds when the host says so, tells the others
 * where this player is and draws them. The flying itself does not change: every PC simulates its own player, and there are
 * no collisions between players.
 */
export class Online {
  constructor(game) {
    this.game = game;
    this.room = null;
    this.remotes = null;
    this.search = null;  // AbortController while a room is opened or joined
    this.next = null;    // what the host asked for while a course was still loading: a launch, or 'lobby'
    this.pose = makePose();
    this.me = { id: 0, name: '', result: null, ring: 0, gap: 0, score: 0 };
    this.poseWait = 0;
    this.lastNow = 0;
    this.lost = 0;
    const { bus } = game;
    bus.on('cmd:online', (what) => this.#command(what));
    bus.on('net:room', () => this.#players(!['playing', 'paused'].includes(game.state)));
    bus.on('net:launch', (launch) => { if (game.state === 'loading' && !this.waiting) this.next = launch; else this.#launch(launch); });
    bus.on('net:go', ({ round, wait }) => setTimeout(() => { if (this.room?.round === round) game.beginOnline(); }, wait * 1000));
    bus.on('net:lobby', () => { if (game.state === 'loading' && !this.waiting) this.next = 'lobby'; else this.#toMenu('lobby'); });
    bus.on('net:joined', ({ name }) => game.ui.toast(`${name} joined`));
    bus.on('net:left', ({ name }) => game.ui.toast(`${name} left`));
    bus.on('net:closed', ({ why }) => this.#closed(why));
    addEventListener('pagehide', () => this.room?.leave());
  }

  /** True during a round, until this player is back in the room. */
  get racing() { return !!this.room && !!this.game.session?.online; }

  #command({ host, join, cancel, leave }) {
    if (cancel) { this.search?.abort(); this.search = null; this.game.ui.show('online'); }
    else if (leave) { if (this.room) this.room.leave(); else this.#toMenu('online'); }
    else if (!this.room && !this.search) this.#connect(host ? null : join);
  }

  /** `code` null: open a new room. */
  async #connect(code) {
    const { game } = this, { ui, save } = game, search = (this.search = new AbortController());
    ui.show('connecting', { join: code });
    try {
      const { openRoom, joinRoom } = await import('./PeerLink.js');
      let link = null, name = code;
      if (code) link = await joinRoom(code, search);
      for (let i = 0; !link; i++) {
        name = makeCode();
        try { link = await openRoom(name, search); } catch (err) { if (err.why !== 'taken' || i > 3) throw err; }
      }
      if (this.search !== search) { link.close(); return; }
      this.search = null;
      const { suitId, trailId } = save.style, { courseId, mode } = save.last;
      this.#enter(new Room({ bus: game.bus, link, code: name, host: !code, me: { name: save.playerName, suit: suitId, trail: trailId }, course: { courseId, mode } }));
    } catch (err) {
      if (this.search !== search) return; // the player has given up already
      this.search = null;
      if (!err.why) console.error(err);
      ui.show('connecting', { join: code, code, why: err.why ?? 'offline' });
    }
  }

  #enter(room) {
    const { game } = this;
    this.remotes ??= new Remotes({ scene: game.renderer.scene, create: () => this.#body() });
    this.room = game.ui.room = room;
    this.next = null;
    this.waiting = false;
    room.onpose = (pose) => this.remotes.receive(pose);
    this.timer = setInterval(() => room.update(), LOOK_AFTER);
    if (room.host) { this.#players(true); game.ui.show('lobby'); return; }
    // A guest is in once the list has arrived; until then the host may still say no.
    const off = game.bus.on('net:room', () => { off(); if (this.room === room && game.state === 'title') game.ui.show('lobby'); });
  }

  #body() {
    const { assets, renderer } = this.game, pilot = new Pilot({ assets, materials: renderer.materials });
    renderer.materials.adopt(pilot.object3D);
    return pilot;
  }

  /** `grow`: new bodies may be made now. In the middle of a flight that would cost a frame; they come with the next round. */
  #players(grow) {
    const { room, remotes } = this;
    if (!room || room.id === null || !remotes) return;
    remotes.setPlayers(room.others.filter((p) => grow || remotes.list.some((f) => f.id === p.id)), room.id);
  }

  #launch({ round, courseId, mode }) {
    this.next = null;
    this.waiting = false;
    this.#players(true);
    this.remotes.reset();
    this.lost = 0;
    this.game.tutorial?.dispose?.();
    if (this.game.state === 'loading') this.game.state = 'title'; // was still waiting for the start of another round
    this.game.play(courseId, mode, { round });
  }

  /** The course is ready behind the loading screen. */
  loaded(round) {
    const { room, next, game } = this;
    if (next) { game.state = 'title'; this.next = null; if (next === 'lobby') this.#toMenu('lobby'); else this.#launch(next); return; }
    if (!room) { this.#toMenu('connecting', { why: 'lost' }); return; }
    this.waiting = true;
    room.ready(round);
  }

  /** This player reached the finish. */
  finished(result) {
    // Time in which this window stood still counts too, because the others flew on.
    const time = result.time + this.lost;
    this.room.finish({ ...result, time });
    this.game.ui.show('roundup', { result, live: () => this.remotes.list });
  }

  #closed(why) {
    const { game } = this, { session } = game;
    clearInterval(this.timer);
    this.room = game.ui.room = null;
    this.remotes?.setPlayers([], 0);
    if (game.state === 'loading' && !this.waiting) { if (why === null) this.next = null; return; } // see loaded()
    if (why && (game.state === 'playing' || game.state === 'paused') && session) {
      session.online = session.hud.online = false; // an ordinary run from here on
      if (game.state === 'paused') game.ui.show('pause', { ...game.last });
      game.ui.toast('The room has closed. You fly on alone.');
      return;
    }
    this.waiting = false;
    this.#toMenu(...(why ? ['connecting', { why }] : ['online']));
  }

  #toMenu(screen, data = {}) {
    this.waiting = false;
    this.remotes?.hide();
    if (this.game.state === 'title') this.game.ui.show(screen, data); else this.game.toMenu(screen, data);
  }

  /** Once per frame, after this player has moved. */
  update(dt) {
    const { game, room, remotes, pose } = this, { session, view } = game, now = game.lastNow / 1000;
    const real = now - this.lastNow;
    this.lastNow = now;
    if (!this.racing || !['playing', 'paused', 'results'].includes(game.state)) return;
    if (session.state === 'running' || session.state === 'crashed') { if (real > MAX_FRAME_DT) this.lost += real - dt; }
    remotes.update(dt, session.t, game.renderer.camera, now);

    const { hud, tricks } = session;
    this.me.ring = hud.ringIndex; this.me.gap = view.pos.distanceTo(session.nextRing); this.me.score = hud.score;
    if ((this.poseWait -= real) > 0) return;
    this.poseWait = Math.max(0, this.poseWait + 1 / POSE_HZ);
    view.pos.toArray(pose.pos); view.vel.toArray(pose.vel); view.quat.toArray(pose.quat);
    pose.steerX = view.steerX; pose.steerY = view.steerY; pose.tuck = view.tuck;
    pose.boosting = view.boosting; pose.stalled = view.stalled;
    pose.crashed = session.state === 'crashed'; pose.finished = session.state === 'finished';
    pose.trick = tricks.state.id; pose.trickTime = tricks.state.time; pose.trickDir = tricks.state.dir;
    pose.ring = this.me.ring; pose.gap = this.me.gap; pose.score = this.me.score;
    room.sendPose(pose, now - room.started);
  }

  updateHud(dt) {
    const { room, me, game } = this;
    if (!this.racing || room.id === null) return;
    me.id = room.id; me.name = room.self?.name ?? '';
    game.ui.hud.updateRivals(this.remotes.list, me, game.session.mode, game.session.t < 0.5 ? byNumber : ranking, game.renderer.camera, dt);
  }
}
