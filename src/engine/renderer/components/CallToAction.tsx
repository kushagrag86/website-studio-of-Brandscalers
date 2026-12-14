import React from 'react';
import { CallToActionProps, SafeAction } from '../../schemas/website-document';

interface Props {
  props: CallToActionProps;
  onNavigate: (slug: string) => void;
  onAction?: (action: SafeAction) => void;
}

export const CallToAction: React.FC<Props> = ({ props, onNavigate, onAction }) => {
  const handleAction = (action: SafeAction) => {
    if (action.type === 'internal-link') {
      onNavigate(action.target);
    } else if (onAction) {
      onAction(action);
    }
  };

  return (
    <section className="sec cta surface" style={{ padding: 'calc(var(--pad) * 1.1) 24px', background: 'var(--surface)', borderTop: '1px solid var(--line)', borderBottom: '1px solid var(--line)' }}>
      <div style={{ maxWidth: 840, margin: '0 auto', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 20 }}>
        {props.eyebrow && (
          <div style={{ fontSize: '0.85rem', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--accent)' }}>
            {props.eyebrow}
          </div>
        )}
        <h2 style={{ fontFamily: 'var(--hf)', fontWeight: 'var(--hw)', fontSize: 'clamp(1.65rem, min(4.5vw, 4.8cqw), 2.85rem)', color: 'var(--ink)', margin: 0, lineHeight: 1.2, overflowWrap: 'break-word', maxWidth: '100%' }}>
          {props.title}
        </h2>
        <p style={{ fontFamily: 'var(--bf)', fontSize: '1.15rem', color: 'var(--muted)', maxWidth: 640, margin: 0, lineHeight: 1.6 }}>
          {props.description}
        </p>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', justifyContent: 'center', marginTop: 12 }}>
          <button
            onClick={() => handleAction(props.primaryCta)}
            className="btn btn-primary"
            style={{
              background: 'var(--accent)',
              color: 'var(--accent-ink)',
              border: '1px solid var(--accent)',
              borderRadius: 'var(--r-sm)',
              padding: '13px 28px',
              minHeight: 46,
              fontSize: '0.98rem',
              fontWeight: 600,
              cursor: 'pointer',
              margin: 0,
            }}
          >
            {props.primaryCta.label}
          </button>
          {props.secondaryCta && (
            <button
              onClick={() => handleAction(props.secondaryCta!)}
              className="btn btn-outline"
              style={{
                background: 'transparent',
                color: 'var(--ink)',
                border: '1px solid var(--line)',
                borderRadius: 'var(--r-sm)',
                padding: '13px 26px',
                minHeight: 46,
                fontSize: '0.98rem',
                fontWeight: 500,
                cursor: 'pointer',
                margin: 0,
              }}
            >
              {props.secondaryCta.label}
            </button>
          )}
        </div>

        {props.reassuranceNote && (
          <div style={{ fontSize: '0.88rem', color: 'var(--muted)', marginTop: 6 }}>
            {props.reassuranceNote}
          </div>
        )}
      </div>
    </section>
  );
};
