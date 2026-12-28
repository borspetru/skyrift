import { Game } from './core/Game.js';

const game = new Game({
  canvas: document.getElementById('view'),
  uiRoot: document.getElementById('ui'),
});
// Lets the automated tests read game state. They still play through real input.
window.__skyrift = game;
game.boot().catch((err) => game.fail(err));
