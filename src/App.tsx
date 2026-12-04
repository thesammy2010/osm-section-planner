import { useEffect, useMemo, useRef, useState } from 'react';
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { parseCsv } from './lib/csv';
import { toISO } from './lib/dates';
import { demoData } from './lib/demo';
import { importFromOsm, isSignedIn, NotSignedInError } from './lib/osm';
import { project, type Movement } from './lib/projection';
import { downloadSnapshot } from './lib/snapshot';
import { generateSchoolTerms, upcomingTerms } from './lib/terms';
import { DEFAULT_CONFIG, SECTIONS, type Config, type Member, type SectionKey, type WaitlistEntry } from './lib/types';

const TODAY = toISO(new Date());
const ALL_TERMS = generateSchoolTerms(new Date().getUTCFullYear() - 1, 8);
const COLORS = { continuing: '#4b6cb7', invited: '#e8a33d', boy: '#3b7dd8', girl: '#c2569b', other: '#a0a6b3' };
type Split = 'gender' | 'waitlist';
const LOGIN_ERRORS: Record<string, string> = {
  denied: 'OSM sign-in was cancelled.',
  state: 'Sign-in expired or was tampered with. Please try again.',
  token: 'OSM rejected the sign-in. Check the app’s redirect URL and secret.',
};

type Source = 'demo' | 'osm' | 'csv' | 'snapshot';

/** Set by `npm run snapshot` when the data is baked into a standalone HTML file. */
const EMBEDDED = (window as unknown as { __PLANNER_DATA__?: { members: Member[]; waitlist: WaitlistEntry[]; asOf: string } }).__PLANNER_DATA__;
type Attrition = Record<SectionKey, number>;
/** Per-term overrides, keyed by `${termStart}|${section}`. */
type Overrides = Record<string, number>;

/** useState that survives a reload (settings only, never member data). */
function usePersisted<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      return raw ? { ...initial, ...JSON.parse(raw) } : initial;
    } catch {
      return initial;
    }
  });
  useEffect(() => localStorage.setItem(key, JSON.stringify(value)), [key, value]);
  return [value, setValue] as const;
}

/** Spread a fractional rate over terms, e.g. 0.5/term → 0, 1, 0, 1… (never in the current term). */
const hideZero = (v: unknown) => (v ? String(v) : '');

function defaultLeavers(rate: number, t: number): number {
  return t === 0 ? 0 : Math.floor(t * rate) - Math.floor((t - 1) * rate);
}

export default function App() {
  const [source, setSource] = useState<Source>(EMBEDDED ? 'snapshot' : 'demo');
  const [data, setData] = useState<{ members: Member[]; waitlist: WaitlistEntry[] }>(() => EMBEDDED ?? demoData(TODAY));
  const [log, setLog] = useState<string[]>(EMBEDDED ? [] : ['Showing demo data']);
  const [loading, setLoading] = useState(false);
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [userName, setUserName] = useState('');
  const [config, setConfig] = usePersisted<Config>('planner.config', DEFAULT_CONFIG);
  const [attrition, setAttrition] = usePersisted<Attrition>('planner.attrition', { beavers: 0, cubs: 0, scouts: 0 });
  const [overrides, setOverrides] = usePersisted<Overrides>('planner.attritionOverrides', {});
  const [horizon, setHorizon] = useState(9);
  const [fill, setFill] = useState(true);
  const [hideNames, setHideNames] = useState(false);
  const [split, setSplit] = usePersisted<{ by: Split }>('planner.split', { by: 'gender' });
  const mainRef = useRef<HTMLElement>(null);

  const terms = useMemo(() => upcomingTerms(ALL_TERMS, TODAY, horizon), [horizon]);
  const leavers = (t: number, s: SectionKey) => overrides[`${terms[t]?.start}|${s}`] ?? defaultLeavers(attrition[s], t);
  const result = useMemo(
    () => project(data.members, data.waitlist, terms, config, fill, leavers),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, terms, config, fill, attrition, overrides],
  );

  async function loadOsm() {
    setLoading(true);
    try {
      const r = await importFromOsm(TODAY);
      setData(r);
      setSource('osm');
      setUserName(r.userName);
      setLog(r.log);
    } catch (e) {
      if (e instanceof NotSignedInError) setSignedIn(false);
      setLog([`OSM import failed: ${(e as Error).message}`]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (EMBEDDED) return;
    const err = new URLSearchParams(location.search).get('login_error');
    if (err) {
      setLog([LOGIN_ERRORS[err] ?? 'Sign-in failed.']);
      history.replaceState(null, '', '/');
    }
    isSignedIn()
      .then((ok) => {
        setSignedIn(ok);
        if (ok) loadOsm();
      })
      .catch(() => setSignedIn(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadCsv(file: File) {
    const r = parseCsv(await file.text());
    setData(r);
    setSource('csv');
    setLog([`Loaded ${file.name}: ${r.members.length} members, ${r.waitlist.length} on waitlist`]);
  }

  function setOverride(t: number, s: SectionKey, value: string) {
    const key = `${terms[t].start}|${s}`;
    const next = { ...overrides };
    if (value === '') delete next[key];
    else next[key] = Math.max(0, Number(value));
    setOverrides(next);
  }

  const chartData = (s: SectionKey) =>
    result.terms.map((t) => ({
      term: t.term.name,
      Continuing: t.counts[s].continuing,
      'From waitlist': t.counts[s].invited,
      Boys: t.counts[s].byGender.boy,
      Girls: t.counts[s].byGender.girl,
      'Not recorded': t.counts[s].byGender.other,
      total: t.counts[s].total,
    }));
  const anyUnrecorded = result.terms.some((t) => SECTIONS.some((s) => t.counts[s].byGender.other > 0));

  const settingsSummary = SECTIONS.map((s) => `${config[s].label} ${config[s].capacity}` + (attrition[s] ? ` (−${attrition[s]}/term)` : '')).join(' · ');

  return (
    <main ref={mainRef}>
      <header>
        <div className="title-row">
          <h1>Section planner</h1>
          <div className="no-export auth" hidden={!!EMBEDDED}>
            {signedIn ? (
              <>{userName && <span className="muted">{userName}</span>} <a href="/auth/logout">Sign out</a></>
            ) : signedIn === false ? (
              <a className="button primary" href="/auth/login">Sign in with OSM</a>
            ) : null}
          </div>
        </div>
        <p className="muted">Projected numbers per term for Beavers, Cubs and Scouts, and how many to invite from the waiting list.</p>
        <p className="export-only muted">
          Snapshot taken {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })} ·
          capacity {settingsSummary} · {fill ? 'spaces filled from waitlist' : 'no waitlist invites'} · bars split by {split.by === 'gender' ? 'boys / girls' : 'existing / from waitlist'}
        </p>
      </header>

      <section className="panel controls no-export">
        {EMBEDDED && (
          <div className="row">
            <span>Data from OSM as of <strong>{new Date(EMBEDDED.asOf).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</strong> · {data.members.length} members · {data.waitlist.length} waiting.</span>
            <span className="muted small">Changes you make here are saved in this browser only.</span>
          </div>
        )}
        {!EMBEDDED && <div className="row">
          <strong>Data:</strong>
          <button className={source === 'osm' ? 'active' : ''} onClick={loadOsm} disabled={loading || !signedIn}>
            {loading ? 'Loading…' : source === 'osm' ? 'Reload from OSM' : 'Load from OSM'}
          </button>
          <label className={`button ${source === 'csv' ? 'active' : ''}`}>
            Upload CSV
            <input type="file" accept=".csv" hidden onChange={(e) => e.target.files?.[0] && loadCsv(e.target.files[0])} />
          </label>
          <button className={source === 'demo' ? 'active' : ''} onClick={() => { setData(demoData(TODAY)); setSource('demo'); setLog(['Showing demo data']); }}>Demo</button>
          <span className="muted">{data.members.length} members · {data.waitlist.length} waiting</span>
        </div>}
        <div className="row">
          <strong>Capacity:</strong>
          {SECTIONS.map((s) => (
            <label key={s}>
              {config[s].label}{' '}
              <input type="number" min={0} value={config[s].capacity}
                onChange={(e) => setConfig({ ...config, [s]: { ...config[s], capacity: Number(e.target.value) } })} />
            </label>
          ))}
        </div>
        <div className="row">
          <strong>Leavers per term:</strong>
          {SECTIONS.map((s) => (
            <label key={s}>
              {config[s].label}{' '}
              <input type="number" min={0} step={0.5} value={attrition[s]}
                onChange={(e) => setAttrition({ ...attrition, [s]: Math.max(0, Number(e.target.value)) })} />
            </label>
          ))}
          <span className="muted small">Average who leave each term without moving up. 0.5 = one every other term. Override single terms in the table.</span>
        </div>
        <div className="row">
          <label>Terms ahead <input type="number" min={1} max={18} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} /></label>
          <label><input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> Fill spaces from waitlist</label>
          <label>Split bars by{' '}
            <select value={split.by} onChange={(e) => setSplit({ by: e.target.value as Split })}>
              <option value="gender">Boys / girls</option>
              <option value="waitlist">Existing / from waitlist</option>
            </select>
          </label>
          <span className="spacer" />
          {!EMBEDDED && <>
          <label><input type="checkbox" checked={hideNames} onChange={(e) => setHideNames(e.target.checked)} /> Numbers only (no names)</label>
          <button onClick={() => mainRef.current && downloadSnapshot(mainRef.current, `Section planner ${TODAY}`, hideNames)}>Download HTML</button>
          </>}
        </div>
        {log.length > 0 && <ul className="log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      </section>

      <div className="charts">
        {SECTIONS.map((s) => (
          <section className="panel" key={s}>
            <h2>{config[s].label} <span className="muted">capacity {config[s].capacity}</span></h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chartData(s)} margin={{ top: 18, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="term" tick={{ fontSize: 11 }} interval={0} angle={-35} textAnchor="end" height={60} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Legend />
                <ReferenceLine y={config[s].capacity} stroke="#c0392b" strokeDasharray="4 4" label={{ value: 'capacity', position: 'insideTopRight', fontSize: 11 }} />
                {(split.by === 'gender'
                  ? [['Boys', COLORS.boy], ['Girls', COLORS.girl], ...(anyUnrecorded ? [['Not recorded', COLORS.other]] : [])]
                  : [['Continuing', COLORS.continuing], ['From waitlist', COLORS.invited]]
                ).map(([key, color], i, all) => (
                  <Bar key={key} dataKey={key} stackId="a" fill={color} isAnimationActive={false}>
                    {/* Each segment's own count, so stacked bars aren't misread. */}
                    <LabelList dataKey={key} position="center" fill="#fff" fontSize={11} formatter={hideZero} />
                    {/* Total, drawn on whichever segment is topmost for that term (later ones may be 0). */}
                    <LabelList position="top" fill="#1d2330" fontSize={11} fontWeight={600}
                      valueAccessor={(entry: { payload: Record<string, number> }) =>
                        entry.payload[key] > 0 && all.slice(i + 1).every(([k]) => !entry.payload[k]) ? entry.payload.total : ''} />
                  </Bar>
                ))}
              </BarChart>
            </ResponsiveContainer>
          </section>
        ))}
      </div>

      <section className="panel">
        <h2>Term by term</h2>
        <table>
          <thead>
            <tr>
              <th>Term</th>
              {SECTIONS.map((s) => <th key={s}>{config[s].label}</th>)}
              <th>Moving up / leaving</th>
              <th>Invite from waitlist</th>
            </tr>
          </thead>
          <tbody>
            {result.terms.map((t, i) => {
              const moves = t.movements.filter((m) => m.from !== 'waitlist');
              const invites = t.movements.filter((m) => m.from === 'waitlist');
              return (
                <tr key={t.term.name}>
                  <td><strong>{t.term.name}</strong>{i === 0 && <span className="muted"> (now)</span>}<br /><span className="muted small">from {t.term.start}</span></td>
                  {SECTIONS.map((s) => {
                    const c = t.counts[s];
                    const key = `${t.term.start}|${s}`;
                    return (
                      <td key={s} className={c.free < 0 ? 'over' : c.free > 0 ? 'space' : ''}>
                        {c.total}/{c.capacity}
                        <div className="small">{c.free < 0 ? `${-c.free} over` : c.free > 0 ? `${c.free} free` : 'full'}</div>
                        <div className="small gender">
                          {c.byGender.boy} {c.byGender.boy === 1 ? 'boy' : 'boys'} · {c.byGender.girl} {c.byGender.girl === 1 ? 'girl' : 'girls'}
                          {c.byGender.other > 0 && ` · ${c.byGender.other} n/r`}
                        </div>
                        {i > 0 && (
                          <div className="small leavers">
                            <label className="no-export" title="Leavers at the start of this term. Clear to use the default.">
                              −<input type="number" min={0} value={overrides[key] ?? ''} placeholder={String(defaultLeavers(attrition[s], i))}
                                className={overrides[key] !== undefined ? 'overridden' : ''}
                                onChange={(e) => setOverride(i, s, e.target.value)} /> leaving
                            </label>
                            {c.leavers > 0 && <span className="export-only">−{c.leavers} leaving</span>}
                          </div>
                        )}
                      </td>
                    );
                  })}
                  <td><MovementList items={i === 0 ? [...result.overdue, ...moves] : moves} /></td>
                  <td><MovementList items={invites} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">
          A young person's last term in a section is the term in which they reach its transition age ({SECTIONS.map((s) => `${config[s].label} ${config[s].maxMonths / 12}`).join(', ')}).
          Leavers are taken from the oldest in the section, and their space is offered to the waitlist.
          Term dates are approximate school terms. "Free" spaces left after waitlist invites mean nobody on the list is the right age.
        </p>
      </section>

      <div className="charts two names">
        {result.overdue.length > 0 && (
          <section className="panel">
            <h2>Already past transition age</h2>
            <p className="muted small">Counted in the section their age puts them in now.</p>
            <ul>{result.overdue.map((o) => <li key={o.id}>{o.name}: registered in {LABEL[o.from as SectionKey]}, counted in <strong>{LABEL[o.to]}</strong></li>)}</ul>
          </section>
        )}
        <section className="panel">
          <h2>In more than one section</h2>
          {result.dualMembers.length === 0 ? <p className="muted">None</p> : (
            <ul>{result.dualMembers.map((d) => <li key={d.name}>{d.name}: {d.sections.join(' + ')} → counted in <strong>{d.countedIn}</strong></li>)}</ul>
          )}
        </section>
        <section className="panel">
          <h2>Waitlist not reached in {horizon} terms</h2>
          {!fill ? <p className="muted">Turn on "Fill spaces from waitlist" to see this.</p> : result.notInvited.length === 0 ? <p className="muted">Everyone gets a place.</p> : (
            <ul>{result.notInvited.map((w) => <li key={w.id}>{w.name} <span className="muted">(born {w.dob}{w.joined !== '9999-12-31' ? `, waiting since ${w.joined}` : ''})</span></li>)}</ul>
          )}
        </section>
      </div>
    </main>
  );
}

const LABEL: Record<Movement['to'], string> = { beavers: 'Beavers', cubs: 'Cubs', scouts: 'Scouts', explorers: 'Explorers', left: 'leaving' };

function MovementList({ items }: { items: Movement[] }) {
  if (items.length === 0) return <span className="muted">–</span>;
  const groups = new Map<string, string[]>();
  for (const m of items) {
    const key = m.from === 'waitlist' ? `→ ${LABEL[m.to]}` : m.to === 'left' ? `${LABEL[m.from]} leaving` : `${LABEL[m.from]} → ${LABEL[m.to]}`;
    groups.set(key, [...(groups.get(key) ?? []), m.name]);
  }
  return (
    <ul className="moves">
      {[...groups].map(([k, names]) => (
        <li key={k}>
          <details><summary>{names.length} {k}</summary><span className="names">{names.join(', ')}</span></details>
        </li>
      ))}
    </ul>
  );
}
