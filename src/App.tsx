import { useEffect, useState } from 'react';
import { LoginScreen } from './LoginScreen';
import { Planner, type PlannerData } from './Planner';
import { authStatus, importFromOsm, NotSignedInError } from './lib/osm';
import { toISO } from './lib/dates';

/** Set by `npm run snapshot` when the data is baked into a standalone HTML file. */
const EMBEDDED = (window as unknown as { __PLANNER_DATA__?: PlannerData }).__PLANNER_DATA__;

const LOGIN_ERRORS: Record<string, string> = {
  denied: 'Sign-in was cancelled.',
  state: 'Your sign-in expired. Please try again.',
  token: 'OSM didn’t accept the sign-in. Please try again, or ask whoever runs this site to check the OSM app settings.',
};

type State =
  | { kind: 'checking' }
  | { kind: 'signed-out'; error?: string; devAvailable?: boolean }
  | { kind: 'loading' }
  | { kind: 'ready'; data: PlannerData; log: string[]; user: string; devCredentials: boolean }
  | { kind: 'error'; message: string };

export default function App() {
  const [state, setState] = useState<State>(() =>
    EMBEDDED ? { kind: 'ready', data: EMBEDDED, log: [], user: '', devCredentials: false } : { kind: 'checking' },
  );

  async function load(devCredentials: boolean) {
    setState({ kind: 'loading' });
    try {
      const today = toISO(new Date());
      const r = await importFromOsm(today);
      setState({ kind: 'ready', data: { members: r.members, waitlist: r.waitlist, asOf: today }, log: r.log, user: r.userName, devCredentials });
    } catch (e) {
      if (e instanceof NotSignedInError) setState({ kind: 'signed-out' });
      else setState({ kind: 'error', message: (e as Error).message });
    }
  }

  useEffect(() => {
    if (EMBEDDED) return;
    const err = new URLSearchParams(location.search).get('login_error');
    if (err) history.replaceState(null, '', '/');
    authStatus()
      .then((a) => (a.loggedIn
        ? load(a.devCredentials)
        : setState({ kind: 'signed-out', devAvailable: a.devAvailable, error: err ? (LOGIN_ERRORS[err] ?? 'Sign-in failed.') : undefined })))
      .catch(() => setState({ kind: 'signed-out' }));
  }, []);

  switch (state.kind) {
    case 'checking':
    case 'loading':
      return <Splash>{state.kind === 'loading' ? 'Loading your sections from OSM…' : ''}</Splash>;
    case 'signed-out':
      return <LoginScreen error={state.error} devAvailable={state.devAvailable} />;
    case 'error':
      return (
        <Splash>
          <p>Couldn’t load your sections from OSM.</p>
          <p className="muted small">{state.message}</p>
          <p><button className="primary" onClick={() => location.reload()}>Try again</button> <a href="/auth/logout">Sign out</a></p>
        </Splash>
      );
    case 'ready':
      return (
        <Planner
          data={state.data}
          log={state.log}
          embedded={!!EMBEDDED}
          user={state.user}
          devCredentials={state.devCredentials}
          onReload={() => load(state.devCredentials)}
        />
      );
  }
}

function Splash({ children }: { children: React.ReactNode }) {
  return (
    <div className="splash">
      <div className="splash-card">{children || <span className="spinner" aria-label="Loading" />}</div>
    </div>
  );
}
