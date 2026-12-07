import { useState } from "react";
import { ArrowRight, Clock3, LoaderCircle, LockKeyhole, ShieldCheck } from "lucide-react";
import { confirmSignUp, signIn, signUp } from "../auth";
import { readableError } from "../lib/format";

type AuthMode = "signin" | "signup" | "confirm";

export default function AuthScreen({ onAuthenticated }: { onAuthenticated: () => void }) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      if (mode === "signup") {
        await signUp(email, password);
        setMode("confirm");
        setNotice("A verification code has been sent to your email.");
      } else if (mode === "confirm") {
        await confirmSignUp(email, code);
        await signIn(email, password);
        onAuthenticated();
      } else {
        await signIn(email, password);
        onAuthenticated();
      }
    } catch (err) {
      setError(readableError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="auth-shell">
      <div className="auth-left">
        <a className="brand auth-brand" href="#">
          <span className="brand-mark">
            <LockKeyhole size={19} />
          </span>
          <span>
            vault<span className="brand-light">share</span>
            <sup>V1</sup>
          </span>
        </a>
        <div className="auth-message">
          <div className="eyebrow">
            <span className="eyebrow-dot" /> YOUR DATA. YOUR RULES.
          </div>
          <h1>
            Share with
            <br />
            <em>confidence.</em>
          </h1>
          <p>
            Private by design. Temporary by default. VaultShare gives you control over what you
            share, who sees it, and for how long.
          </p>
          <div className="auth-feature">
            <span>
              <ShieldCheck size={17} />
            </span>
            <div>
              <strong>Encrypted at rest</strong>
              <small>A unique encryption key for every vault.</small>
            </div>
          </div>
          <div className="auth-feature">
            <span>
              <Clock3 size={17} />
            </span>
            <div>
              <strong>Access that expires</strong>
              <small>Set limits and let time do the rest.</small>
            </div>
          </div>
        </div>
        <div className="auth-left-foot">BUILT FOR THE THINGS THAT SHOULD STAY PRIVATE.</div>
      </div>
      <div className="auth-right">
        <div className="auth-form-wrap">
          <div className="auth-kicker">SECURE WORKSPACE ACCESS</div>
          <h2>
            {mode === "signup"
              ? "Create your account"
              : mode === "confirm"
                ? "Verify your email"
                : "Welcome back"}
          </h2>
          <p className="auth-sub">
            {mode === "confirm"
              ? `Enter the code sent to ${email}.`
              : mode === "signup"
                ? "Start sharing sensitive information on your terms."
                : "Sign in to access your private vaults."}
          </p>
          <form onSubmit={submit}>
            <label>
              Email address
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                disabled={mode === "confirm"}
                placeholder="you@example.com"
              />
            </label>
            {mode !== "confirm" && (
              <label>
                Password
                <input
                  type="password"
                  autoComplete={mode === "signup" ? "new-password" : "current-password"}
                  minLength={8}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters"
                />
              </label>
            )}
            {mode === "confirm" && (
              <label>
                Verification code
                <input
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="Enter the code from your email"
                />
              </label>
            )}
            {error && <div className="form-error">{error}</div>}
            {notice && <div className="form-notice">{notice}</div>}
            <button className="primary-button auth-submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <>
                  {mode === "signup"
                    ? "Create account"
                    : mode === "confirm"
                      ? "Verify & continue"
                      : "Sign in"}{" "}
                  <ArrowRight size={16} />
                </>
              )}
            </button>
          </form>
          <div className="auth-switch">
            {mode === "signin" ? (
              <>
                New to VaultShare?{" "}
                <button
                  onClick={() => {
                    setMode("signup");
                    setError("");
                  }}
                >
                  Create an account
                </button>
              </>
            ) : mode === "signup" ? (
              <>
                Already have an account?{" "}
                <button
                  onClick={() => {
                    setMode("signin");
                    setError("");
                  }}
                >
                  Sign in
                </button>
              </>
            ) : (
              <button
                onClick={() => {
                  setMode("signup");
                  setError("");
                }}
              >
                Back to sign up
              </button>
            )}
          </div>
          <div className="auth-assurance">
            <LockKeyhole size={14} /> Your credentials are handled by Amazon Cognito.
          </div>
        </div>
        <div className="auth-copyright">
          © {new Date().getFullYear()} VaultShare <span>·</span> Secure sharing, simplified.
        </div>
      </div>
    </div>
  );
}
