import crypto from 'node:crypto';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import sharp from 'sharp';
import clinicBusiness from '../../src/fixtures/demo-business-clinic.json';
import clinicWebsite from '../../src/fixtures/demo-website-clinic.json';
import {
  getSharedLocalMemoryAuthStore,
  LOCAL_SESSION_COOKIE_NAME,
} from '../../src/lib/auth';
import { getSharedLocalMemoryWorkspaceStore } from '../../src/lib/persistence';
import { getSharedLocalMemoryGenerationAccountingStore } from '../../src/lib/persistence/generation-store';
import { getSharedLocalRateLimitStore } from '../../src/lib/rate-limit';
import { getSharedLocalMemoryAssetStore } from '../../src/lib/assets';
import {
  detectImageMagicMime,
  validateAndProcessUploadedImage,
} from '../../src/lib/assets/validation';
import { WebsiteDocumentSchema, extractAssetIdsFromWebsiteDocument } from '../../src/engine/schemas/website-document';
import { WebsiteRenderer } from '../../src/engine/renderer/WebsiteRenderer';
import { GET as listAssetsRoute } from '../../src/app/api/assets/route';
import { POST as requestUploadUrlRoute } from '../../src/app/api/assets/upload-url/route';
import { POST as finalizeAssetRoute } from '../../src/app/api/assets/[assetId]/finalize/route';
import {
  GET as getAssetRoute,
  PATCH as patchAssetRoute,
  DELETE as deleteAssetRoute,
} from '../../src/app/api/assets/[assetId]/route';
import { GET as previewAssetRoute } from '../../src/app/api/assets/[assetId]/preview/route';
import { GET as contentAssetRoute } from '../../src/app/api/assets/[assetId]/content/route';
import { POST as createProjectRoute } from '../../src/app/api/projects/route';
import { GET as getProjectRoute, PATCH as patchProjectRoute } from '../../src/app/api/projects/[projectId]/route';
import { POST as createRevisionRoute } from '../../src/app/api/projects/[projectId]/revisions/route';
import { POST as generateRoute } from '../../src/app/api/generate/route';
import { POST as editRoute } from '../../src/app/api/edit/route';
import { setTestGeminiStageTransport } from '../../src/engine/generation/retry-policy';
import { createDeterministicPhase3MockTransport } from '../phase3/mock-transport';
import { SupabaseAssetStore } from '../../src/lib/assets/supabase-asset-store';

async function makeSampleImage(
  format: 'jpeg' | 'png' | 'webp' | 'avif',
  opts: { width?: number; height?: number; withExif?: boolean } = {}
): Promise<Buffer> {
  const width = opts.width ?? 640;
  const height = opts.height ?? 480;
  let pipeline = sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 24, g: 120, b: 196, alpha: 1 },
    },
  });

  if (format === 'jpeg') {
    pipeline = pipeline.jpeg({ quality: 85 });
    if (opts.withExif) {
      pipeline = pipeline.withMetadata({
        exif: {
          IFD0: { Make: 'SecretCamera', Model: 'GPS-Model' },
        },
      });
    }
    return pipeline.toBuffer();
  }
  if (format === 'png') {
    return pipeline.png().toBuffer();
  }
  if (format === 'webp') {
    return pipeline.webp({ quality: 82 }).toBuffer();
  }
  return pipeline.avif({ quality: 65 }).toBuffer();
}

function makeJsonReq(method: 'POST' | 'PATCH' | 'GET' | 'DELETE', url: string, body?: unknown, cookie?: string) {
  return new NextRequest(url, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
}

async function uploadViaLocalMemoryRoutes(params: {
  cookie: string;
  filename: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/avif';
  buffer: Buffer;
  assetCategory?: string;
  projectId?: string | null;
}) {
  const reserveReq = makeJsonReq(
    'POST',
    'http://localhost/api/assets/upload-url',
    {
      filename: params.filename,
      mimeType: params.mimeType,
      fileSizeBytes: params.buffer.length,
      assetCategory: params.assetCategory ?? 'photo',
      projectId: params.projectId ?? null,
    },
    params.cookie
  );
  const reserveRes = await requestUploadUrlRoute(reserveReq);
  const reserveJson = await reserveRes.json();
  expect(reserveRes.status).toBe(201);

  const assetId = reserveJson.asset.id as string;
  const uploadToken = reserveJson.upload.token as string;
  getSharedLocalMemoryAssetStore().putSignedUploadObjectForTest(uploadToken, params.buffer, params.mimeType);

  const finalizeRes = await finalizeAssetRoute(
    makeJsonReq('POST', `http://localhost/api/assets/${assetId}/finalize`, undefined, params.cookie),
    { params: Promise.resolve({ assetId }) }
  );
  const finalizeJson = await finalizeRes.json();
  return { reserveJson, finalizeRes, finalizeJson, assetId };
}

describe('Phase 5 (P5.1–P5.4): Asset Storage, Validation, Quota Atomicity, Isolation & Document Binding', () => {
  let userAId: string;
  let userBId: string;
  let cookieA: string;
  let cookieB: string;

  beforeEach(async () => {
    vi.unstubAllEnvs();
    const authStore = getSharedLocalMemoryAuthStore();
    const workspaceStore = getSharedLocalMemoryWorkspaceStore();
    const accountingStore = getSharedLocalMemoryGenerationAccountingStore();
    const rlStore = getSharedLocalRateLimitStore();
    const assetStore = getSharedLocalMemoryAssetStore();

    authStore.clear();
    workspaceStore.clear();
    accountingStore.clear();
    rlStore.clear();
    assetStore.clear();

    const a = await authStore.signup('asset-a@example.com', 'PasswordA123!', {
      autoConfirmForTest: true,
    });
    const b = await authStore.signup('asset-b@example.com', 'PasswordB123!', {
      autoConfirmForTest: true,
    });
    userAId = a.userId;
    userBId = b.userId;
    cookieA = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(a.userId))}`;
    cookieB = `${LOCAL_SESSION_COOKIE_NAME}=${encodeURIComponent(authStore.createTestSessionForUser(b.userId))}`;
  });

  afterEach(() => {
    setTestGeminiStageTransport(null);
    vi.unstubAllEnvs();
  });

  describe('P5.2 Binary Magic-Byte Verification, EXIF Stripping & Optimization', () => {
    it('accepts valid JPEG (strips EXIF), PNG, WebP, and AVIF and produces bounded web/thumb variants', async () => {
      const jpegBuf = await makeSampleImage('jpeg', { width: 2400, height: 1200, withExif: true });
      const pngBuf = await makeSampleImage('png', { width: 800, height: 600 });
      const webpBuf = await makeSampleImage('webp', { width: 500, height: 500 });
      const avifBuf = await makeSampleImage('avif', { width: 420, height: 320 });

      expect(detectImageMagicMime(jpegBuf)).toBe('image/jpeg');
      expect(detectImageMagicMime(pngBuf)).toBe('image/png');
      expect(detectImageMagicMime(webpBuf)).toBe('image/webp');
      expect(detectImageMagicMime(avifBuf)).toBe('image/avif');

      const processedJpeg = await validateAndProcessUploadedImage({
        buffer: jpegBuf,
        expectedMimeType: 'image/jpeg',
      });
      expect(processedJpeg.verifiedMimeType).toBe('image/jpeg');
      expect(processedJpeg.width).toBe(2400);
      expect(processedJpeg.height).toBe(1200);
      expect(processedJpeg.contentHash).toBe(crypto.createHash('sha256').update(jpegBuf).digest('hex'));

      const webMeta = await sharp(processedJpeg.webBuffer).metadata();
      const thumbMeta = await sharp(processedJpeg.thumbBuffer).metadata();
      expect(webMeta.format).toBe('webp');
      expect(webMeta.width).toBe(1920);
      expect(webMeta.exif).toBeUndefined();
      expect(thumbMeta.format).toBe('webp');
      expect(thumbMeta.width).toBe(400);
      expect(thumbMeta.exif).toBeUndefined();

      for (const [buf, mime] of [
        [pngBuf, 'image/png'],
        [webpBuf, 'image/webp'],
        [avifBuf, 'image/avif'],
      ] as const) {
        const res = await validateAndProcessUploadedImage({
          buffer: buf,
          expectedMimeType: mime,
        });
        expect(res.verifiedMimeType).toBe(mime);
        expect(res.webBuffer.length).toBeGreaterThan(0);
        expect(res.thumbBuffer.length).toBeGreaterThan(0);
      }
    });

    it('rejects SVG, HTML script payloads, PDF, GIF, executables, empty buffers, and spoofed MIME headers', async () => {
      const svgPayload = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
      const htmlPayload = Buffer.from('<!doctype html><html><script>alert(1)</script></html>');
      const pdfPayload = Buffer.from('%PDF-1.7 fake document');
      const gifPayload = Buffer.from('GIF89a\x01\x00\x01\x00');
      const pePayload = Buffer.from('MZ\x90\x00\x03\x00\x00\x00');
      const realPng = await makeSampleImage('png', { width: 100, height: 100 });

      const maliciousCases: Array<{ buf: Buffer; mime: 'image/jpeg' | 'image/png' }> = [
        { buf: svgPayload, mime: 'image/png' },
        { buf: htmlPayload, mime: 'image/jpeg' },
        { buf: pdfPayload, mime: 'image/jpeg' },
        { buf: gifPayload, mime: 'image/png' },
        { buf: pePayload, mime: 'image/png' },
        { buf: Buffer.alloc(0), mime: 'image/png' },
        { buf: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), mime: 'image/jpeg' }, // truncated jpeg
        { buf: realPng, mime: 'image/jpeg' }, // MIME spoofing PNG disguised as JPEG
      ];

      for (const c of maliciousCases) {
        await expect(
          validateAndProcessUploadedImage({
            buffer: c.buf,
            expectedMimeType: c.mime,
          })
        ).rejects.toMatchObject({ status: 400 });
      }
    });
  });

  describe('P5.1 & P5.2 Quota Atomicity, Expiry Reconciliation, Rate Limiting & Auth Isolation', () => {
    it('enforces 100 MB ceiling under concurrent reservations, handles expiry/double-release, and keeps credits at 1,000', async () => {
      const assetStore = getSharedLocalMemoryAssetStore();
      const customQuota = 10 * 1024 * 1024; // 10 MB custom ceiling for fast concurrency test
      const perFileBytes = 4 * 1024 * 1024; // 4 MB each -> strictly 2 succeed (8 MB <= 10 MB), 3rd fails!

      const results = await Promise.allSettled([
        assetStore.reserveUpload({
          ownerId: userAId,
          originalFilename: 'a1.jpg',
          mimeType: 'image/jpeg',
          fileSizeBytes: perFileBytes,
          quotaLimitBytes: customQuota,
        }),
        assetStore.reserveUpload({
          ownerId: userAId,
          originalFilename: 'a2.jpg',
          mimeType: 'image/jpeg',
          fileSizeBytes: perFileBytes,
          quotaLimitBytes: customQuota,
        }),
        assetStore.reserveUpload({
          ownerId: userAId,
          originalFilename: 'a3.jpg',
          mimeType: 'image/jpeg',
          fileSizeBytes: perFileBytes,
          quotaLimitBytes: customQuota,
        }),
      ]);

      const ok = results.filter((r) => r.status === 'fulfilled');
      const rejected = results.filter((r) => r.status === 'rejected');
      expect(ok).toHaveLength(2);
      expect(rejected).toHaveLength(1);

      const firstId = ok[0].status === 'fulfilled' ? ok[0].value.asset.id : '';
      // Double release must remain idempotent (never double-subtract reservedBytes)
      await assetStore.releaseUploadReservation(userAId, firstId, 'cancel 1');
      await assetStore.releaseUploadReservation(userAId, firstId, 'cancel 2');

      const quotaAfterDoubleRelease = await assetStore.getQuota(userAId);
      expect(quotaAfterDoubleRelease.reservedBytes).toBe(perFileBytes);

      // Simulate reservation expiry of the remaining pending upload -> next getQuota reconciles to 0
      const secondId = ok[1].status === 'fulfilled' ? ok[1].value.asset.id : '';
      assetStore.expireReservationForTest(secondId);

      const quotaAfterExpiry = await assetStore.getQuota(userAId);
      expect(quotaAfterExpiry.reservedBytes).toBe(0);

      // Credits stay untouched at 1,000
      const creditSummary = await getSharedLocalMemoryWorkspaceStore().getCreditSummary(userAId);
      expect(creditSummary.account?.balance).toBe(1000);
    });

    it('rejects unauthenticated requests (401), isolates cross-user assets (404), enforces 20/15m rate limit (429), and releases quota on invalid finalize', async () => {
      // Unauthenticated 401 checks
      const anonList = await listAssetsRoute(makeJsonReq('GET', 'http://localhost/api/assets'));
      expect(anonList.status).toBe(401);
      const anonReserve = await requestUploadUrlRoute(
        makeJsonReq('POST', 'http://localhost/api/assets/upload-url', {
          filename: 'logo.png',
          mimeType: 'image/png',
          fileSizeBytes: 1200,
        })
      );
      expect(anonReserve.status).toBe(401);

      // User A uploads valid PNG + duplicate PNG + spoofed SVG finalize failure
      const pngBuf = await makeSampleImage('png', { width: 320, height: 240 });
      const uploaded1 = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'storefront-hero.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'hero',
      });
      expect(uploaded1.finalizeRes.status).toBe(200);
      expect(uploaded1.finalizeJson.asset.width).toBe(320);
      expect(uploaded1.finalizeJson.asset.height).toBe(240);
      expect(uploaded1.finalizeJson.asset.processingStatus).toBe('ready');

      // Idempotent finalize replay does not double-charge storage quota
      const finalizeReplay = await finalizeAssetRoute(
        makeJsonReq('POST', `http://localhost/api/assets/${uploaded1.assetId}/finalize`, undefined, cookieA),
        { params: Promise.resolve({ assetId: uploaded1.assetId }) }
      );
      const replayJson = await finalizeReplay.json();
      expect(finalizeReplay.status).toBe(200);
      expect(replayJson.replayed).toBe(true);
      expect(replayJson.quota.usedBytes).toBe(uploaded1.finalizeJson.quota.usedBytes);

      // Duplicate image binary detection
      const uploadedDup = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'storefront-hero-copy.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'hero',
      });
      expect(uploadedDup.finalizeRes.status).toBe(200);
      expect(uploadedDup.finalizeJson.duplicateOfAssetId).toBe(uploaded1.assetId);

      // Spoofed SVG disguised as PNG must fail finalize (422) AND release its reserved quota
      const quotaBeforeBad = await getSharedLocalMemoryAssetStore().getQuota(userAId);
      const badReserveRes = await requestUploadUrlRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/assets/upload-url',
          {
            filename: 'bad.png',
            mimeType: 'image/png',
            fileSizeBytes: 85,
          },
          cookieA
        )
      );
      const badReserve = await badReserveRes.json();
      getSharedLocalMemoryAssetStore().putSignedUploadObjectForTest(
        badReserve.upload.token,
        Buffer.from('<svg><script>alert(1)</script></svg>'),
        'image/png'
      );
      const badFinalizeRes = await finalizeAssetRoute(
        makeJsonReq('POST', `http://localhost/api/assets/${badReserve.asset.id}/finalize`, undefined, cookieA),
        { params: Promise.resolve({ assetId: badReserve.asset.id }) }
      );
      expect(badFinalizeRes.status).toBe(400);
      const quotaAfterBad = await getSharedLocalMemoryAssetStore().getQuota(userAId);
      expect(quotaAfterBad.reservedBytes).toBe(0);
      expect(quotaAfterBad.usedBytes).toBe(quotaBeforeBad.usedBytes);

      // Cross-tenant isolation: User B gets 404 (not 403!) on GET/PATCH/DELETE/preview/content/finalize
      const assetIdA = uploaded1.assetId;
      expect(
        (
          await getAssetRoute(makeJsonReq('GET', `http://localhost/api/assets/${assetIdA}`, undefined, cookieB), {
            params: Promise.resolve({ assetId: assetIdA }),
          })
        ).status
      ).toBe(404);
      expect(
        (
          await patchAssetRoute(
            makeJsonReq('PATCH', `http://localhost/api/assets/${assetIdA}`, { displayName: 'Hijacked' }, cookieB),
            { params: Promise.resolve({ assetId: assetIdA }) }
          )
        ).status
      ).toBe(404);
      expect(
        (
          await deleteAssetRoute(makeJsonReq('DELETE', `http://localhost/api/assets/${assetIdA}`, undefined, cookieB), {
            params: Promise.resolve({ assetId: assetIdA }),
          })
        ).status
      ).toBe(404);
      expect(
        (
          await previewAssetRoute(
            makeJsonReq('GET', `http://localhost/api/assets/${assetIdA}/preview`, undefined, cookieB),
            { params: Promise.resolve({ assetId: assetIdA }) }
          )
        ).status
      ).toBe(404);
      expect(
        (
          await contentAssetRoute(
            makeJsonReq('GET', `http://localhost/api/assets/${assetIdA}/content?variant=thumb`, undefined, cookieB),
            { params: Promise.resolve({ assetId: assetIdA }) }
          )
        ).status
      ).toBe(404);

      // Content streaming includes nosniff + WebP image bytes for User A
      const ownerContent = await contentAssetRoute(
        makeJsonReq('GET', `http://localhost/api/assets/${assetIdA}/content?variant=thumb`, undefined, cookieA),
        { params: Promise.resolve({ assetId: assetIdA }) }
      );
      expect(ownerContent.status).toBe(200);
      expect(ownerContent.headers.get('X-Content-Type-Options')).toBe('nosniff');
      expect(ownerContent.headers.get('Content-Type')).toBe('image/webp');

      // Upload rate limiting (set limit=2 for fast deterministic verification)
      vi.stubEnv('ASSET_UPLOAD_RATE_LIMIT', '2');
      const rl1 = await requestUploadUrlRoute(
        makeJsonReq('POST', 'http://localhost/api/assets/upload-url', { filename: 'r1.png', mimeType: 'image/png', fileSizeBytes: 100 }, cookieB)
      );
      const rl2 = await requestUploadUrlRoute(
        makeJsonReq('POST', 'http://localhost/api/assets/upload-url', { filename: 'r2.png', mimeType: 'image/png', fileSizeBytes: 100 }, cookieB)
      );
      const rl3 = await requestUploadUrlRoute(
        makeJsonReq('POST', 'http://localhost/api/assets/upload-url', { filename: 'r3.png', mimeType: 'image/png', fileSizeBytes: 100 }, cookieB)
      );
      expect(rl1.status).toBe(201);
      expect(rl2.status).toBe(201);
      expect(rl3.status).toBe(429);
    });
  });

  describe('P5.3 Library Search/Filter/Metadata & P5.4 Stable assetId Binding, Ownership Checks & Archive Protection', () => {
    it('supports search/filter/sort, binds stable assetIds (no signed URLs in revisions), blocks foreign/unready assetIds, and preserves referenced assets cleanly', async () => {
      const pngLogo = await makeSampleImage('png', { width: 256, height: 256 });
      const jpegHero = await makeSampleImage('jpeg', { width: 1200, height: 800 });
      const webpExtra = await makeSampleImage('webp', { width: 400, height: 400 });

      const assetLogo = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'brand-crest.png',
        mimeType: 'image/png',
        buffer: pngLogo,
        assetCategory: 'logo',
      });
      const assetHero = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'clinic-exterior.jpg',
        mimeType: 'image/jpeg',
        buffer: jpegHero,
        assetCategory: 'hero',
      });
      const assetUnreferenced = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'temp-banner.webp',
        mimeType: 'image/webp',
        buffer: webpExtra,
        assetCategory: 'gallery',
      });
      const assetUserB = await uploadViaLocalMemoryRoutes({
        cookie: cookieB,
        filename: 'competitor-secret.png',
        mimeType: 'image/png',
        buffer: pngLogo,
        assetCategory: 'logo',
      });

      // Rename + update altText & category
      const patchRes = await patchAssetRoute(
        makeJsonReq(
          'PATCH',
          `http://localhost/api/assets/${assetLogo.assetId}`,
          {
            displayName: 'Sunrise Clinic Primary Crest',
            altText: 'Blue clinic logo crest',
            assetCategory: 'logo',
          },
          cookieA
        ),
        { params: Promise.resolve({ assetId: assetLogo.assetId }) }
      );
      expect(patchRes.status).toBe(200);
      const patchedJson = await patchRes.json();
      expect(patchedJson.asset.displayName).toBe('Sunrise Clinic Primary Crest');

      // List + search filter
      const filteredList = await listAssetsRoute(
        makeJsonReq('GET', 'http://localhost/api/assets?search=Crest&category=logo&sortBy=name_asc', undefined, cookieA)
      );
      expect(filteredList.status).toBe(200);
      const filteredJson = await filteredList.json();
      expect(filteredJson.assets).toHaveLength(1);
      expect(filteredJson.assets[0].id).toBe(assetLogo.assetId);

      // Create Project for User A & bind assetLogo + assetHero in WebsiteDocument (0 signed URLs stored)
      const createProjRes = await createProjectRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/projects',
          {
            name: 'Asset Binding Test Clinic',
            businessProfile: {
              ...clinicBusiness,
              brand: { logoAssetId: assetLogo.assetId },
              assets: [
                {
                  id: `logo-${assetLogo.assetId}`,
                  assetId: assetLogo.assetId,
                  kind: 'logo',
                  source: 'user',
                  alt: 'Primary crest',
                },
                {
                  id: `hero-${assetHero.assetId}`,
                  assetId: assetHero.assetId,
                  kind: 'photo',
                  source: 'user',
                  alt: 'Clinic front entrance',
                },
              ],
            },
          },
          cookieA
        )
      );
      expect(createProjRes.status).toBe(201);
      const createdProj = await createProjRes.json();
      const projectId = createdProj.project.id as string;

      // Cross-tenant security: User A trying to bind User B's asset in PATCH /api/projects/[id] or POST /revisions must fail!
      const badProfilePatch = await patchProjectRoute(
        makeJsonReq(
          'PATCH',
          `http://localhost/api/projects/${projectId}`,
          {
            businessProfile: {
              ...clinicBusiness,
              brand: { logoAssetId: assetUserB.assetId },
              assets: [],
            },
          },
          cookieA
        ),
        { params: Promise.resolve({ projectId }) }
      );
      expect(badProfilePatch.status).toBe(400);

      // Build bound WebsiteDocument (gallery item using ONLY mediaAsset without mediaUrl!)
      const docCopy = structuredClone(clinicWebsite) as any;
      docCopy.projectId = projectId;
      docCopy.brandAssets = {
        faviconAsset: { assetId: assetLogo.assetId, role: 'favicon', alt: 'Favicon' },
      };
      docCopy.pages[0].sections[0].props.logoAsset = {
        assetId: assetLogo.assetId,
        role: 'logo',
        alt: 'Sunrise Crest',
      };
      docCopy.pages[0].sections[1].props.mediaAsset = {
        assetId: assetHero.assetId,
        role: 'hero',
        alt: 'Main hall',
        objectPosition: 'center',
      };

      const parsedDoc = WebsiteDocumentSchema.parse(docCopy);
      expect(extractAssetIdsFromWebsiteDocument(parsedDoc)).toEqual([assetLogo.assetId, assetHero.assetId]);

      // SSR render succeeds cleanly without errors on asset-bound document
      const renderedHtml = renderToString(
        React.createElement(WebsiteRenderer, {
          document: parsedDoc,
          initialSlug: 'home',
        })
      );
      expect(renderedHtml).toContain('Brightline Dental Clinic');

      // Schema rejects arbitrary URL inside AssetReferenceSchema
      const tamperedDoc = structuredClone(docCopy);
      tamperedDoc.pages[0].sections[0].props.logoAsset = {
        assetId: assetLogo.assetId,
        signedUrl: 'https://evil.example/signed',
      };
      expect(WebsiteDocumentSchema.safeParse(tamperedDoc).success).toBe(false);

      // Foreign assetId in revision save fails (400 INVALID_ASSET_REFERENCE)
      const foreignRevDoc = structuredClone(docCopy);
      foreignRevDoc.pages[0].sections[0].props.logoAsset = { assetId: assetUserB.assetId, role: 'logo' };
      const foreignRevRes = await createRevisionRoute(
        makeJsonReq(
          'POST',
          `http://localhost/api/projects/${projectId}/revisions`,
          { document: foreignRevDoc, changeSource: 'manual_edit' },
          cookieA
        ),
        { params: Promise.resolve({ projectId }) }
      );
      expect(foreignRevRes.status).toBe(400);

      // Valid asset-bound revision save succeeds cleanly and stores ZERO signed URLs
      const validRevRes = await createRevisionRoute(
        makeJsonReq(
          'POST',
          `http://localhost/api/projects/${projectId}/revisions`,
          { document: parsedDoc, changeSource: 'manual_edit' },
          cookieA
        ),
        { params: Promise.resolve({ projectId }) }
      );
      expect(validRevRes.status).toBe(201);
      const savedRevJson = await validRevRes.json();
      expect(JSON.stringify(savedRevJson.revision.document)).not.toContain('token=');

      // Static fallback generation with assetIds preserves assetId cleanly and costs 0 credits
      const fallbackGenRes = await generateRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/generate',
          {
            projectId,
            expectedActiveRevisionId: savedRevJson.revision.id,
            mode: 'static_fallback',
            profile: {
              ...clinicBusiness,
              brand: { logoAssetId: assetLogo.assetId },
              assets: [
                {
                  id: `logo-${assetLogo.assetId}`,
                  assetId: assetLogo.assetId,
                  kind: 'logo',
                  source: 'user',
                  alt: 'Crest',
                },
                {
                  id: `photo1-${assetHero.assetId}`,
                  assetId: assetHero.assetId,
                  kind: 'photo',
                  source: 'user',
                  alt: 'Entrance',
                },
              ],
            },
          },
          cookieA
        )
      );
      expect(fallbackGenRes.status).toBe(200);
      const fallbackGenJson = await fallbackGenRes.json();
      expect(fallbackGenJson.creditsCharged).toBe(0);
      expect(extractAssetIdsFromWebsiteDocument(fallbackGenJson.document)).toContain(assetLogo.assetId);

      // Delete referenced assetLogo -> archived safely, binary remains readable for historical revision!
      const deleteReferencedRes = await deleteAssetRoute(
        makeJsonReq('DELETE', `http://localhost/api/assets/${assetLogo.assetId}`, undefined, cookieA),
        { params: Promise.resolve({ assetId: assetLogo.assetId }) }
      );
      const deleteReferencedJson = await deleteReferencedRes.json();
      expect(deleteReferencedRes.status).toBe(200);
      expect(deleteReferencedJson.action).toBe('archived');
      expect(deleteReferencedJson.referenced).toBe(true);

      // Delete unreferenced assetUnreferenced -> permanently deleted and frees usedBytes!
      const deleteFreeRes = await deleteAssetRoute(
        makeJsonReq('DELETE', `http://localhost/api/assets/${assetUnreferenced.assetId}`, undefined, cookieA),
        { params: Promise.resolve({ assetId: assetUnreferenced.assetId }) }
      );
      const deleteFreeJson = await deleteFreeRes.json();
      expect(deleteFreeRes.status).toBe(200);
      expect(deleteFreeJson.action).toBe('deleted');
      expect(deleteFreeJson.referenced).toBe(false);

      // B1 check: Existing project carrying forward its previously saved archived assetLogo CAN still save edits,
      // whereas introducing archived assetLogo onto a BRAND-NEW project fails (400 INVALID_ASSET_REFERENCE)!
      const carryForwardRevRes = await createRevisionRoute(
        makeJsonReq(
          'POST',
          `http://localhost/api/projects/${projectId}/revisions`,
          { document: parsedDoc, changeSource: 'manual_edit' },
          cookieA
        ),
        { params: Promise.resolve({ projectId }) }
      );
      expect(carryForwardRevRes.status).toBe(201);

      const newProjWithArchivedRes = await createProjectRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/projects',
          {
            name: 'Fresh Project Rejecting Archived',
            initialDocument: { ...parsedDoc, projectId: '00000000-0000-4000-8000-000000000001' },
          },
          cookieA
        )
      );
      expect(newProjWithArchivedRes.status).toBe(400);

      // Confirm total customer credits remained 1,000 across all asset + static fallback actions
      const finalCredits = await getSharedLocalMemoryWorkspaceStore().getCreditSummary(userAId);
      expect(finalCredits.account?.balance).toBe(1000);
    });
  });

  describe('Phase 5 Remediation (B1–B4): Archived Carry-Forward, Overflow Release, UUID Guards & Replay', () => {
    it('B1: validates all 8 archived/deleted/cross-user/unrelated-edit/AI-edit/profile/retrieval scenarios', async () => {
      setTestGeminiStageTransport(createDeterministicPhase3MockTransport());
      const pngBuf = await makeSampleImage('png', { width: 200, height: 200 });
      const activeAsset = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'active.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'photo',
      });
      const boundForArchive = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'bound-archive.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'logo',
      });
      const unreferencedForArchive = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'other-archived.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'gallery',
      });
      const deletedForeverAsset = await uploadViaLocalMemoryRoutes({
        cookie: cookieA,
        filename: 'purged.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'hero',
      });
      const foreignAssetB = await uploadViaLocalMemoryRoutes({
        cookie: cookieB,
        filename: 'user-b.png',
        mimeType: 'image/png',
        buffer: pngBuf,
        assetCategory: 'logo',
      });

      const projRes = await createProjectRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/projects',
          {
            name: 'B1 Lifecycle Site',
            businessProfile: {
              ...clinicBusiness,
              brand: { logoAssetId: boundForArchive.assetId },
              assets: [
                { id: `l-${boundForArchive.assetId}`, assetId: boundForArchive.assetId, kind: 'logo', source: 'user' },
              ],
            },
          },
          cookieA
        )
      );
      expect(projRes.status).toBe(201);
      const { project } = await projRes.json();

      // Create second project referencing unreferencedForArchive so it archives cleanly rather than deleting
      await createProjectRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/projects',
          {
            name: 'Holder Project',
            businessProfile: {
              ...clinicBusiness,
              brand: { logoAssetId: unreferencedForArchive.assetId },
              assets: [],
            },
          },
          cookieA
        )
      );
      await deleteAssetRoute(
        makeJsonReq('DELETE', `http://localhost/api/assets/${unreferencedForArchive.assetId}`, undefined, cookieA),
        { params: Promise.resolve({ assetId: unreferencedForArchive.assetId }) }
      );

      const baseDoc = structuredClone(clinicWebsite) as any;
      baseDoc.projectId = project.id;
      baseDoc.pages[0].sections[0].props.logoAsset = { assetId: boundForArchive.assetId, role: 'logo', alt: 'Logo' };
      baseDoc.pages[0].sections[1].props.mediaAsset = { assetId: activeAsset.assetId, role: 'hero', alt: 'Hero' };

      const rev1Res = await createRevisionRoute(
        makeJsonReq('POST', `http://localhost/api/projects/${project.id}/revisions`, { document: baseDoc, changeSource: 'manual_edit' }, cookieA),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(rev1Res.status).toBe(201);
      const rev1Json = await rev1Res.json();

      // Archive boundForArchive (referenced by rev1/profile) & physically delete deletedForeverAsset (unreferenced)
      const archRes = await deleteAssetRoute(
        makeJsonReq('DELETE', `http://localhost/api/assets/${boundForArchive.assetId}`, undefined, cookieA),
        { params: Promise.resolve({ assetId: boundForArchive.assetId }) }
      );
      expect((await archRes.json()).action).toBe('archived');

      const purgeRes = await deleteAssetRoute(
        makeJsonReq('DELETE', `http://localhost/api/assets/${deletedForeverAsset.assetId}`, undefined, cookieA),
        { params: Promise.resolve({ assetId: deletedForeverAsset.assetId }) }
      );
      expect((await purgeRes.json()).action).toBe('deleted');

      // 1 & 2. Existing active + existing archived-but-retained carried forward on unrelated content edit succeed
      const unrelatedEditDoc = structuredClone(baseDoc);
      unrelatedEditDoc.pages[0].sections[1].props.title = 'Updated Clinic Headline Without Changing Logo';
      const unrelatedSaveRes = await createRevisionRoute(
        makeJsonReq(
          'POST',
          `http://localhost/api/projects/${project.id}/revisions`,
          { document: unrelatedEditDoc, changeSource: 'manual_edit', expectedActiveRevisionId: rev1Json.revision.id },
          cookieA
        ),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(unrelatedSaveRes.status).toBe(201);

      // 6. AI Edit on an unrelated section also succeeds while preserving archived boundForArchive (charges 2 credits cleanly)
      const aiEditRes = await editRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/edit',
          {
            projectId: project.id,
            pageSlug: 'home',
            sectionId: unrelatedEditDoc.pages[0].sections[1].id,
            instruction: 'Tighten the hero headline wording cleanly.',
          },
          cookieA
        )
      );
      expect(aiEditRes.status).toBe(200);

      // 3. Newly introduced archived asset on same project MUST be rejected (400)
      const newArchivedDoc = structuredClone(unrelatedEditDoc);
      newArchivedDoc.pages[0].sections[1].props.mediaAsset = { assetId: unreferencedForArchive.assetId, role: 'hero' };
      const rejectNewArchRes = await createRevisionRoute(
        makeJsonReq('POST', `http://localhost/api/projects/${project.id}/revisions`, { document: newArchivedDoc, changeSource: 'manual_edit' }, cookieA),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(rejectNewArchRes.status).toBe(400);

      // 4. Physically deleted asset MUST never be accepted (400)
      const purgedDoc = structuredClone(unrelatedEditDoc);
      purgedDoc.pages[0].sections[1].props.mediaAsset = { assetId: deletedForeverAsset.assetId, role: 'hero' };
      const rejectPurgedRes = await createRevisionRoute(
        makeJsonReq('POST', `http://localhost/api/projects/${project.id}/revisions`, { document: purgedDoc, changeSource: 'manual_edit' }, cookieA),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(rejectPurgedRes.status).toBe(400);

      // Simulate physically purged asset previously existing in saved revision: AI Edit rejects BEFORE calling Gemini (0 extra charge)
      const internalMap = (getSharedLocalMemoryAssetStore() as unknown as {
        assets: Map<string, { storageDeletedAt: string | null }>;
      }).assets;
      const beforePurgeCredits = (await getSharedLocalMemoryWorkspaceStore().getCreditSummary(userAId)).account!.balance;
      let geminiCalledForPurged = 0;
      setTestGeminiStageTransport({
        async execute() {
          geminiCalledForPurged += 1;
          throw new Error('Should not invoke Gemini when pre-edit asset reference is purged');
        },
      });
      internalMap.get(boundForArchive.assetId)!.storageDeletedAt = new Date().toISOString();
      const preGeminiRejectRes = await editRoute(
        makeJsonReq(
          'POST',
          'http://localhost/api/edit',
          {
            projectId: project.id,
            pageSlug: 'home',
            sectionId: unrelatedEditDoc.pages[0].sections[1].id,
            instruction: 'Another edit after purge.',
          },
          cookieA
        )
      );
      expect(preGeminiRejectRes.status).toBe(400);
      expect(geminiCalledForPurged).toBe(0);
      expect((await getSharedLocalMemoryWorkspaceStore().getCreditSummary(userAId)).account!.balance).toBe(beforePurgeCredits);
      internalMap.get(boundForArchive.assetId)!.storageDeletedAt = null; // restore retained state for retrieval test

      // 5. Cross-user asset MUST be rejected (400)
      const foreignDoc = structuredClone(unrelatedEditDoc);
      foreignDoc.pages[0].sections[0].props.logoAsset = { assetId: foreignAssetB.assetId, role: 'logo' };
      const rejectForeignRes = await createRevisionRoute(
        makeJsonReq('POST', `http://localhost/api/projects/${project.id}/revisions`, { document: foreignDoc, changeSource: 'manual_edit' }, cookieA),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(rejectForeignRes.status).toBe(400);

      // 7. Archived reference during unrelated profile update succeeds, whereas adding newly archived asset fails
      const validProfileUpdateRes = await patchProjectRoute(
        makeJsonReq(
          'PATCH',
          `http://localhost/api/projects/${project.id}`,
          {
            businessProfile: {
              ...clinicBusiness,
              location: 'Updated Austin Clinic Wing',
              brand: { logoAssetId: boundForArchive.assetId },
              assets: [
                { id: `l-${boundForArchive.assetId}`, assetId: boundForArchive.assetId, kind: 'logo', source: 'user' },
              ],
            },
          },
          cookieA
        ),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(validProfileUpdateRes.status).toBe(200);

      // 8. Previously saved revision retrieval & archived asset content streaming stay intact
      const detailRes = await getProjectRoute(
        makeJsonReq('GET', `http://localhost/api/projects/${project.id}`, undefined, cookieA),
        { params: Promise.resolve({ projectId: project.id }) }
      );
      expect(detailRes.status).toBe(200);
      const detailJson = await detailRes.json();
      expect(detailJson.revisions.length).toBeGreaterThanOrEqual(2);

      const archivedContentRes = await contentAssetRoute(
        makeJsonReq('GET', `http://localhost/api/assets/${boundForArchive.assetId}/content?variant=thumb`, undefined, cookieA),
        { params: Promise.resolve({ assetId: boundForArchive.assetId }) }
      );
      expect(archivedContentRes.status).toBe(200);
    });

    it('B2 & B3: validates malformed UUIDs pre-query (400) and releases reservation idempotently on Postgres P0001 overflow', async () => {
      const store = getSharedLocalMemoryAssetStore();
      await expect(store.verifyAssetsOwnedAndReady(userAId, ['not-a-valid-uuid'])).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_ASSET_REFERENCE',
      });

      // Mock Supabase client that verifies .in() is NEVER called on invalid UUID (no Postgres 22P02 -> 503 leak)
      let dbQueried = false;
      const mockUserClient = {
        from() {
          dbQueried = true;
          return { select: () => ({ eq: () => ({ in: async () => ({ data: [], error: null }) }) }) };
        },
      } as any;
      const supabaseStoreMock = new SupabaseAssetStore(mockUserClient, () => ({} as any));
      await expect(
        supabaseStoreMock.verifyAssetsOwnedAndReady(userAId, ['invalid-uuid-value'])
      ).rejects.toMatchObject({
        status: 400,
        code: 'INVALID_ASSET_REFERENCE',
      });
      expect(dbQueried).toBe(false);

      // Verify SupabaseAssetStore.finalizeUpload releases reservation + cleans variants on P0001 QUOTA_EXCEEDED
      const validPng = await makeSampleImage('png', { width: 120, height: 120 });
      const assetUuid = '11111111-1111-4111-8111-111111111111';
      const removedPaths: string[] = [];
      const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
      const pendingAssetRow = {
        id: assetUuid,
        owner_id: userAId,
        project_id: null,
        original_filename: 'overflow.png',
        display_name: 'overflow',
        alt_text: '',
        storage_bucket: 'customer-assets',
        storage_path: `${userAId}/${assetUuid}/original`,
        web_storage_path: null,
        thumb_storage_path: null,
        mime_type: 'image/png',
        file_size_bytes: validPng.length,
        web_size_bytes: null,
        thumb_size_bytes: null,
        total_stored_bytes: 0,
        reserved_bytes: validPng.length,
        width: null,
        height: null,
        asset_category: 'photo',
        processing_status: 'pending',
        content_hash: null,
        failure_reason: null,
        quota_released: false,
        reservation_expires_at: new Date(Date.now() + 60_000).toISOString(),
        deleted_at: null,
        storage_deleted_at: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };

      const overflowUserClient = {
        from() {
          return {
            select() {
              const chain: any = {
                eq: () => chain,
                is: () => chain,
                neq: () => chain,
                limit: () => chain,
                maybeSingle: async () => ({ data: pendingAssetRow, error: null }),
              };
              return chain;
            },
          };
        },
      } as any;

      const overflowAdminClient = {
        storage: {
          from() {
            return {
              download: async () => ({
                data: new Blob([new Uint8Array(validPng)], { type: 'image/png' }),
                error: null,
              }),
              upload: async () => ({ error: null }),
              remove: async (paths: string[]) => {
                removedPaths.push(...paths);
                return { error: null };
              },
            };
          },
        },
        rpc: async (fn: string, args: Record<string, unknown>) => {
          rpcCalls.push({ fn, args });
          if (fn === 'finalize_customer_asset_checked') {
            return { data: null, error: { code: 'P0001', message: 'QUOTA_EXCEEDED' } };
          }
          return { data: pendingAssetRow, error: null };
        },
      } as any;

      const overflowStore = new SupabaseAssetStore(overflowUserClient, () => overflowAdminClient);
      await expect(overflowStore.finalizeUpload(userAId, assetUuid)).rejects.toMatchObject({
        status: 409,
        code: 'STORAGE_QUOTA_EXCEEDED',
      });
      expect(removedPaths).toContain(`${userAId}/${assetUuid}/original`);
      expect(removedPaths).toContain(`${userAId}/${assetUuid}/web.webp`);
      expect(removedPaths).toContain(`${userAId}/${assetUuid}/thumb.webp`);
      expect(rpcCalls.some((c) => c.fn === 'release_customer_asset_reservation')).toBe(true);
    });
  });
});
