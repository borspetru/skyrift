/** Long work in short pieces, so that the page keeps drawing while a course loads. */

const waiting = [];
let channel = null;

/**
 * Lets the browser draw and react. Nothing to wait for in Node, where tests want the result at once.
 * A message comes back at once when there is nothing to draw; setTimeout would waste 4 ms or more each time.
 */
export function breathe() {
  if (!globalThis.document) return null;
  if (!channel) {
    channel = new MessageChannel();
    channel.port1.onmessage = () => waiting.shift()();
    channel.port1.unref?.(); // only in Node, where a test plays browser
  }
  return new Promise((r) => { waiting.push(r); channel.port2.postMessage(0); });
}

/** `await slice()` between pieces of work: goes straight on until `budget` ms are used up, then takes a breath. */
export function slicer(budget = 10) {
  let start = performance.now();
  return () => {
    if (performance.now() - start < budget) return null;
    const rest = breathe();
    return rest && rest.then(() => { start = performance.now(); });
  };
}
