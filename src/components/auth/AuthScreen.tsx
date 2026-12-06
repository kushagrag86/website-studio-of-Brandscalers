'use client';

import React, { useState } from 'react';

type AuthMode = 'login' | 'signup' | 'forgot';

interface AuthScreenProps {
  authConfigured: boolean;
  initialNotice?: string | null;
  onAuthenticated: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  authConfigured,
  initialNotice,
  onAuthenticated,
}) => {
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(initialNotice || null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [localActionPath, setLocalActionPath] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);
    setLocalActionPath(null);

    if (!email.trim()) {
      setError('Please enter your email address.');
      return;
    }

    if (mode === 'signup') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }
    }

    if (mode === 'login' && !password) {
      setError('Please enter your password.');
      return;
    }

    setSubmitting(true);
    try {
      const endpoint =
        mode === 'login'
          ? '/api/auth/login'
          : mode === 'signup'
          ? '/api/auth/signup'
          : '/api/auth/forgot-password';

      const payload =
        mode === 'forgot'
          ? { email: email.trim() }
          : { email: email.trim(), password };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || 'Unable to complete request.');
        return;
      }

      if (mode === 'login') {
        onAuthenticated();
        return;
      }

      if (mode === 'signup') {
        if (!data.requiresEmailConfirmation) {
          onAuthenticated();
          return;
        }
        setInfoMessage(
          data.message ||
            'If this email can be registered, a verification link has been sent to your inbox.'
        );
        if (typeof data.localVerificationPath === 'string') {
          setLocalActionPath(data.localVerificationPath);
        }
        return;
      }

      setInfoMessage(
        data.message ||
          'If an account exists for that email address, password recovery instructions have been sent.'
      );
      if (typeof data.localRecoveryPath === 'string') {
        setLocalActionPath(data.localRecoveryPath);
      }
    } catch {
      setError('Network error while contacting authentication service.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="builder-app"
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: 'radial-gradient(circle at top, #172554 0%, #090d16 55%)',
      }}
    >
      <div
        className="bs"
        style={{
          width: '100%',
          maxWidth: 440,
          background: '#1e293b',
          border: '1px solid #334155',
          borderRadius: 14,
          padding: 28,
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.75)',
          color: '#f8fafc',
        }}
      >
        <div style={{ marginBottom: 22 }}>
          <div className="builder-logo" style={{ marginBottom: 6 }}>
            <span>⚡ Website Studio 2.0</span>
            <span className="builder-tag">Customer Workspace</span>
          </div>
          <p style={{ margin: 0, fontSize: '0.9rem', color: '#94a3b8' }}>
            {mode === 'login' && 'Sign in to access your persistent websites, revisions, and credits.'}
            {mode === 'signup' && 'Create an account to start building with 1,000 initial credits.'}
            {mode === 'forgot' && 'Enter your email address to receive a password recovery link.'}
          </p>
        </div>

        {!authConfigured && (
          <div
            role="alert"
            style={{
              background: '#7f1d1d',
              border: '1px solid #dc2626',
              color: '#fee2e2',
              borderRadius: 8,
              padding: '10px 12px',
              fontSize: '0.84rem',
              marginBottom: 16,
            }}
          >
            Authentication service is not configured on this environment. Set valid Supabase credentials before signing in.
          </div>
        )}

        <div style={{ display: 'flex', gap: 6, marginBottom: 20 }}>
          <button
            type="button"
            className={`btn-chrome ${mode === 'login' ? 'active' : ''}`}
            onClick={() => {
              setMode('login');
              setError(null);
              setInfoMessage(null);
              setLocalActionPath(null);
            }}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            Sign In
          </button>
          <button
            type="button"
            className={`btn-chrome ${mode === 'signup' ? 'active' : ''}`}
            onClick={() => {
              setMode('signup');
              setError(null);
              setInfoMessage(null);
              setLocalActionPath(null);
            }}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            Create Account
          </button>
          <button
            type="button"
            className={`btn-chrome ${mode === 'forgot' ? 'active' : ''}`}
            onClick={() => {
              setMode('forgot');
              setError(null);
              setInfoMessage(null);
              setLocalActionPath(null);
            }}
            style={{ flex: 1, justifyContent: 'center' }}
          >
            Reset Password
          </button>
        </div>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label
              htmlFor="auth-email"
              style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}
            >
              Email Address
            </label>
            <input
              id="auth-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="founder@yourbusiness.com"
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#0f172a',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: '10px 12px',
                fontSize: '0.9rem',
              }}
            />
          </div>

          {mode !== 'forgot' && (
            <div>
              <label
                htmlFor="auth-password"
                style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}
              >
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                required
                minLength={mode === 'signup' ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'signup' ? 'Minimum 8 characters' : 'Enter password'}
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  background: '#0f172a',
                  color: '#f8fafc',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  padding: '10px 12px',
                  fontSize: '0.9rem',
                }}
              />
            </div>
          )}

          {mode === 'signup' && (
            <div>
              <label
                htmlFor="auth-confirm-password"
                style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}
              >
                Confirm Password
              </label>
              <input
                id="auth-confirm-password"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter password"
                style={{
                  width: '100%',
                  boxSizing: 'border-box',
                  background: '#0f172a',
                  color: '#f8fafc',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  padding: '10px 12px',
                  fontSize: '0.9rem',
                }}
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              style={{
                background: 'rgba(127, 29, 29, 0.7)',
                border: '1px solid #ef4444',
                color: '#fecaca',
                borderRadius: 8,
                padding: '9px 12px',
                fontSize: '0.84rem',
              }}
            >
              {error}
            </div>
          )}

          {infoMessage && (
            <div
              role="status"
              style={{
                background: 'rgba(6, 95, 70, 0.55)',
                border: '1px solid #10b981',
                color: '#d1fae5',
                borderRadius: 8,
                padding: '9px 12px',
                fontSize: '0.84rem',
              }}
            >
              <div>{infoMessage}</div>
              {localActionPath && (
                <div style={{ marginTop: 8 }}>
                  <a
                    href={localActionPath}
                    style={{ color: '#38bdf8', fontWeight: 600, textDecoration: 'underline' }}
                  >
                    Local Dev Mode: Click here to complete verification
                  </a>
                </div>
              )}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || !authConfigured}
            style={{
              background: submitting || !authConfigured ? '#475569' : '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: 8,
              padding: '11px 16px',
              fontSize: '0.92rem',
              fontWeight: 600,
              cursor: submitting || !authConfigured ? 'not-allowed' : 'pointer',
              marginTop: 4,
            }}
          >
            {submitting
              ? 'Please wait...'
              : mode === 'login'
              ? 'Sign In to Workspace'
              : mode === 'signup'
              ? 'Create Account (+1,000 Credits)'
              : 'Send Recovery Link'}
          </button>
        </form>
      </div>
    </div>
  );
};
