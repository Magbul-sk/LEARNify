import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import gsap from 'gsap';

/**
 * Keeps children mounted while they animate out, and staggers `.rv` children in.
 * (React unmounts instantly; GSAP needs the element to still exist to fade it.)
 */
export function Presence({ show, children, className = '', stagger = 0.12, delay = 0, exit = 0.8 }) {
  const [mounted, setMounted] = useState(show);
  const ref = useRef(null);

  useEffect(() => {
    if (show) setMounted(true);
  }, [show]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ctx = gsap.context(() => {
      if (show) {
        gsap.set(el, { autoAlpha: 1 });
        gsap.fromTo(
          el.querySelectorAll('.rv'),
          { autoAlpha: 0, y: 18, filter: 'blur(8px)' },
          { autoAlpha: 1, y: 0, filter: 'blur(0px)', duration: 1.4, ease: 'power3.out', stagger, delay },
        );
      } else {
        gsap.to(el, { autoAlpha: 0, duration: exit, ease: 'power2.inOut', onComplete: () => setMounted(false) });
      }
    }, el);
    return () => ctx.revert();
  }, [show, mounted, stagger, delay, exit]);

  if (!mounted) return null;
  return (
    <div ref={ref} className={`presence ${className}`}>
      {children}
    </div>
  );
}

/** Split text into word spans so GSAP can reveal them one by one. */
function Words({ text }) {
  return text.split(' ').map((w, i) => (
    <span className="rv word" key={i}>
      {w}&nbsp;
    </span>
  ));
}

export function Intro({ show, onReveal }) {
  const title = 'A Special Night Awaits You…';
  return (
    <Presence show={show} className="intro" stagger={0.05} exit={1.4}>
      <div className="intro-inner">
        <p className="rv eyebrow">✦ &nbsp;tonight&nbsp; ✦</p>
        <h1 className="intro-title" aria-label={title}>
          {/* letters animate individually, but each word stays unbreakable */}
          {title.split(' ').map((word, w) => (
            <span className="word-nb" key={w} aria-hidden="true">
              {[...word].map((ch, i) => (
                <span className="rv ch" key={i}>
                  {ch}
                </span>
              ))}
              {'\u00a0'}
            </span>
          ))}
        </h1>
        <p className="rv intro-sub">
          Tonight is not just another night.
          <br />
          Something magical has been prepared just for you.
        </p>
        <button className="rv glow-btn" onClick={onReveal}>
          <span className="glow-btn-text">✨ Reveal Your Birthday Surprise ✨</span>
        </button>
        <p className="rv hint">turn your sound on 🔊</p>
      </div>
    </Presence>
  );
}

export function Caption({ text }) {
  const [shown, setShown] = useState(text);
  useEffect(() => {
    if (text) setShown(text);
  }, [text]);
  return (
    <Presence show={!!text} className="caption" exit={1.2}>
      <p className="rv">{shown}</p>
    </Presence>
  );
}

export function Blessing({ show }) {
  return (
    <Presence show={show} className="blessing" stagger={0.09} delay={0.4} exit={1.2}>
      <p className="blessing-text">
        <Words text="May your life shine as beautifully as the stars above." />
        <br className="br-desktop" />
        <Words text="May all your dreams come true." />
        <br className="br-desktop" />
        <Words text="Keep smiling, keep shining and stay blessed!" />
      </p>
    </Presence>
  );
}

export function FinalMessage({ show, onWish }) {
  return (
    <Presence show={show} className="final" stagger={0.35} delay={0.3} exit={1}>
      <div className="card">
        <h2 className="rv dear">Dear Sameera ❤️</h2>
        <p className="rv big">23 looks beautiful on you!</p>
        <p className="rv">
          May this new chapter bring endless happiness, beautiful memories, success, love and countless reasons to
          smile.
        </p>
        <p className="rv">You deserve all the beautiful things life has to offer.</p>
        <p className="rv sign">Happy 23rd Birthday, Sameera! 🎂✨</p>
        <button className="rv glow-btn" onClick={onWish}>
          <span className="glow-btn-text">Make a Wish ✨</span>
        </button>
      </div>
    </Presence>
  );
}

export function WishOverlay({ phase, onReplay }) {
  return (
    <>
      <Presence show={phase === 'wish'} className="wish" exit={1.2}>
        <p className="rv wish-line">Close your eyes…</p>
        <p className="rv wish-line small">and make a wish ✨</p>
      </Presence>
      <Presence show={phase === 'end'} className="wish end" stagger={0.4}>
        <p className="rv wish-line">May every wish come true, Sameera</p>
        <p className="rv wish-line small">with love, tonight and always ❤️</p>
        <button className="rv ghost-btn" onClick={onReplay}>
          ↻ Watch the show again
        </button>
      </Presence>
    </>
  );
}

export function MuteButton({ muted, onToggle, visible }) {
  if (!visible) return null;
  return (
    <button
      className="mute-btn"
      onClick={onToggle}
      aria-label={muted ? 'Unmute sound' : 'Mute sound'}
      aria-pressed={muted}
      title={muted ? 'Unmute' : 'Mute'}
    >
      {muted ? (
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
          <path d="M16 9l5 6M21 9l-5 6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">
          <path d="M4 9v6h4l5 4V5L8 9H4z" fill="currentColor" />
          <path
            d="M16 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12"
            stroke="currentColor"
            strokeWidth="1.8"
            fill="none"
            strokeLinecap="round"
          />
        </svg>
      )}
    </button>
  );
}
