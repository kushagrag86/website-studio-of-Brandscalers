import { describe, it, expect } from 'vitest';
import * as urlSafety from '../src/lib/url-safety';
import {
  validateDisplayWebsiteUrl,
  validateImageUrl,
  validateSocialUrl,
  validatePhoneNumber,
  normalizePhoneInput,
  buildTelHref,
  validateEmailAddress,
  normalizeEmailInput,
  buildMailtoHref,
  validateWhatsappTarget,
  validateInternalTarget,
  validateSafeActionTarget,
} from '../src/lib/url-safety';

describe('Phase 1: User-Facing URL & Canonical Contact Validation Boundaries', () => {
  describe('Layer A: User-facing URL validation', () => {
    it('accepts valid HTTPS and HTTP business website and social URLs', () => {
      expect(validateDisplayWebsiteUrl('https://www.brightlinedental.co.uk/book').valid).toBe(true);
      expect(validateDisplayWebsiteUrl('http://example.com').valid).toBe(true);
      expect(validateSocialUrl('https://www.instagram.com/brightlinedental').valid).toBe(true);
      expect(validateSocialUrl('https://www.linkedin.com/company/brightline').valid).toBe(true);
    });

    it('rejects dangerous schemes, protocol-relative URLs, and malformed URLs', () => {
      const dangerousInputs = [
        'javascript:alert(1)',
        '  java\tscript:alert(1)',
        'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
        'vbscript:msgbox(1)',
        'file:///etc/passwd',
        'ftp://files.example.com/archive.zip',
        'blob:https://example.com/123',
        '//evil.com/phish',
        '/\\evil.com',
        'https://user:pass@example.com',
        'not a valid url',
      ];

      for (const input of dangerousInputs) {
        expect(validateDisplayWebsiteUrl(input).valid).toBe(false);
        expect(validateImageUrl(input, { allowRelativeDemoPath: true }).valid).toBe(false);
        expect(validateSocialUrl(input).valid).toBe(false);
        expect(validateSafeActionTarget('external-link', input).valid).toBe(false);
      }
    });

    it('allows safe /demo/ paths only when explicitly enabled for demo image assets', () => {
      expect(validateImageUrl('/demo/brightline-logo.svg', { allowRelativeDemoPath: true }).valid).toBe(true);
      expect(validateImageUrl('/demo/../etc/passwd', { allowRelativeDemoPath: true }).valid).toBe(false);
      expect(validateImageUrl('/demo/brightline-logo.svg', { allowRelativeDemoPath: false }).valid).toBe(false);
    });

    it('validates internal navigation targets and WhatsApp targets', () => {
      expect(validateInternalTarget('contact').valid).toBe(true);
      expect(validateInternalTarget('/services#pricing').valid).toBe(true);
      expect(validateInternalTarget('//evil.com').valid).toBe(false);
      expect(validateInternalTarget('../admin').valid).toBe(false);
      expect(validateInternalTarget('javascript:alert(1)').valid).toBe(false);

      expect(validateWhatsappTarget('+44 7700 900123').valid).toBe(true);
      expect(validateWhatsappTarget('https://wa.me/447700900123').valid).toBe(true);
      expect(validateWhatsappTarget('https://api.whatsapp.com/send?phone=447700900123').valid).toBe(true);
      expect(validateWhatsappTarget('http://wa.me/447700900123').valid).toBe(false);
      expect(validateWhatsappTarget('https://evil.com/447700900123').valid).toBe(false);
    });
  });

  describe('Correction B: Canonical phone & email validation and link building', () => {
    it('accepts valid international phone numbers and raw email addresses', () => {
      expect(validatePhoneNumber('+44 161 820 9411')).toEqual({ valid: true, normalized: '+441618209411' });
      expect(validatePhoneNumber('+1 (415) 555-2671')).toEqual({ valid: true, normalized: '+14155552671' });
      expect(validateEmailAddress('Reception@BrightlineDental.co.uk')).toEqual({
        valid: true,
        normalized: 'reception@brightlinedental.co.uk',
      });
    });

    it('rejects prefixed tel:/mailto:, duplicate prefixes, empty, and malformed values', () => {
      expect(validatePhoneNumber('tel:+123456789').valid).toBe(false);
      expect(validatePhoneNumber('tel:tel:+123456789').valid).toBe(false);
      expect(validatePhoneNumber('').valid).toBe(false);
      expect(validatePhoneNumber('123').valid).toBe(false);
      expect(validatePhoneNumber('javascript:alert(1)').valid).toBe(false);

      expect(validateEmailAddress('mailto:user@example.com').valid).toBe(false);
      expect(validateEmailAddress('mailto:mailto:user@example.com').valid).toBe(false);
      expect(validateEmailAddress('hello@example.com?bcc=evil@attacker.com').valid).toBe(false);
      expect(validateEmailAddress('').valid).toBe(false);
      expect(validateEmailAddress('not-an-email').valid).toBe(false);
      expect(validateEmailAddress('javascript:alert(1)').valid).toBe(false);
    });

    it('normalizes single external prefix cleanly without allowing duplicate prefixes or double-prefixing', () => {
      expect(normalizePhoneInput('tel:+1 234 567 890')).toEqual({ valid: true, normalized: '+1234567890' });
      expect(normalizePhoneInput('tel:tel:+1234567890').valid).toBe(false);

      expect(normalizeEmailInput('mailto:User@Example.com')).toEqual({ valid: true, normalized: 'user@example.com' });
      expect(normalizeEmailInput('mailto:mailto:user@example.com').valid).toBe(false);

      const href1 = buildTelHref('+44 161 820 9411');
      expect(href1).toBe('tel:+441618209411');
      // Repeated call on already-built href must NOT produce tel:tel:...
      expect(buildTelHref(href1)).toBeUndefined();

      const mailHref1 = buildMailtoHref('user@example.com');
      expect(mailHref1).toBe('mailto:user@example.com');
      // Repeated call on already-built href must NOT produce mailto:mailto:...
      expect(buildMailtoHref(mailHref1)).toBeUndefined();
    });
  });

    it('rejects non-public host literals and localhost targets in user-facing HTTP URLs', () => {
      const nonPublicTargets = [
        'https://localhost/admin',
        'https://localhost./admin',
        'https://127.0.0.1/secret',
        'https://10.0.0.5/internal',
        'https://172.16.0.1/panel',
        'https://192.168.1.1/router',
        'https://169.254.169.254/latest/meta-data/',
        'https://metadata.google.internal/computeMetadata/v1/',
        'https://[::1]/',
        'https://[fc00::1]/',
        'https://[fe80::1]/',
        'https://[2001:db8::1]/',
        'https://[::ffff:127.0.0.1]/',
        'https://[::ffff:7f00:1]/',
        'https://2130706433/',
        'https://0x7f000001/',
        'https://0177.0.0.1/',
        'https://.bad-host/',
      ];

      for (const target of nonPublicTargets) {
        expect(validateDisplayWebsiteUrl(target).valid).toBe(false);
        expect(validateImageUrl(target, { allowRelativeDemoPath: true }).valid).toBe(false);
        expect(validateSafeActionTarget('external-link', target).valid).toBe(false);
      }
    });

    it('does not expose dormant partial server-fetch SSRF helpers in Phase 1', () => {
      const exportedNames = Object.keys(urlSafety);
      expect(exportedNames).not.toContain('isRestrictedIpAddress');
      expect(exportedNames).not.toContain('validateServerFetchTarget');
      expect(exportedNames).not.toContain('validateServerRedirectTarget');
    });
});
