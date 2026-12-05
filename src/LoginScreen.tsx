export function LoginScreen({ error, devAvailable }: { error?: string; devAvailable?: boolean }) {
  return (
    <div className="login">
      <div className="login-card">
        <div className="login-mark" aria-hidden="true">
          <svg viewBox="0 0 48 48" width="44" height="44">
            <rect x="6" y="26" width="8" height="16" rx="2" fill="currentColor" opacity="0.55" />
            <rect x="20" y="16" width="8" height="26" rx="2" fill="currentColor" opacity="0.8" />
            <rect x="34" y="6" width="8" height="36" rx="2" fill="currentColor" />
          </svg>
        </div>
        <h1>Section planner</h1>
        <p>
          See how many Beavers, Cubs and Scouts you’ll have each term, who’s moving up, and how many
          young people you can invite from the waiting list.
        </p>
        {error && <p className="login-error" role="alert">{error}</p>}
        <a className="button primary large" href="/auth/login">Sign in with Online Scout Manager</a>
        {devAvailable && (
          <p className="login-dev">
            <a className="button" href="/auth/dev">Continue with app credentials (local dev)</a>
          </p>
        )}
        <p className="muted small">
          You’ll be sent to OSM to sign in and allow read-only access to your sections’ members.
          You only see sections you already have access to in OSM. Nothing is stored on this site.
        </p>
      </div>
      <p className="login-footer muted small">
        Not affiliated with Online Scout Manager or The Scout Association.{' '}
        <a href="https://github.com/thesammy2010/osm-section-planner">Source code</a>
      </p>
    </div>
  );
}
