import React from 'react';
import { ServiceGridProps, SafeAction } from '../../schemas/website-document';
import { resolveRendererMediaSrc } from '../asset-utils';

interface Props {
  props: ServiceGridProps;
  onNavigate: (slug: string) => void;
  onAction?: (action: SafeAction) => void;
}

export const ServiceGrid: React.FC<Props> = ({ props, onNavigate, onAction }) => {
  const colCount = props.columns || '3';
  const gridColumnsStyle = {
    '2': 'repeat(auto-fit, minmax(min(100%, 280px), 1fr))',
    '3': 'repeat(auto-fit, minmax(min(100%, 260px), 1fr))',
    '4': 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))',
  }[colCount];

  return (
    <section className="sec svcgrid" style={{ padding: 'var(--pad) 16px', background: 'var(--bg)' }}>
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        {/* Header */}
        <div style={{ textAlign: 'center', maxWidth: 720, margin: '0 auto 48px auto' }}>
          {props.eyebrow && (
            <div style={{ fontSize: '0.85rem', fontWeight: 600, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--accent)', marginBottom: 8 }}>
              {props.eyebrow}
            </div>
          )}
          <h2 style={{ fontFamily: 'var(--hf)', fontWeight: 'var(--hw)', fontSize: 'clamp(1.75rem, 4vw, 2.5rem)', color: 'var(--ink)', margin: 0 }}>
            {props.heading}
          </h2>
          {props.subheading && (
            <p style={{ fontFamily: 'var(--bf)', fontSize: '1.05rem', color: 'var(--muted)', marginTop: 12, lineHeight: 1.5 }}>
              {props.subheading}
            </p>
          )}
        </div>

        {/* Tiles */}
        <div style={{ display: 'grid', gridTemplateColumns: gridColumnsStyle, gap: 24 }}>
          {props.services.map((item, idx) => {
            const cardImgSrc = resolveRendererMediaSrc(item.mediaUrl, item.mediaAsset, 'web');
            return (
              <div
                key={item.id}
                className="card svcgrid-card"
                style={{
                  background: 'var(--surface)',
                  border: '1px solid var(--line)',
                  borderRadius: 'var(--r)',
                  padding: '28px 26px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                }}
              >
                <div>
                  {cardImgSrc && (
                    <div style={{ margin: '-28px -26px 20px -26px', overflow: 'hidden', borderBottom: '1px solid var(--line)', borderTopLeftRadius: 'var(--r)', borderTopRightRadius: 'var(--r)' }}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={cardImgSrc}
                        alt={item.mediaAsset?.alt || item.title}
                        style={{
                          width: '100%',
                          height: 'auto',
                          display: 'block',
                          aspectRatio: '16/10',
                          objectFit: 'cover',
                          objectPosition: item.mediaAsset?.objectPosition || 'center',
                        }}
                      />
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, gap: 10 }}>
                    {item.icon ? (
                      <span style={{ fontSize: '1.5rem' }}>{item.icon}</span>
                    ) : (
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, letterSpacing: '0.08em', color: 'var(--accent)', fontFamily: 'var(--bf)' }}>
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                    )}
                    {item.badge && (
                      <span style={{ fontSize: '0.78rem', fontWeight: 700, padding: '4px 10px', borderRadius: 999, background: 'var(--bg)', color: 'var(--accent)', border: '1px solid var(--line)', whiteSpace: 'nowrap' }}>
                        {item.badge}
                      </span>
                    )}
                  </div>
                  <h3 style={{ fontFamily: 'var(--hf)', fontSize: '1.22rem', fontWeight: 600, color: 'var(--ink)', margin: '0 0 10px 0', lineHeight: 1.3 }}>
                    {item.title}
                  </h3>
                  <p style={{ fontFamily: 'var(--bf)', fontSize: '0.95rem', color: 'var(--muted)', lineHeight: 1.55, margin: 0 }}>
                    {item.description}
                  </p>
                </div>

                {item.action && (
                  <div style={{ marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line)' }}>
                    <button
                      onClick={() => {
                        if (item.action?.type === 'internal-link') onNavigate(item.action.target);
                        else if (onAction && item.action) onAction(item.action);
                      }}
                      style={{ background: 'none', border: 'none', padding: 0, color: 'var(--accent)', fontWeight: 600, fontSize: '0.9rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6 }}
                    >
                      {item.action.label} →
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
