import { ageInMonths, formatAge } from './lib/dates';
import type { ProjectionResult } from './lib/projection';
import { recruitmentTargets } from './lib/recruitment';
import { SECTIONS, type Config, type Gender, type SectionKey, type Term, type WaitlistEntry } from './lib/types';

/** Which section a child's age fits on a given date, or null if too young / too old. */
export function sectionForAge(dob: string, on: string, config: Config): SectionKey | null {
  const age = ageInMonths(dob, on);
  if (age < config.beavers.minMonths) return null;
  return SECTIONS.find((s) => age < config[s].maxMonths) ?? null;
}

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 100) : 0);

/** One card per section: numbers now and next term, boys/girls split, and a nudge towards balance. */
export function SummaryTiles({ result, config, waitlist, today, balance }: {
  result: ProjectionResult; config: Config; waitlist: WaitlistEntry[]; today: string; balance: boolean;
}) {
  const now = result.terms[0];
  const next = result.terms[1];
  return (
    <div className="tiles">
      {SECTIONS.map((s) => {
        const c = now.counts[s];
        const n = next?.counts[s];
        const { boy, girl } = c.byGender;
        const short: Gender | null = girl < boy - 1 ? 'girl' : boy < girl - 1 ? 'boy' : null;
        const waitingShort = short ? waitlist.filter((w) => w.gender === short && sectionForAge(w.dob, today, config) === s).length : 0;
        const word = (g: Gender, k = 2) => (g === 'girl' ? (k === 1 ? 'girl' : 'girls') : k === 1 ? 'boy' : 'boys');
        return (
          <section key={s} className={`panel tile section-${s}`}>
            <div className="tile-head">{config[s].label}</div>
            <div className="tile-big">
              {c.total}<span className="tile-cap">/{c.capacity}</span>
              <span className={`badge ${c.free < 0 ? 'over' : c.free > 0 ? 'space' : 'full'}`}>
                {c.free < 0 ? `${-c.free} over` : c.free > 0 ? `${c.free} free` : 'full'}
              </span>
            </div>
            <div className="split" role="img" aria-label={`${boy} boys, ${girl} girls`}>
              <span className="split-boys" style={{ flexGrow: boy }} />
              <span className="split-girls" style={{ flexGrow: girl }} />
              {c.byGender.other > 0 && <span className="split-other" style={{ flexGrow: c.byGender.other }} />}
            </div>
            <div className="split-legend small">
              <span><i className="dot boys" />{boy} boys</span>
              <span><i className="dot girls" />{girl} girls</span>
              <span className="muted">{pct(girl, c.total)}% girls</span>
            </div>
            {n && (
              <div className="small muted tile-next">
                {next.term.name}: {n.total}/{n.capacity}
                {n.free < 0 ? `, ${-n.free} over` : n.free > 0 ? `, ${n.free} free` : ', full'}
              </div>
            )}
            <div className={`tile-hint small ${short ? 'warn' : 'ok'}`}>
              {!short
                ? 'Boys and girls are balanced.'
                : waitingShort === 0
                  ? `Short of ${word(short)}, and none of ${config[s].label} age are waiting. Worth recruiting ${word(short)}.`
                  : balance
                    ? `Short of ${word(short)}: ${waitingShort} waiting will be offered spaces first.`
                    : `Short of ${word(short)}: ${waitingShort} waiting. Turn on “Balance boys and girls” to offer them spaces first.`}
            </div>
          </section>
        );
      })}
    </div>
  );
}

/** Each section's young people by age now, oldest first, with where they sit in the section's age range. */
export function AgeDistribution({ result, config, terms, today }: {
  result: ProjectionResult; config: Config; terms: Term[]; today: string;
}) {
  return (
    <section className="panel">
      <h2>Ages now</h2>
      <div className="ages">
        {SECTIONS.map((s) => {
          const kids = result.current.filter((p) => p.section === s).sort((a, b) => a.dob.localeCompare(b.dob));
          const { minMonths: lo, maxMonths: hi } = config[s];
          const ages = kids.map((k) => ageInMonths(k.dob, today));
          const avg = ages.length ? Math.round(ages.reduce((a, b) => a + b, 0) / ages.length) : 0;
          // Count per whole year of age, for a quick shape of the section.
          const years: Record<number, number> = {};
          for (const a of ages) years[Math.floor(a / 12)] = (years[Math.floor(a / 12)] ?? 0) + 1;
          const maxYear = Math.max(1, ...Object.values(years));
          return (
            <div key={s} className={`age-col section-${s}`}>
              <h3>{config[s].label} <span className="muted small">{formatAge(lo)} – {formatAge(hi)}</span></h3>
              {kids.length > 0 && (
                <p className="muted small">
                  {kids.length} young people · youngest {formatAge(Math.min(...ages))} · oldest {formatAge(Math.max(...ages))} · average {formatAge(avg)}
                </p>
              )}
              <div className="year-hist">
                {Object.entries(years).sort(([a], [b]) => Number(a) - Number(b)).map(([y, n]) => (
                  <div key={y} className="year-row small">
                    <span className="year-label">{y} yrs</span>
                    <span className="year-bar" style={{ width: `${(n / maxYear) * 100}%` }} />
                    <span className="year-n">{n}</span>
                  </div>
                ))}
              </div>
              <ul className="age-list">
                {kids.map((k, i) => {
                  const age = ages[i];
                  const pos = Math.min(100, Math.max(0, ((age - lo) / (hi - lo)) * 100));
                  return (
                    <li key={k.id}>
                      <i className={`dot ${k.gender === 'girl' ? 'girls' : k.gender === 'boy' ? 'boys' : 'other'}`} />
                      <span className="names age-name">{k.name}</span>
                      <span className="age-track" title={`${formatAge(age)} in a ${formatAge(lo)}–${formatAge(hi)} section`}>
                        <span className="age-pos" style={{ left: `${pos}%` }} />
                      </span>
                      <span className="age-value">{formatAge(age)}</span>
                      <span className="muted small age-last">{k.lastTerm === 0 ? 'last term now' : `until ${terms[k.lastTerm]?.name ?? 'later'}`}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Where to point recruitment for the waitlist: spaces the projection leaves
 * unfilled, which gender would even each section out, and who fits by age.
 */
export function RecruitmentPanel({ result, config, waitlist, horizon, fill }: {
  result: ProjectionResult; config: Config; waitlist: WaitlistEntry[]; horizon: number; fill: boolean;
}) {
  const targets = recruitmentTargets(result, config);
  const boys = waitlist.filter((w) => w.gender === 'boy').length;
  const girls = waitlist.filter((w) => w.gender === 'girl').length;
  const lopsided = waitlist.length > 0 && (girls === 0 || boys === 0 || Math.abs(boys - girls) > waitlist.length / 3);
  return (
    <section className="panel recruit">
      <h2>Where to recruit <span className="muted">next {horizon} terms</span></h2>
      <p className={`recruit-lead small ${lopsided ? 'warn' : 'ok'}`}>
        The waiting list has {plural(boys, 'boy', 'boys')} and {plural(girls, 'girl', 'girls')}.
        {lopsided && ` New sign-ups from ${girls < boys ? 'girls' : 'boys'} would do the most to balance the group.`}
        {!fill && ' “Fill spaces from waitlist” is off, so these spaces include ones the waitlist could already fill.'}
      </p>
      <div className="recruit-grid">
        {targets.map((t) => {
          const first = t.openings[0];
          return (
            <div key={t.section} className={`recruit-col section-${t.section}`}>
              <h3>{config[t.section].label}</h3>
              {!first || !t.peak || !t.born ? (
                <p className="muted small">No spaces open up. Don't recruit straight into {config[t.section].label}; numbers come up from the section below.</p>
              ) : (
                <>
                  <p className="recruit-big">
                    {t.want.girls > 0 && <span className="pill girls">{plural(t.want.girls, 'girl', 'girls')}</span>}
                    {t.want.boys > 0 && <span className="pill boys">{plural(t.want.boys, 'boy', 'boys')}</span>}
                  </p>
                  <p className="small">
                    Spaces from <strong>{first.term.name}</strong>, up to {t.peak.free} free in {t.peak.term.name}
                    {' '}(then {t.peak.boys} boys, {t.peak.girls} girls).
                  </p>
                  <p className="small">
                    Born <strong>{fmtDate(t.born.idealAfter)} – {fmtDate(t.born.by)}</strong> is ideal, as they get the most terms here.
                    <span className="muted"> Anyone born {fmtDate(t.born.after)} – {fmtDate(t.born.by)} can join in {first.term.name}.</span>
                  </p>
                  <ul className="recruit-terms small muted">
                    {t.openings.map((o) => <li key={o.term.name}>{o.term.name}: {o.free} free</li>)}
                  </ul>
                </>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
