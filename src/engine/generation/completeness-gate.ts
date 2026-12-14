import { designToVars } from '../design/tokens';
import { runWebsiteQa } from '../qa/checks';
import type { BusinessProfile } from '../schemas/business-profile';
import {
  SECTION_PROP_SCHEMAS,
  SafeAction,
  WebsiteDocument,
  WebsiteDocumentSchema,
  validateSectionProps,
} from '../schemas/website-document';
import {
  CompletenessCheckResult,
  CompletenessCheckResultSchema,
  MANDATORY_CORE_PAGES,
  ValidatedSitePlan,
} from './schemas';
import { findSectionContentLeakErrors } from './planning-blueprints';
import { validatePhoneNumber } from '../../lib/url-safety';

export interface CompletenessValidationInput {
  document: WebsiteDocument;
  plan?: ValidatedSitePlan;
  profile?: BusinessProfile;
  skipSsrRender?: boolean;
  requireSsrRender?: boolean;
  ssrRenderPage?: (doc: WebsiteDocument, pageSlug: string) => Promise<string> | string;
}

export interface CompletenessValidationOutput extends CompletenessCheckResult {
  renderedPagesHtml: Record<string, string>;
}

function collectActionsFromUnknown(
  value: unknown,
  path: string,
  out: Array<{ path: string; action: SafeAction }>
): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, idx) => collectActionsFromUnknown(item, `${path}[${idx}]`, out));
    return;
  }
  const obj = value as Record<string, unknown>;
  if (
    typeof obj.label === 'string' &&
    typeof obj.type === 'string' &&
    typeof obj.target === 'string' &&
    ['internal-link', 'tel', 'mailto', 'whatsapp', 'external-link'].includes(obj.type)
  ) {
    out.push({
      path,
      action: obj as unknown as SafeAction,
    });
    return;
  }
  for (const [k, v] of Object.entries(obj)) {
    collectActionsFromUnknown(v, `${path}.${k}`, out);
  }
}

/**
 * Mandatory pre-persistence completeness, integrity, truth, QA, token, and optional React SSR gate.
 * Keeps client React hooks out of App Router API route bundles while guaranteeing 100% strict
 * section-level prop validation and optional real React SSR verification in Node/test runners.
 */
export async function validateWebsiteCompleteness(
  input: CompletenessValidationInput
): Promise<CompletenessValidationOutput> {
  const blockers: string[] = [];
  const warnings: string[] = [];
  const renderedPagesHtml: Record<string, string> = {};

  const schemaRes = WebsiteDocumentSchema.safeParse(input.document);
  if (!schemaRes.success) {
    for (const issue of schemaRes.error.issues) {
      blockers.push(
        `Schema validation failed (${issue.path.join('.') || 'document'}): ${issue.message}`
      );
    }
    return {
      ...CompletenessCheckResultSchema.parse({
        passed: false,
        blockers,
        warnings,
        checkedPageCount: Array.isArray(input.document?.pages) ? input.document.pages.length : 0,
        checkedSectionCount: 0,
        ssrRendered: false,
        qaVerdict: 'NO-GO',
      }),
      renderedPagesHtml,
    };
  }

  const doc = schemaRes.data;
  const pageSlugs = new Set<string>();
  const pageIds = new Set<string>();
  let totalSections = 0;

  try {
    const compiledDesign = designToVars(doc.design.tokens);
    if (!compiledDesign.vars || Object.keys(compiledDesign.vars).length === 0) {
      blockers.push('Design token compilation produced empty CSS variables.');
    }
  } catch (err) {
    blockers.push(
      `Design token compilation failed: ${err instanceof Error ? err.message : 'Unknown error'}`
    );
  }

  for (const page of doc.pages) {
    if (pageSlugs.has(page.slug)) {
      blockers.push(`Duplicate page slug "${page.slug}".`);
    }
    pageSlugs.add(page.slug);

    if (pageIds.has(page.id)) {
      blockers.push(`Duplicate page ID "${page.id}".`);
    }
    pageIds.add(page.id);

    const sectionIds = new Set<string>();
    for (const section of page.sections) {
      totalSections += 1;
      if (sectionIds.has(section.id)) {
        blockers.push(`Duplicate section ID "${section.id}" on page "${page.slug}".`);
      }
      sectionIds.add(section.id);

      if (!SECTION_PROP_SCHEMAS[section.type]) {
        blockers.push(`Unknown section component type "${section.type}" on page "${page.slug}".`);
      } else {
        const secCheck = validateSectionProps(section.type, section.props);
        if (!secCheck.success) {
          blockers.push(
            `Section "${section.id}" (${section.type}) failed component prop contract: ${secCheck.error.message}`
          );
        }
      }
    }

    if (page.sections.filter((s) => s.visible !== false).length === 0) {
      blockers.push(`Page "${page.slug}" has no visible sections.`);
    }
  }

  for (const requiredSlug of MANDATORY_CORE_PAGES) {
    if (!pageSlugs.has(requiredSlug)) {
      blockers.push(`Mandatory page "${requiredSlug}" is missing.`);
    }
  }

  if (input.plan) {
    for (const plannedPage of input.plan.pages) {
      const actualPage = doc.pages.find((p) => p.slug === plannedPage.slug);
      if (!actualPage) {
        blockers.push(`Planned page "${plannedPage.slug}" is missing from assembled document.`);
        continue;
      }
      for (const plannedSec of plannedPage.sections) {
        const match = actualPage.sections.find((s) => s.id === plannedSec.id);
        if (!match) {
          blockers.push(
            `Planned section "${plannedSec.id}" (${plannedSec.type}) missing from page "${plannedPage.slug}".`
          );
        } else if (match.type !== plannedSec.type) {
          blockers.push(
            `Section "${plannedSec.id}" on "${plannedPage.slug}" has type "${match.type}" instead of planned "${plannedSec.type}".`
          );
        }
      }
    }
  }

  const actions: Array<{ path: string; action: SafeAction }> = [];
  let baselineNavSignature: string | null = null;

  for (const page of doc.pages) {
    for (const section of page.sections) {
      collectActionsFromUnknown(section.props, `${page.slug}.${section.id}`, actions);
      const propsRecord = section.props as Record<string, unknown>;
      const navItems = (propsRecord.navLinks || propsRecord.links) as
        | Array<{ label?: string; slug?: string }>
        | undefined;
      if (Array.isArray(navItems)) {
        for (const nav of navItems) {
          if (nav?.slug && !pageSlugs.has(nav.slug)) {
            blockers.push(
              `Navigation link "${nav.slug}" in ${page.slug}.${section.id} targets missing page.`
            );
          }
        }
      }

      if (section.type === 'site-header' && Array.isArray(propsRecord.navLinks)) {
        const sig = JSON.stringify(
          (propsRecord.navLinks as Array<{ label?: string; slug?: string }>).map((l) => ({
            label: l.label,
            slug: l.slug,
          }))
        );
        if (baselineNavSignature === null) {
          baselineNavSignature = sig;
        } else if (baselineNavSignature !== sig) {
          blockers.push(
            `Header navigation on page "${page.slug}" drifts in labels or order from the canonical site navigation.`
          );
        }
      }

      const leakErrors = findSectionContentLeakErrors(section.type, propsRecord, {
        allowLegacyDemoNotice: Boolean(input.plan === undefined),
      });
      for (const leak of leakErrors) {
        blockers.push(`${page.slug}.${section.id}: ${leak}`);
      }

      if (input.profile) {
        const suppliedPhone = input.profile.contact?.phone?.trim();
        const suppliedEmail = input.profile.contact?.email?.trim();
        if (
          typeof propsRecord.phone === 'string' &&
          propsRecord.phone.trim().length > 0 &&
          !suppliedPhone
        ) {
          blockers.push(
            `Section "${page.slug}.${section.id}" includes phone "${propsRecord.phone}" although profile supplied no voice phone.`
          );
        }
        if (
          typeof propsRecord.email === 'string' &&
          propsRecord.email.trim().length > 0 &&
          !suppliedEmail
        ) {
          blockers.push(
            `Section "${page.slug}.${section.id}" includes email "${propsRecord.email}" although profile supplied no email.`
          );
        }
      }
    }
  }

  for (const { path, action } of actions) {
    if (action.type === 'internal-link' && !pageSlugs.has(action.target)) {
      blockers.push(`CTA at ${path} references missing internal page "${action.target}".`);
    }
    if (input.profile) {
      if (action.type === 'tel') {
        const suppliedPhone = input.profile.contact?.phone?.trim();
        if (!suppliedPhone) {
          blockers.push(
            `Phone CTA at ${path} is configured even though customer profile supplied no phone number.`
          );
        }
      }
      if (action.type === 'mailto') {
        const suppliedEmail = input.profile.contact?.email?.trim();
        if (!suppliedEmail) {
          blockers.push(
            `Email CTA at ${path} is configured even though customer profile supplied no email address.`
          );
        }
      }
      if (action.type === 'whatsapp') {
        const rawWa = (input.profile.contact?.whatsapp || input.profile.contact?.phone || '').trim();
        const digitsCheck = validatePhoneNumber(rawWa);
        if (!rawWa || !digitsCheck.valid) {
          blockers.push(
            `WhatsApp CTA at ${path} is configured even though customer profile supplied no WhatsApp or phone number.`
          );
        }
      }
    }
  }

  const qaReport = runWebsiteQa(doc);
  for (const check of qaReport.checks) {
    if (!check.passed) {
      if (check.classification === 'Blocker') {
        blockers.push(`${check.id}: ${check.message}`);
      } else if (check.classification === 'Warning') {
        warnings.push(`${check.id}: ${check.message}`);
      }
    }
  }

  let ssrRendered = false;
  if (!input.skipSsrRender && input.ssrRenderPage && blockers.length === 0) {
    try {
      for (const page of doc.pages) {
        const html = await input.ssrRenderPage(doc, page.slug);
        if (!html || html.trim().length < 40) {
          blockers.push(`Page "${page.slug}" produced empty rendered HTML.`);
        } else {
          renderedPagesHtml[page.slug] = html;
        }
      }
      ssrRendered = blockers.length === 0 && Object.keys(renderedPagesHtml).length === doc.pages.length;
    } catch (err) {
      blockers.push(
        `SSR render failed: ${err instanceof Error ? err.message : 'Unknown component rendering error'}`
      );
      ssrRendered = false;
    }
  }

  const ssrRequirementMet = input.requireSsrRender ? ssrRendered : true;
  const passed = blockers.length === 0 && qaReport.verdict === 'GO' && ssrRequirementMet;

  return {
    ...CompletenessCheckResultSchema.parse({
      passed,
      blockers,
      warnings,
      checkedPageCount: doc.pages.length,
      checkedSectionCount: totalSections,
      ssrRendered,
      qaVerdict: passed ? 'GO' : 'NO-GO',
    }),
    renderedPagesHtml,
  };
}
