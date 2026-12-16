// Floating "Watch" button on every page (bottom left). It opens that page's video (src/data/pageVideos.js)
// inside that page's own scene: every main page has its own template, cover and button colours
// (the list of templates is at the top of pageVideos.js).
// The YouTube player (youtube-nocookie.com) only loads after the visitor presses play, so the button costs
// no third-party requests until it is used. Loaded lazily after the page is interactive (see App.jsx).
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter, Link } from '../router.jsx';
import Icon from './Icon.jsx';
import { channelUrl, parseYouTube, usePageVideos, videoFor } from '../data/pageVideos.js';
import { sfx } from '../utils/helpers.js';
import { isOff, turnOff, visit } from '../utils/dismissed.js';
import { openRateExperience } from './RateExperience.jsx';

function Cover({ v }) {
  return (
    <span className="vx-cover" aria-hidden="true">
      <span className="vx-cover-art" />
      <span className="vx-cover-tx">
        <small>{v.eyebrow}</small>
        <b>{v.title}</b>
        <em>{v.em}</em>
      </span>
      <span className="vx-cover-brand">MyHealthOpinions</span>
    </span>
  );
}

function Player({ v, label }) {
  const [on, setOn] = useState(false);
  const yt = parseYouTube(v.url);
  if (!yt) {
    return (
      <div className="vx-player vx-soon">
        <Icon name="film" size={34} />
        <b>Video coming soon</b>
      </div>
    );
  }
  // Opened straight from disk (file://), YouTube refuses to play embedded videos (no page address to check),
  // so there the cover opens the video on youtube.com instead. Online it plays right here.
  const fromDisk = typeof window !== 'undefined' && window.location.protocol === 'file:';
  const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(yt.id)}${yt.start ? `&t=${yt.start}s` : ''}`;
  const play = () => {
    if (fromDisk) window.open(watchUrl, '_blank', 'noopener');
    else setOn(true);
  };
  return (
    <div className="vx-player">
      {on ? (
        <iframe
          title={label}
          src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(yt.id)}?autoplay=1&rel=0&playsinline=1${yt.start ? `&start=${yt.start}` : ''}`}
          allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
          referrerPolicy="strict-origin-when-cross-origin"
          allowFullScreen
        />
      ) : (
        <button type="button" className="vx-poster" onClick={play} aria-label={fromDisk ? `Play video on YouTube: ${label}` : `Play video: ${label}`}>
          <img src={`https://i.ytimg.com/vi/${yt.id}/hqdefault.jpg`} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          <Cover v={v} />
          <span className="vx-play" aria-hidden="true"><i /><i /><Icon name="play" size={30} fill="currentColor" stroke={0} /></span>
          {fromDisk && <span className="vx-onyt" aria-hidden="true"><Icon name="youtube" size={14} />Plays on YouTube</span>}
        </button>
      )}
      {!fromDisk && <a className="vx-ytlink" href={watchUrl} target="_blank" rel="noopener noreferrer"><Icon name="youtube" size={14} />Not playing? Watch on YouTube</a>}
    </div>
  );
}

function Copy({ v, onClose }) {
  const { cta } = v;
  return (
    <div className="vx-copy">
      <span className="vx-eyebrow"><Icon name="youtube" size={14} />{v.eyebrow}</span>
      <h2 id="vx-title">{v.title} <em>{v.em}</em></h2>
      <p className="vx-lede">{v.lede}</p>
      <ol className="vx-points">
        {v.points.map((p, i) => (
          <li key={p} style={{ '--i': i }}><span>{String(i + 1).padStart(2, '0')}</span>{p}</li>
        ))}
      </ol>
      <div className="vx-ctas">
        {cta?.action === 'rate' ? (
          <button type="button" className="vx-btn vx-btn-main" onClick={() => { onClose(); openRateExperience(); }}>{cta.label}<Icon name="star" size={16} /></button>
        ) : cta?.to?.startsWith('http') ? null : cta?.to ? (
          <Link to={cta.to} className="vx-btn vx-btn-main" onClick={onClose}>{cta.label}<Icon name="arrow" size={16} /></Link>
        ) : null}
        <a href={channelUrl()} target="_blank" rel="noopener noreferrer" className="vx-btn vx-btn-yt"><Icon name="youtube" size={18} />Subscribe</a>
      </div>
    </div>
  );
}

/* ---------- Scene decorations (one per template) ---------- */
const DECOR = {
  lightbox: () => (
    <>
      <svg className="vx-ribs" viewBox="0 0 400 300" aria-hidden="true">
        <path d="M200 20v260" />
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <g key={i}>
            <path d={`M196 ${60 + i * 34} C ${140 - i * 4} ${50 + i * 34}, ${90 - i * 2} ${80 + i * 36}, ${110 - i * 4} ${110 + i * 36}`} />
            <path d={`M204 ${60 + i * 34} C ${260 + i * 4} ${50 + i * 34}, ${310 + i * 2} ${80 + i * 36}, ${290 + i * 4} ${110 + i * 36}`} />
          </g>
        ))}
      </svg>
      <span className="vx-clips" aria-hidden="true"><i /><i /></span>
    </>
  ),
  premiere: () => (
    <>
      <span className="vx-beams" aria-hidden="true"><i /><i /></span>
      <span className="vx-bulbs" aria-hidden="true">{Array.from({ length: 22 }, (_, i) => <i key={i} style={{ '--i': i }} />)}</span>
      <span className="vx-stars" aria-hidden="true">{[0, 1, 2, 3, 4].map((i) => <Icon key={i} name="star" size={18 + (i % 3) * 6} fill="currentColor" stroke={0} style={{ '--i': i }} />)}</span>
    </>
  ),
  handheld: () => (
    <>
      <span className="vx-brackets" aria-hidden="true"><i /><i /><i /><i /><b /></span>
      <span className="vx-orbit" aria-hidden="true">
        {['youtube', 'instagram', 'linkedin', 'facebook', 'whatsapp', 'qr'].map((n, i) => <i key={n} style={{ '--i': i }}><Icon name={n} size={18} /></i>)}
      </span>
    </>
  ),
  monitor: () => (
    <>
      <svg className="vx-ecg" viewBox="0 0 1200 80" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 50h300l20-36 22 62 18-46 14 20h326l20-36 22 62 18-46 14 20h406" pathLength="100" />
      </svg>
      <span className="vx-cross" aria-hidden="true" />
    </>
  ),
  arcade: () => (
    <>
      <span className="vx-pixels" />
      <span className="vx-coins">{[0, 1, 2, 3, 4, 5].map((i) => <i key={i} className={`c${i}`}>★</i>)}</span>
      <span className="vx-hiscore"><small>HI-SCORE</small><b>055 COUNTRIES</b></span>
    </>
  ),
  surgical: () => (
    <>
      <span className="vx-lamp"><i /><i /><i /><i /><i /><i /><i /></span>
      <span className="vx-cone" />
      <span className="vx-tools">{['stethoscope', 'scalpel', 'pill', 'microscope', 'heart'].map((n, i) => <i key={n} className={`t${i}`}><Icon name={n} size={18} /></i>)}</span>
    </>
  ),
  hearth: () => (
    <>
      <span className="vx-lights">{Array.from({ length: 14 }, (_, i) => <i key={i} className={`l${i % 4}`} />)}</span>
      <span className="vx-window"><i /><i /></span>
      <span className="vx-hearts">{[0, 1, 2, 3].map((i) => <i key={i} className={`h${i}`}><Icon name="heart" size={16} fill="currentColor" stroke={0} /></i>)}</span>
    </>
  ),
  bloom: () => (
    <>
      <span className="vx-blobs"><i /><i /><i /></span>
      <span className="vx-caps">{[0, 1, 2, 3, 4].map((i) => <i key={i} className={`p${i}`} />)}</span>
    </>
  ),
  blueprint: () => (
    <>
      <span className="vx-dim h"><b>16</b></span>
      <span className="vx-dim v"><b>9</b></span>
      <span className="vx-steps">{['01', '02', '03', '04'].map((n, i) => <i key={n} className={`s${i}`}>{n}</i>)}</span>
      <span className="vx-compass" />
    </>
  ),
  vault: () => (
    <>
      <span className="vx-door"><i /><b /></span>
      <span className="vx-rain">{Array.from({ length: 10 }, (_, i) => <i key={i} className={`r${i}`} />)}</span>
    </>
  ),
  shield: () => (
    <>
      <span className="vx-bin">{Array.from({ length: 12 }, (_, i) => <i key={i} className={`b${i % 6}`}>{(i * 7919).toString(2).slice(-8)}</i>)}</span>
      <span className="vx-shieldmark"><Icon name="shield" size={120} /><i /></span>
      <span className="vx-lockchip"><Icon name="lock" size={14} />Identity verified</span>
    </>
  ),
  magazine: () => (
    <>
      <span className="vx-mast">THE JOURNAL</span>
      <span className="vx-issue">Issue Nº 01 · MyHealthOpinions</span>
      <span className="vx-cols"><i /><i /><i /></span>
    </>
  ),
  quiz: () => (
    <>
      <span className="vx-qs">{['?', '!', '?', '?', '!', '?'].map((q, i) => <i key={i} className={`q${i}`}>{q}</i>)}</span>
      <span className="vx-typing"><i /><i /><i /></span>
    </>
  ),
  postcard: () => (
    <>
      <span className="vx-airmail" />
      <span className="vx-stamp"><Icon name="heart" size={26} fill="currentColor" stroke={0} /><small>MHO · 2017</small></span>
      <span className="vx-postmark"><b>NEW DELHI</b><small>SUPPORT · 24/7</small></span>
      <span className="vx-plane"><Icon name="send" size={22} /></span>
    </>
  ),
  launch: () => (
    <>
      <span className="vx-stars2" />
      <span className="vx-rocket"><Icon name="send" size={34} /><i /></span>
      <span className="vx-count">{['3', '2', '1', 'GO'].map((c, i) => <i key={c} className={`k${i}`}>{c}</i>)}</span>
    </>
  ),
  dossier: () => (
    <>
      <span className="vx-folder"><i /></span>
      <span className="vx-stampbox">REVIEWED</span>
      <span className="vx-lines"><i /><i /><i /><i /><i /></span>
    </>
  ),
};

export default function VideoFab() {
  const { path } = useRouter();
  usePageVideos();
  const v = videoFor(path);
  const [open, setOpen] = useState(false);
  const closeRef = useRef(null);
  const label = `${v.title} ${v.em}`.trim();

  const close = useCallback(() => setOpen(false), []);

  // "Show & watch" bubble: pops up beside the button a few seconds after each page loads, once per page per
  // visit, and tucks itself away after a while (or when closed / when the video is opened).
  const [tip, setTip] = useState(false);
  const autoHide = useRef(0);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    let v = false;
    v = visit.get(`vseen-${path}`, false);
    setSeen(v);
  }, [path]);
  useEffect(() => {
    setTip(false);
    // The card pops up by itself at most once per visit (not on every page), and never after the visitor has
    // closed it, pressed the YouTube button or opened a video. Kunal found it annoying when it kept coming back.
    if (isOff('video-card') || visit.get('vtip-shown', false)) return undefined;
    // On phones the card would cover the hero's buttons, so there it waits until the visitor scrolls past the first screen.
    let t1 = 0;
    const show = () => {
      if (isOff('video-card') || visit.get('vtip-shown', false)) return;
      visit.set('vtip-shown', true);
      setTip(true);
      autoHide.current = setTimeout(() => setTip(false), 6000);
    };
    const narrow = window.matchMedia('(max-width: 640px)').matches;
    const onScroll = () => {
      if (window.scrollY < window.innerHeight * 0.8) return;
      window.removeEventListener('scroll', onScroll);
      t1 = setTimeout(show, 600);
    };
    if (narrow) window.addEventListener('scroll', onScroll, { passive: true });
    else t1 = setTimeout(show, 15000);
    return () => { clearTimeout(t1); clearTimeout(autoHide.current); window.removeEventListener('scroll', onScroll); };
  }, [path]);
  // The YouTube button first shows the "watch this page" card; Watch now (or a second press) opens the video.
  // On phones the button would sit on the hero's buttons, so it slides in once the visitor scrolls a little.
  const [atTop, setAtTop] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 640px)');
    const check = () => setAtTop(mq.matches && window.scrollY < window.innerHeight * 0.35);
    check();
    window.addEventListener('scroll', check, { passive: true });
    mq.addEventListener('change', check);
    return () => { window.removeEventListener('scroll', check); mq.removeEventListener('change', check); };
  }, [path]);
  // Pressing the YouTube button opens the video straight away (no extra card step).
  const toggleTip = () => {
    clearTimeout(autoHide.current);
    visit.set('vtip-shown', true);
    setTip(false);
    setOpen(true);
  };
  const hideTip = useCallback(() => {
    setTip(false);
    visit.set(`vtip-${path}`, true);
    visit.set('vtip-shown', true);
  }, [path]);
  useEffect(() => {
    if (!open) return;
    hideTip();
    sfx('playVideoOpen');
    setSeen(true);
    visit.set(`vseen-${path}`, true);
  }, [open, hideTip, path]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('mho-open-video', onOpen);
    return () => window.removeEventListener('mho-open-video', onOpen);
  }, []);

  useEffect(() => setOpen(false), [path]);

  useEffect(() => {
    if (!open) return undefined;
    const prev = document.activeElement;
    document.documentElement.classList.add('vx-lock');
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
      if (e.key === 'Tab') {
        const box = document.querySelector('.vx-dialog');
        const f = box ? [...box.querySelectorAll('a[href], button, iframe')] : [];
        if (!f.length) return;
        const first = f[0];
        const last = f[f.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.documentElement.classList.remove('vx-lock');
      document.removeEventListener('keydown', onKey);
      (prev && prev.focus ? prev : document.querySelector('.ytfab'))?.focus?.();
    };
  }, [open]);

  const Decor = DECOR[v.template] || DECOR.monitor;

  return (
    <>
      {/* Round YouTube button, bottom-left, with "Watch our video" circling it, and a notification card beside it
          that pops up a few seconds into each page (styles/dock.css). */}
      <button type="button" className={`ytfab ytfab-${v.template} ${seen ? 'is-seen' : ''} ${tip ? 'is-on' : ''} ${atTop && !tip ? 'is-tucked' : ''}`} onClick={toggleTip} aria-label="Watch this page's video" data-mode-skip="">
        <span className="ytb" aria-hidden="true">
          <span className="ytb-wave" /><span className="ytb-wave w2" />
          <span className="fx-react">{['heart', 'thumb', 'play', 'heart'].map((k, i) => <i key={i} style={{ '--i': i }}><Icon name={k} size={12} fill="currentColor" stroke={0} /></i>)}</span>
          <span className="ytb-plate">
            <svg className="ytb-logo" viewBox="0 0 68 48" width="40" height="28"><path d="M66.5 7.5A8.6 8.6 0 0 0 60.5 1.4C55.2 0 34 0 34 0S12.8 0 7.5 1.4A8.6 8.6 0 0 0 1.5 7.5C0 12.8 0 24 0 24s0 11.2 1.5 16.5a8.6 8.6 0 0 0 6 6.1C12.8 48 34 48 34 48s21.2 0 26.5-1.4a8.6 8.6 0 0 0 6-6.1C68 35.2 68 24 68 24s0-11.2-1.5-16.5z" fill="#ff0033" /><path d="M27 34.3 45 24 27 13.7z" fill="#fff" /></svg>
            <span className="ytb-shine" />
          </span>
        </span>
        <span className="ytb-label" aria-hidden="true"><small>Watch</small>{v.fab}</span>
      </button>
      <div id="ytcard" className={`ytcard ${tip && !open ? 'is-in' : ''}`} role="status" aria-hidden={!tip || open} data-mode-skip="">
        <div className="ytcard-head">
          <span className="ytcard-logo" aria-hidden="true"><svg viewBox="0 0 28 20" width="16" height="12"><rect width="28" height="20" rx="5.5" fill="currentColor" /><path d="M11 5.6v8.8l7.6-4.4z" fill="#fff" /></svg></span>
          <b>MyHealthOpinions</b><span className="ytcard-now"><i />now</span>
          <button type="button" className="ytcard-x" onClick={() => { turnOff('video-card'); hideTip(); }} aria-label="Hide video tip" tabIndex={tip && !open ? 0 : -1}><Icon name="x" size={13} /></button>
        </div>
        <span className="ytcard-kicker"><Icon name="bell" size={12} />Watch this page&rsquo;s video</span>
        <p className="ytcard-title">{v.title} <em>{v.em}</em></p>
        <button type="button" className="ytcard-go" onClick={() => setOpen(true)} tabIndex={tip && !open ? 0 : -1}><Icon name="play" size={12} fill="currentColor" stroke={0} />Watch now</button>
      </div>
      {open &&
        createPortal(
          <div className={`vx vx-${v.template}`} role="presentation" onMouseDown={(e) => e.target === e.currentTarget && close()}>
            <div className="vx-dialog" role="dialog" aria-modal="true" aria-labelledby="vx-title">
              <div className="vx-scene" aria-hidden="true"><Decor /></div>
              <button ref={closeRef} type="button" className="vx-close" onClick={close} aria-label="Close video"><Icon name="x" size={22} /></button>
              <div className="vx-grid">
                <Copy v={v} onClose={close} />
                <div className="vx-stage">
                  <div className="vx-frame">
                    <Player v={v} label={label} />
                    <span className="vx-caption"><small>{v.eyebrow}</small><b>{label}</b></span>
                  </div>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
