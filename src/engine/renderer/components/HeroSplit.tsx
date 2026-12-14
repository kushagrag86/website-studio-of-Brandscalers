import React from 'react';
import { HeroSplitProps, SafeAction } from '../../schemas/website-document';
import { resolveRendererMediaSrc } from '../asset-utils';

interface Props {
  props: HeroSplitProps;
  onNavigate: (slug: string) => void;
  onAction?: (action: SafeAction) => void;
}

export const HeroSplit: React.FC<Props> = ({ props, onNavigate, onAction }) => {
  const handleAction = (action: SafeAction) => {
    if (action.type === 'internal-link') {
      onNavigate(action.target);
    } else if (onAction) {
      onAction(action);
    }
  };

  const resolvedMediaSrc = resolveRendererMediaSrc(props.mediaUrl, props.mediaAsset, 'web');
  const hasStatsOrBadge = Boolean((props.stats && props.stats.length > 0) || props.badgeText);
  const useTwoColumn = Boolean(resolvedMediaSrc || hasStatsOrBadge);

  return (
    <section
      className="sec hero hero-split surface"
      style={{
        padding: 'var(--pad) 24px',
        background: 'var(--bg)',
        borderBottom: '1px solid var(--line)',
      }}
    >
      <div
        style={{
          maxWidth: useTwoColumn ? 1200 : 920,
          margin: useTwoColumn ? '0 auto' : '0 auto',
          display: useTwoColumn ? 'grid' : 'block',
          ...(useTwoColumn
            ? {
                gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 300px), 1fr))',
                gap: '44px',
                alignItems: 'center',
              }
            : {}),
        }}
      >
        {/* Left Copy */}
        <div
          className="hero-copy"
          style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '20px',
            minWidth: 0,
            maxWidth: useTwoColumn ? undefined : 780,
          }}
        >
          {props.eyebrow && (
            <div style={{ fontSize: '0.82rem', fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--accent)' }}>
              {props.eyebrow}
            </div>
          )}
          <h1 style={{ fontFamily: 'var(--hf)', fontWeight: 'var(--hw)', fontSize: 'clamp(1.75rem, min(5vw, 5.5cqw), 3.25rem)', lineHeight: 1.14, color: 'var(--ink)', margin: 0, overflowWrap: 'break-word' }}>
            {props.title}
          </h1>
          <p style={{ fontFamily: 'var(--bf)', fontSize: '1.14rem', lineHeight: 1.65, color: 'var(--muted)', margin: 0, maxWidth: 640 }}>
            {props.lead}
          </p>

          {/* CTAs */}
          <div style={{ display: 'flex', gap: '14px', flexWrap: 'wrap', alignItems: 'center', marginTop: '6px' }}>
            <button
              onClick={() => handleAction(props.primaryCta)}
              className="btn btn-primary"
              style={{
                background: 'var(--accent)',
                color: 'var(--accent-ink)',
                border: '1px solid var(--accent)',
                borderRadius: 'var(--r-sm)',
                padding: '13px 26px',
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
                className="btn btn-secondary"
                style={{
                  background: 'transparent',
                  color: 'var(--ink)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--r-sm)',
                  padding: '13px 24px',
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

          {/* Inline Stats Bar when media image IS present */}
          {resolvedMediaSrc && props.stats && props.stats.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: `repeat(${props.stats.length}, minmax(0, 1fr))`, gap: '20px', paddingTop: '24px', borderTop: '1px solid var(--line)', marginTop: '12px' }}>
              {props.stats.map((s, idx) => (
                <div key={idx}>
                  <div style={{ fontSize: '1.5rem', fontWeight: 700, color: 'var(--accent)', fontFamily: 'var(--hf)' }}>
                    {s.value}
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--muted)', marginTop: 2 }}>
                    {s.label}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Right Media when uploaded OR Structured Image-Free Highlights Card */}
        {resolvedMediaSrc ? (
          <div style={{ position: 'relative' }}>
            <div style={{ borderRadius: 'var(--r)', overflow: 'hidden', boxShadow: '0 20px 40px rgba(0,0,0,0.08)', border: '1px solid var(--line)', background: 'var(--surface)' }}>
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
            {props.badgeText && (
              <div style={{ position: 'absolute', bottom: -14, right: 20, background: 'var(--bg)', border: '1px solid var(--line)', padding: '9px 16px', borderRadius: 'var(--r-sm)', boxShadow: '0 8px 24px rgba(0,0,0,0.1)', fontSize: '0.88rem', fontWeight: 600, color: 'var(--ink)' }}>
                {props.badgeText}
              </div>
            )}
          </div>
        ) : hasStatsOrBadge ? (
          <div
            style={{
              background: 'var(--surface)',
              borderRadius: 'var(--r)',
              border: '1px solid var(--line)',
              borderTop: '3px solid var(--accent)',
              padding: '32px 28px',
              display: 'flex',
              flexDirection: 'column',
              gap: 20,
            }}
          >
            {props.badgeText && (
              <div style={{ display: 'inline-flex', alignSelf: 'flex-start', padding: '6px 12px', borderRadius: 999, background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--accent)', fontSize: '0.82rem', fontWeight: 700, letterSpacing: '0.03em' }}>
                {props.badgeText}
              </div>
            )}
            {props.stats && props.stats.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: props.stats.length > 1 ? 'repeat(2, minmax(0, 1fr))' : '1fr', gap: 18 }}>
                {props.stats.map((s, idx) => (
                  <div key={idx} style={{ background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 'var(--r-sm)', padding: '16px 18px' }}>
                    <div style={{ fontSize: '1.4rem', fontWeight: 700, color: 'var(--accent)', fontFamily: 'var(--hf)', lineHeight: 1.2 }}>
                      {s.value}
                    </div>
                    <div style={{ fontSize: '0.86rem', color: 'var(--muted)', marginTop: 4 }}>
                      {s.label}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </section>
  );
};
