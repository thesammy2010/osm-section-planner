import { useMemo, useState } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { parseCsv } from './lib/csv';
import { toISO } from './lib/dates';
import { demoData } from './lib/demo';
import { importFromOsm } from './lib/osm';
import { project, type Movement } from './lib/projection';
import { generateSchoolTerms, upcomingTerms } from './lib/terms';
import { DEFAULT_CONFIG, SECTIONS, type Config, type Member, type WaitlistEntry } from './lib/types';

const TODAY = toISO(new Date());
const ALL_TERMS = generateSchoolTerms(new Date().getUTCFullYear() - 1, 8);
const COLORS = { continuing: '#4b6cb7', invited: '#e8a33d' };

type Source = 'demo' | 'osm' | 'csv';

export default function App() {
  const [source, setSource] = useState<Source>('demo');
  const [data, setData] = useState<{ members: Member[]; waitlist: WaitlistEntry[] }>(() => demoData(TODAY));
  const [log, setLog] = useState<string[]>(['Showing demo data']);
  const [loading, setLoading] = useState(false);
  const [config, setConfig] = useState<Config>(DEFAULT_CONFIG);
  const [horizon, setHorizon] = useState(9);
  const [fill, setFill] = useState(true);

  const terms = useMemo(() => upcomingTerms(ALL_TERMS, TODAY, horizon), [horizon]);
  const result = useMemo(() => project(data.members, data.waitlist, terms, config, fill), [data, terms, config, fill]);

  async function loadOsm() {
    setLoading(true);
    try {
      const r = await importFromOsm(TODAY);
      setData(r);
      setSource('osm');
      setLog(r.log);
    } catch (e) {
      setLog([`OSM import failed: ${(e as Error).message}`]);
    } finally {
      setLoading(false);
    }
  }

  async function loadCsv(file: File) {
    const r = parseCsv(await file.text());
    setData(r);
    setSource('csv');
    setLog([`Loaded ${file.name}: ${r.members.length} members, ${r.waitlist.length} on waitlist`]);
  }

  const chartData = (s: (typeof SECTIONS)[number]) =>
    result.terms.map((t) => ({ term: t.term.name, Continuing: t.counts[s].continuing, 'From waitlist': t.counts[s].invited }));

  return (
    <main>
      <header>
        <h1>Section planner</h1>
        <p className="muted">Projected numbers per term for Beavers, Cubs and Scouts, and how many to invite from the waiting list.</p>
      </header>

      <section className="panel controls">
        <div className="row">
          <strong>Data:</strong>
          <button className={source === 'demo' ? 'active' : ''} onClick={() => { setData(demoData(TODAY)); setSource('demo'); setLog(['Showing demo data']); }}>Demo</button>
          <button className={source === 'osm' ? 'active' : ''} onClick={loadOsm} disabled={loading}>{loading ? 'Loading…' : 'Load from OSM'}</button>
          <label className={`button ${source === 'csv' ? 'active' : ''}`}>
            Upload CSV
            <input type="file" accept=".csv" hidden onChange={(e) => e.target.files?.[0] && loadCsv(e.target.files[0])} />
          </label>
          <span className="muted">{data.members.length} members · {data.waitlist.length} waiting</span>
        </div>
        <div className="row">
          {SECTIONS.map((s) => (
            <label key={s}>
              {config[s].label} capacity{' '}
              <input type="number" min={0} value={config[s].capacity}
                onChange={(e) => setConfig({ ...config, [s]: { ...config[s], capacity: Number(e.target.value) } })} />
            </label>
          ))}
          <label>Terms ahead <input type="number" min={1} max={18} value={horizon} onChange={(e) => setHorizon(Number(e.target.value))} /></label>
          <label><input type="checkbox" checked={fill} onChange={(e) => setFill(e.target.checked)} /> Fill spaces from waitlist</label>
        </div>
        {log.length > 0 && <ul className="log">{log.map((l, i) => <li key={i}>{l}</li>)}</ul>}
      </section>

      <div className="charts">
        {SECTIONS.map((s) => (
          <section className="panel" key={s}>
            <h2>{config[s].label} <span className="muted">capacity {config[s].capacity}</span></h2>
            <ResponsiveContainer width="100%" height={240}>
              <BarChart data={chartData(s)} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="term" tick={{ fontSize: 11 }} interval={0} angle={-35} textAnchor="end" height={60} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Legend />
                <ReferenceLine y={config[s].capacity} stroke="#c0392b" strokeDasharray="4 4" label={{ value: 'capacity', position: 'insideTopRight', fontSize: 11 }} />
                <Bar dataKey="Continuing" stackId="a" fill={COLORS.continuing} />
                <Bar dataKey="From waitlist" stackId="a" fill={COLORS.invited} />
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
              <th>Moving up / on</th>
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
                    return (
                      <td key={s} className={c.free < 0 ? 'over' : c.free > 0 ? 'space' : ''}>
                        {c.total}/{c.capacity}
                        <div className="small">{c.free < 0 ? `${-c.free} over` : c.free > 0 ? `${c.free} free` : 'full'}</div>
                      </td>
                    );
                  })}
                  <td><MovementList items={moves} /></td>
                  <td><MovementList items={invites} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">
          A young person's last term in a section is the term in which they reach its transition age ({SECTIONS.map((s) => `${config[s].label} ${config[s].maxMonths / 12}`).join(', ')}).
          Term dates are approximate school terms. Assumes everyone moves up. "Free" spaces left after waitlist invites mean nobody on the list is the right age.
        </p>
      </section>

      <div className="charts two">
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

function MovementList({ items }: { items: Movement[] }) {
  if (items.length === 0) return <span className="muted">–</span>;
  const groups = new Map<string, string[]>();
  for (const m of items) {
    const key = m.from === 'waitlist' ? `→ ${m.to}` : `${m.from} → ${m.to}`;
    groups.set(key, [...(groups.get(key) ?? []), m.name]);
  }
  return (
    <ul className="moves">
      {[...groups].map(([k, names]) => (
        <li key={k}><details><summary>{names.length} {k}</summary>{names.join(', ')}</details></li>
      ))}
    </ul>
  );
}
