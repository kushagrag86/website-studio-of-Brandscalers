'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { WebsiteRenderer } from '../engine/renderer/WebsiteRenderer';
import {
  extractAssetIdsFromWebsiteDocument,
  WebsiteDocument,
  SafeAction,
} from '../engine/schemas/website-document';
import { BusinessProfile } from '../engine/schemas/business-profile';
import { DESIGN_PRESETS } from '../engine/design/presets';
import { AuthScreen } from '@/components/auth/AuthScreen';
import { IntakeModal } from '@/components/intake/IntakeModal';
import { SectionEditor } from '@/components/editor/SectionEditor';
import { QaPanel } from '@/components/qa/QaPanel';
import { ExportModal } from '@/components/export/ExportModal';
import { PublishModal } from '@/components/export/PublishModal';
import { AssetLibraryModal } from '@/components/assets/AssetLibraryModal';

type ViewportMode = '1440' | '768' | '390' | '360';
type SaveStatus = 'idle' | 'dirty' | 'saving' | 'saved' | 'error';

interface SessionUser {
  id: string;
  email: string;
  emailVerified: boolean;
}

interface WorkspaceProjectSummary {
  id: string;
  name: string;
  slug: string;
  businessProfile?: BusinessProfile | null;
  status: 'draft' | 'published';
  activeDraftRevisionId: string | null;
  publishedRevisionId: string | null;
  updatedAt?: string;
}

interface WorkspaceRevisionSummary {
  id: string;
  versionNumber: number;
  changeSource: string;
  createdAt: string;
  document: WebsiteDocument;
}

export default function BuilderPage() {
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authConfigured, setAuthConfigured] = useState(true);
  const [user, setUser] = useState<SessionUser | null>(null);
  const [credits, setCredits] = useState<number | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [projects, setProjects] = useState<WorkspaceProjectSummary[]>([]);
  const [activeProject, setActiveProject] = useState<WorkspaceProjectSummary | null>(null);
  const [activeRevision, setActiveRevision] = useState<WorkspaceRevisionSummary | null>(null);
  const [revisions, setRevisions] = useState<WorkspaceRevisionSummary[]>([]);
  const [currentDoc, setCurrentDoc] = useState<WebsiteDocument | null>(null);
  const [loadingProjects, setLoadingProjects] = useState(false);

  const [activeSlug, setActiveSlug] = useState<string>('home');
  const [viewport, setViewport] = useState<ViewportMode>('1440');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const [saveStatus, setSaveStatus] = useState<SaveStatus>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [newProjectName, setNewProjectName] = useState('');
  const [creatingProject, setCreatingProject] = useState(false);

  // Modals & Panels state
  const [isIntakeOpen, setIsIntakeOpen] = useState(false);
  const [intakeTargetMode, setIntakeTargetMode] = useState<'new' | 'project'>('new');
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [isQaOpen, setIsQaOpen] = useState(false);
  const [isExportOpen, setIsExportOpen] = useState(false);
  const [isPublishOpen, setIsPublishOpen] = useState(false);
  const [isAssetLibraryOpen, setIsAssetLibraryOpen] = useState(false);

  // Refs for debounced sequential revision saves without losing concurrent edits
  const activeProjectIdRef = useRef<string | null>(null);
  const activeRevisionIdRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSaveRef = useRef<{
    projectId: string;
    doc: WebsiteDocument;
    changeSource: 'manual_edit' | 'restore';
  } | null>(null);
  const savingLockRef = useRef(false);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(null), 4000);
  }, []);

  const handleSessionExpired = useCallback(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    pendingSaveRef.current = null;
    setUser(null);
    setCredits(null);
    setProjects([]);
    setActiveProject(null);
    setActiveRevision(null);
    setRevisions([]);
    setCurrentDoc(null);
    activeProjectIdRef.current = null;
    activeRevisionIdRef.current = null;
    setSaveStatus('idle');
    setSaveError(null);
    setIsIntakeOpen(false);
    setIsEditorOpen(false);
    setIsQaOpen(false);
    setIsExportOpen(false);
    setIsPublishOpen(false);
    setIsAssetLibraryOpen(false);
    setAuthNotice('Your session has expired or was signed out. Please sign in again.');
  }, []);

  const loadProjectDetail = useCallback(
    async (projectId: string) => {
      const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, {
        credentials: 'same-origin',
      });
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Unable to load project.');
      }

      const loadedProject = data.project as WorkspaceProjectSummary;
      const loadedRevision = (data.activeRevision as WorkspaceRevisionSummary | null) ?? null;
      const loadedRevisions = (data.revisions as WorkspaceRevisionSummary[]) ?? [];

      setActiveProject(loadedProject);
      setActiveRevision(loadedRevision);
      setRevisions(loadedRevisions);
      activeProjectIdRef.current = loadedProject.id;
      activeRevisionIdRef.current = loadedRevision?.id ?? loadedProject.activeDraftRevisionId ?? null;

      if (loadedRevision?.document) {
        setCurrentDoc(loadedRevision.document);
        setActiveSlug(loadedRevision.document.pages[0]?.slug || 'home');
        setSaveStatus('saved');
      } else {
        setCurrentDoc(null);
        setSaveStatus('idle');
      }
      setSaveError(null);
    },
    [handleSessionExpired]
  );

  const loadWorkspaceData = useCallback(async () => {
    setLoadingProjects(true);
    try {
      const [projRes, creditsRes] = await Promise.all([
        fetch('/api/projects', { credentials: 'same-origin' }),
        fetch('/api/credits', { credentials: 'same-origin' }),
      ]);

      if (projRes.status === 401 || creditsRes.status === 401) {
        handleSessionExpired();
        return;
      }

      const projData = await projRes.json();
      const creditsData = await creditsRes.json();

      if (creditsRes.ok && creditsData.success) {
        setCredits(creditsData.balance);
      }

      if (projRes.ok && projData.success) {
        const list = (projData.projects as WorkspaceProjectSummary[]) ?? [];
        setProjects(list);
        if (list.length > 0) {
          await loadProjectDetail(list[0].id);
        } else {
          // New authenticated customers start cleanly without loading clinic demo data as their own site
          setActiveProject(null);
          setActiveRevision(null);
          setRevisions([]);
          setCurrentDoc(null);
          activeProjectIdRef.current = null;
          activeRevisionIdRef.current = null;
          setSaveStatus('idle');
        }
      }
    } catch {
      showToast('Unable to refresh workspace projects.');
    } finally {
      setLoadingProjects(false);
    }
  }, [handleSessionExpired, loadProjectDetail, showToast]);

  const checkSessionAndBoot = useCallback(async () => {
    setSessionLoading(true);
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get('authError') === 'verification_failed') {
        setAuthNotice('Email verification or recovery link expired or was invalid. Please sign in or request a new link.');
      }

      const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
      const data = await res.json();
      setAuthConfigured(Boolean(data.authConfigured));

      if (res.ok && data.success && data.authenticated && data.user) {
        setUser(data.user);
        setCredits(typeof data.credits === 'number' ? data.credits : 0);
        setAuthNotice(null);
        await loadWorkspaceData();
      } else {
        setUser(null);
        setCredits(null);
      }
    } catch {
      setUser(null);
    } finally {
      setSessionLoading(false);
    }
  }, [loadWorkspaceData]);

  useEffect(() => {
    checkSessionAndBoot();
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [checkSessionAndBoot]);

  const flushPendingSave = useCallback(async () => {
    if (savingLockRef.current) return;
    const pending = pendingSaveRef.current;
    if (!pending) return;

    savingLockRef.current = true;
    setSaveStatus('saving');
    setSaveError(null);

    try {
      while (pendingSaveRef.current) {
        const currentBatch = pendingSaveRef.current;
        pendingSaveRef.current = null;

        const res = await fetch(
          `/api/projects/${encodeURIComponent(currentBatch.projectId)}/revisions`,
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({
              document: currentBatch.doc,
              changeSource: currentBatch.changeSource,
              expectedActiveRevisionId: activeRevisionIdRef.current,
            }),
          }
        );

        if (res.status === 401) {
          handleSessionExpired();
          return;
        }

        const data = await res.json();
        if (!res.ok || !data.success || !data.revision) {
          throw new Error(data.error || 'Failed to persist website draft.');
        }

        const savedRev = data.revision as WorkspaceRevisionSummary;
        activeRevisionIdRef.current = savedRev.id;
        setActiveRevision(savedRev);
        if (data.project) {
          setActiveProject(data.project);
          setProjects((prev) =>
            prev.map((p) => (p.id === data.project.id ? data.project : p))
          );
        }
        setRevisions((prev) => [savedRev, ...prev.filter((r) => r.id !== savedRev.id)]);
      }

      setSaveStatus('saved');
    } catch (err: any) {
      setSaveStatus('error');
      setSaveError(err?.message || 'Save failed. Your changes have not been persisted.');
    } finally {
      savingLockRef.current = false;
    }
  }, [handleSessionExpired]);

  const scheduleDraftSave = useCallback(
    (nextDoc: WebsiteDocument, changeSource: 'manual_edit' | 'restore' = 'manual_edit') => {
      const projectId = activeProjectIdRef.current;
      if (!projectId) {
        setSaveStatus('dirty');
        setSaveError('Create or select a project before saving changes.');
        return;
      }

      pendingSaveRef.current = { projectId, doc: nextDoc, changeSource };
      setSaveStatus('dirty');
      setSaveError(null);

      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      debounceTimerRef.current = setTimeout(() => {
        flushPendingSave();
      }, 750);
    },
    [flushPendingSave]
  );

  const handleManualSaveNow = async () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    if (!pendingSaveRef.current && currentDoc && activeProjectIdRef.current) {
      pendingSaveRef.current = {
        projectId: activeProjectIdRef.current,
        doc: currentDoc,
        changeSource: 'manual_edit',
      };
    }
    await flushPendingSave();
  };

  const handleCreateBlankProject = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newProjectName.trim();
    if (!trimmed) return;

    setCreatingProject(true);
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ name: trimmed }),
      });
      if (res.status === 401) {
        handleSessionExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.success || !data.project) {
        throw new Error(data.error || 'Unable to create project.');
      }

      const created = data.project as WorkspaceProjectSummary;
      setProjects((prev) => [created, ...prev]);
      setActiveProject(created);
      setActiveRevision(null);
      setRevisions([]);
      setCurrentDoc(null);
      activeProjectIdRef.current = created.id;
      activeRevisionIdRef.current = null;
      setNewProjectName('');
      setSaveStatus('idle');
      setSaveError(null);
      showToast(`Created project "${created.name}". Click "New AI Build" to generate its website.`);
    } catch (err: any) {
      showToast(err?.message || 'Failed to create project.');
    } finally {
      setCreatingProject(false);
    }
  };

  const handleLogout = async () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    pendingSaveRef.current = null;
    await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
    setUser(null);
    setCredits(null);
    setProjects([]);
    setActiveProject(null);
    setActiveRevision(null);
    setRevisions([]);
    setCurrentDoc(null);
    activeProjectIdRef.current = null;
    activeRevisionIdRef.current = null;
    setSaveStatus('idle');
    setSaveError(null);
  };

  const handleAction = (action: SafeAction) => {
    if (action.type === 'internal-link') {
      setActiveSlug(action.target);
      showToast(`Navigated to page: /${action.target}`);
    } else if (action.type === 'tel') {
      showToast(`Phone action triggered: ${action.target}`);
    } else if (action.type === 'mailto') {
      showToast(`Email action triggered: ${action.target}`);
    } else {
      showToast(`Action dispatched: [${action.type}] -> ${action.target}`);
    }
  };

  const handlePresetChange = (presetName: string) => {
    if (!currentDoc) return;
    const tokens = DESIGN_PRESETS[presetName];
    if (!tokens) return;
    const updatedDoc: WebsiteDocument = {
      ...currentDoc,
      design: {
        ...currentDoc.design,
        preset: presetName,
        tokens,
      },
    };
    setCurrentDoc(updatedDoc);
    scheduleDraftSave(updatedDoc, 'manual_edit');
    showToast(`Applied design preset: ${presetName}`);
  };

  const handleDocumentGenerated = (payload: {
    document: WebsiteDocument;
    isMocked: boolean;
    project?: WorkspaceProjectSummary;
    revision?: WorkspaceRevisionSummary;
    creditsCharged?: number;
    balance?: number;
  }) => {
    setCurrentDoc(payload.document);
    setActiveSlug(payload.document.pages[0]?.slug || 'home');
    if (typeof payload.balance === 'number') {
      setCredits(payload.balance);
    }
    if (payload.project) {
      setActiveProject(payload.project);
      activeProjectIdRef.current = payload.project.id;
      setProjects((prev) => [
        payload.project!,
        ...prev.filter((p) => p.id !== payload.project!.id),
      ]);
    }
    if (payload.revision) {
      setActiveRevision(payload.revision);
      activeRevisionIdRef.current = payload.revision.id;
      setRevisions((prev) => [
        payload.revision!,
        ...prev.filter((r) => r.id !== payload.revision!.id),
      ]);
      setSaveStatus('saved');
      setSaveError(null);
    }
    const chargeLabel =
      typeof payload.creditsCharged === 'number'
        ? `${payload.creditsCharged} credits charged`
        : payload.isMocked
          ? 'Preview Mode'
          : 'Generated';
    showToast(`Website saved (v${payload.revision?.versionNumber ?? 1} · ${chargeLabel})`);
  };

  const handleProfileSaved = (savedProject: WorkspaceProjectSummary) => {
    setActiveProject(savedProject);
    setProjects((prev) => [
      savedProject,
      ...prev.filter((p) => p.id !== savedProject.id),
    ]);
    showToast('Business profile saved to project.');
  };

  const handleRestoreRevision = (rev: WorkspaceRevisionSummary) => {
    setCurrentDoc(rev.document);
    setActiveSlug(rev.document.pages[0]?.slug || 'home');
    scheduleDraftSave(rev.document, 'restore');
    showToast(`Restoring revision v${rev.versionNumber} as new draft...`);
  };

  if (sessionLoading) {
    return (
      <div
        className="builder-app"
        style={{ display: 'grid', placeItems: 'center', minHeight: '100vh', color: '#94a3b8' }}
      >
        <div>⚡ Loading Website Studio 2.0...</div>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        authConfigured={authConfigured}
        initialNotice={authNotice}
        onAuthenticated={checkSessionAndBoot}
      />
    );
  }

  const viewportWidth = {
    '1440': '100%',
    '768': '768px',
    '390': '390px',
    '360': '360px',
  }[viewport];

  return (
    <div className="builder-app">
      {/* Top Application Toolbar */}
      <header className="builder-toolbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <div className="builder-logo">
            <span>⚡ Website Studio 2.0</span>
            <span className="builder-tag">Workspace</span>
          </div>

          <button
            onClick={() => {
              setIntakeTargetMode(activeProject && !currentDoc ? 'project' : 'new');
              setIsIntakeOpen(true);
            }}
            style={{
              background: '#0284c7',
              color: '#ffffff',
              border: 'none',
              borderRadius: 6,
              padding: '6px 14px',
              fontSize: '0.85rem',
              fontWeight: 600,
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            ✨ New AI Build
          </button>

          {/* Customer Owned Project Switcher */}
          {projects.length > 0 && (
            <>
              <select
                aria-label="Active project"
                value={activeProject?.id ?? ''}
                onChange={(e) => {
                  const selectedId = e.target.value;
                  if (selectedId) {
                    loadProjectDetail(selectedId).catch((err) => showToast(err.message));
                  }
                }}
                style={{
                  background: '#0f172a',
                  color: '#f8fafc',
                  border: '1px solid #475569',
                  borderRadius: 6,
                  padding: '5px 10px',
                  fontSize: '0.82rem',
                  maxWidth: 200,
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <button
                onClick={() => {
                  if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
                  pendingSaveRef.current = null;
                  setActiveProject(null);
                  setActiveRevision(null);
                  setRevisions([]);
                  setCurrentDoc(null);
                  activeProjectIdRef.current = null;
                  activeRevisionIdRef.current = null;
                  setSaveStatus('idle');
                  setSaveError(null);
                }}
                className="btn-chrome"
                title="Create a new empty project"
              >
                + New Project
              </button>
            </>
          )}
        </div>

        {/* Viewport, Editor, Persistence & Account Controls */}
        <div className="toolbar-controls">
          {currentDoc && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: '0.8rem', color: '#94a3b8' }}>Preset:</span>
                <select
                  value={currentDoc.design.preset}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  style={{
                    background: '#334155',
                    color: '#f8fafc',
                    border: '1px solid #475569',
                    borderRadius: 6,
                    padding: '5px 10px',
                    fontSize: '0.82rem',
                  }}
                >
                  {Object.keys(DESIGN_PRESETS).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'flex', gap: 4, background: '#0f172a', padding: 3, borderRadius: 6, border: '1px solid #334155' }}>
                <button
                  onClick={() => setViewport('1440')}
                  className={`btn-chrome ${viewport === '1440' ? 'active' : ''}`}
                  title="Desktop View (1440px)"
                >
                  🖥️
                </button>
                <button
                  onClick={() => setViewport('768')}
                  className={`btn-chrome ${viewport === '768' ? 'active' : ''}`}
                  title="Tablet View (768px)"
                >
                  📱 768
                </button>
                <button
                  onClick={() => setViewport('390')}
                  className={`btn-chrome ${viewport === '390' ? 'active' : ''}`}
                  title="Mobile View (390px)"
                >
                  📱 390
                </button>
                <button
                  onClick={() => setViewport('360')}
                  className={`btn-chrome ${viewport === '360' ? 'active' : ''}`}
                  title="Compact Mobile (360px)"
                >
                  📱 360
                </button>
              </div>

              <button
                onClick={() => {
                  setIsEditorOpen(!isEditorOpen);
                  setIsQaOpen(false);
                }}
                className={`btn-chrome ${isEditorOpen ? 'active' : ''}`}
              >
                ✏️ Edit
              </button>

              <button
                onClick={() => {
                  setIsQaOpen(!isQaOpen);
                  setIsEditorOpen(false);
                }}
                className={`btn-chrome ${isQaOpen ? 'active' : ''}`}
              >
                🔍 QA
              </button>

              <button onClick={() => setIsExportOpen(true)} className="btn-chrome">
                📦 Export
              </button>

              <button
                onClick={() => setIsPublishOpen(true)}
                style={{
                  background: '#059669',
                  color: '#ffffff',
                  border: 'none',
                  borderRadius: 6,
                  padding: '6px 12px',
                  fontSize: '0.82rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                🚀 Publish
              </button>
            </>
          )}

          {activeProject && (
            <button
              onClick={() => {
                setIntakeTargetMode('project');
                setIsIntakeOpen(true);
              }}
              className="btn-chrome"
              title="Edit or reload saved business onboarding profile"
            >
              📋 Business Profile
            </button>
          )}

          <button
            onClick={() => setIsAssetLibraryOpen(true)}
            className="btn-chrome"
            title="Upload and manage your logos and website photos"
          >
            🖼️ Assets
          </button>

          <div
            style={{
              background: '#0f172a',
              border: '1px solid #334155',
              borderRadius: 6,
              padding: '4px 10px',
              fontSize: '0.8rem',
              color: '#34d399',
              fontWeight: 600,
            }}
          >
            {credits !== null ? `${credits.toLocaleString()} credits` : '...'}
          </div>

          <button onClick={handleLogout} className="btn-chrome" title={`Signed in as ${user.email}`}>
            Sign Out
          </button>
        </div>
      </header>

      {/* Workspace Status & Revision Subbar */}
      <div
        style={{
          height: 44,
          background: '#0f172a',
          borderBottom: '1px solid #1e293b',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '0 24px',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          {currentDoc ? (
            <>
              <span style={{ fontSize: '0.8rem', color: '#64748b', fontWeight: 600 }}>PAGES:</span>
              {currentDoc.pages.map((p) => (
                <button
                  key={p.slug}
                  onClick={() => setActiveSlug(p.slug)}
                  style={{
                    background: activeSlug === p.slug ? '#38bdf8' : 'transparent',
                    color: activeSlug === p.slug ? '#0f172a' : '#94a3b8',
                    border: 'none',
                    borderRadius: 4,
                    padding: '4px 10px',
                    fontSize: '0.8rem',
                    fontWeight: activeSlug === p.slug ? 700 : 500,
                    cursor: 'pointer',
                  }}
                >
                  /{p.slug} ({p.title})
                </button>
              ))}
            </>
          ) : (
            <span style={{ fontSize: '0.82rem', color: '#94a3b8' }}>
              Signed in as <strong style={{ color: '#f8fafc' }}>{user.email}</strong>
              {activeProject ? ` · Active Project: ${activeProject.name}` : ' · Clean Workspace'}
            </span>
          )}
        </div>

        {/* Honest Revision & Persistence Status */}
        <div style={{ fontSize: '0.8rem', color: '#94a3b8', display: 'flex', alignItems: 'center', gap: 12 }}>
          {revisions.length > 1 && (
            <select
              aria-label="Restore revision"
              value={activeRevision?.id ?? ''}
              onChange={(e) => {
                const chosen = revisions.find((r) => r.id === e.target.value);
                if (chosen && chosen.id !== activeRevision?.id) {
                  handleRestoreRevision(chosen);
                }
              }}
              style={{
                background: '#1e293b',
                color: '#cbd5e1',
                border: '1px solid #334155',
                borderRadius: 4,
                padding: '3px 8px',
                fontSize: '0.78rem',
              }}
            >
              {revisions.map((r) => (
                <option key={r.id} value={r.id}>
                  v{r.versionNumber} ({r.changeSource})
                </option>
              ))}
            </select>
          )}

          {activeRevision && (
            <span>
              Draft: <strong style={{ color: '#38bdf8' }}>v{activeRevision.versionNumber}</strong>
            </span>
          )}

          {saveStatus === 'saving' && <span style={{ color: '#fbbf24', fontWeight: 600 }}>Saving...</span>}
          {saveStatus === 'dirty' && (
            <button
              onClick={handleManualSaveNow}
              style={{
                background: '#d97706',
                color: '#fff',
                border: 'none',
                borderRadius: 4,
                padding: '3px 9px',
                fontSize: '0.76rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Unsaved changes · Save Draft
            </button>
          )}
          {saveStatus === 'saved' && (
            <span style={{ color: '#10b981', fontWeight: 600 }}>Saved to database</span>
          )}
          {saveStatus === 'error' && (
            <button
              onClick={handleManualSaveNow}
              role="alert"
              style={{
                background: '#dc2626',
                color: '#fff',
                border: 'none',
                borderRadius: 4,
                padding: '3px 9px',
                fontSize: '0.76rem',
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              Save Failed · Retry
            </button>
          )}
        </div>
      </div>

      {saveError && (
        <div
          role="alert"
          style={{
            background: '#7f1d1d',
            color: '#fecaca',
            padding: '8px 24px',
            fontSize: '0.84rem',
            borderBottom: '1px solid #dc2626',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          <span>{saveError}</span>
          <button
            onClick={handleManualSaveNow}
            style={{
              background: '#dc2626',
              color: '#fff',
              border: 'none',
              borderRadius: 4,
              padding: '4px 10px',
              cursor: 'pointer',
              fontSize: '0.78rem',
              fontWeight: 600,
            }}
          >
            Retry Save
          </button>
        </div>
      )}

      {/* Main Preview Area or Clean Customer Empty Workspace */}
      <div className="builder-main">
        <div className="preview-container">
          {loadingProjects ? (
            <div style={{ color: '#94a3b8', padding: 48 }}>Loading your projects...</div>
          ) : currentDoc ? (
            <div
              className="preview-viewport-frame"
              data-viewport={viewport}
              style={{
                width: viewportWidth,
                maxWidth: viewport === '1440' ? '1440px' : viewportWidth,
                containerType: 'inline-size',
              }}
            >
              <WebsiteRenderer
                document={currentDoc}
                initialSlug={activeSlug}
                onNavigate={(slug) => setActiveSlug(slug)}
                onAction={handleAction}
              />
            </div>
          ) : (
            <div
              className="bs"
              style={{
                maxWidth: 560,
                width: '100%',
                marginTop: 48,
                background: '#1e293b',
                border: '1px solid #334155',
                borderRadius: 14,
                padding: 32,
                color: '#f8fafc',
                textAlign: 'center',
              }}
            >
              <h2 style={{ marginTop: 0, color: '#38bdf8' }}>
                {activeProject ? `Project "${activeProject.name}" has no website draft yet` : 'Welcome to Website Studio 2.0'}
              </h2>
              <p style={{ color: '#94a3b8', fontSize: '0.95rem', lineHeight: 1.5 }}>
                Your workspace starts clean and private to your account. Launch the guided brief to generate your business website, or create a named project first.
              </p>

              <div style={{ display: 'flex', justifyContent: 'center', gap: 12, marginTop: 20 }}>
                <button
                  onClick={() => {
                    setIntakeTargetMode(activeProject ? 'project' : 'new');
                    setIsIntakeOpen(true);
                  }}
                  style={{
                    background: '#0284c7',
                    color: '#fff',
                    border: 'none',
                    borderRadius: 8,
                    padding: '10px 18px',
                    fontSize: '0.92rem',
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  ✨ New AI Build
                </button>
              </div>

              <form
                onSubmit={handleCreateBlankProject}
                style={{
                  marginTop: 24,
                  paddingTop: 20,
                  borderTop: '1px solid #334155',
                  display: 'flex',
                  gap: 8,
                }}
              >
                <input
                  type="text"
                  value={newProjectName}
                  onChange={(e) => setNewProjectName(e.target.value)}
                  placeholder="Or name a new project (e.g. Alpine Bakery)"
                  maxLength={120}
                  style={{
                    flex: 1,
                    background: '#0f172a',
                    color: '#f8fafc',
                    border: '1px solid #334155',
                    borderRadius: 8,
                    padding: '8px 12px',
                    fontSize: '0.88rem',
                  }}
                />
                <button
                  type="submit"
                  disabled={creatingProject || !newProjectName.trim()}
                  className="btn-chrome"
                >
                  {creatingProject ? 'Creating...' : '+ Create Project'}
                </button>
              </form>
            </div>
          )}
        </div>

        {/* In-Place Section Editor Drawer */}
        {isEditorOpen && currentDoc && (
          <SectionEditor
            document={currentDoc}
            activeSlug={activeSlug}
            projectId={activeProject?.id ?? null}
            projectName={activeProject?.name ?? null}
            onUpdateDocument={(newDoc, note) => {
              setCurrentDoc(newDoc);
              scheduleDraftSave(newDoc, 'manual_edit');
              showToast(note);
            }}
            onClose={() => setIsEditorOpen(false)}
          />
        )}

        {/* Deterministic QA Drawer */}
        {isQaOpen && currentDoc && (
          <QaPanel
            document={currentDoc}
            onClose={() => setIsQaOpen(false)}
          />
        )}
      </div>

      {/* Modals */}
      <IntakeModal
        isOpen={isIntakeOpen}
        projectId={intakeTargetMode === 'project' && activeProject ? activeProject.id : null}
        expectedActiveRevisionId={
          intakeTargetMode === 'project' ? activeRevision?.id ?? null : null
        }
        initialProfile={
          intakeTargetMode === 'project' ? activeProject?.businessProfile ?? null : null
        }
        onClose={() => setIsIntakeOpen(false)}
        onGenerated={handleDocumentGenerated}
        onProfileSaved={handleProfileSaved}
        onSessionExpired={handleSessionExpired}
      />

      <AssetLibraryModal
        isOpen={isAssetLibraryOpen}
        mode="manage"
        projectId={activeProject?.id ?? null}
        projectName={activeProject?.name ?? null}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        activeDraftAssetIds={currentDoc ? extractAssetIdsFromWebsiteDocument(currentDoc) : []}
        onClose={() => setIsAssetLibraryOpen(false)}
      />

      {currentDoc && (
        <>
          <ExportModal
            isOpen={isExportOpen}
            document={currentDoc}
            onClose={() => setIsExportOpen(false)}
          />

          <PublishModal
            isOpen={isPublishOpen}
            document={currentDoc}
            onClose={() => setIsPublishOpen(false)}
          />
        </>
      )}

      {/* Toast Feedback */}
      {toastMessage && (
        <div
          style={{
            position: 'fixed',
            bottom: 24,
            right: 24,
            background: '#1e293b',
            color: '#f8fafc',
            border: '1px solid #38bdf8',
            padding: '12px 20px',
            borderRadius: 8,
            boxShadow: '0 10px 25px rgba(0,0,0,0.5)',
            zIndex: 100,
            fontSize: '0.9rem',
            fontWeight: 500,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span>ℹ️</span>
          <span>{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
