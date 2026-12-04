import { GoogleLogin } from "@react-oauth/google";
import { NAV_LOGO, NAV_LOGO_DARK } from "../constants";
import { googleBtnTheme } from "../utils";

interface LoginPageProps {
  theme: "light" | "dark";
  error: string;
  loading: boolean;
  onCredential: (credential: string) => void;
}

/** /login — Google sign-in only; the session cookie is set by POST /api/auth/login. */
export default function LoginPage({ theme, error, loading, onCredential }: LoginPageProps) {
  return (
    <div className="login-page">
      <img src={theme === "dark" ? NAV_LOGO_DARK : NAV_LOGO} alt="McRun" className="login-logo" />
      <h1 className="login-title">McRun</h1>
      <p className="login-sub">Sign in to continue</p>
      {loading
        ? <p className="login-sub">Signing in…</p>
        : (
          <div className="google-btn">
            <GoogleLogin
              key={theme}
              theme={googleBtnTheme()}
              text="signin_with"
              shape="pill"
              onSuccess={(r) => { if (r.credential) onCredential(r.credential); }}
              onError={() => {/* shown via error after a failed exchange */}}
            />
          </div>
        )}
      {error && <p className="error">{error}</p>}
      <a href="/" className="login-back">← Home</a>
    </div>
  );
}
