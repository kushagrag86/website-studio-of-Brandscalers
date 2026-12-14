import React from 'react';
import { SiteFooterProps } from '../../schemas/website-document';
import { buildMailtoHref, buildTelHref } from '../../../lib/url-safety';
import { filterPublicFooterNotice } from '../asset-utils';

interface Props {
  props: SiteFooterProps;
  onNavigate: (slug: string) => void;
}

export const SiteFooter: React.FC<Props> = ({ props, onNavigate }) => {
  const telHref = buildTelHref(props.phone);
  const mailtoHref = buildMailtoHref(props.email);
  const publicNotice = filterPublicFooterNotice(props.demoNotice);

  return (
    <footer
      className="ftr"
      style={{
        background: 'var(--footer-bg)',
        color: 'var(--footer-ink)',
        padding: '56px 24px 32px 24px',
        borderTop: '1px solid var(--line)',
      }}
    >
      <div style={{ maxWidth: 1200, margin: '0 auto' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 40, paddingBottom: 40, borderBottom: '1px solid color-mix(in srgb, var(--footer-ink) 16%, transparent)' }}>
          {/* Brand info */}
          <div>
            <h3 style={{ fontFamily: 'var(--hf)', fontSize: '1.25rem', margin: '0 0 10px 0', color: 'inherit' }}>
              {props.businessName}
            </h3>
            {props.tagline && (
              <p style={{ fontSize: '0.9rem', opacity: 0.85, lineHeight: 1.55, margin: '0 0 14px 0' }}>
                {props.tagline}
              </p>
            )}
            {props.address && (
              <p style={{ fontSize: '0.86rem', opacity: 0.8, margin: 0, lineHeight: 1.5 }}>
                {props.address}
              </p>
            )}
          </div>

          {/* Nav links */}
          <div>
            <h4 style={{ fontSize: '0.88rem', fontWeight: 600, margin: '0 0 14px 0', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'inherit' }}>
              Explore
            </h4>
            <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {props.links.map((link) => (
                <li key={link.slug}>
                  <a
                    href={`#${link.slug}`}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(link.slug);
                    }}
                    style={{ textDecoration: 'none', color: 'inherit', opacity: 0.85, fontSize: '0.9rem' }}
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>

          {/* Contact Details */}
          <div style={{ minWidth: 0 }}>
            <h4 style={{ fontSize: '0.88rem', fontWeight: 600, margin: '0 0 14px 0', textTransform: 'uppercase', letterSpacing: '0.06em', color: 'inherit' }}>
              Contact
            </h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: '0.9rem', opacity: 0.9, overflowWrap: 'anywhere' }}>
              {props.phone && (
                telHref ? (
                  <a href={telHref} style={{ color: 'inherit', textDecoration: 'none' }}>
                    {props.phone}
                  </a>
                ) : (
                  <div>{props.phone}</div>
                )
              )}
              {props.email && (
                mailtoHref ? (
                  <a href={mailtoHref} style={{ color: 'inherit', textDecoration: 'none' }}>
                    {props.email}
                  </a>
                ) : (
                  <div>{props.email}</div>
                )
              )}
              {publicNotice && (
                <div style={{ marginTop: 6, fontSize: '0.8rem', opacity: 0.72 }}>
                  {publicNotice}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Bottom Bar */}
        <div style={{ paddingTop: 24, display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.8rem', opacity: 0.75, gap: 12 }}>
          <div>
            © {props.copyrightYear} {props.businessName}. All rights reserved.
          </div>
        </div>
      </div>
    </footer>
  );
};
