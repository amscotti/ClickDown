interface OAuthConsentPageProps {
  clientName: string;
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  scope: string;
  state: string;
  resource: string;
  userDisplayName: string;
  userEmail: string;
}

export function OAuthConsentPage(props: OAuthConsentPageProps) {
  return (
    <div class="join-team-container">
      <article class="join-team-card oauth-consent-card">
        <header>
          <h1>Authorize AI Agent</h1>
        </header>

        <div class="team-details">
          <p>
            <strong safe>{props.clientName}</strong> wants to connect to ClickDown as{' '}
            <strong safe>{props.userDisplayName}</strong> (
            <span safe class="text-muted">
              {props.userEmail}
            </span>
            ).
          </p>

          <div class="oauth-scope-box">
            <small class="field-heading">Requested access</small>
            <ul>
              <li>Read and manage tasks, boards, checklists, and comments across your teams</li>
              <li>
                Scope: <code safe>{props.scope}</code>
              </li>
            </ul>
          </div>

          <p>
            <small class="text-muted">
              You can revoke this connection at any time from{' '}
              <a href="/profile">Profile Settings</a>.
            </small>
          </p>
        </div>

        <form method="POST" action="/oauth/authorize">
          <input type="hidden" name="client_id" value={props.clientId} />
          <input type="hidden" name="redirect_uri" value={props.redirectUri} />
          <input type="hidden" name="code_challenge" value={props.codeChallenge} />
          <input type="hidden" name="code_challenge_method" value={props.codeChallengeMethod} />
          <input type="hidden" name="scope" value={props.scope} />
          <input type="hidden" name="state" value={props.state} />
          <input type="hidden" name="resource" value={props.resource} />
          <div class="form-actions">
            <button type="submit" name="decision" value="deny" class="secondary">
              Deny
            </button>
            <button type="submit" name="decision" value="approve">
              Allow Access
            </button>
          </div>
        </form>
      </article>
    </div>
  );
}
