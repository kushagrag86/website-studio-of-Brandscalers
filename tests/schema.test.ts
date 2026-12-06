import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { BusinessProfileSchema } from '../src/engine/schemas/business-profile';
import {
  WebsiteDocumentSchema,
  validateSectionProps,
  SafeActionSchema,
  SafeImageUrlSchema,
  SafeInternalSlugSchema,
  SECTION_PROP_SCHEMAS,
  SectionType,
  validateValueAgainstSchemaSecurity,
} from '../src/engine/schemas/website-document';
import { COMPONENT_REGISTRY } from '../src/engine/renderer/registry';
import clinicFixture from '../src/fixtures/demo-website-clinic.json';
import editorialFixture from '../src/fixtures/demo-website-editorial.json';
import creativeFixture from '../src/fixtures/demo-website-creative.json';
import clinicBusiness from '../src/fixtures/demo-business-clinic.json';

const VALID_COMPONENT_PROPS: Record<SectionType, Record<string, unknown>> = {
  'site-header': {
    businessName: 'Acme Clinic',
    logoUrl: 'https://example.com/logo.png',
    navLinks: [{ label: 'Home', slug: 'home' }],
    cta: { label: 'Book', type: 'internal-link', target: 'contact' },
    phone: '+44 161 820 9411',
  },
  'hero-split': {
    title: 'Hero',
    lead: 'Lead text',
    primaryCta: { label: 'Start', type: 'internal-link', target: 'contact' },
    secondaryCta: { label: 'Visit', type: 'external-link', target: 'https://example.com' },
    mediaUrl: 'https://example.com/hero.jpg',
  },
  'hero-centered': {
    title: 'Hero Center',
    lead: 'Lead text',
    primaryCta: { label: 'Start', type: 'internal-link', target: 'contact' },
    secondaryCta: { label: 'Call', type: 'tel', target: '+44 161 820 9411' },
  },
  'service-grid': {
    heading: 'Services',
    services: [
      {
        id: '1',
        title: 'Consult',
        description: 'Expert advice',
        action: { label: 'Book', type: 'internal-link', target: 'contact' },
      },
    ],
  },
  'feature-row': {
    title: 'Feature',
    description: 'Feature details',
    cta: { label: 'More', type: 'internal-link', target: 'about' },
    mediaUrl: 'https://example.com/feature.jpg',
  },
  'testimonial-list': {
    heading: 'Reviews',
    isDemoData: true,
    testimonials: [{ id: '1', quote: 'Great!', author: 'Jane', rating: 5 }],
  },
  'faq-accordion': {
    heading: 'FAQ',
    items: [
      { id: '1', question: 'Q1', answer: 'A1' },
      { id: '2', question: 'Q2', answer: 'A2' },
    ],
  },
  'gallery-grid': {
    heading: 'Gallery',
    items: [
      { id: '1', mediaUrl: 'https://example.com/1.jpg' },
      { id: '2', mediaUrl: 'https://example.com/2.jpg' },
    ],
  },
  'call-to-action': {
    title: 'Join',
    description: 'Join today',
    primaryCta: { label: 'Go', type: 'internal-link', target: 'home' },
    secondaryCta: { label: 'Email', type: 'mailto', target: 'hello@example.com' },
  },
  'contact-form': {
    heading: 'Contact',
    fields: [
      { name: 'name', label: 'Name', type: 'text', required: true },
      { name: 'email', label: 'Email', type: 'email', required: true },
    ],
  },
  'location-hours': {
    heading: 'Visit Us',
    address: '123 Main St',
    phone: '+44 161 820 9411',
    email: 'hello@example.com',
    schedule: [{ days: 'Mon-Fri', hours: '9am - 5pm' }],
  },
  'site-footer': {
    businessName: 'Acme Corp',
    links: [{ label: 'Home', slug: 'home' }],
    phone: '+44 161 820 9411',
    email: 'hello@example.com',
  },
};

function makeDocWithSection(type: SectionType, props: Record<string, unknown>) {
  const doc = structuredClone(clinicFixture) as any;
  doc.pages[0].sections = [{ id: `test-${type}`, type, version: 1, visible: true, props }];
  return doc;
}

describe('Suite 1: Static & Schema Integrity', () => {
  it('successfully validates all 3 benchmark website fixtures and BusinessProfile fixture', () => {
    expect(WebsiteDocumentSchema.safeParse(clinicFixture).success).toBe(true);
    expect(WebsiteDocumentSchema.safeParse(editorialFixture).success).toBe(true);
    expect(WebsiteDocumentSchema.safeParse(creativeFixture).success).toBe(true);
    expect(BusinessProfileSchema.safeParse(clinicBusiness).success).toBe(true);
  });

  it('maintains 1:1 exhaustive parity between COMPONENT_REGISTRY and SECTION_PROP_SCHEMAS', () => {
    const registryKeys = Object.keys(COMPONENT_REGISTRY).sort();
    const schemaKeys = Object.keys(SECTION_PROP_SCHEMAS).sort();
    expect(registryKeys).toEqual(schemaKeys);
    expect(registryKeys.length).toBe(12);
  });

  it('rejects unknown or unregistered component types', () => {
    // @ts-expect-error Testing invalid component type
    const result = validateSectionProps('unsupported-carousel-widget', { title: 'Hacked' });
    expect(result.success).toBe(false);
  });

  it('rejects unsafe URL protocols in actions (javascript:, data:, file:, ftp:, protocol-relative, prefixed tel/mailto)', () => {
    const unsafeTargets = [
      'javascript:alert(document.cookie)',
      'data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==',
      'vbscript:msgbox(1)',
      'file:///etc/passwd',
      'ftp://files.example.com/malware.exe',
      '//evil.com/redirect',
      'not-a-url',
    ];

    for (const target of unsafeTargets) {
      expect(SafeActionSchema.safeParse({ label: 'Click', type: 'external-link', target }).success).toBe(false);
    }

    expect(SafeActionSchema.safeParse({ label: 'Nav', type: 'internal-link', target: '//evil.com' }).success).toBe(false);
    expect(SafeActionSchema.safeParse({ label: 'Call', type: 'tel', target: 'tel:+441618209411' }).success).toBe(false);
    expect(SafeActionSchema.safeParse({ label: 'Email', type: 'mailto', target: 'mailto:a@b.com' }).success).toBe(false);
  });

  it('rejects unsafe URLs across BusinessProfile fields and enforces canonical phone/email format', () => {
    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        contact: { ...clinicBusiness.contact, website: 'file:///etc/passwd' },
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        contact: { ...clinicBusiness.contact, phone: 'tel:+441618209411' },
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        contact: { ...clinicBusiness.contact, email: 'mailto:reception@brightlinedental.co.uk' },
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        socialLinks: { instagram: 'javascript:alert(1)' },
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        referenceSite: { url: 'http://169.254.169.254/latest/meta-data/' },
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        assets: [{ id: 'a1', kind: 'photo', source: 'user', url: '/demo/fake.png' }],
      }).success
    ).toBe(false);

    expect(
      BusinessProfileSchema.safeParse({
        ...clinicBusiness,
        contact: { ...clinicBusiness.contact, website: 'https://brightlinedental.co.uk' },
        socialLinks: { instagram: 'https://instagram.com/brightlinedental' },
        referenceSite: { url: 'https://example-design.com' },
      }).success
    ).toBe(true);
  });

  it('validates all 12 registered components with valid props and rejects unknown properties on every component', () => {
    for (const type of Object.keys(COMPONENT_REGISTRY) as SectionType[]) {
      const validProps = VALID_COMPONENT_PROPS[type];
      expect(validateSectionProps(type, validProps).success).toBe(true);
      expect(WebsiteDocumentSchema.safeParse(makeDocWithSection(type, validProps)).success).toBe(true);

      // Unknown extra property must be rejected by both validateSectionProps and WebsiteDocumentSchema
      const withUnknownProp = { ...validProps, unexpectedMaliciousUrl: 'javascript:alert(1)' };
      expect(validateSectionProps(type, withUnknownProp).success).toBe(false);
      expect(WebsiteDocumentSchema.safeParse(makeDocWithSection(type, withUnknownProp)).success).toBe(false);
    }
  });

  it('blocks dangerous URLs, protocol-relative URLs, malformed URLs, and invalid nested actions per component', () => {
    const cases: Array<{ type: SectionType; mutate: (p: any) => void }> = [
      { type: 'site-header', mutate: (p) => { p.logoUrl = 'javascript:alert(1)'; } },
      { type: 'site-header', mutate: (p) => { p.navLinks[0].slug = '//evil.com'; } },
      { type: 'site-header', mutate: (p) => { p.phone = 'tel:+441618209411'; } },
      { type: 'site-header', mutate: (p) => { p.cta = { label: 'Bad', type: 'external-link', target: 'file:///etc/passwd' }; } },
      { type: 'hero-split', mutate: (p) => { p.mediaUrl = 'javascript:alert(1)'; } },
      { type: 'hero-split', mutate: (p) => { p.primaryCta.target = 'data:text/html,evil'; } },
      { type: 'hero-split', mutate: (p) => { p.secondaryCta.target = '//evil.com'; } },
      { type: 'hero-centered', mutate: (p) => { p.secondaryCta = { label: 'Bad', type: 'tel', target: 'tel:+123456789' }; } },
      { type: 'service-grid', mutate: (p) => { p.services[0].action = { label: 'Bad', type: 'external-link', target: 'ftp://bad.example' }; } },
      { type: 'feature-row', mutate: (p) => { p.mediaUrl = '//evil.com/img.png'; } },
      { type: 'feature-row', mutate: (p) => { p.cta = { label: 'Bad', type: 'external-link', target: 'not-a-url' }; } },
      { type: 'gallery-grid', mutate: (p) => { p.items[1].mediaUrl = 'vbscript:msgbox(1)'; } },
      { type: 'call-to-action', mutate: (p) => { p.secondaryCta.target = 'mailto:hello@example.com'; } },
      { type: 'location-hours', mutate: (p) => { p.email = 'mailto:bad@example.com'; } },
      { type: 'location-hours', mutate: (p) => { p.phone = 'tel:+441618209411'; } },
      { type: 'site-footer', mutate: (p) => { p.links[0].slug = 'javascript:alert(1)'; } },
      { type: 'site-footer', mutate: (p) => { p.email = 'javascript:alert(1)'; } },
    ];

    for (const c of cases) {
      const mutated = structuredClone(VALID_COMPONENT_PROPS[c.type]);
      c.mutate(mutated);
      expect(validateSectionProps(c.type, mutated).success).toBe(false);
      expect(WebsiteDocumentSchema.safeParse(makeDocWithSection(c.type, mutated)).success).toBe(false);
    }
  });

  it('prevents newly introduced URL-bearing fields from bypassing central validation even if untagged', () => {
    const ExtendedSchemaWithNewUrlField = z
      .object({
        title: z.string(),
        promoBannerUrl: z.string().optional(),
        supportPhone: z.string().optional(),
        nested: z
          .object({
            bookingLink: z.string().optional(),
          })
          .strict(),
      })
      .strict();

    const WrapperSchema = z
      .object({
        props: z.record(z.unknown()),
      })
      .superRefine((val, ctx) => {
        validateValueAgainstSchemaSecurity(ExtendedSchemaWithNewUrlField, val.props, ctx, ['props']);
      });

    expect(
      WrapperSchema.safeParse({
        props: {
          title: 'Safe',
          promoBannerUrl: 'https://example.com/banner.jpg',
          supportPhone: '+44 161 820 9411',
          nested: { bookingLink: 'https://calendly.com/acme' },
        },
      }).success
    ).toBe(true);

    expect(
      WrapperSchema.safeParse({
        props: {
          title: 'Unsafe phone prefix',
          supportPhone: 'tel:+441618209411',
          nested: { bookingLink: 'https://calendly.com/acme' },
        },
      }).success
    ).toBe(false);

    expect(
      WrapperSchema.safeParse({
        props: {
          title: 'Unsafe',
          promoBannerUrl: 'javascript:alert(1)',
          nested: { bookingLink: 'https://calendly.com/acme' },
        },
      }).success
    ).toBe(false);

    expect(
      WrapperSchema.safeParse({
        props: {
          title: 'Unsafe nested',
          promoBannerUrl: 'https://example.com/banner.jpg',
          nested: { bookingLink: '//evil.com/steal' },
        },
      }).success
    ).toBe(false);
  });

  describe('Schema-driven Zod traversal coverage (wrappers, containers, fail-closed)', () => {
    function parseWithSecuritySchema(schema: z.ZodTypeAny, props: unknown) {
      return z
        .object({ props: z.unknown() })
        .superRefine((val, ctx) => {
          validateValueAgainstSchemaSecurity(schema, val.props, ctx, ['props']);
        })
        .safeParse({ props });
    }

    it('validates ZodUnion including nullable string unions and object branches', () => {
      const UnionSchema = z
        .object({
          bannerUrl: z.union([z.string(), z.null()]),
          heroImage: z.union([SafeImageUrlSchema, z.null()]),
          cta: z.union([
            z.object({ kind: z.literal('external'), targetUrl: SafeImageUrlSchema }).strict(),
            z.object({ kind: z.literal('internal'), slug: SafeInternalSlugSchema }).strict(),
          ]),
        })
        .strict();

      expect(
        parseWithSecuritySchema(UnionSchema, {
          bannerUrl: null,
          heroImage: null,
          cta: { kind: 'internal', slug: 'pricing' },
        }).success
      ).toBe(true);

      expect(
        parseWithSecuritySchema(UnionSchema, {
          bannerUrl: 'https://example.com/banner.png',
          heroImage: 'https://example.com/hero.png',
          cta: { kind: 'external', targetUrl: 'https://example.com/book' },
        }).success
      ).toBe(true);

      const badBanner = parseWithSecuritySchema(UnionSchema, {
        bannerUrl: 'javascript:alert(1)',
        heroImage: null,
        cta: { kind: 'internal', slug: 'pricing' },
      });
      expect(badBanner.success).toBe(false);
      if (!badBanner.success) {
        expect(badBanner.error.issues[0]?.path).toEqual(['props', 'bannerUrl']);
      }

      const badCta = parseWithSecuritySchema(UnionSchema, {
        bannerUrl: null,
        heroImage: null,
        cta: { kind: 'external', targetUrl: '//evil.com/phish.png' },
      });
      expect(badCta.success).toBe(false);
      if (!badCta.success) {
        expect(badCta.error.issues[0]?.path).toEqual(['props', 'cta', 'targetUrl']);
      }
    });

    it('validates ZodDiscriminatedUnion and rejects invalid active branches and unknown discriminators', () => {
      const DiscSchema = z
        .object({
          media: z.discriminatedUnion('kind', [
            z.object({ kind: z.literal('image'), src: SafeImageUrlSchema }).strict(),
            z.object({ kind: z.literal('link'), href: SafeActionSchema }).strict(),
          ]),
        })
        .strict();

      expect(
        parseWithSecuritySchema(DiscSchema, {
          media: { kind: 'image', src: 'https://cdn.example.com/clinic.jpg' },
        }).success
      ).toBe(true);

      const badImage = parseWithSecuritySchema(DiscSchema, {
        media: { kind: 'image', src: 'data:text/html,<script>alert(1)</script>' },
      });
      expect(badImage.success).toBe(false);
      if (!badImage.success) {
        expect(badImage.error.issues[0]?.path).toEqual(['props', 'media', 'src']);
      }

      expect(
        parseWithSecuritySchema(DiscSchema, {
          media: { kind: 'unknown-variant', src: 'https://cdn.example.com/clinic.jpg' },
        }).success
      ).toBe(false);
    });

    it('validates ZodIntersection across both combined schemas', () => {
      const Combined = z.intersection(
        z.object({ heading: z.string() }),
        z.object({ badgeUrl: SafeImageUrlSchema, profileLinks: z.array(z.string()).optional() })
      );

      expect(
        parseWithSecuritySchema(Combined, {
          heading: 'Clinic Team',
          badgeUrl: 'https://example.com/badge.svg',
          profileLinks: ['https://example.com/team'],
        }).success
      ).toBe(true);

      const badLeftRight = parseWithSecuritySchema(Combined, {
        heading: 'Clinic Team',
        badgeUrl: 'javascript:alert(1)',
        profileLinks: ['ftp://bad.example/file'],
      });
      expect(badLeftRight.success).toBe(false);
      if (!badLeftRight.success) {
        const paths = badLeftRight.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.badgeUrl');
        expect(paths).toContain('props.profileLinks.0');
      }
    });

    it('validates ZodRecord including key schemas, value schemas, and plural untagged URL keys', () => {
      const RecordSchema = z
        .object({
          galleryUrls: z.record(z.string(), SafeImageUrlSchema),
          navRoutes: z.record(SafeInternalSlugSchema, z.string()),
          socialLinks: z.record(z.string(), z.string()),
        })
        .strict();

      expect(
        parseWithSecuritySchema(RecordSchema, {
          galleryUrls: { lobby: 'https://example.com/lobby.jpg' },
          navRoutes: { '/services': 'Services' },
          socialLinks: { instagram: 'https://instagram.com/clinic' },
        }).success
      ).toBe(true);

      const badValue = parseWithSecuritySchema(RecordSchema, {
        galleryUrls: { lobby: 'not a valid url' },
        navRoutes: { '/services': 'Services' },
        socialLinks: { instagram: 'javascript:alert(1)' },
      });
      expect(badValue.success).toBe(false);
      if (!badValue.success) {
        const paths = badValue.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.galleryUrls.lobby');
        expect(paths).toContain('props.socialLinks.instagram');
      }

      const badKey = parseWithSecuritySchema(RecordSchema, {
        galleryUrls: { lobby: 'https://example.com/lobby.jpg' },
        navRoutes: { '//evil.com': 'Evil' },
        socialLinks: {},
      });
      expect(badKey.success).toBe(false);
      if (!badKey.success) {
        expect(badKey.error.issues[0]?.path).toEqual(['props', 'navRoutes', '//evil.com']);
      }
    });

    it('validates ZodTuple with fixed elements and rest schemas', () => {
      const TupleWithRest = z
        .object({
          galleryTuple: z.tuple([z.string(), SafeImageUrlSchema]).rest(SafeActionSchema),
          fixedPair: z.tuple([z.string(), SafeImageUrlSchema]).optional(),
        })
        .strict();

      expect(
        parseWithSecuritySchema(TupleWithRest, {
          galleryTuple: [
            'Hero',
            'https://example.com/a.jpg',
            { label: 'More', type: 'external-link', target: 'https://example.com/more' },
          ],
          fixedPair: ['Icon', 'https://example.com/icon.svg'],
        }).success
      ).toBe(true);

      const badTupleItem = parseWithSecuritySchema(TupleWithRest, {
        galleryTuple: [
          'Hero',
          'javascript:alert(1)',
          { label: 'Bad', type: 'external-link', target: '//evil.com' },
        ],
      });
      expect(badTupleItem.success).toBe(false);
      if (!badTupleItem.success) {
        const paths = badTupleItem.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.galleryTuple.1');
        expect(paths).toContain('props.galleryTuple.2.target');
      }

      expect(
        parseWithSecuritySchema(TupleWithRest, {
          galleryTuple: ['Hero', 'https://example.com/a.jpg'],
          fixedPair: ['Icon', 'https://example.com/icon.svg', 'extra-unexpected'],
        }).success
      ).toBe(false);
    });

    it('unwraps optional, nullable, default, effects, branded, catch (without swallowing), and readonly', () => {
      const WrappedSchema = z
        .object({
          optUrl: SafeImageUrlSchema.optional(),
          nullUrl: SafeImageUrlSchema.nullable(),
          defUrl: SafeImageUrlSchema.default('https://example.com/default.png'),
          effUrl: SafeImageUrlSchema.refine((v) => v.includes('example.com')),
          brandedUrl: SafeImageUrlSchema.brand<'VerifiedImage'>(),
          catchUrl: SafeImageUrlSchema.catch('https://example.com/fallback.png'),
          readonlyObj: z
            .object({
              ctaHref: SafeActionSchema.readonly(),
            })
            .strict()
            .readonly(),
        })
        .strict();

      expect(
        parseWithSecuritySchema(WrappedSchema, {
          nullUrl: null,
          effUrl: 'https://example.com/ok.png',
          brandedUrl: 'https://example.com/brand.png',
          catchUrl: 'https://example.com/real.png',
          readonlyObj: {
            ctaHref: { label: 'Contact', type: 'internal-link', target: '/contact' },
          },
        }).success
      ).toBe(true);

      // .catch() MUST NOT swallow an unsafe javascript: URL in security validation
      const catchAttack = parseWithSecuritySchema(WrappedSchema, {
        optUrl: '//evil.com/x.png',
        nullUrl: 'http://127.0.0.1/secret.png',
        defUrl: 'vbscript:msgbox(1)',
        effUrl: 'javascript:alert(1)',
        brandedUrl: 'file:///etc/passwd',
        catchUrl: 'javascript:alert(1)',
        readonlyObj: {
          ctaHref: { label: 'Bad', type: 'external-link', target: 'data:text/html,evil' },
        },
      });
      expect(catchAttack.success).toBe(false);
      if (!catchAttack.success) {
        const paths = catchAttack.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.optUrl');
        expect(paths).toContain('props.nullUrl');
        expect(paths).toContain('props.defUrl');
        expect(paths).toContain('props.effUrl');
        expect(paths).toContain('props.brandedUrl');
        expect(paths).toContain('props.catchUrl');
        expect(paths).toContain('props.readonlyObj.ctaHref.target');
      }
    });

    it('validates ZodPipeline across both input and output schemas', () => {
      const PipeSchema = z
        .object({
          trimmedLogoUrl: z.string().trim().pipe(SafeImageUrlSchema),
          inValidatedUrl: SafeImageUrlSchema.pipe(z.string().min(10)),
        })
        .strict();

      expect(
        parseWithSecuritySchema(PipeSchema, {
          trimmedLogoUrl: '  https://example.com/logo.png  ',
          inValidatedUrl: 'https://example.com/logo.png',
        }).success
      ).toBe(true);

      const badPipe = parseWithSecuritySchema(PipeSchema, {
        trimmedLogoUrl: '  javascript:alert(1)  ',
        inValidatedUrl: 'not-a-valid-url',
      });
      expect(badPipe.success).toBe(false);
      if (!badPipe.success) {
        const paths = badPipe.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.trimmedLogoUrl');
        expect(paths).toContain('props.inValidatedUrl');
      }
    });

    it('validates recursive ZodLazy schemas and fails closed on cyclic lazy loops', () => {
      interface NavNode {
        label: string;
        slug?: string;
        children?: NavNode[];
      }
      const NavNodeSchema: z.ZodType<NavNode> = z.lazy(() =>
        z
          .object({
            label: z.string(),
            slug: SafeInternalSlugSchema.optional(),
            children: z.array(NavNodeSchema).optional(),
          })
          .strict()
      );

      expect(
        parseWithSecuritySchema(NavNodeSchema, {
          label: 'Root',
          slug: '/services',
          children: [{ label: 'Sub', slug: 'pricing' }],
        }).success
      ).toBe(true);

      const badRecursive = parseWithSecuritySchema(NavNodeSchema, {
        label: 'Root',
        children: [
          {
            label: 'Nested',
            children: [{ label: 'Deep', slug: '//evil.com' }],
          },
        ],
      });
      expect(badRecursive.success).toBe(false);
      if (!badRecursive.success) {
        expect(badRecursive.error.issues[0]?.path).toEqual(['props', 'children', 0, 'children', 0, 'slug']);
      }

      const CyclicLazy: z.ZodTypeAny = z.lazy(() => CyclicLazy);
      const cyclicResult = parseWithSecuritySchema(CyclicLazy, 'https://example.com');
      expect(cyclicResult.success).toBe(false);
    });

    it('validates ZodMap and ZodSet entries', () => {
      const MapSetSchema = z
        .object({
          assetMap: z.map(z.string(), SafeImageUrlSchema),
          slugSet: z.set(SafeInternalSlugSchema),
        })
        .strict();

      expect(
        parseWithSecuritySchema(MapSetSchema, {
          assetMap: new Map([['hero', 'https://example.com/hero.jpg']]),
          slugSet: new Set(['services', '/contact']),
        }).success
      ).toBe(true);

      const badMapSet = parseWithSecuritySchema(MapSetSchema, {
        assetMap: new Map([['hero', 'javascript:alert(1)']]),
        slugSet: new Set(['//evil.com']),
      });
      expect(badMapSet.success).toBe(false);
      if (!badMapSet.success) {
        const paths = badMapSet.error.issues.map((i) => i.path.join('.'));
        expect(paths).toContain('props.assetMap.hero');
        expect(paths).toContain('props.slugSet.0');
      }
    });

    it('fails closed on unsupported Zod types including z.any, z.unknown, z.date, z.function, and .passthrough', () => {
      const unsupportedSchemas: Array<{ name: string; schema: z.ZodTypeAny; sample: unknown }> = [
        {
          name: 'z.any()',
          schema: z.object({ title: z.string(), metadata: z.any() }).strict(),
          sample: { title: 'Hello', metadata: { href: 'javascript:alert(1)' } },
        },
        {
          name: 'omitted optional z.any()',
          schema: z.object({ title: z.string(), metadata: z.any().optional() }).strict(),
          sample: { title: 'Hello' },
        },
        {
          name: 'z.unknown()',
          schema: z.object({ raw: z.unknown() }).strict(),
          sample: { raw: 'https://example.com' },
        },
        {
          name: 'z.union with z.any()',
          schema: z.object({ field: z.union([z.string(), z.any()]) }).strict(),
          sample: { field: 'https://example.com' },
        },
        {
          name: 'z.date()',
          schema: z.object({ publishedAt: z.date() }).strict(),
          sample: { publishedAt: new Date() },
        },
        {
          name: 'z.function()',
          schema: z.object({ onClick: z.function() }).strict(),
          sample: { onClick: () => {} },
        },
        {
          name: 'object.passthrough()',
          schema: z.object({ title: z.string() }).passthrough(),
          sample: { title: 'Hello', extraUrl: 'javascript:alert(1)' },
        },
      ];

      for (const item of unsupportedSchemas) {
        const result = parseWithSecuritySchema(item.schema, item.sample);
        expect(result.success, `Expected ${item.name} to fail closed`).toBe(false);
        if (!result.success) {
          expect(
            result.error.issues.some((i) => /unsupported|passthrough/i.test(i.message)),
            `Expected clear unsupported error message for ${item.name}`
          ).toBe(true);
        }
      }
    });
  });
});
