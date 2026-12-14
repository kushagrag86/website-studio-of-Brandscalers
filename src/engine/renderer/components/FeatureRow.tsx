import React from 'react';
import { FeatureRowProps, SafeAction } from '../../schemas/website-document';
import { resolveRendererMediaSrc } from '../asset-utils';

interface Props {
  props: FeatureRowProps;
  onNavigate: (slug: string) => void;
  onAction?: (action: SafeAction) => void;
}

export const FeatureRow: React.FC<Props> = ({ props, onNavigate, onAction }) => {
  const isMediaLeft = props.mediaPosition === 'left';
  const resolvedMediaSrc = resolveRendererMediaSrc(props.mediaUrl, props.mediaAsset, 'web');
  const hasBullets = Boolean(props.bullets && props.bullets.length > 0);
  const useTwoColumn = Boolean(resolvedMediaSrc || hasBullets);

  return (
    <section className="sec featrow" style={{ padding: 'var(--pad) 24px', background: 'var(--bg)' }}>
      <div
        style={{
          maxWidth: useTwoColumn ? 1200 : 880,
          margin: '0 auto',
          display: useTwoColumn ? 'grid' : 'block',
          ...(useTwoColumn
            ? {
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
                gap: 44,
                alignItems: 'center',
              }
            : {}),
        }}
      >
        {/* Right/Left Media OR Highlight Surface Card when media absent */}
        {resolvedMediaSrc ? (
          <div style={{ order: isMediaLeft ? 1 : 2 }}>
            <div
              style={{
                borderRadius: 'var(--r)',
                overflow: 'hidden',
                boxShadow: '0 16px 36px rgba(0,0,0,0.06)',
                border: '1px solid var(--line)',
                background: 'var(--surface)',
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={resolvedMediaSrc}
                alt={props.mediaAsset?.alt || props.mediaAlt || props.title}
                style={{
                  width: '100%',
                  height: 'auto',
                  display: 'block',
                  objectFit: 'cover',
                  objectPosition: props.mediaAsset?.objectPosition || 'center',
                  aspectRatio: '4/3',
                }}
              />
            </div>
          </div>
        ) : hasBullets ? (
          <div style={{ order: isMediaLeft ? 1 : 2, minWidth: 0 }}>
            <div
              style={{
                borderRadius: 'var(--r)',
                background: 'var(--surface)',
                border: '1px solid var(--line)',
                padding: '24px 20px',
                display: 'flex',
                flexDirection: 'column',
                gap: 14,
                minWidth: 0,
              }}
            >
              {props.bullets!.map((b, i) => (
                <div
                  key={i}
                  style={{
                    display: 'flex',
                    gap: 12,
                    alignItems: 'flex-start',
                    padding: '12px 14px',
                    background: 'var(--bg)',
                    border: '1px solid var(--line)',
                    borderRadius: 'var(--r-sm)',
                    fontSize: '0.96rem',
                    lineHeight: 1.45,
                    color: 'var(--ink)',
                  }}
                >
                  <span style={{ color: 'var(--accent)', fontWeight: 700, flexShrink: 0 }}>✓</span>
                  <span>{b}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}

        {/* Text Copy */}
        <div
          style={{
            order: useTwoColumn ? (isMediaLeft ? 2 : 1) : undefined,
            display: 'flex',
            flexDirection: 'column',
            gap: 16,
            minWidth: 0,
            ...( !useTwoColumn ? { borderLeft: '3px solid var(--accent)', paddingLeft: 24 } : {}),
          }}
        >
          {props.eyebrow && (
            <div style={{ fontSize: '0.82rem', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)' }}>
              {props.eyebrow}
            </div>
          )}
          <h2 style={{ fontFamily: 'var(--hf)', fontWeight: 'var(--hw)', fontSize: 'clamp(1.5rem, min(3.5vw, 4.2cqw), 2.35rem)', color: 'var(--ink)', margin: 0, lineHeight: 1.22, overflowWrap: 'break-word' }}>
            {props.title}
          </h2>
          <p style={{ fontFamily: 'var(--bf)', fontSize: '1.05rem', lineHeight: 1.65, color: 'var(--muted)', margin: 0 }}>
            {props.description}
          </p>

          {/* Bullets inline ONLY when rendered alongside an actual uploaded image */}
          {resolvedMediaSrc && hasBullets && (
            <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {props.bullets!.map((b, i) => (
                <li key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: '0.95rem', color: 'var(--ink)' }}>
                  <span style={{ color: 'var(--accent)', fontWeight: 'bold' }}>✓</span>
                  <span>{b}</span>
                </li>
              ))}
            </ul>
          )}

          {props.cta && (
            <div style={{ marginTop: 8 }}>
              <button
                onClick={() => {
                  if (props.cta?.type === 'internal-link') onNavigate(props.cta.target);
                  else if (onAction && props.cta) onAction(props.cta);
                }}
                className="btn btn-primary"
                style={{
                  background: 'var(--accent)',
                  color: 'var(--accent-ink)',
                  border: '1px solid var(--accent)',
                  borderRadius: 'var(--r-sm)',
                  padding: '12px 24px',
                  minHeight: 44,
                  fontSize: '0.95rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                  margin: 0,
                }}
              >
                {props.cta.label}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
