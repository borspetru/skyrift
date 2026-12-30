/**
 * Finds the other PC and connects to it directly, with PeerJS. Loaded only when somebody opens or joins a room, so the game
 * contacts nobody before that. Two outside services are asked: PeerJS's meeting server (0.peerjs.com) tells the two PCs about
 * each other, and Google's public address server tells each PC its own internet address. Names and flights go from PC to PC.
 */
const ID = 'skyrift-room-v1-';
const POSE_CHANNEL = 7;
const PATIENCE = 15000;      // ms for a connection
const RETRY = 4000;          // ms until the meeting server is asked again after it was lost
const BACKLOG = 16000;       // bytes: on a slow line old poses are worth less than fresh ones
// PeerJS's own relay servers no longer exist, so only the address server is listed.
const OPTIONS = { debug: 0, config: { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] } };

/** `why`: 'taken' | 'missing' | 'offline' | 'blocked' */
export class LinkError extends Error { constructor(why) { super(why); this.why = why; } }

const REASON = { 'unavailable-id': 'taken', 'peer-unavailable': 'missing', 'browser-incompatible': 'blocked' };
const reason = (err) => REASON[err?.type] ?? 'offline';

/** Tests can use a meeting server of their own. */
const options = () => ({ ...OPTIONS, ...globalThis.__skyriftPeerOptions });

async function openPeer(id, signal) {
  const { Peer } = await import('peerjs');
  if (signal?.aborted) throw new LinkError('offline');
  const peer = id ? new Peer(id, options()) : new Peer(options());
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new LinkError('offline')), PATIENCE);
    const done = (fn, v) => { clearTimeout(timer); fn(v); };
    peer.once('open', () => done(resolve));
    peer.once('error', (err) => done(reject, new LinkError(reason(err))));
    signal?.addEventListener('abort', () => done(reject, new LinkError('offline')), { once: true });
  }).catch((err) => { peer.destroy(); throw err; });
  peer.on('error', (err) => console.info('Online play:', err.type)); // later ones are handled by whoever they concern
  return peer;
}

/** One connected PC, in the shape Room expects. Messages wait until somebody listens. */
class Remote {
  #conn; #fast; #early = []; #onmessage = null;

  constructor(conn) {
    this.#conn = conn;
    this.onpose = null; this.onclose = null; this.open = true;
    // A second channel that never waits for a lost packet: the next pose is better than an old one.
    const fast = (this.#fast = conn.peerConnection.createDataChannel('poses', { negotiated: true, id: POSE_CHANNEL, ordered: false, maxRetransmits: 0 }));
    fast.binaryType = 'arraybuffer';
    fast.onmessage = (e) => this.onpose?.(e.data);
    conn.on('data', (m) => (this.#onmessage ? this.#onmessage(m) : this.#early.push(m)));
    const gone = () => { if (!this.open) return; this.open = false; this.onclose?.(); };
    conn.on('close', gone); conn.on('error', gone);
  }

  set onmessage(fn) { this.#onmessage = fn; for (const m of this.#early.splice(0)) fn(m); }
  send(m) { if (this.open) try { this.#conn.send(m); } catch { /* closing */ } }
  sendPose(bytes) {
    const c = this.#fast;
    if (this.open && c.readyState === 'open' && c.bufferedAmount < BACKLOG) try { c.send(bytes); } catch { /* closing */ }
  }
  close() { this.open = false; this.#conn.close(); }
}

/** Resolves when friends can join with this code. */
export async function openRoom(code, { signal } = {}) {
  const peer = await openPeer(ID + code, signal);
  let closed = false;
  const link = {
    onpeer: null,
    close() { closed = true; setTimeout(() => peer.destroy(), 300); }, // lets the last messages leave
  };
  peer.on('connection', (conn) => conn.on('open', () => { if (closed || !link.onpeer) conn.close(); else link.onpeer(new Remote(conn)); }));
  // Without the meeting server the room goes on, but nobody new finds it: keep asking.
  const again = () => { if (!closed && !peer.destroyed && peer.disconnected) try { peer.reconnect(); } catch { /* next time */ } };
  peer.on('disconnected', () => setTimeout(again, RETRY));
  return link;
}

/** Resolves when connected to the host of that room. */
export async function joinRoom(code, { signal } = {}) {
  const peer = await openPeer(null, signal);
  try {
    const conn = peer.connect(ID + code, { reliable: true, serialization: 'json' });
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new LinkError('blocked')), PATIENCE);
      const done = (fn, v) => { clearTimeout(timer); fn(v); };
      conn.once('open', () => done(resolve));
      conn.once('error', () => done(reject, new LinkError('blocked')));
      conn.once('close', () => done(reject, new LinkError('blocked')));
      peer.once('error', (err) => done(reject, new LinkError(reason(err))));
      signal?.addEventListener('abort', () => done(reject, new LinkError('offline')), { once: true });
    });
    return { peer: new Remote(conn), close() { setTimeout(() => peer.destroy(), 300); } };
  } catch (err) { peer.destroy(); throw err; }
}
