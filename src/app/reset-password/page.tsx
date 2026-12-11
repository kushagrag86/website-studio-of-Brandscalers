'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function ResetPasswordPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password.length < 8) {
      setError('Password must be at least 8 characters long.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ password }),
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(
          res.status === 401
            ? 'Your password reset session has expired or is invalid. Please request a new recovery link.'
            : data.error || 'Unable to update password.'
        );
        return;
      }

      setDone(true);
      setTimeout(() => router.push('/'), 1000);
    } catch {
      setError('Network error while updating password.');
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
        style={{
          width: '100%',
          maxWidth: 420,
          background: '#1e293b',
          border: '1px solid #334155',
          borderRadius: 14,
          padding: 28,
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.75)',
          color: '#f8fafc',
        }}
      >
        <div className="builder-logo" style={{ marginBottom: 8 }}>
          <span>⚡ Website Studio 2.0</span>
          <span className="builder-tag">Set New Password</span>
        </div>
        <p style={{ margin: '0 0 18px', fontSize: '0.88rem', color: '#94a3b8' }}>
          Choose a new password for your Website Studio account.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label
              htmlFor="new-password"
              style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}
            >
              New Password
            </label>
            <input
              id="new-password"
              type="password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#0f172a',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: '10px 12px',
              }}
            />
          </div>

          <div>
            <label
              htmlFor="confirm-new-password"
              style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#cbd5e1', marginBottom: 6 }}
            >
              Confirm New Password
            </label>
            <input
              id="confirm-new-password"
              type="password"
              required
              minLength={8}
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              style={{
                width: '100%',
                boxSizing: 'border-box',
                background: '#0f172a',
                color: '#f8fafc',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: '10px 12px',
              }}
            />
          </div>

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

          {done && (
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
              Password updated. Redirecting to workspace...
            </div>
          )}

          <button
            type="submit"
            disabled={submitting || done}
            style={{
              background: submitting || done ? '#475569' : '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: 8,
              padding: '11px 16px',
              fontSize: '0.92rem',
              fontWeight: 600,
              cursor: submitting || done ? 'not-allowed' : 'pointer',
            }}
          >
            {submitting ? 'Updating...' : 'Update Password'}
          </button>
        </form>
      </div>
    </div>
  );
}
