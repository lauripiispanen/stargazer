// The simple UI: the sky map with one guided panel, a three-speed pad and STOP. Same store, server and safety
// overlays as the full UI (DesktopApp.tsx), which is one click away in the menu.
import { useState } from 'react';
import { useStore } from '../state/store.ts';
import { SkyView } from '../sky/SkyView.tsx';
import { InfoCard } from '../panels/InfoCard.tsx';
import { Banners, Modals, Toasts } from '../panels/Overlays.tsx';
import { PadButton, StopButton } from '../panels/SlewPad.tsx';
import { SearchBox } from '../panels/TopBar.tsx';
import { Icon } from '../panels/ui.tsx';
import { slewRateCap } from '../lib/safety.ts';
import { SPEEDS } from '../lib/guide.ts';
import { Guide } from './Guide.tsx';

/** Practice runs on a pretend telescope inside this window (the mock mount): nothing real can move. */
export function setPractice(on: boolean) {
  window.location.assign(on ? '/?mock&simple' : '/');
}

function MoreMenu() {
  const [open, setOpen] = useState(false);
  const mock = useStore((s) => s.mock);
  const connected = useStore((s) => s.mount?.connection === 'connected');
  const aligned = useStore((s) => !!s.mount && s.mount.alignment.quality !== 'none');
  const item = (label: string, run: () => void, disabled = false) => (
    <button className="menu-item menu-btn" disabled={disabled} onClick={() => { setOpen(false); run(); }}>{label}</button>
  );
  return (
    <div className="menu-wrap">
      <button className={`btn ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}><Icon name="gear" /> More</button>
      {open && (
        <>
          <div className="menu-scrim" onClick={() => setOpen(false)} />
          <div className="menu glass">
            {item('Change my location', () => useStore.setState({ guide: 'location' }))}
            {item('Set up the telescope again', () => { useStore.setState({ guide: 'auto', wizardStar: null }); useStore.getState().send({ type: 'alignClear' }); }, !connected || !aligned)}
            {mock ? item('Leave practice', () => setPractice(false)) : item('Practise without a telescope', () => setPractice(true), connected)}
            {item('Show all controls (advanced)', () => useStore.getState().setSimple(false))}
          </div>
        </>
      )}
    </div>
  );
}

function SimpleTopBar() {
  const night = useStore((s) => s.night);
  const setNight = useStore((s) => s.setNight);
  const mock = useStore((s) => s.mock);
  return (
    <header className="topbar glass">
      <div className="brand">
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden><path d="M12 2l2.2 6.6L21 12l-6.8 2.4L12 22l-2.2-7.6L3 12l6.8-3.4z" fill="var(--accent)" /></svg>
        <span>Stargazer</span>
        {mock && <span className="badge">PRACTICE</span>}
      </div>
      <SearchBox placeholder="Search: Moon, Saturn, Orion Nebula…" />
      <div className="tb-right">
        <button className={`btn ${night ? 'on' : ''}`} onClick={() => setNight(!night)} aria-pressed={night} title="Red screen, so your eyes stay used to the dark"><Icon name="moon" /> Night colours</button>
        <MoreMenu />
      </div>
    </header>
  );
}

function SimplePad() {
  const mount = useStore((s) => s.mount);
  const link = useStore((s) => s.link);
  const rate = useStore((s) => s.slewRate);
  const setRate = useStore((s) => s.setSlewRate);
  if (link !== 'open' || mount?.connection !== 'connected') return null;
  return (
    <div className="slewpad glass" onContextMenu={(e) => e.preventDefault()}>
      <div className="slewpad-h"><span>Move the telescope</span></div>
      <div className="pad-grid">
        <span /><PadButton dir="up" disabled={false} /><span />
        <PadButton dir="left" disabled={false} /><span className="pad-hold dim">hold</span><PadButton dir="right" disabled={false} />
        <span /><PadButton dir="down" disabled={false} /><span />
      </div>
      <div className="speeds" role="radiogroup" aria-label="Speed">
        {SPEEDS.map((s, i) => {
          const capped = slewRateCap(mount, s.rate) !== null;
          const on = i === 0 ? rate <= s.rate : i === SPEEDS.length - 1 ? rate >= s.rate : rate === s.rate;
          return <button key={s.label} role="radio" aria-checked={on} className={on ? 'on' : ''} disabled={capped} title={capped ? 'Available after step 2' : ''} onClick={() => setRate(s.rate)}>{s.label}</button>;
        })}
      </div>
    </div>
  );
}

export function SimpleApp() {
  const catalog = useStore((s) => s.catalog);
  const err = useStore((s) => s.catalogError);
  return (
    <div className="app simple">
      <SkyView />
      {!catalog && <div className="loading glass">{err ? 'The star map could not be loaded. Close Stargazer and open it again.' : 'Loading the stars…'}</div>}
      <SimpleTopBar />
      <aside className="side open"><div className="panel glass"><Guide /></div></aside>
      <Banners />
      <InfoCard simple />
      <div className="bottom-right">
        <StopButton />
        <SimplePad />
      </div>
      <Toasts />
      <Modals />
    </div>
  );
}
