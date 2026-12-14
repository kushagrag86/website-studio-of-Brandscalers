import React, { useState } from 'react';
import { SiteHeaderProps, SafeAction } from '../../schemas/website-document';
import { buildTelHref } from '../../../lib/url-safety';
import { resolveRendererMediaSrc } from '../asset-utils';

interface Props {
  props: SiteHeaderProps;
  activeSlug: string;
  onNavigate: (slug: string) => void;
  onAction?: (action: SafeAction) => void;
}

export const SiteHeader: React.FC<Props> = ({ props, activeSlug, onNavigate, onAction }) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleNavClick = (e: React.MouseEvent, slug: string) => {
    e.preventDefault();
    setMobileMenuOpen(false);
    onNavigate(slug);
  };

  const handleCtaClick = (e: React.MouseEvent) => {
    if (!props.cta) return;
    e.preventDefault();
    if (props.cta.type === 'internal-link') {
      onNavigate(props.cta.target);
    } else if (onAction) {
      onAction(props.cta);
    }
  };

  const telHref = buildTelHref(props.phone);
  const logoSrc = resolveRendererMediaSrc(props.logoUrl, props.logoAsset, 'thumb');

  return (
    <header className="hdr" style={{ borderBottom: '1px solid var(--line)', background: 'var(--bg)', position: 'sticky', top: 0, zIndex: 40, width: '100%' }}>
      <div className="hdr-bar" style={{ maxWidth: 1200, margin: '0 auto', padding: '14px 24px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 20 }}>
        {/* Brand / Logo */}
        <a
          href={`#${props.navLinks[0]?.slug || 'home'}`}
          onClick={(e) => handleNavClick(e, props.navLinks[0]?.slug || 'home')}
          className="brand"
          style={{ textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flexShrink: 1 }}
        >
          {logoSrc && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoSrc}
              alt={props.logoAsset?.alt || `${props.businessName} logo`}
              style={{
                height: 36,
                width: 'auto',
                maxWidth: 120,
                objectFit: 'contain',
                objectPosition: props.logoAsset?.objectPosition || 'center',
                display: 'block',
                flexShrink: 0,
              }}
            />
          )}
          <span style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <span className="brand-name" style={{ fontFamily: 'var(--hf)', fontWeight: 'var(--hw)', color: 'var(--ink)' }}>
              {props.businessName}
            </span>
            {props.tagline && (
              <span className="brand-tagline">
                {props.tagline}
              </span>
            )}
          </span>
        </a>

        {/* Desktop Navigation */}
        <nav className="hdr-nav">
          {props.navLinks.map((link) => {
            const isActive = activeSlug === link.slug;

            return (
              <a
                key={link.slug}
                href={`#${link.slug}`}
                onClick={(e) => handleNavClick(e, link.slug)}
                style={{
                  textDecoration: 'none',
                  fontSize: '0.94rem',
                  fontWeight: isActive ? 600 : 400,
                  color: isActive ? 'var(--accent)' : 'var(--ink)',
                  borderBottom: isActive ? '2px solid var(--accent)' : '2px solid transparent',
                  paddingBottom: 4,
                  transition: 'all 0.15s ease',
                  whiteSpace: 'nowrap',
                }}
              >
                {link.label}
              </a>
            );
          })}
        </nav>

        {/* CTA and Phone */}
        <div className="hdr-actions" style={{ display: 'flex', alignItems: 'center', flexShrink: 0, maxWidth: '100%' }}>
          {telHref && props.phone && (
            <a
              href={telHref}
              style={{ textDecoration: 'none', color: 'var(--ink)', fontSize: '0.9rem', fontWeight: 500, whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 6 }}
              className="hdr-phone"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
              <span>{props.phone}</span>
            </a>
          )}
          {props.cta && (
            <button
              onClick={handleCtaClick}
              className="btn btn-primary hdr-cta"
              style={{
                background: 'var(--accent)',
                color: 'var(--accent-ink)',
                border: '1px solid var(--accent)',
                borderRadius: 'var(--r-sm)',
                padding: '10px 18px',
                fontSize: '0.9rem',
                fontWeight: 600,
                cursor: 'pointer',
                whiteSpace: 'nowrap',
                flexShrink: 0,
              }}
            >
              {props.cta.label}
            </button>
          )}

          {/* Mobile hamburger button */}
          <button
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="mobile-toggle"
            aria-label="Toggle menu"
          >
            {mobileMenuOpen ? '✕' : '☰'}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="mobile-drawer" style={{ padding: '16px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface)', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {props.navLinks.map((link) => (
            <a
              key={link.slug}
              href={`#${link.slug}`}
              onClick={(e) => handleNavClick(e, link.slug)}
              style={{ textDecoration: 'none', color: activeSlug === link.slug ? 'var(--accent)' : 'var(--ink)', fontWeight: 500, padding: '4px 0' }}
            >
              {link.label}
            </a>
          ))}
          {telHref && props.phone && (
            <a
              href={telHref}
              style={{ textDecoration: 'none', color: 'var(--accent)', fontWeight: 600, fontSize: '0.95rem', paddingTop: 6, display: 'inline-flex', alignItems: 'center', gap: 6 }}
            >
              <span>Phone: {props.phone}</span>
            </a>
          )}
        </div>
      )}
    </header>
  );
};
