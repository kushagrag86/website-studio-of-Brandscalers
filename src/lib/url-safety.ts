export type UrlValidationResult =
  | { valid: true; normalized: string }
  | { valid: false; reason: string };

export type ActionType = 'internal-link' | 'tel' | 'mailto' | 'whatsapp' | 'external-link';

const CONTROL_CHARS_REGEX = /[\u0000-\u001F\u007F]/;
const DANGEROUS_SCHEME_PREFIX_REGEX = /^(?:javascript|data|vbscript|file|ftp|blob|about|filesystem):/i;
const INTERNAL_SLUG_OR_PATH_REGEX = /^\/?(?:[a-z0-9]+(?:-[a-z0-9]+)*)(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*(?:#[a-zA-Z0-9_-]+)?$/;
const DEMO_ASSET_PATH_REGEX = /^\/demo\/[a-zA-Z0-9._-]+(?:\/[a-zA-Z0-9._-]+)*$/;
const EMAIL_REGEX = /^[^\s@<>()[\]\\,;:\"]+@(?:[a-zA-Z0-9-]+\.)+[a-zA-Z]{2,}$/;
const WHATSAPP_HOSTS = new Set(['wa.me', 'api.whatsapp.com', 'chat.whatsapp.com']);

function hasControlOrObfuscatedPrefix(raw: string): boolean {
  if (CONTROL_CHARS_REGEX.test(raw)) return true;
  const trimmed = raw.trim();
  const collapsed = trimmed.replace(/[\s\u0000-\u001F]+/g, '');
  if (DANGEROUS_SCHEME_PREFIX_REGEX.test(collapsed)) return true;
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\') || trimmed.startsWith('\\\\')) return true;
  return false;
}

function parseIpv4Octets(hostname: string): number[] | null {
  const parts = hostname.split('.');
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isNonPublicIpv4Literal(octets: number[]): boolean {
  const [a, b] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && octets[2] === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && octets[2] === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && octets[2] === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && octets[2] === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true; // multicast / reserved
  return false;
}

function isNonPublicHostLiteral(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '').split('%')[0];
  if (!lower) return true;

  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal'
  ) {
    return true;
  }

  // Block integer/hex/octal obfuscated IPv4 literals
  if (/^\d+$/.test(lower) || /^0x[0-9a-f]+$/i.test(lower)) {
    return true;
  }

  const ipv4 = parseIpv4Octets(lower);
  if (ipv4) {
    return isNonPublicIpv4Literal(ipv4);
  }

  if (lower.includes(':')) {
    if (lower === '::1' || lower === '::' || lower === '0:0:0:0:0:0:0:1') return true;
    if (lower.startsWith('fe80:') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) return true;
    if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
    if (lower.startsWith('ff')) return true;
    if (lower.startsWith('2001:db8:') || lower === '2001:db8::') return true; // IPv6 documentation prefix 2001:db8::/32
    if (lower.startsWith('::ffff:')) {
      const mapped = lower.slice('::ffff:'.length);
      const mappedIpv4 = parseIpv4Octets(mapped);
      if (mappedIpv4) return isNonPublicIpv4Literal(mappedIpv4);
      const hexParts = mapped.split(':');
      if (hexParts.length === 2 && /^[0-9a-f]{1,4}$/i.test(hexParts[0]) && /^[0-9a-f]{1,4}$/i.test(hexParts[1])) {
        const hi = parseInt(hexParts[0], 16);
        const lo = parseInt(hexParts[1], 16);
        return isNonPublicIpv4Literal([(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff]);
      }
      return true;
    }
  }

  return false;
}

// ============================================================================
// LAYER A: User-Facing URL & Contact Validation (Browser Rendering / Display Only)
//
// IMPORTANT SECURITY BOUNDARY:
// Server-side external URL fetching is NOT currently implemented or authorized
// in Website Studio 2.0. These validators check syntax, scheme allowlists, and
// obvious non-public host literals for customer-facing links and <img> sources.
// They MUST NOT be used to authorize server-side outbound HTTP requests.
//
// Future Server-Side Fetch SSRF Requirements (when a fetch feature is added):
// A URL preflight check alone does NOT prevent SSRF or DNS rebinding. Any future
// server-side URL fetcher must use a dedicated transport layer that:
//   1. Resolves and validates all A/AAAA DNS records before connecting.
//   2. Rejects prohibited/special-purpose IPv4 & IPv6 ranges (loopback, private,
//      link-local, CGNAT, multicast, documentation e.g. 2001:db8::/32, reserved).
//   3. Connects directly to the approved resolved IP address (preventing a
//      second uncontrolled DNS resolution / DNS rebinding) while preserving
//      correct TLS hostname verification and SNI.
//   4. Validates every HTTP redirect destination independently through the same guard.
//   5. Restricts schemes (HTTPS), ports (443), content types, timeouts, and
//      response byte limits, and never forwards internal credentials or headers.
// ============================================================================

export interface UserFacingHttpUrlOptions {
  allowHttp?: boolean;
}

/**
 * Validates and normalizes user-facing HTTP/HTTPS URLs for browser rendering only.
 * Does NOT authorize server-side fetching or protect against DNS-level SSRF.
 */
export function validateUserFacingHttpUrl(
  raw: string,
  options: UserFacingHttpUrlOptions = { allowHttp: true }
): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, reason: 'URL cannot be empty.' };
  if (hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'URL contains disallowed characters, protocol-relative syntax, or unsafe scheme.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { valid: false, reason: 'Malformed URL.' };
  }

  const allowedProtocols = options.allowHttp !== false ? ['https:', 'http:'] : ['https:'];
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { valid: false, reason: `Disallowed protocol "${parsed.protocol}". Only ${allowedProtocols.join(', ')} allowed.` };
  }

  if (parsed.username || parsed.password) {
    return { valid: false, reason: 'Credentials inside URLs are not permitted.' };
  }

  if (isNonPublicHostLiteral(parsed.hostname)) {
    return { valid: false, reason: 'Localhost, loopback, or private host literals are not permitted in website URLs.' };
  }

  const cleanHost = parsed.hostname.replace(/\.+$/, '');
  if (!cleanHost || !cleanHost.includes('.') || cleanHost.startsWith('.') || cleanHost.endsWith('.')) {
    return { valid: false, reason: 'URL must include a valid public domain name.' };
  }

  return { valid: true, normalized: parsed.toString() };
}

/**
 * Customer-entered display website URL (HTTP/HTTPS, browser rendering only).
 */
export function validateDisplayWebsiteUrl(raw: string): UrlValidationResult {
  return validateUserFacingHttpUrl(raw, { allowHttp: true });
}

/**
 * Validates image/media URLs for browser <img> rendering (HTTP/HTTPS, optionally allowing safe relative /demo/... fixture paths).
 */
export function validateImageUrl(
  raw: string,
  options: { allowRelativeDemoPath?: boolean } = {}
): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) return { valid: false, reason: 'Image URL cannot be empty.' };
  if (hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'Image URL contains disallowed syntax or scheme.' };
  }

  if (options.allowRelativeDemoPath && trimmed.startsWith('/demo/')) {
    if (trimmed.includes('..') || !DEMO_ASSET_PATH_REGEX.test(trimmed)) {
      return { valid: false, reason: 'Invalid demo asset path.' };
    }
    return { valid: true, normalized: trimmed };
  }

  return validateUserFacingHttpUrl(trimmed, { allowHttp: true });
}

/**
 * Validates social profile URLs (HTTP/HTTPS public domains, browser rendering only).
 */
export function validateSocialUrl(raw: string): UrlValidationResult {
  return validateUserFacingHttpUrl(raw, { allowHttp: true });
}

// ============================================================================
// Canonical Phone & Email Contract
// Stored phone fields MUST hold a phone number (never a 'tel:' URL).
// Stored email fields MUST hold an email address (never a 'mailto:' URL).
// Rendering components call buildTelHref() / buildMailtoHref() once.
// ============================================================================

/**
 * Validates a canonical stored phone number. Rejects 'tel:' prefixes and non-phone schemes.
 */
export function validatePhoneNumber(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'Invalid telephone number.' };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.includes(':')) {
    return { valid: false, reason: 'Phone fields must store a phone number without a URI scheme prefix (such as tel:).' };
  }

  if (!/^\+?[0-9\s().-]{7,24}$/.test(trimmed)) {
    return { valid: false, reason: 'Telephone value must contain a valid phone number.' };
  }

  const digitsOnly = trimmed.replace(/\D/g, '');
  if (digitsOnly.length < 7 || digitsOnly.length > 15) {
    return { valid: false, reason: 'Telephone number must contain between 7 and 15 digits.' };
  }

  const normalized = trimmed.startsWith('+') ? `+${digitsOnly}` : digitsOnly;
  return { valid: true, normalized };
}

/**
 * Single canonical normalization boundary for external/user-typed phone inputs that might include one 'tel:' prefix.
 * Rejects duplicate prefixes like 'tel:tel:...'.
 */
export function normalizePhoneInput(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (/^tel:/i.test(trimmed)) {
    const stripped = trimmed.slice(4).trim();
    if (/^tel:/i.test(stripped)) {
      return { valid: false, reason: 'Duplicate tel: prefix is not allowed.' };
    }
    return validatePhoneNumber(stripped);
  }
  return validatePhoneNumber(trimmed);
}

/**
 * Builds a safe tel: href for rendering components exactly once. Returns undefined if invalid.
 */
export function buildTelHref(phone: string | undefined): string | undefined {
  if (!phone) return undefined;
  const res = validatePhoneNumber(phone);
  if (!res.valid) return undefined;
  return `tel:${res.normalized}`;
}

/**
 * Validates a canonical stored email address. Rejects 'mailto:' prefixes, query params, and header injection characters.
 */
export function validateEmailAddress(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'Invalid email address.' };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed) || trimmed.includes(':') || trimmed.includes('?') || trimmed.includes('\n')) {
    return { valid: false, reason: 'Email fields must store a raw email address without a mailto: prefix or query parameters.' };
  }

  if (!EMAIL_REGEX.test(trimmed)) {
    return { valid: false, reason: 'Value must be a valid email address.' };
  }

  return { valid: true, normalized: trimmed.toLowerCase() };
}

/**
 * Single canonical normalization boundary for external/user-typed email inputs that might include one 'mailto:' prefix.
 * Rejects duplicate prefixes like 'mailto:mailto:...'.
 */
export function normalizeEmailInput(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (/^mailto:/i.test(trimmed)) {
    const stripped = trimmed.slice(7).trim();
    if (/^mailto:/i.test(stripped)) {
      return { valid: false, reason: 'Duplicate mailto: prefix is not allowed.' };
    }
    return validateEmailAddress(stripped);
  }
  return validateEmailAddress(trimmed);
}

/**
 * Builds a safe mailto: href for rendering components exactly once. Returns undefined if invalid.
 */
export function buildMailtoHref(email: string | undefined): string | undefined {
  if (!email) return undefined;
  const res = validateEmailAddress(email);
  if (!res.valid) return undefined;
  return `mailto:${res.normalized}`;
}

/**
 * Validates WhatsApp targets (canonical phone number or approved https://wa.me / api.whatsapp.com URL).
 */
export function validateWhatsappTarget(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'Invalid WhatsApp target.' };
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const urlResult = validateUserFacingHttpUrl(trimmed, { allowHttp: false });
    if (!urlResult.valid) return urlResult;
    const parsed = new URL(urlResult.normalized);
    if (!WHATSAPP_HOSTS.has(parsed.hostname.toLowerCase())) {
      return { valid: false, reason: 'WhatsApp URL must use wa.me, api.whatsapp.com, or chat.whatsapp.com.' };
    }
    return { valid: true, normalized: parsed.toString() };
  }

  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return { valid: false, reason: 'Disallowed protocol in WhatsApp target.' };
  }

  return validatePhoneNumber(trimmed);
}

/**
 * Validates internal page navigation targets (slugs like 'contact' or safe paths like '/services').
 */
export function validateInternalTarget(raw: string): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed || hasControlOrObfuscatedPrefix(trimmed)) {
    return { valid: false, reason: 'Invalid internal navigation target.' };
  }

  if (trimmed.includes('://') || trimmed.includes(':') || trimmed.includes('?') || trimmed.includes('..')) {
    return { valid: false, reason: 'Internal navigation target must be a safe slug or relative page path.' };
  }

  if (!INTERNAL_SLUG_OR_PATH_REGEX.test(trimmed)) {
    return { valid: false, reason: 'Internal navigation target must match safe slug format.' };
  }

  return { valid: true, normalized: trimmed };
}

/**
 * Context-aware action target validation for SafeAction and SitePlan primaryCta.
 */
export function validateSafeActionTarget(type: ActionType, target: string): UrlValidationResult {
  switch (type) {
    case 'internal-link':
      return validateInternalTarget(target);
    case 'tel':
      return validatePhoneNumber(target);
    case 'mailto':
      return validateEmailAddress(target);
    case 'whatsapp':
      return validateWhatsappTarget(target);
    case 'external-link':
      return validateDisplayWebsiteUrl(target);
    default:
      return { valid: false, reason: `Unsupported action type: ${String(type)}` };
  }
}

export function isSafeActionTarget(type: ActionType, target: string): boolean {
  return validateSafeActionTarget(type, target).valid;
}
