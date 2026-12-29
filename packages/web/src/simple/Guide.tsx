// The guided panel: one step at a time, chosen from the telescope's real state (lib/guide.ts).
import { useEffect, useMemo, useState } from 'react';
import type { GeoLocation } from '@stargazer/shared/api.ts';
import { useLocation, useStore } from '../state/store.ts';
import { useGotoBlocker, useNow, useSun } from '../state/hooks.ts';
import { useAlignWizard } from '../state/alignWizard.ts';
import { bodyRaDec, raDecToAltAz, whatsUpTonight, type TonightItem } from '../lib/astroAdapter.ts';
import { fmtTime } from '../lib/format.ts';
import { connectProblem, GUIDE_STARS, guideStep, whereToLook, type GuideStep } from '../lib/guide.ts';
import { searchCities } from '../lib/location.ts';
import { mountHealth, sunIsUp } from '../lib/safety.ts';
import { centerOn, centerOnAltAz } from '../sky/viewControl.ts';
import { requestGeolocation } from '../panels/LocationPanel.tsx';
import { toSkyObject, typeLabel } from '../panels/TonightPanel.tsx';
import { Icon } from '../panels/ui.tsx';
import { setPractice } from './SimpleApp.tsx';

const PROGRESS: { step: GuideStep; label: string }[] = [
  { step: 'connect', label: 'Connect' }, { step: 'level', label: 'Point north' }, { step: 'stars', label: 'Two stars' }, { step: 'explore', label: 'Explore' },
];

function Progress({ step }: { step: GuideStep }) {
  const at = PROGRESS.findIndex((p) => p.step === step);
  if (at < 0) return null;
  return (
    <ol className="g-progress">
      {PROGRESS.map((p, i) => <li key={p.step} className={i === at ? 'on' : i < at ? 'done' : ''} aria-current={i === at ? 'step' : undefined}><span>{i < at ? <Icon name="check" size={12} /> : i + 1}</span>{p.label}</li>)}
    </ol>
  );
}

function LocationStep() {
  const known = useStore((s) => s.mount?.location ?? null);
  const setLocation = useStore((s) => s.setLocation);
  const catalog = useStore((s) => s.catalog);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const cities = catalog ? searchCities(catalog.cities, q, 6) : [];
  const apply = (l: GeoLocation) => { setLocation(l); useStore.setState({ guide: 'auto' }); };
  const find = () => { setBusy(true); setFailed(false); requestGeolocation((l) => { setBusy(false); if (l) apply(l); else setFailed(true); }); };
  return (
    <>
      <h2>Where are you?</h2>
      <p>The sky looks different from every place, so Stargazer needs to know roughly where you are. It remembers this.</p>
      <button className="btn primary wide" onClick={find} disabled={busy}><Icon name="pin" /> {busy ? 'Finding you…' : 'Find my location'}</button>
      {failed && <p className="note warn">Windows could not tell where you are. Type your town below instead.</p>}
      <label className="g-field">Or type your town (or the nearest bigger one)
        <input className="input" value={q} onChange={(e) => setQ(e.target.value)} placeholder="For example Tampere" spellCheck={false} />
      </label>
      <ul className="g-list">
        {cities.map((c) => (
          <li key={`${c.name}-${c.country}-${c.lat}`}>
            <button className="g-row" onClick={() => apply({ lat: c.lat, lon: c.lon, elevation: 0, source: 'city', label: `${c.name}, ${c.country}` })}><b>{c.name}</b><span className="dim">{c.country}</span></button>
          </li>
        ))}
      </ul>
      {q.trim() && catalog && cities.length === 0 && <p className="dim">No town found. Try a bigger town nearby.</p>}
      {known && <button className="btn" onClick={() => useStore.setState({ guide: 'auto' })}>Keep {known.label ?? 'the current location'}</button>}
    </>
  );
}

function ConnectStep() {
  const mount = useStore((s) => s.mount)!;
  const mock = useStore((s) => s.mock);
  const send = useStore((s) => s.send);
  const busy = mount.connection === 'connecting';
  const problem = busy ? null : connectProblem(mount.error);
  return (
    <>
      <h2>{mock ? 'Practise with a pretend telescope' : 'Connect the telescope'}</h2>
      {mock ? (
        <p>Everything works as it does outside, but no real telescope moves. Try anything you like.</p>
      ) : (
        <ol className="g-steps">
          <li>Set the tripod on firm, level ground. Turn it so the tube points <b>roughly north</b> and is <b>level</b>.</li>
          <li>Switch the telescope on and wait a minute.</li>
          <li>In Windows, click the WiFi symbol at the bottom right of the screen and choose the network starting with <b>Celestron</b>. Windows will say there is no internet. That is normal.</li>
        </ol>
      )}
      {problem && <p className="note bad" role="alert">{problem}</p>}
      <button className="btn primary wide" disabled={busy} onClick={() => send({ type: 'connect' })}><Icon name="plug" /> {busy ? 'Connecting…' : 'Connect'}</button>
      {!mock && <button className="btn wide" disabled={busy} onClick={() => setPractice(true)}>Practise without a telescope</button>}
      <p className="dim">Your location: {mount.location?.label ?? 'set'}. <button className="g-link" onClick={() => useStore.setState({ guide: 'location' })}>Change</button></p>
    </>
  );
}

function LevelStep() {
  const send = useStore((s) => s.send);
  const idle = useStore((s) => s.mount?.slew === 'idle');
  useEffect(() => { centerOnAltAz(0, 25, 70); }, []);
  return (
    <>
      <h2>Point it north and level</h2>
      <ol className="g-steps">
        <li>Hold the arrow buttons at the bottom right until the tube is <b>level</b>, like a table.</li>
        <li>Turn it to point <b>north</b>. The North Star or the compass on a phone shows the way. If it is far off, lift the tripod and turn all of it.</li>
        <li>Check that the power cable hangs loose and is not wound around the tripod.</li>
      </ol>
      <p className="dim">It does not have to be exact. The stars fix the rest.</p>
      <button className="btn primary wide" disabled={!idle} onClick={() => { useStore.setState({ guide: 'auto', wizardStar: null }); send({ type: 'alignHome' }); }}><Icon name="check" /> It is level and points north</button>
    </>
  );
}

function StarsStep() {
  const w = useAlignWizard();
  const { chosen, setStep, step, limits, sun } = w;
  const count = w.al?.points.length ?? 0;
  useEffect(() => { if (step !== 2) setStep(2); }, [step, setStep]);
  const done = () => useStore.setState({ guide: 'explore', wizardStar: null });
  const arrived = !!chosen && w.slewed === chosen.key && !w.gotoRunning && w.mount?.target?.name === chosen.name;
  const [byHand, setByHand] = useState<string | null>(null);
  const centring = !!chosen && (arrived || byHand === chosen.key);

  if (!chosen) {
    return (
      <>
        <h2>{count === 0 ? 'Choose a bright star' : count < GUIDE_STARS ? 'Good! Now one more star' : 'Choose another star'}</h2>
        <p>Pick one you can see in the sky right now{count === 1 ? ', far from the first one' : ''}. The numbers are also on the map.</p>
        {sunIsUp(sun.alt, limits) && <p className="note warn">It is still too light for this. Come back when you can see stars.</p>}
        <ul className="g-list">
          {w.suggestions.slice(0, 5).map((s, i) => (
            <li key={s.name + i}><button className="g-row" onClick={() => w.chooseSuggestion(i)}><span className="sg-n">{i + 1}</span><b>{s.name}</b><span className="dim">{whereToLook(s)}</span></button></li>
          ))}
        </ul>
        {w.suggestions.length === 0 && <p className="dim">No bright stars are in reach right now. Try again a little later.</p>}
        {count > 0 && <button className="btn wide" onClick={done}>{count < GUIDE_STARS ? 'Skip: one star is enough for now' : 'Done'}</button>}
      </>
    );
  }
  return (
    <>
      <h2>{chosen.name}</h2>
      {w.chosenAlt && <p>Look {whereToLook(w.chosenAlt)}.</p>}
      {w.capture ? (
        <p className="note settling" role="status"><span className="spinner" aria-hidden /> <span>Remembering {w.capture.name}. Do not touch the telescope…</span></p>
      ) : w.gotoRunning ? (
        <p className="note settling" role="status"><span className="spinner" aria-hidden /> <span>The telescope is moving. Keep clear of the tube.</span></p>
      ) : centring ? (
        <>
          <ol className="g-steps">
            <li>Look through the <b>small finder</b>. Hold the arrow buttons until the star is in the middle.</li>
            <li>Look through the <b>eyepiece</b>. Choose <b>Slow</b> and bring the star to the middle again. Finish by pressing up and then right.</li>
          </ol>
          <button className="btn primary wide" disabled={!!w.centredBlock} onClick={() => { w.centred(); setByHand(null); }}><Icon name="check" /> {chosen.name} is in the middle</button>
        </>
      ) : (
        <>
          <p>{count === 0 ? 'The telescope will get close, but not exactly there.' : 'It should land quite close this time.'}</p>
          <button className="btn primary wide" disabled={!!w.slewBlock} onClick={() => w.slewTo()}><Icon name="target" /> Move to {chosen.name}</button>
          {w.slewBlock && <p className="note warn">{w.slewBlock}</p>}
          <button className="btn wide" onClick={() => setByHand(chosen.key)}>I will find it myself with the arrows</button>
        </>
      )}
      {!w.capture && !w.gotoRunning && <button className="g-link" onClick={() => { setByHand(null); w.setSlewed(null); useStore.setState({ wizardStar: null }); }}>Choose another star</button>}
    </>
  );
}

function ExploreStep() {
  const mount = useStore((s) => s.mount)!;
  const catalog = useStore((s) => s.catalog);
  const send = useStore((s) => s.send);
  const requestGoto = useStore((s) => s.requestGoto);
  const blocker = useGotoBlocker();
  const loc = useLocation();
  const sun = useSun();
  const now = useNow(60000);
  const [count, setCount] = useState(8);
  const slot = Math.floor(now / 600000);
  const items = useMemo(() => {
    if (!catalog) return [];
    try {
      return whatsUpTonight(loc, Date.now(), { dsos: catalog.dsoRecords, stars: catalog.stars, starNames: catalog.starNames, starsFile: catalog.starsFile ?? undefined }, { limit: 120 });
    } catch (e) { console.warn('whatsUpTonight failed', e); return []; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalog, loc.lat, loc.lon, slot]);
  const all = useMemo(() => catalog ? [...catalog.bodies, ...catalog.dsos, ...catalog.namedStars] : [], [catalog]);
  const day = sunIsUp(sun.alt);
  const fault = !!mountHealth(mount)?.fault;
  const solar = (i: TonightItem) => i.category === 'planet' || i.category === 'moon';
  const reachable = items.filter((i) => i.altNow > 15 && !blocker(i.target));
  const up = [...reachable.filter(solar), ...reachable.filter((i) => !solar(i))]; // Moon and planets first
  const shown = up.slice(0, count);
  const moving = mount.slew !== 'idle';
  const target = mount.target?.name;
  return (
    <>
      <h2>{moving ? (mount.slew === 'manual' ? 'Moving' : `Moving to ${target ?? 'the target'}`) : mount.tracking && target ? `Looking at ${target}` : 'What would you like to see?'}</h2>
      {!moving && mount.tracking && <p className="dim">The telescope follows it as the sky turns. Not in view? Use the arrow buttons on Slow.</p>}
      {!moving && !mount.tracking && !fault && <p className="note">The telescope is standing still, so things drift out of view. Choose something below, or <button className="g-link" onClick={() => send({ type: 'setTracking', enabled: true })}>follow the sky from here</button>.</p>}
      {fault && <p className="note bad">Read the red message at the top, then press STOP to carry on.</p>}
      {day && !fault && <p className="note warn">It is still light, so most of these cannot be seen yet.</p>}
      <h3>In the sky now</h3>
      <ul className="g-list">
        {shown.map((i) => {
          const o = toSkyObject(i, all);
          const t = i.target;
          const pos = t.kind === 'radec' ? t : t.kind === 'body' ? bodyRaDec(t.body, loc, now) : null;
          const where = pos && raDecToAltAz(pos, loc, now);
          const about = i.description.split(' · ')[0]!;
          return (
            <li key={i.id} className="g-target">
              <button className="g-row g-target-main" onClick={() => centerOn(o)} title="Show on the map">
                <b>{i.name}</b>
                <span className="dim">{typeLabel(i)}{where ? `, ${whereToLook(where)}` : ''}</span>
                {about && !about.startsWith(typeLabel(i)) && !about.startsWith('mag ') && <span className="dim">{about}</span>}
              </button>
              <button className="btn primary" disabled={moving} onClick={() => { centerOn(o); requestGoto(t, { daytime: day }); }} aria-label={`Go to ${i.name}`}>Go</button>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && !fault && <p className="dim">{items[0] ? `Nothing good is in reach right now. Next: ${items[0].name}, best at ${fmtTime(items[0].bestTime)}.` : 'Nothing good is in reach right now.'}</p>}
      {up.length > count && <button className="btn wide" onClick={() => setCount(count + 12)}>Show more</button>}
      <h3>If it misses things</h3>
      <button className="btn wide" disabled={moving} onClick={() => useStore.setState({ guide: 'stars', wizardStar: null })}><Icon name="star" /> Add another star</button>
      <h3>Done for tonight?</h3>
      <button className="btn wide" onClick={() => { send({ type: 'disconnect' }); useStore.setState({ guide: 'auto' }); useStore.getState().toast('info', 'The telescope has been told to stop. You can switch it off.'); }}>Stop and disconnect</button>
    </>
  );
}

export function Guide() {
  const link = useStore((s) => s.link);
  const mount = useStore((s) => s.mount);
  const choice = useStore((s) => s.guide);
  const step = guideStep(link, mount, choice);
  const warnings = mount?.connection === 'connected' ? mountHealth(mount)?.warnings ?? [] : [];
  return (
    <div className="panel-body guide" data-step={step}>
      <Progress step={step} />
      {step === 'starting' && <><h2>Starting…</h2><p>If this takes more than a minute, close Stargazer and open it again.</p></>}
      {step === 'location' && <LocationStep />}
      {step === 'connect' && <ConnectStep />}
      {step === 'level' && <LevelStep />}
      {step === 'stars' && <StarsStep />}
      {step === 'explore' && <ExploreStep />}
      {warnings.length > 0 && <details className="g-warnings"><summary>Messages from the telescope ({warnings.length})</summary><ul className="warnings">{warnings.map((m) => <li key={m}>{m}</li>)}</ul></details>}
    </div>
  );
}
