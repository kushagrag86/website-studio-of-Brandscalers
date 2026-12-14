'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  type Asset as ProfileAsset,
  BusinessProfile,
  ConversionObjective,
  OperatingModelType,
} from '@/engine/schemas/business-profile';
import { WebsiteDocument } from '@/engine/schemas/website-document';
import { AssetLibraryModal } from '@/components/assets/AssetLibraryModal';
import type { PublicAssetSummary } from '@/lib/assets/types';
import { Archetype, BusinessInference } from '@/engine/schemas/inference';
import { QuestionAnswerMap } from '@/engine/schemas/adaptive-question';
import {
  CONVERSION_OBJECTIVE_OPTIONS,
  getArchetypeRuleDefaults,
  getRecommendedObjectivesForArchetype,
  getRecommendedOperatingModelsForArchetype,
  inferBusinessProfile,
  OPERATING_MODEL_OPTIONS,
} from '@/engine/inference/rules';
import {
  getAdaptiveQuestionsForInference,
  retainCompatibleAnswers,
} from '@/engine/adaptive-questions/catalog';
import {
  buildBusinessProfileFromOnboarding,
  hydrateWizardFromBusinessProfile,
  summarizeProfileCompleteness,
  validateOnboardingAnswers,
} from '@/engine/onboarding/profile-mapper';

export interface GeneratedPayload {
  document: WebsiteDocument;
  isMocked: boolean;
  project?: {
    id: string;
    name: string;
    slug: string;
    businessProfile?: BusinessProfile | null;
    activeDraftRevisionId: string | null;
    publishedRevisionId: string | null;
    status: 'draft' | 'published';
  };
  revision?: {
    id: string;
    versionNumber: number;
    changeSource: string;
    createdAt: string;
    document: WebsiteDocument;
  };
  creditsCharged?: number;
  balance?: number;
}

interface Props {
  isOpen: boolean;
  projectId?: string | null;
  expectedActiveRevisionId?: string | null;
  initialProfile?: BusinessProfile | null;
  onClose: () => void;
  onGenerated: (payload: GeneratedPayload) => void;
  onProfileSaved?: (project: {
    id: string;
    name: string;
    slug: string;
    businessProfile?: BusinessProfile | null;
    activeDraftRevisionId: string | null;
    publishedRevisionId: string | null;
    status: 'draft' | 'published';
  }) => void;
  onSessionExpired?: () => void;
}

export const ARCHETYPE_DISPLAY_NAMES: Record<Archetype, string> = {
  healthcare: '🏥 Healthcare Clinic & Medical Practice',
  restaurant: '☕ Restaurant, Cafe & Food Business',
  catalogue: '🏺 Physical Retail Store & Product Catalogue',
  ecommerce: '🛍️ Ecommerce & Online Storefront',
  'local-service': '🔧 Local Services & Skilled Trades',
  agency: '💼 Digital Agency & B2B Consulting',
  portfolio: '🎨 Creative Portfolio & Studio',
  education: '🎓 Education, Academy & Training',
  hospitality: '🏨 Hospitality, Hotel & Accommodations',
  'event-venue': '🎪 Event Space & Wedding Venue',
  nonprofit: '🤝 Nonprofit & Community Organization',
  'personal-brand': '🎙️ Personal Brand & Executive Coaching',
  'lead-gen': '📊 Professional Advisory & Lead Generation',
  'mixed-other': '⚡ Mixed or Specialized Business',
};

const CATEGORY_SELECTOR_OPTIONS: string[] = [
  'Not sure / Recommend for me',
  'Healthcare Clinic & Medical Practice',
  'Restaurant, Cafe & Food Business',
  'Physical Retail Store / Boutique',
  'Ecommerce / Online Store',
  'Local Service / Home Trades',
  'Digital Agency / B2B Consulting',
  'Creative Portfolio / Photography Studio',
  'Education / Academy / Coaching Center',
  'Hospitality / Hotel / Stay',
  'Event Venue / Wedding Space',
  'Nonprofit / Community Foundation',
  'Personal Brand / Author / Speaker',
  'Professional Advisory / Legal / Accounting',
  'Other / Mixed Business',
];

const EXTRA_PAGE_OPTIONS: Array<{ slug: string; label: string; archetypes?: Archetype[] }> = [
  { slug: 'home', label: '/home (Required)' },
  { slug: 'about', label: '/about' },
  { slug: 'services', label: '/services' },
  { slug: 'contact', label: '/contact' },
  { slug: 'catalogue', label: '/catalogue', archetypes: ['catalogue', 'restaurant', 'mixed-other'] },
  { slug: 'shop', label: '/shop', archetypes: ['ecommerce'] },
  { slug: 'portfolio', label: '/portfolio', archetypes: ['portfolio', 'agency', 'personal-brand'] },
  { slug: 'courses', label: '/courses', archetypes: ['education'] },
  { slug: 'events', label: '/events', archetypes: ['event-venue', 'nonprofit', 'hospitality'] },
  { slug: 'donate', label: '/donate', archetypes: ['nonprofit'] },
];

const STEP_LABELS: Array<{ step: 1 | 2 | 3 | 4 | 5 | 6; title: string }> = [
  { step: 1, title: '1. Business Basics' },
  { step: 2, title: '2. Operating Model' },
  { step: 3, title: '3. Website Objective' },
  { step: 4, title: '4. Business Details' },
  { step: 5, title: '5. Profile Review' },
  { step: 6, title: '6. Website Build' },
];

const CREATE_EMPTY_INFERENCE = (): BusinessInference =>
  inferBusinessProfile({
    businessName: '',
    category: 'Not sure / Recommend for me',
    offerDescription: '',
  });

export const IntakeModal: React.FC<Props> = ({
  isOpen,
  projectId,
  expectedActiveRevisionId,
  initialProfile,
  onClose,
  onGenerated,
  onProfileSaved,
  onSessionExpired,
}) => {
  const initialHydrated = useMemo(
    () => (initialProfile ? hydrateWizardFromBusinessProfile(initialProfile) : null),
    [initialProfile]
  );

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5 | 6>(1);

  // Empty defaults for all customer fields — zero fabricated business data
  const [businessName, setBusinessName] = useState(() => initialHydrated?.businessName ?? '');
  const [category, setCategory] = useState(
    () => initialHydrated?.businessCategory ?? 'Not sure / Recommend for me'
  );
  const [offerDescription, setOfferDescription] = useState(
    () => initialHydrated?.offerDescription ?? ''
  );

  const [inference, setInference] = useState<BusinessInference>(
    () => initialHydrated?.inference ?? CREATE_EMPTY_INFERENCE()
  );
  const [operatingModels, setOperatingModels] = useState<OperatingModelType[]>(
    () => initialHydrated?.operatingModels ?? []
  );
  const [conversionObjectives, setConversionObjectives] = useState<ConversionObjective[]>(
    () => initialHydrated?.conversionObjectives ?? []
  );
  const [answers, setAnswers] = useState<QuestionAnswerMap>(() =>
    initialHydrated
      ? {
          common_style_direction: initialHydrated.designDirection,
          ...initialHydrated.answers,
        }
      : { common_style_direction: 'choose_for_me' }
  );
  const [selectedPages, setSelectedPages] = useState<string[]>(
    () => initialHydrated?.selectedPages ?? ['home', 'about', 'services', 'contact']
  );
  const [designStyle, setDesignStyle] = useState<
    'choose_for_me' | 'local-service' | 'editorial' | 'modern' | 'creative'
  >(() => initialHydrated?.designDirection ?? 'choose_for_me');
  const [selectedAssets, setSelectedAssets] = useState<ProfileAsset[]>(
    () => initialHydrated?.assets ?? []
  );
  const [logoAssetId, setLogoAssetId] = useState<string | undefined>(
    () => initialHydrated?.logoAssetId
  );
  const [intakeAssetPickerTarget, setIntakeAssetPickerTarget] = useState<'logo' | 'photo' | null>(null);

  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [stepError, setStepError] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileSavedNotice, setProfileSavedNotice] = useState<string | null>(null);
  const [allowStaticFallback, setAllowStaticFallback] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMode, setLoadingMode] = useState<'ai' | 'static_fallback' | null>(null);
  const lastOpenSessionKeyRef = useRef<string | null>(null);

  // Hydrate only when opening the modal or switching projects; avoid resetting step when saving in place
  useEffect(() => {
    if (!isOpen) {
      lastOpenSessionKeyRef.current = null;
      return;
    }

    const sessionKey = `${projectId ?? '__new__'}::${initialProfile ? 'hydrated' : 'empty'}`;
    if (lastOpenSessionKeyRef.current !== null && lastOpenSessionKeyRef.current.split('::')[0] === (projectId ?? '__new__')) {
      return;
    }
    lastOpenSessionKeyRef.current = sessionKey;

    setFieldErrors({});
    setStepError(null);
    setProfileSavedNotice(null);
    setStep(1);

    if (initialProfile) {
      const hydrated = hydrateWizardFromBusinessProfile(initialProfile);
      setBusinessName(hydrated.businessName);
      setCategory(hydrated.businessCategory);
      setOfferDescription(hydrated.offerDescription);
      setInference(hydrated.inference);
      setOperatingModels(hydrated.operatingModels);
      setConversionObjectives(hydrated.conversionObjectives);
      setAnswers({
        common_style_direction: hydrated.designDirection,
        ...hydrated.answers,
      });
      setSelectedPages(hydrated.selectedPages);
      setDesignStyle(hydrated.designDirection);
      setSelectedAssets(hydrated.assets);
      setLogoAssetId(hydrated.logoAssetId);
    } else {
      setBusinessName('');
      setCategory('Not sure / Recommend for me');
      setOfferDescription('');
      setInference(CREATE_EMPTY_INFERENCE());
      setOperatingModels([]);
      setConversionObjectives([]);
      setAnswers({ common_style_direction: 'choose_for_me' });
      setSelectedPages(['home', 'about', 'services', 'contact']);
      setDesignStyle('choose_for_me');
      setSelectedAssets([]);
      setLogoAssetId(undefined);
    }
  }, [isOpen, projectId, initialProfile]);

  const activeQuestions = useMemo(
    () =>
      getAdaptiveQuestionsForInference(inference, {
        operatingModels,
        objectives: conversionObjectives,
      }),
    [inference, operatingModels, conversionObjectives]
  );

  const builtProfile = useMemo(() => {
    if (!businessName.trim() || !offerDescription.trim()) {
      return null;
    }
    try {
      return buildBusinessProfileFromOnboarding({
        businessName,
        businessCategory: category,
        offerDescription,
        inference,
        operatingModels,
        conversionObjectives,
        answers,
        selectedPages,
        designDirection: designStyle,
        assets: selectedAssets,
        logoAssetId,
      });
    } catch {
      return null;
    }
  }, [
    businessName,
    category,
    offerDescription,
    inference,
    operatingModels,
    conversionObjectives,
    answers,
    selectedPages,
    designStyle,
    selectedAssets,
    logoAssetId,
  ]);

  const completenessSummary = useMemo(
    () => (builtProfile ? summarizeProfileCompleteness(builtProfile) : null),
    [builtProfile]
  );

  if (!isOpen) return null;

  // Step 1 -> Step 2: Run deterministic business classification & pre-suggest (not lock) models/objectives
  const handleStep1Submit = (e: React.FormEvent) => {
    e.preventDefault();
    setStepError(null);
    const nextErrors: Record<string, string> = {};
    if (businessName.trim().length < 2) {
      nextErrors.businessName = 'Please enter your business name (at least 2 characters).';
    }
    if (offerDescription.trim().length < 8) {
      nextErrors.offerDescription = 'Please briefly describe what your business offers.';
    }
    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setStepError('Please complete your business name and core offering description.');
      return;
    }

    setFieldErrors({});
    const result = inferBusinessProfile({
      businessName: businessName.trim(),
      category,
      offerDescription: offerDescription.trim(),
    });
    setInference(result);

    const recommendedModels =
      operatingModels.length > 0
        ? operatingModels
        : getRecommendedOperatingModelsForArchetype(result.primaryArchetype).slice(0, 2);
    setOperatingModels(recommendedModels);

    const recommendedObjs =
      conversionObjectives.length > 0
        ? conversionObjectives
        : getRecommendedObjectivesForArchetype(
            result.primaryArchetype,
            recommendedModels
          ).slice(0, 1);
    setConversionObjectives(recommendedObjs);

    const nextQuestions = getAdaptiveQuestionsForInference(result, {
      operatingModels: recommendedModels,
      objectives: recommendedObjs,
    });
    setAnswers((prev) => retainCompatibleAnswers(prev, nextQuestions));
    setStep(2);
  };

  // Update category/archetype cleanly without losing compatible answers
  const handleArchetypeOverride = (newArch: Archetype) => {
    const ruleDefaults = getArchetypeRuleDefaults(newArch);
    const updatedInference: BusinessInference = {
      ...inference,
      primaryArchetype: newArch,
      source: 'user_confirmed',
      confidence: 'high',
      likelyGoal: ruleDefaults.likelyGoal,
      customerJourney: ruleDefaults.customerJourney,
      candidatePages: ruleDefaults.candidatePages,
      requiredCapabilities: ruleDefaults.requiredCapabilities,
      recommendedQuestionIds: ruleDefaults.recommendedQuestionIds,
      contradictions: [],
    };
    setInference(updatedInference);

    const suggestedModels = getRecommendedOperatingModelsForArchetype(newArch).slice(0, 2);
    setOperatingModels(suggestedModels);

    const suggestedObjectives = getRecommendedObjectivesForArchetype(
      newArch,
      suggestedModels
    ).slice(0, 1);
    setConversionObjectives(suggestedObjectives);

    const nextQuestions = getAdaptiveQuestionsForInference(updatedInference, {
      operatingModels: suggestedModels,
      objectives: suggestedObjectives,
    });
    setAnswers((prev) => retainCompatibleAnswers(prev, nextQuestions));
  };

  const handleToggleOperatingModel = (model: OperatingModelType) => {
    const exists = operatingModels.includes(model);
    const updated = exists
      ? operatingModels.filter((m) => m !== model)
      : [...operatingModels, model];
    setOperatingModels(updated);

    const nextQuestions = getAdaptiveQuestionsForInference(inference, {
      operatingModels: updated,
      objectives: conversionObjectives,
    });
    setAnswers((prev) => retainCompatibleAnswers(prev, nextQuestions));
  };

  const handleStep2Next = () => {
    setStepError(null);
    if (operatingModels.length === 0) {
      setStepError('Select at least one operating or sales model for your business.');
      return;
    }
    if (conversionObjectives.length === 0) {
      setConversionObjectives(
        getRecommendedObjectivesForArchetype(
          inference.primaryArchetype,
          operatingModels
        ).slice(0, 1)
      );
    }
    setStep(3);
  };

  const handleSelectPrimaryObjective = (obj: ConversionObjective) => {
    setConversionObjectives((prev) => {
      const existingSecondary = prev.slice(1).filter((item) => item !== obj);
      return [obj, ...existingSecondary];
    });
  };

  const handleToggleSecondaryObjective = (obj: ConversionObjective) => {
    setConversionObjectives((prev) => {
      if (prev[0] === obj) return prev;
      return prev.includes(obj) ? prev.filter((item) => item !== obj) : [...prev, obj];
    });
  };

  const handleStep3Next = () => {
    setStepError(null);
    if (conversionObjectives.length === 0) {
      setStepError('Select your primary website conversion objective.');
      return;
    }
    setStep(4);
  };

  const handleAnswerChange = (questionId: string, value: string | boolean | string[]) => {
    setAnswers((prev) => ({ ...prev, [questionId]: value }));
    if (fieldErrors[questionId]) {
      setFieldErrors((prev) => {
        const next = { ...prev };
        delete next[questionId];
        return next;
      });
    }
  };

  const handleStep4Next = () => {
    setStepError(null);
    const validation = validateOnboardingAnswers({
      answers,
      questions: activeQuestions,
      requireRequiredQuestions: true,
    });
    if (!validation.valid) {
      setFieldErrors(validation.fieldErrors);
      setStepError('Please fix the highlighted fields before continuing to review.');
      return;
    }
    setFieldErrors({});
    setStep(5);
  };

  // Optional zero-credit profile save to an existing project
  const handleSaveProfileOnly = async () => {
    if (!projectId || !builtProfile) return;
    setSavingProfile(true);
    setStepError(null);
    setProfileSavedNotice(null);

    try {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          businessProfile: builtProfile,
        }),
      });

      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to save business profile');
      }

      if (data.project) {
        onProfileSaved?.(data.project);
      }
      setProfileSavedNotice('Business profile saved to project (0 credits charged).');
    } catch (err: unknown) {
      setStepError(err instanceof Error ? err.message : 'Unable to save business profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleGenerate = async (mode: 'ai' | 'static_fallback') => {
    if (!builtProfile) {
      setStepError('Business profile is incomplete. Please review previous steps.');
      return;
    }

    setLoading(true);
    setLoadingMode(mode);
    setStepError(null);

    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `build-${crypto.randomUUID()}`
          : `build-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

      const res = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({
          profile: builtProfile,
          idempotencyKey,
          mode,
          allowStaticFallback: mode === 'static_fallback' ? true : allowStaticFallback,
          ...(projectId
            ? {
                projectId,
                ...(expectedActiveRevisionId ? { expectedActiveRevisionId } : {}),
              }
            : {}),
        }),
      });

      if (res.status === 401) {
        onSessionExpired?.();
        return;
      }

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Website generation failed');
      }

      onGenerated({
        document: data.document,
        isMocked: Boolean(data.isMocked),
        project: data.project,
        revision: data.revision,
        creditsCharged:
          typeof data.creditsCharged === 'number' ? data.creditsCharged : undefined,
        balance: typeof data.balance === 'number' ? data.balance : undefined,
      });
      onClose();
    } catch (err: unknown) {
      setStepError(err instanceof Error ? err.message : 'An unexpected error occurred.');
    } finally {
      setLoading(false);
      setLoadingMode(null);
    }
  };

  const recommendedModelsForCurrent = getRecommendedOperatingModelsForArchetype(
    inference.primaryArchetype
  );
  const recommendedObjectivesForCurrent = getRecommendedObjectivesForArchetype(
    inference.primaryArchetype,
    operatingModels
  );
  const availablePageOptions = EXTRA_PAGE_OPTIONS.filter(
    (opt) => !opt.archetypes || opt.archetypes.includes(inference.primaryArchetype)
  );

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: 'rgba(15, 23, 42, 0.88)',
        backdropFilter: 'blur(8px)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-wizard-title"
        style={{
          background: '#1e293b',
          border: '1px solid #334155',
          borderRadius: 12,
          width: '100%',
          maxWidth: 780,
          maxHeight: '92vh',
          overflowY: 'auto',
          boxShadow: '0 25px 50px -12px rgba(0,0,0,0.55)',
          color: '#f8fafc',
        }}
      >
        {/* Header */}
        <div
          style={{
            padding: '18px 24px',
            borderBottom: '1px solid #334155',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div>
            <h2
              id="onboarding-wizard-title"
              style={{ margin: 0, fontSize: '1.2rem', fontWeight: 700, color: '#38bdf8' }}
            >
              Website Studio 2.0 · Business Onboarding
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: '0.82rem', color: '#94a3b8' }}>
              Adaptive 6-step onboarding · Your facts stay verified without fabricated defaults
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close onboarding wizard"
            style={{
              background: 'transparent',
              border: 'none',
              color: '#94a3b8',
              fontSize: '1.25rem',
              cursor: 'pointer',
              padding: 4,
            }}
          >
            ✕
          </button>
        </div>

        {/* 6-Step Progress Bar */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(6, minmax(0, 1fr))',
            background: '#0f172a',
            borderBottom: '1px solid #334155',
            fontSize: '0.72rem',
            fontWeight: 600,
          }}
        >
          {STEP_LABELS.map((item) => {
            const active = step === item.step;
            const completed = step > item.step;
            return (
              <div
                key={item.step}
                style={{
                  padding: '9px 6px',
                  textAlign: 'center',
                  color: active ? '#38bdf8' : completed ? '#34d399' : '#64748b',
                  borderBottom: active ? '2px solid #38bdf8' : '2px solid transparent',
                  whiteSpace: 'nowrap',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                }}
              >
                {item.title}
              </div>
            );
          })}
        </div>

        {/* Step Body */}
        <div style={{ padding: 24 }}>
          {stepError && (
            <div
              role="alert"
              style={{
                padding: '10px 14px',
                marginBottom: 16,
                background: 'rgba(239, 68, 68, 0.14)',
                border: '1px solid #ef4444',
                borderRadius: 6,
                color: '#fca5a5',
                fontSize: '0.84rem',
              }}
            >
              ⚠️ {stepError}
            </div>
          )}

          {/* STEP 1: BUSINESS BASICS */}
          {step === 1 && (
            <form onSubmit={handleStep1Submit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#f8fafc' }}>
                  Step 1 · Business Basics
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                  Start with your real business name, industry category, and core offerings. Leave optional fields blank later if you do not have them ready.
                </p>
              </div>

              <div>
                <label
                  htmlFor="intake-business-name"
                  style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 6 }}
                >
                  Business Name *
                </label>
                <input
                  id="intake-business-name"
                  type="text"
                  required
                  value={businessName}
                  onChange={(e) => setBusinessName(e.target.value)}
                  placeholder="Example: Oakwood Family Dental or Aura Home Goods"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: '#0f172a',
                    border: `1px solid ${fieldErrors.businessName ? '#ef4444' : '#475569'}`,
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: '0.92rem',
                  }}
                />
                {fieldErrors.businessName && (
                  <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#fca5a5' }}>
                    {fieldErrors.businessName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="intake-business-category"
                  style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 6 }}
                >
                  Business Category
                </label>
                <select
                  id="intake-business-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: '#0f172a',
                    border: '1px solid #475569',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: '0.92rem',
                  }}
                >
                  {CATEGORY_SELECTOR_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="intake-offer-description"
                  style={{ display: 'block', fontSize: '0.85rem', fontWeight: 600, marginBottom: 6 }}
                >
                  Core Products, Services or Focus *
                </label>
                <textarea
                  id="intake-offer-description"
                  required
                  rows={3}
                  value={offerDescription}
                  onChange={(e) => setOfferDescription(e.target.value)}
                  placeholder="Example: Custom floral bouquets for weddings and daily walk-in customers, or emergency residential plumbing repairs."
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    background: '#0f172a',
                    border: `1px solid ${fieldErrors.offerDescription ? '#ef4444' : '#475569'}`,
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: '0.92rem',
                    resize: 'vertical',
                  }}
                />
                {fieldErrors.offerDescription && (
                  <p style={{ margin: '4px 0 0', fontSize: '0.78rem', color: '#fca5a5' }}>
                    {fieldErrors.offerDescription}
                  </p>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
                <button
                  type="submit"
                  style={{
                    padding: '10px 22px',
                    background: '#0284c7',
                    color: '#ffffff',
                    border: 'none',
                    borderRadius: 6,
                    fontSize: '0.92rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  Continue to Operating Model →
                </button>
              </div>
            </form>
          )}

          {/* STEP 2: ARCHETYPE + SEPARATE OPERATING MODEL */}
          {step === 2 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div
                style={{
                  background: '#0f172a',
                  border: '1px solid #38bdf8',
                  borderRadius: 8,
                  padding: 14,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                  <span style={{ fontSize: '0.74rem', fontWeight: 700, textTransform: 'uppercase', color: '#38bdf8' }}>
                    Detected Business Archetype ({inference.confidence} confidence)
                  </span>
                  <span style={{ fontSize: '0.74rem', color: '#94a3b8' }}>
                    0 AI credits used
                  </span>
                </div>
                <p style={{ margin: '0 0 8px', fontSize: '1.05rem', fontWeight: 700 }}>
                  {ARCHETYPE_DISPLAY_NAMES[inference.primaryArchetype]}
                </p>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#cbd5e1' }}>
                  {inference.customerJourney}
                </p>
                {inference.contradictions.length > 0 && (
                  <p style={{ margin: '8px 0 0', fontSize: '0.8rem', color: '#fbbf24' }}>
                    ⚠️ Note: {inference.contradictions[0]}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="intake-archetype-select"
                  style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6, color: '#cbd5e1' }}
                >
                  Confirm or Adjust Business Archetype
                </label>
                <select
                  id="intake-archetype-select"
                  value={inference.primaryArchetype}
                  onChange={(e) => handleArchetypeOverride(e.target.value as Archetype)}
                  style={{
                    width: '100%',
                    padding: '9px 12px',
                    background: '#0f172a',
                    border: '1px solid #475569',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: '0.9rem',
                  }}
                >
                  {Object.entries(ARCHETYPE_DISPLAY_NAMES).map(([arch, label]) => (
                    <option key={arch} value={arch}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div style={{ marginBottom: 8 }}>
                  <span style={{ display: 'block', fontSize: '0.86rem', fontWeight: 600, color: '#f8fafc' }}>
                    How does your business actually operate or sell? (Select all that apply) *
                  </span>
                  <span style={{ fontSize: '0.78rem', color: '#94a3b8' }}>
                    Business category and operating model are independent — e.g., a retail store can run a showcase catalogue or WhatsApp enquiries without online checkout.
                  </span>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8 }}>
                  {OPERATING_MODEL_OPTIONS.map((opt) => {
                    const checked = operatingModels.includes(opt.value);
                    const recommended = recommendedModelsForCurrent.includes(opt.value);
                    return (
                      <label
                        key={opt.value}
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 8,
                          padding: 10,
                          borderRadius: 6,
                          border: `1px solid ${checked ? '#38bdf8' : '#334155'}`,
                          background: checked ? 'rgba(56, 189, 248, 0.1)' : '#0f172a',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleOperatingModel(opt.value)}
                          style={{ marginTop: 3 }}
                        />
                        <div>
                          <div style={{ fontSize: '0.84rem', fontWeight: 600, color: '#f8fafc' }}>
                            {opt.label}{' '}
                            {recommended && (
                              <span style={{ fontSize: '0.7rem', color: '#34d399', marginLeft: 4 }}>
                                Recommended
                              </span>
                            )}
                          </div>
                          <div style={{ fontSize: '0.76rem', color: '#94a3b8' }}>
                            {opt.description}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
                <button
                  type="button"
                  onClick={() => { setStepError(null); setStep(1); }}
                  style={{ padding: '8px 18px', background: '#334155', color: '#f8fafc', border: 'none', borderRadius: 6, fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  ← Back
                </button>
                <button
                  type="button"
                  onClick={handleStep2Next}
                  style={{ padding: '10px 22px', background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: 6, fontSize: '0.92rem', fontWeight: 600, cursor: 'pointer' }}
                >
                  Continue to Website Objective →
                </button>
              </div>
            </div>
          )}

          {/* STEP 3: CONVERSION OBJECTIVE */}
          {step === 3 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#f8fafc' }}>
                  Step 3 · Website Conversion Objective
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                  Choose the single primary action visitors should take on your website, plus any optional secondary actions.
                </p>
              </div>

              <div>
                <span style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 8, color: '#cbd5e1' }}>
                  Primary Conversion Objective *
                </span>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
                  {CONVERSION_OBJECTIVE_OPTIONS.map((opt) => {
                    const isPrimary = conversionObjectives[0] === opt.value;
                    const recommended = recommendedObjectivesForCurrent.includes(opt.value);
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => handleSelectPrimaryObjective(opt.value)}
                        style={{
                          textAlign: 'left',
                          padding: 10,
                          borderRadius: 6,
                          border: `1px solid ${isPrimary ? '#38bdf8' : '#334155'}`,
                          background: isPrimary ? 'rgba(56, 189, 248, 0.14)' : '#0f172a',
                          color: '#f8fafc',
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ fontSize: '0.84rem', fontWeight: 600 }}>
                          {isPrimary ? '● ' : '○ '}
                          {opt.label}
                        </div>
                        <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginTop: 2 }}>
                          {opt.description}
                          {recommended ? ' · Recommended fit' : ''}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span style={{ display: 'block', fontSize: '0.84rem', fontWeight: 600, marginBottom: 6, color: '#cbd5e1' }}>
                  Secondary Objectives (Optional)
                </span>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {CONVERSION_OBJECTIVE_OPTIONS.filter(
                    (opt) => opt.value !== conversionObjectives[0]
                  ).map((opt) => {
                    const checked = conversionObjectives.includes(opt.value);
                    return (
                      <label
                        key={opt.value}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 6,
                          padding: '6px 10px',
                          borderRadius: 6,
                          border: `1px solid ${checked ? '#34d399' : '#334155'}`,
                          background: checked ? 'rgba(52, 211, 153, 0.12)' : '#0f172a',
                          fontSize: '0.8rem',
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => handleToggleSecondaryObjective(opt.value)}
                        />
                        {opt.label}
                      </label>
                    );
                  })}
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
                <button
                  type="button"
                  onClick={() => { setStepError(null); setStep(2); }}
                  style={{ padding: '8px 18px', background: '#334155', color: '#f8fafc', border: 'none', borderRadius: 6, fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  ← Back
                </button>
                <button
                  type="button"
                  onClick={handleStep3Next}
                  style={{ padding: '10px 22px', background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: 6, fontSize: '0.92rem', fontWeight: 600, cursor: 'pointer' }}
                >
                  Continue to Business Details →
                </button>
              </div>
            </div>
          )}

          {/* STEP 4: ADAPTIVE QUESTIONS */}
          {step === 4 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#f8fafc' }}>
                  Step 4 · Relevant Business Details ({activeQuestions.length} Questions)
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                  Questions are tailored to your business category and operating model. Leave optional fields blank if you do not have them — nothing will be fabricated.
                </p>
              </div>

              {activeQuestions.map((q) => {
                const err = fieldErrors[q.id];
                const value = answers[q.id] ?? '';

                return (
                  <div
                    key={q.id}
                    style={{
                      background: '#0f172a',
                      padding: 14,
                      borderRadius: 8,
                      border: `1px solid ${err ? '#ef4444' : '#334155'}`,
                    }}
                  >
                    <label
                      htmlFor={`q-${q.id}`}
                      style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.86rem', fontWeight: 600, marginBottom: 4 }}
                    >
                      <span>{q.label}</span>
                      <span style={{ fontSize: '0.72rem', color: q.required ? '#38bdf8' : '#94a3b8' }}>
                        {q.required ? 'Required' : 'Optional'}
                      </span>
                    </label>
                    {q.explanation && (
                      <p style={{ margin: '0 0 8px', fontSize: '0.78rem', color: '#94a3b8' }}>
                        {q.explanation}
                      </p>
                    )}

                    {(q.type === 'text' || q.type === 'url') && (
                      <input
                        id={`q-${q.id}`}
                        type={q.type === 'url' ? 'url' : 'text'}
                        value={String(value)}
                        onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                        placeholder={q.placeholder ?? ''}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: '#1e293b',
                          border: '1px solid #475569',
                          borderRadius: 6,
                          color: '#f8fafc',
                          fontSize: '0.88rem',
                        }}
                      />
                    )}

                    {q.type === 'textarea' && (
                      <textarea
                        id={`q-${q.id}`}
                        rows={3}
                        value={String(value)}
                        onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                        placeholder={q.placeholder ?? ''}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: '#1e293b',
                          border: '1px solid #475569',
                          borderRadius: 6,
                          color: '#f8fafc',
                          fontSize: '0.88rem',
                          resize: 'vertical',
                        }}
                      />
                    )}

                    {q.type === 'select' && q.options && (
                      <select
                        id={`q-${q.id}`}
                        value={String(value)}
                        onChange={(e) => handleAnswerChange(q.id, e.target.value)}
                        style={{
                          width: '100%',
                          padding: '8px 10px',
                          background: '#1e293b',
                          border: '1px solid #475569',
                          borderRadius: 6,
                          color: '#f8fafc',
                          fontSize: '0.88rem',
                        }}
                      >
                        <option value="">-- Leave unspecified --</option>
                        {q.options.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    )}

                    {q.type === 'radio' && q.options && (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {q.options.map((opt) => (
                          <label
                            key={opt.value}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: '0.84rem',
                              color: '#e2e8f0',
                              cursor: 'pointer',
                            }}
                          >
                            <input
                              type="radio"
                              name={`q-${q.id}`}
                              checked={String(value) === opt.value}
                              onChange={() => handleAnswerChange(q.id, opt.value)}
                            />
                            {opt.label}
                          </label>
                        ))}
                      </div>
                    )}

                    {q.type === 'multiselect' && q.options && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {q.options.map((opt) => {
                          const selectedArr = Array.isArray(value)
                            ? value.map(String)
                            : typeof value === 'string' && value.trim()
                              ? value.split(',').map((s) => s.trim())
                              : [];
                          const isChecked = selectedArr.includes(opt.value);
                          return (
                            <label
                              key={opt.value}
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: 6,
                                padding: '5px 10px',
                                borderRadius: 6,
                                border: `1px solid ${isChecked ? '#38bdf8' : '#475569'}`,
                                background: isChecked ? 'rgba(56, 189, 248, 0.14)' : '#1e293b',
                                fontSize: '0.82rem',
                                cursor: 'pointer',
                              }}
                            >
                              <input
                                type="checkbox"
                                checked={isChecked}
                                onChange={() => {
                                  const next = isChecked
                                    ? selectedArr.filter((v) => v !== opt.value)
                                    : [...selectedArr, opt.value];
                                  handleAnswerChange(q.id, next);
                                }}
                              />
                              {opt.label}
                            </label>
                          );
                        })}
                      </div>
                    )}

                    {err && (
                      <p style={{ margin: '6px 0 0', fontSize: '0.78rem', color: '#fca5a5' }}>
                        {err}
                      </p>
                    )}
                  </div>
                );
              })}

              {/* Optional Brand Logo & Photos Attachment (0 AI Credits) */}
              <div
                style={{
                  background: '#0f172a',
                  padding: 14,
                  borderRadius: 8,
                  border: '1px solid #334155',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.86rem', fontWeight: 600 }}>
                    Brand Logo & Real Business Photos
                  </span>
                  <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Optional · 0 Credits</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.78rem', color: '#94a3b8' }}>
                  Attach your logo or real business photography from your asset library. No stock or placeholder images are invented if left blank.
                </p>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  <button
                    type="button"
                    onClick={() => setIntakeAssetPickerTarget('logo')}
                    style={{ background: '#1e293b', color: '#bae6fd', border: '1px solid #0284c7', borderRadius: 6, padding: '6px 12px', fontSize: '0.8rem', cursor: 'pointer' }}
                  >
                    {logoAssetId ? '↻ Change Brand Logo' : '+ Attach Brand Logo'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setIntakeAssetPickerTarget('photo')}
                    style={{ background: '#1e293b', color: '#bae6fd', border: '1px solid #334155', borderRadius: 6, padding: '6px 12px', fontSize: '0.8rem', cursor: 'pointer' }}
                  >
                    + Add Business Photo ({selectedAssets.filter((a) => a.kind === 'photo').length})
                  </button>
                </div>

                {selectedAssets.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {selectedAssets.map((item) => (
                      <div
                        key={item.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 8,
                          background: '#1e293b',
                          border: '1px solid #334155',
                          borderRadius: 6,
                          padding: '4px 8px',
                          fontSize: '0.76rem',
                        }}
                      >
                        {item.assetId && (
                          /* eslint-disable-next-line @next/next/no-img-element */
                          <img
                            src={`/api/assets/${encodeURIComponent(item.assetId)}/content?variant=thumb`}
                            alt={item.alt || item.kind}
                            style={{ width: 28, height: 28, objectFit: 'cover', borderRadius: 4 }}
                          />
                        )}
                        <span>
                          {item.kind === 'logo' ? 'Logo' : 'Photo'}
                          {item.alt ? `: ${item.alt.slice(0, 20)}` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedAssets((prev) => prev.filter((a) => a.id !== item.id));
                            if (item.kind === 'logo' && item.assetId === logoAssetId) {
                              setLogoAssetId(undefined);
                            }
                          }}
                          style={{ background: 'none', border: 'none', color: '#fca5a5', cursor: 'pointer', fontSize: '0.8rem' }}
                        >
                          ✕
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {intakeAssetPickerTarget && (
                <AssetLibraryModal
                  isOpen={true}
                  mode="select"
                  projectId={projectId ?? null}
                  defaultCategory={intakeAssetPickerTarget === 'logo' ? 'logo' : 'photo'}
                  title={
                    intakeAssetPickerTarget === 'logo'
                      ? 'Attach Business Logo'
                      : 'Add Business Photo'
                  }
                  onClose={() => setIntakeAssetPickerTarget(null)}
                  onSelectAsset={(asset: PublicAssetSummary) => {
                    if (intakeAssetPickerTarget === 'logo') {
                      setLogoAssetId(asset.id);
                      setSelectedAssets((prev) => [
                        ...prev.filter((a) => a.kind !== 'logo'),
                        {
                          id: `logo-${asset.id}`,
                          assetId: asset.id,
                          kind: 'logo',
                          source: 'user',
                          alt: (asset.altText || asset.displayName).slice(0, 200),
                        },
                      ]);
                    } else {
                      setSelectedAssets((prev) => {
                        if (prev.some((a) => a.assetId === asset.id)) return prev;
                        return [
                          ...prev,
                          {
                            id: `photo-${asset.id}`,
                            assetId: asset.id,
                            kind: 'photo',
                            source: 'user',
                            alt: (asset.altText || asset.displayName).slice(0, 200),
                          },
                        ];
                      });
                    }
                    setIntakeAssetPickerTarget(null);
                  }}
                />
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => { setStepError(null); setStep(3); }}
                  style={{ padding: '8px 18px', background: '#334155', color: '#f8fafc', border: 'none', borderRadius: 6, fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  ← Back
                </button>
                <button
                  type="button"
                  onClick={handleStep4Next}
                  style={{ padding: '10px 22px', background: '#0284c7', color: '#ffffff', border: 'none', borderRadius: 6, fontSize: '0.92rem', fontWeight: 600, cursor: 'pointer' }}
                >
                  Review Business Profile →
                </button>
              </div>
            </div>
          )}

          {/* STEP 5: PROFILE REVIEW & TRANSPARENCY */}
          {step === 5 && builtProfile && completenessSummary && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#f8fafc' }}>
                  Step 5 · Review Business Profile
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                  Review customer-supplied details and confirmed preferences before generating. Missing optional items stay omitted so the builder never invents fake phone numbers, hours, or testimonials.
                </p>
              </div>

              <div
                style={{
                  background: '#0f172a',
                  border: '1px solid #334155',
                  borderRadius: 8,
                  padding: 14,
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#34d399', textTransform: 'uppercase', marginBottom: 6 }}>
                    Supplied Customer Facts
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: '0.82rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {completenessSummary.suppliedFields.map((item) => (
                      <li key={item.key}>
                        <strong>{item.label}:</strong> {item.value}
                      </li>
                    ))}
                  </ul>
                </div>

                <div>
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#38bdf8', textTransform: 'uppercase', marginBottom: 6 }}>
                    Confirmed Operating Architecture
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: '0.82rem', color: '#cbd5e1', display: 'flex', flexDirection: 'column', gap: 4 }}>
                    {completenessSummary.confirmedFields.map((item) => (
                      <li key={item.key}>
                        <strong>{item.label}:</strong> {item.value}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>

              {completenessSummary.missingOptionalFields.length > 0 && (
                <div
                  style={{
                    background: '#0f172a',
                    border: '1px solid #475569',
                    borderRadius: 8,
                    padding: 12,
                  }}
                >
                  <div style={{ fontSize: '0.75rem', fontWeight: 700, color: '#fbbf24', textTransform: 'uppercase', marginBottom: 4 }}>
                    Omitted Optional Details (Will Not Be Fabricated)
                  </div>
                  <ul style={{ margin: 0, paddingLeft: 16, fontSize: '0.8rem', color: '#94a3b8', display: 'flex', flexDirection: 'column', gap: 2 }}>
                    {completenessSummary.missingOptionalFields.map((item) => (
                      <li key={item.key}>
                        <strong>{item.label}:</strong> {item.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Page Structure & Design Style Controls */}
              <div style={{ background: '#0f172a', border: '1px solid #334155', padding: 14, borderRadius: 8 }}>
                <span style={{ display: 'block', fontSize: '0.84rem', color: '#94a3b8', marginBottom: 8 }}>
                  Website Pages Included
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {availablePageOptions.map((opt) => {
                    const isSelected = selectedPages.includes(opt.slug);
                    return (
                      <button
                        key={opt.slug}
                        type="button"
                        onClick={() => {
                          if (opt.slug === 'home') return;
                          setSelectedPages(
                            isSelected
                              ? selectedPages.filter((p) => p !== opt.slug)
                              : [...selectedPages, opt.slug]
                          );
                        }}
                        style={{
                          padding: '4px 10px',
                          borderRadius: 4,
                          border: '1px solid #475569',
                          background: isSelected ? '#0284c7' : '#1e293b',
                          color: '#f8fafc',
                          fontSize: '0.8rem',
                          cursor: opt.slug === 'home' ? 'default' : 'pointer',
                        }}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                <label
                  htmlFor="intake-design-style"
                  style={{ display: 'block', fontSize: '0.84rem', color: '#94a3b8', marginBottom: 6 }}
                >
                  Visual Design Preset
                </label>
                <select
                  id="intake-design-style"
                  value={designStyle}
                  onChange={(e) =>
                    setDesignStyle(
                      e.target.value as
                        | 'choose_for_me'
                        | 'local-service'
                        | 'editorial'
                        | 'modern'
                        | 'creative'
                    )
                  }
                  style={{
                    width: '100%',
                    padding: '8px 12px',
                    background: '#1e293b',
                    border: '1px solid #475569',
                    borderRadius: 6,
                    color: '#f8fafc',
                    fontSize: '0.88rem',
                  }}
                >
                  <option value="choose_for_me">✨ Auto-Match Business Category</option>
                  <option value="local-service">🏥 Warm Service / Clinic Trust</option>
                  <option value="editorial">📖 Editorial Boutique Luxury</option>
                  <option value="modern">💼 Modern Precision Corporate</option>
                  <option value="creative">🎨 Creative Bold Studio</option>
                </select>
              </div>

              {profileSavedNotice && (
                <div style={{ padding: 10, background: '#022c22', border: '1px solid #059669', borderRadius: 6, color: '#a7f3d0', fontSize: '0.84rem' }}>
                  ✓ {profileSavedNotice}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
                <button
                  type="button"
                  onClick={() => { setStepError(null); setStep(4); }}
                  style={{ padding: '8px 18px', background: '#334155', color: '#f8fafc', border: 'none', borderRadius: 6, fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  ← Back to Details
                </button>
                <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                  {projectId && (
                    <button
                      type="button"
                      onClick={handleSaveProfileOnly}
                      disabled={savingProfile}
                      style={{
                        padding: '9px 16px',
                        background: '#334155',
                        color: '#e2e8f0',
                        border: '1px solid #475569',
                        borderRadius: 6,
                        fontSize: '0.86rem',
                        fontWeight: 600,
                        cursor: savingProfile ? 'not-allowed' : 'pointer',
                      }}
                    >
                      {savingProfile ? 'Saving Profile...' : '💾 Save Profile Only (0 credits)'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => { setStepError(null); setStep(6); }}
                    style={{
                      padding: '10px 22px',
                      background: '#0284c7',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 6,
                      fontSize: '0.92rem',
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Continue to Website Generation →
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STEP 6: CONTINUE TO WEBSITE GENERATION */}
          {step === 6 && builtProfile && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <h3 style={{ margin: '0 0 4px', fontSize: '1.05rem', color: '#f8fafc' }}>
                  Step 6 · Ready to Generate Website
                </h3>
                <p style={{ margin: 0, fontSize: '0.84rem', color: '#94a3b8' }}>
                  {builtProfile.businessName} ({ARCHETYPE_DISPLAY_NAMES[inference.primaryArchetype]}) · {builtProfile.servicesOrProducts.length} customer-provided offering(s) · {builtProfile.requiredPages.length} page(s)
                </p>
              </div>

              <div style={{ background: '#022c22', border: '1px solid #059669', padding: 14, borderRadius: 8, fontSize: '0.85rem', color: '#a7f3d0' }}>
                🛡️ <strong>Approved Billing Policy:</strong> A successful AI website build charges <strong>250 credits</strong>. If AI generation fails, <strong>0 credits</strong> are charged. Static reusable-template builds cost <strong>0 credits</strong>.
              </div>

              <label
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '10px 12px',
                  background: '#0f172a',
                  border: '1px solid #334155',
                  borderRadius: 6,
                  fontSize: '0.83rem',
                  color: '#cbd5e1',
                  cursor: 'pointer',
                }}
              >
                <input
                  type="checkbox"
                  checked={allowStaticFallback}
                  onChange={(e) => setAllowStaticFallback(e.target.checked)}
                />
                Automatically fall back to a free static reusable template (0 credits) if AI generation cannot complete
              </label>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => { setStepError(null); setStep(5); }}
                  disabled={loading}
                  style={{ padding: '8px 18px', background: '#334155', color: '#f8fafc', border: 'none', borderRadius: 6, fontSize: '0.9rem', cursor: 'pointer' }}
                >
                  ← Back to Review
                </button>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={() => handleGenerate('static_fallback')}
                    disabled={loading}
                    style={{
                      padding: '10px 18px',
                      background: '#334155',
                      color: '#e2e8f0',
                      border: '1px solid #475569',
                      borderRadius: 6,
                      fontSize: '0.88rem',
                      fontWeight: 600,
                      cursor: loading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {loading && loadingMode === 'static_fallback'
                      ? '⏳ Building Static Template...'
                      : '🧱 Use Static Template (0 credits)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleGenerate('ai')}
                    disabled={loading}
                    style={{
                      padding: '10px 22px',
                      background: loading ? '#475569' : '#0284c7',
                      color: '#ffffff',
                      border: 'none',
                      borderRadius: 6,
                      fontSize: '0.95rem',
                      fontWeight: 700,
                      cursor: loading ? 'not-allowed' : 'pointer',
                    }}
                  >
                    {loading && loadingMode === 'ai'
                      ? '⏳ Generating AI Website...'
                      : '🚀 Generate AI Website (250 credits)'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
