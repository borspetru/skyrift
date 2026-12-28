/**
 * One musical mood per course. Patterns are 16 steps to the bar.
 * arp digits pick chord notes (0 = root, 3 = octave above ...); drum letters: X loud, x normal, o soft.
 * `chime` is the scale the ring chimes climb, always in the same key.
 */
const LYDIAN = [0, 2, 4, 6, 7, 9, 11], MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
const DESERT = [0, 1, 4, 5, 7, 8, 10], HARMONIC = [0, 2, 3, 5, 7, 8, 11];

export const MOODS = {
  menu: {
    bpm: 76, root: 50, scale: LYDIAN, chords: [0, 1, 5, 4], chime: [0, 2, 4, 7, 9], space: 0.7,
    pad: { type: 'triangle', gain: 0.07, bright: 1500 },
    bass: { sound: 'sub', gain: 0.1, pattern: '0...............' },
    arp: { sound: 'bell', gain: 0.1, octave: 1, patterns: ['0.....4.....2...', '..3.....5...4...', '0...2.....5.....', '....4.......3...'] },
    lead: null, drums: {},
  },
  'cloud-gardens': {
    bpm: 100, root: 55, scale: MAJOR, chords: [3, 0, 1, 5], chime: [0, 2, 4, 7, 9], space: 0.45,
    pad: { type: 'triangle', gain: 0.06, bright: 1700 },
    bass: { sound: 'round', gain: 0.17, pattern: '0.....0...2.....' },
    arp: { sound: 'marimba', gain: 0.15, octave: 1, patterns: ['0.2.4.2.5.4.2.1.', '0.4.2.5.4.2.1.2.', '0..2..4..5..4.2.', '2.4.5.4.2.0.1.2.'] },
    lead: { sound: 'flute', gain: 0.075, octave: 1 },
    drums: { kick: 'x.........x.....', shaker: '..o...o...o...oo', rim: '....o.......o...' },
  },
  'red-canyon': {
    bpm: 104, root: 52, scale: DESERT, chords: [0, 0, 1, 6], chime: [0, 4, 5, 7, 10], space: 0.4,
    pad: { type: 'sawtooth', gain: 0.05, bright: 900 },
    bass: { sound: 'string', gain: 0.32, pattern: '0..0..0...0..2..' },
    arp: { sound: 'string', gain: 0.26, octave: 1, patterns: ['0..2.4..5.4.2...', '0.1.2..4..2.1.0.', '4..5.4.2..1.0...', '0..0.2..4..5..4.'] },
    lead: { sound: 'string', gain: 0.15, octave: 2 },
    drums: { tom: 'X..x..x...x..x..', shaker: 'o.oxo.oxo.oxo.ox', clap: '........o.......' },
  },
  'neon-city': {
    bpm: 116, root: 48, scale: MINOR, chords: [0, 3, 5, 4], chime: [0, 3, 5, 7, 10], space: 0.35,
    pad: { type: 'sawtooth', gain: 0.034, bright: 1200 },
    bass: { sound: 'synth', gain: 0.15, pattern: '0.0.0.0.0.0.3.0.' },
    arp: { sound: 'pulse', gain: 0.085, octave: 1, patterns: ['0243024302430243', '0.24.3.40.24.35.', '0325032503250325'] },
    lead: { sound: 'glide', gain: 0.075, octave: 2 },
    drums: { kick: 'X...X...X...X...', clap: '....x.......x...', hat: '..x...x...x...xo' },
  },
  'frost-caverns': {
    bpm: 72, root: 54, scale: MINOR, chords: [0, 5, 3, 6], chime: [0, 3, 5, 7, 10], space: 0.95,
    pad: { type: 'triangle', gain: 0.07, bright: 1100 },
    bass: { sound: 'sub', gain: 0.11, pattern: '0...............' },
    arp: { sound: 'glass', gain: 0.085, octave: 2, patterns: ['0...4...2...5...', '..5...3...4.....', '0..2..4.......5.', '4.......5..2....'] },
    lead: { sound: 'bell', gain: 0.055, octave: 2 },
    drums: { kick: 'x..o............', shaker: '........o.......' },
  },
  'storm-spire': {
    bpm: 132, root: 50, scale: HARMONIC, chords: [0, 5, 3, 4], chime: [0, 3, 5, 7, 10], space: 0.4,
    pad: { type: 'sawtooth', gain: 0.042, bright: 1300 },
    bass: { sound: 'bow', gain: 0.15, pattern: '0.000.000.000.20' },
    arp: { sound: 'string', gain: 0.2, octave: 1, patterns: ['0.2.4.2.0.2.4.5.', '4.2.0.2.4.5.4.2.', '0.0.2.2.4.4.5.4.'] },
    lead: { sound: 'horn', gain: 0.06, octave: 1 },
    drums: { tom: 'X..x..X.x..x..xx', kick: 'X.......X.......', hat: 'o.o.o.o.o.o.o.o.', clap: '....x.......x...' },
  },
};
