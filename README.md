# SKYRIFT

A 3D wingsuit gliding game for Windows. No engine: dive for speed, pull up for height, and thread the rings for a burst of speed.

![Title screen](docs/title.jpg)

| | |
|---|---|
| ![Red Canyon](docs/red-canyon.jpg) | ![Neon City](docs/neon-city.jpg) |
| ![Frost Caverns](docs/frost-caverns.jpg) | ![Storm Spire](docs/storm-spire.jpg) |

- Five courses, each with a risky shortcut
- Time Attack, Score Attack and Practice, with medals, ghosts, suits and trails
- Backflips, twists and slow time
- Online races with up to 5 friends: create a room, share the code
- Made for an Xbox controller; mouse and keyboard work too. Every flying button and key can be changed

## Play

1. Install [Node.js](https://nodejs.org) (LTS, version 20 or newer). You also need Chrome or Edge.
2. On this page, choose **Code > Download ZIP** and unpack it.
3. Double-click `play.bat`. The first start needs the internet and takes a minute or so.

To update, download the ZIP again and copy your old `save-data` folder into the new one to keep your progress.

## Play with friends

Everybody needs the same version. One player chooses **Play online > Create a room**, the others **Join a room** with the code. The PCs connect directly (WebRTC), so players in a room can find out each other's internet address: only play with people you know. The free public [PeerJS](https://peerjs.com) server and Google's STUN server help the PCs find each other. There is no relay, so some networks cannot connect.

## More

Controls, medals and tips are in [HOW TO PLAY.txt](HOW%20TO%20PLAY.txt).

## Credits

Built with Three.js and Vite, with the help of Claude. The 3D models, textures and skies are CC0; every source is listed in [CREDITS.md](CREDITS.md).
