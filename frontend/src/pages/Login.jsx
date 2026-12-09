import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { School, ShieldCheck } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import api from '../services/api';

export default function Login() {
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [busy, setBusy] = useState(false);
  const resetToken = new URLSearchParams(location.search).get('resetToken') || '';
  const [view, setView] = useState(resetToken ? 'reset' : 'login');
  const { login } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (resetToken) setView('reset');
  }, [resetToken]);

  async function submit(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);

    try {
      localStorage.removeItem('erp_token');
      localStorage.removeItem('erp_user');
      await login(email.trim(), password);
      navigate('/');
    } catch (err) {
      setError(err.response?.data?.message || 'Unable to sign in. Check the API and credentials.');
    } finally {
      setBusy(false);
    }
  }

  async function requestPasswordReset(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    setBusy(true);
    try {
      const { data } = await api.post('/auth/password/forgot', { email: recoveryEmail.trim() });
      setSuccess(data.message || 'If an active account uses that email, reset instructions will be sent.');
    } catch (requestError) {
      setError(requestError.response?.data?.message || 'Unable to request a password reset.');
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword(e) {
    e.preventDefault();
    setError('');
    setSuccess('');
    if (newPassword !== confirmPassword) {
      setError('The passwords do not match.');
      return;
    }

    setBusy(true);
    try {
      const { data } = await api.post('/auth/password/reset', { token: resetToken, password: newPassword });
      setSuccess(data.message || 'Password updated. Sign in with your new password.');
      setPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setView('login');
      navigate('/login', { replace: true });
    } catch (resetError) {
      setError(resetError.response?.data?.message || 'Unable to reset your password.');
    } finally {
      setBusy(false);
    }
  }

  function showForgotPassword() {
    setRecoveryEmail(email);
    setError('');
    setSuccess('');
    setView('forgot');
  }

  function showSignIn() {
    setError('');
    setSuccess('');
    setView('login');
    navigate('/login', { replace: true });
  }

  return (
    <div className="login-page">
      <div className="login-art">
        <div className="login-brand">
          <div className="brand-mark"><School /></div>
          <span>School / College ERP</span>
        </div>
        <div className="art-copy">
          <span className="eyebrow">ONE PLATFORM. EVERY CAMPUS.</span>
          <h1>Manage your institution with clarity.</h1>
          <p>A connected workspace for academics, administration and student success.</p>
          <div className="art-points">
            <span><ShieldCheck size={17} /> Role-based access</span>
            <span><ShieldCheck size={17} /> Multi-school ready</span>
            <span><ShieldCheck size={17} /> Centralized records</span>
          </div>
          <div className="art-metrics">
            <div><strong>140+</strong><span>institutions</span></div>
            <div><strong>99.9%</strong><span>uptime</span></div>
            <div><strong>24/7</strong><span>operations</span></div>
          </div>
        </div>
        <div className="art-footer">A modern institution management workspace</div>
      </div>

      <div className="login-panel">
        <form className="login-card" onSubmit={view === 'forgot' ? requestPasswordReset : view === 'reset' ? resetPassword : submit}>
          <div className="mobile-login-brand"><School /> School / College ERP</div>
          <span className="eyebrow">WELCOME BACK</span>
          <h2>{view === 'forgot' ? 'Reset your password' : view === 'reset' ? 'Choose a new password' : 'Sign in to your account'}</h2>
          <p className="muted-text">
            {view === 'forgot'
              ? 'Enter the email address linked to your account. We’ll send a secure reset link if it is registered.'
              : view === 'reset'
                ? 'Choose a new password for your account.'
                : 'Sign in with the credentials provided by your administrator.'}
          </p>
          {error && <div className="error-box" role="alert">{error}</div>}
          {success && <div className="success-box" role="status">{success}</div>}

          {view === 'login' ? (
            <>
              <label>Email address
                <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required placeholder="you@institution.edu" />
              </label>
              <label>Password
                <input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required placeholder="Enter your password" />
              </label>
              <button type="button" className="forgot-password-link" onClick={showForgotPassword}>Forgot password?</button>
              <button className="primary-btn full" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
            </>
          ) : view === 'forgot' ? (
            <>
              <label>Email address
                <input type="email" autoComplete="email" value={recoveryEmail} onChange={(e) => setRecoveryEmail(e.target.value)} required placeholder="you@institution.edu" />
              </label>
              <button className="primary-btn full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
              <button type="button" className="forgot-password-link" onClick={showSignIn}>Back to sign in</button>
            </>
          ) : (
            <>
              <label>New password
                <input type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required minLength={8} maxLength={128} placeholder="At least 8 characters" />
              </label>
              <label>Confirm new password
                <input type="password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required minLength={8} maxLength={128} placeholder="Enter the new password again" />
              </label>
              <button className="primary-btn full" disabled={busy}>{busy ? 'Updating password…' : 'Update password'}</button>
              <button type="button" className="forgot-password-link" onClick={showSignIn}>Back to sign in</button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
