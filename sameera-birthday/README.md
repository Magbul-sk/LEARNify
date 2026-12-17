# Sameera's 23rd Birthday: a drone light show

An interactive birthday surprise: a night sky, a moon, layered hills, and a swarm of
glowing drones that take off from behind the hills and fly a show:

1. **SAMEERA** in gold lights
2. a turning **globe** of drones
3. **Sameera's portrait**, made of ~2,700 drones (it breathes and blinks), with fireworks around it
4. **HAPPY 23RD BIRTHDAY SAMEERA!**
5. a heart with **23** and the blessing
6. the final message card and **Make a Wish ✨** → a drone birthday cake, a fireworks finale, and her portrait again

Built with React + Vite, Three.js via React Three Fiber, and GSAP. All music and sound
effects are synthesised live with the Web Audio API (no audio files).

## Run it

```bash
npm install
npm run dev          # local dev server
npm run build        # production build into dist/
npm run build:pages  # production build into ../sameera/ (served by GitHub Pages)
```

## How the portrait works (and why the photo is not in this repo)

`scripts/make_portrait.py` turns the photo into drone positions + LED colours, once,
offline. Only that output (`src/lib/portraitData.js`: numbers, no image) ships with the
site. The original photo is never committed or uploaded.

```bash
pip install numpy pillow scipy
npm run portrait -- /path/to/photo.jpg src/lib/portraitData.js preview.png
```

The segmentation thresholds and the face oval (`FACE = ...`) are tuned for this specific
photo; a different photo needs those re-measured (the script prints what it found, and
`preview.png` shows the result before you build).

The approach follows the drone-portrait recipe described in
[aiwithaarzoo/drone-show](https://github.com/aiwithaarzoo/drone-show): background
removal, hex-grid skin fill with the eyes/brows/nostrils left as gaps, hair and clothes
drawn as lines, plus hidden "eyelid" drones that light up when the portrait blinks.

## Where things live

| File | What it does |
|---|---|
| `src/App.jsx` | The show timeline (one GSAP timeline of cues) and the phases |
| `src/components/DroneSwarm.jsx` | Drone flight: Bezier paths, easing, trails, blinking, globe spin |
| `src/lib/formations.js` | Text/shapes/portrait → drone target positions and colours |
| `src/components/Environment.jsx` | Sky shader, stars, moon, clouds, hills, shooting stars |
| `src/components/Fireworks.jsx` | Pooled particle fireworks (kept off the portrait) |
| `src/audio/AudioEngine.js` | Synthesised music box + pads, drone hum, reveal hits, fireworks |
| `src/lib/device.js` | Quality tiers (fewer drones/stars on phones) |
