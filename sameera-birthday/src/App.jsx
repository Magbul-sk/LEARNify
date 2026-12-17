import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import Scene from './components/Scene.jsx';
import { Intro, Caption, Blessing, FinalMessage, WishOverlay, MuteButton } from './components/Overlays.jsx';
import { audio } from './audio/AudioEngine.js';
import { rig, SHOW_RIG } from './lib/stage.js';
import { isMobile } from './lib/device.js';

/*
  The whole show is one GSAP timeline. Each .call() is a cue, like a lighting
  desk running a show file: "at 9.4s, fly formation NAME".
  Phases drive which DOM overlay is visible:
    intro → show → blessing → final → wish → end
*/
export default function App() {
  const [phase, setPhase] = useState('intro');
  const [caption, setCaption] = useState(null);
  const [muted, setMuted] = useState(false);
  const swarmRef = useRef(null);
  const fireworksRef = useRef(null);
  const tlRef = useRef(null);
  const timeoutsRef = useRef([]);

  const later = (fn, ms) => timeoutsRef.current.push(setTimeout(fn, ms));
  const clearLater = () => {
    timeoutsRef.current.forEach(clearTimeout);
    timeoutsRef.current = [];
  };

  useEffect(
    () => () => {
      tlRef.current?.kill();
      clearLater();
    },
    [],
  );

  const runShow = useCallback(() => {
    const swarm = swarmRef.current;
    const fw = fireworksRef.current;
    if (!swarm || !fw) return;
    tlRef.current?.kill();
    clearLater();
    fw.clear();
    fw.stopAmbient();
    swarm.reset();
    setPhase('show');

    const pushZ = isMobile ? 77 : 74;
    const tl = gsap.timeline();
    tl.to(rig, { ...SHOW_RIG, duration: 7, ease: 'power2.inOut' }, 0)
      .call(() => swarm.takeoff(), null, 0.8)
      .call(() => setCaption('Look up at the sky…'), null, 1.6)
      .call(() => setCaption(null), null, 6.2)
      // ── SAMEERA ──
      .call(
        () => {
          const total = swarm.form('name', { duration: 4.5, stagger: 1.4 });
          audio.playReveal(total * 0.86);
        },
        null,
        9,
      )
      .to(rig, { z: pushZ, duration: 6, ease: 'sine.inOut' }, 12.5)
      .to(rig, { z: SHOW_RIG.z, duration: 2.4, ease: 'power2.inOut' }, 18.6)
      // ── the swarm gathers into a turning globe… ──
      .call(() => swarm.form('globe', { duration: 4, stagger: 1 }), null, 19.6)
      // ── …then flies into Sameera's face ──
      .call(
        () => {
          const total = swarm.form('portrait', { duration: 5.5, stagger: 1.6 });
          audio.playReveal(total * 0.88);
        },
        null,
        26.5,
      )
      .call(() => fw.startAmbient({ avoidCenter: true, rate: 2.4 }), null, 31)
      // ── HAPPY 23RD BIRTHDAY SAMEERA! ──
      .call(
        () => {
          fw.startAmbient({ avoidCenter: true, rate: 0.8 });
          const total = swarm.form('birthday', { duration: 5, stagger: 1.6 });
          audio.playReveal(total * 0.86);
        },
        null,
        44,
      )
      // ── heart + blessing ──
      .call(() => swarm.form('heart', { duration: 4.4, stagger: 1.3 }), null, 57)
      .call(() => setPhase('blessing'), null, 59.5)
      // ── final message ──
      .call(
        () => {
          setPhase('final');
          swarm.form('heartSmall', { duration: 4, stagger: 1 });
          fw.startAmbient({ rate: 1 });
        },
        null,
        69,
      );
    tlRef.current = tl;
  }, []);

  const reveal = useCallback(async () => {
    audio.init();
    audio.startMusic();
    // The drone letters are rasterised from the Cinzel font: make sure it has loaded
    // or the very first formation would be sampled from a fallback serif.
    try {
      await Promise.race([
        document.fonts.load('900 120px "Cinzel"', 'SAMEERA HAPPY 23RD BIRTHDAY!'),
        new Promise((r) => setTimeout(r, 1500)),
      ]);
    } catch {
      /* fall back silently */
    }
    runShow();
  }, [runShow]);

  const makeWish = useCallback(() => {
    const swarm = swarmRef.current;
    const fw = fireworksRef.current;
    setPhase('wish');
    audio.playWish();
    swarm.form('cake', { duration: 4.2, stagger: 1.2, onSettled: () => audio.playReveal(0.05) });
    later(() => fw.finale(), 2600);
    later(() => {
      // close on her portrait again, with fireworks kept off her face
      setPhase('end');
      swarm.form('portrait', { duration: 4.5, stagger: 1.3 });
      fw.startAmbient({ avoidCenter: true, rate: 1.6 });
    }, 9500);
  }, []);

  const toggleMute = () => {
    const m = !muted;
    setMuted(m);
    audio.setMuted(m);
  };

  return (
    <main className={`app phase-${phase}`}>
      <Scene swarmRef={swarmRef} fireworksRef={fireworksRef} />
      <div className="vignette" aria-hidden="true" />
      <div className="grain" aria-hidden="true" />

      <Intro show={phase === 'intro'} onReveal={reveal} />
      <Caption text={caption} />
      <Blessing show={phase === 'blessing'} />
      <FinalMessage show={phase === 'final'} onWish={makeWish} />
      <WishOverlay phase={phase} onReplay={runShow} />
      <MuteButton visible={phase !== 'intro'} muted={muted} onToggle={toggleMute} />

      {/* Screen-reader summary of what the drones spell out */}
      <p className="sr-only" aria-live="polite">
        {phase === 'show' &&
          "Drones fly into the sky and spell SAMEERA, gather into a turning globe, form Sameera's face, then spell HAPPY 23RD BIRTHDAY SAMEERA!"}
        {phase === 'blessing' && 'The drones form a heart with the number 23.'}
        {phase === 'wish' && 'The drones form a birthday cake with candles as fireworks fill the sky.'}
        {phase === 'end' && "The drones form Sameera's portrait once more."}
      </p>
    </main>
  );
}
