'use client';

import React, { useState } from 'react';
import {
  type AssetReference,
  type AssetRole,
  extractAssetIdsFromWebsiteDocument,
  WebsiteDocument,
} from '@/engine/schemas/website-document';
import { updateWebsiteSection } from '@/engine/editor/editor-core';
import { AssetLibraryModal } from '@/components/assets/AssetLibraryModal';
import type { AssetCategory, PublicAssetSummary } from '@/lib/assets/types';

interface Props {
  document: WebsiteDocument;
  activeSlug: string;
  projectId?: string | null;
  projectName?: string | null;
  onUpdateDocument: (newDoc: WebsiteDocument, note: string) => void;
  onClose: () => void;
}

type AssetBindingTarget =
  | { kind: 'single'; propKey: 'logoAsset' | 'mediaAsset' | 'backgroundAsset'; role: AssetRole; label: string; category: AssetCategory }
  | { kind: 'service-item'; index: number; label: string }
  | { kind: 'gallery-item'; index: number; label: string }
  | { kind: 'testimonial-item'; index: number; label: string }
  | { kind: 'favicon'; label: string };

function AssetPreviewThumbnail({ assetId, alt }: { assetId: string; alt: string }) {
  return (
    <div
      style={{
        width: 56,
        height: 44,
        borderRadius: 6,
        overflow: 'hidden',
        background: '#020617',
        border: '1px solid #334155',
        flexShrink: 0,
      }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`/api/assets/${encodeURIComponent(assetId)}/content?variant=thumb`}
        alt={alt}
        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
      />
    </div>
  );
}

export const SectionEditor: React.FC<Props> = ({
  document,
  activeSlug,
  projectId = null,
  projectName = null,
  onUpdateDocument,
  onClose,
}) => {
  const activePage = document.pages.find((p) => p.slug === activeSlug) || document.pages[0];
  const [selectedSectionId, setSelectedSectionId] = useState<string>(
    activePage?.sections[0]?.id || ''
  );
  const [pickerTarget, setPickerTarget] = useState<AssetBindingTarget | null>(null);

  const selectedSection = activePage?.sections.find((s) => s.id === selectedSectionId);
  const props = (selectedSection?.props || {}) as Record<string, any>;

  const updateSingleAssetProp = (
    propKey: 'logoAsset' | 'mediaAsset' | 'backgroundAsset',
    nextRef: AssetReference | undefined,
    note: string
  ) => {
    if (!selectedSection) return;
    const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
      propsPatch: {
        [propKey]: nextRef,
        ...(propKey === 'mediaAsset' && nextRef?.alt !== undefined ? { mediaAlt: nextRef.alt } : {}),
      },
    });
    if (result.success) {
      onUpdateDocument(result.updatedDoc, note);
    }
  };

  const handleAssetPicked = (asset: PublicAssetSummary) => {
    if (!pickerTarget) return;

    if (pickerTarget.kind === 'favicon') {
      const nextFavicon: AssetReference = {
        assetId: asset.id,
        role: 'favicon',
        alt: (asset.altText || asset.displayName).slice(0, 300),
      };
      const updatedDoc: WebsiteDocument = {
        ...document,
        updatedAt: new Date().toISOString(),
        brandAssets: {
          ...(document.brandAssets || {}),
          faviconAsset: nextFavicon,
        },
      };
      onUpdateDocument(updatedDoc, 'Bound website favicon asset');
      setPickerTarget(null);
      return;
    }

    if (!selectedSection) return;

    if (pickerTarget.kind === 'single') {
      const nextRef: AssetReference = {
        assetId: asset.id,
        role: pickerTarget.role,
        alt: (asset.altText || asset.displayName).slice(0, 300),
        objectPosition: 'center',
      };
      updateSingleAssetProp(pickerTarget.propKey, nextRef, `Bound image to ${selectedSection.type}`);
      setPickerTarget(null);
      return;
    }

    if (pickerTarget.kind === 'service-item' && Array.isArray(props.services)) {
      const updatedServices = props.services.map((srv: Record<string, unknown>, idx: number) =>
        idx === pickerTarget.index
          ? {
              ...srv,
              mediaAsset: {
                assetId: asset.id,
                role: 'service',
                alt: (asset.altText || asset.displayName).slice(0, 300),
              },
            }
          : srv
      );
      const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
        propsPatch: { services: updatedServices },
      });
      if (result.success) {
        onUpdateDocument(result.updatedDoc, `Updated image on service item #${pickerTarget.index + 1}`);
      }
      setPickerTarget(null);
      return;
    }

    if (pickerTarget.kind === 'gallery-item' && Array.isArray(props.items)) {
      const updatedItems = props.items.map((item: Record<string, unknown>, idx: number) =>
        idx === pickerTarget.index
          ? {
              ...item,
              mediaAsset: {
                assetId: asset.id,
                role: 'gallery',
                alt: (asset.altText || asset.displayName).slice(0, 300),
              },
            }
          : item
      );
      const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
        propsPatch: { items: updatedItems },
      });
      if (result.success) {
        onUpdateDocument(result.updatedDoc, `Updated gallery image #${pickerTarget.index + 1}`);
      }
      setPickerTarget(null);
      return;
    }

    if (pickerTarget.kind === 'testimonial-item' && Array.isArray(props.testimonials)) {
      const updatedTestimonials = props.testimonials.map((t: Record<string, unknown>, idx: number) =>
        idx === pickerTarget.index
          ? {
              ...t,
              avatarAsset: {
                assetId: asset.id,
                role: 'team',
                alt: (asset.altText || asset.displayName).slice(0, 300),
              },
            }
          : t
      );
      const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
        propsPatch: { testimonials: updatedTestimonials },
      });
      if (result.success) {
        onUpdateDocument(result.updatedDoc, `Bound avatar image on testimonial #${pickerTarget.index + 1}`);
      }
      setPickerTarget(null);
    }
  };

  const handleTextChange = (propKey: string, value: string) => {
    if (!selectedSection) return;

    const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
      propsPatch: {
        [propKey]: value,
      },
    });

    if (result.success) {
      onUpdateDocument(result.updatedDoc, `Edited ${propKey} on ${selectedSection.type}`);
    }
  };

  const handleToggleVisibility = () => {
    if (!selectedSection) return;
    const newVisibility = !selectedSection.visible;

    const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
      visible: newVisibility,
    });

    if (result.success) {
      onUpdateDocument(result.updatedDoc, `${newVisibility ? 'Showed' : 'Hid'} section ${selectedSection.type}`);
    }
  };

  const handleSurfaceStyleChange = (style: any) => {
    if (!selectedSection) return;

    const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
      styleOverrides: {
        surfaceStyle: style,
      },
    });

    if (result.success) {
      onUpdateDocument(result.updatedDoc, `Changed style to ${style}`);
    }
  };

  return (
    <aside className="builder-sidebar" style={{ borderLeft: '1px solid #334155', background: '#1e293b', color: '#f8fafc', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div style={{ padding: '16px 20px', borderBottom: '1px solid #334155', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 600, color: '#38bdf8' }}>
            ✏️ In-Place Section Editor
          </h3>
          <span style={{ fontSize: '0.75rem', color: '#94a3b8' }}>
            Page: /{activePage?.slug} · Manual edits cost 0 credits
          </span>
        </div>
        <button onClick={onClose} style={{ background: 'none', border: 'none', color: '#94a3b8', fontSize: '1.2rem', cursor: 'pointer' }}>
          ✕
        </button>
      </div>

      {/* Section Selector */}
      <div style={{ padding: '14px 20px', borderBottom: '1px solid #334155' }}>
        <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 6 }}>
          SELECT SECTION TO EDIT:
        </label>
        <select
          value={selectedSectionId}
          onChange={(e) => setSelectedSectionId(e.target.value)}
          style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem' }}
        >
          {activePage?.sections.map((sec, idx) => (
            <option key={sec.id} value={sec.id}>
              {idx + 1}. {sec.type} ({sec.visible ? 'Visible' : 'Hidden'})
            </option>
          ))}
        </select>
      </div>

      {/* Editor Body */}
      {selectedSection && (
        <div style={{ padding: 20, flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Visibility and Surface Controls */}
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', paddingBottom: 12, borderBottom: '1px solid #334155' }}>
            <span style={{ fontSize: '0.85rem', fontWeight: 600 }}>Visibility:</span>
            <button
              onClick={handleToggleVisibility}
              style={{
                background: selectedSection.visible ? '#065f46' : '#7f1d1d',
                color: '#fff',
                border: 'none',
                borderRadius: 4,
                padding: '5px 12px',
                fontSize: '0.8rem',
                cursor: 'pointer',
                fontWeight: 600,
              }}
            >
              {selectedSection.visible ? '👁 Visible' : '🙈 Hidden'}
            </button>
          </div>

          {/* Card / Tile Surface Style */}
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 6 }}>
              Card & Tile Style:
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6 }}>
              {['flat', 'outlined', 'raised', 'tinted'].map((style) => (
                <button
                  key={style}
                  onClick={() => handleSurfaceStyleChange(style)}
                  style={{
                    background: selectedSection.styleOverrides?.surfaceStyle === style ? '#0284c7' : '#0f172a',
                    color: '#fff',
                    border: '1px solid #334155',
                    borderRadius: 4,
                    padding: '6px 4px',
                    fontSize: '0.75rem',
                    textTransform: 'capitalize',
                    cursor: 'pointer',
                    fontWeight: 500,
                  }}
                >
                  {style}
                </button>
              ))}
            </div>
          </div>

          {/* Editable Text Fields based on Props */}
          {props.eyebrow !== undefined && (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4 }}>
                Eyebrow
              </label>
              <input
                type="text"
                value={props.eyebrow || ''}
                onChange={(e) => handleTextChange('eyebrow', e.target.value)}
                style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem', boxSizing: 'border-box' }}
              />
            </div>
          )}

          {props.title !== undefined && (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4 }}>
                Title
              </label>
              <input
                type="text"
                value={props.title || ''}
                onChange={(e) => handleTextChange('title', e.target.value)}
                style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem', boxSizing: 'border-box' }}
              />
            </div>
          )}

          {props.heading !== undefined && (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4 }}>
                Heading
              </label>
              <input
                type="text"
                value={props.heading || ''}
                onChange={(e) => handleTextChange('heading', e.target.value)}
                style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem', boxSizing: 'border-box' }}
              />
            </div>
          )}

          {props.lead !== undefined && (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4 }}>
                Lead Paragraph
              </label>
              <textarea
                rows={3}
                value={props.lead || ''}
                onChange={(e) => handleTextChange('lead', e.target.value)}
                style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem', boxSizing: 'border-box' }}
              />
            </div>
          )}

          {props.description !== undefined && (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: 600, color: '#94a3b8', marginBottom: 4 }}>
                Description
              </label>
              <textarea
                rows={3}
                value={props.description || ''}
                onChange={(e) => handleTextChange('description', e.target.value)}
                style={{ width: '100%', background: '#0f172a', color: '#fff', border: '1px solid #334155', borderRadius: 6, padding: '8px 10px', fontSize: '0.85rem', boxSizing: 'border-box' }}
              />
            </div>
          )}

          {/* Media & Image Bindings (0 AI Credits, Stable assetId References) */}
          {(selectedSection.type === 'site-header' ||
            selectedSection.type === 'hero-split' ||
            selectedSection.type === 'hero-centered' ||
            selectedSection.type === 'feature-row' ||
            selectedSection.type === 'service-grid' ||
            selectedSection.type === 'gallery-grid' ||
            selectedSection.type === 'testimonial-list') && (
            <div
              style={{
                background: '#0f172a',
                border: '1px solid #334155',
                borderRadius: 8,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 10,
              }}
            >
              <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#38bdf8' }}>
                🖼 Images & Media Binding (0 Credits)
              </div>

              {(selectedSection.type === 'site-header' ||
                selectedSection.type === 'hero-split' ||
                selectedSection.type === 'hero-centered' ||
                selectedSection.type === 'feature-row') && (() => {
                const propKey: 'logoAsset' | 'mediaAsset' | 'backgroundAsset' =
                  selectedSection.type === 'site-header'
                    ? 'logoAsset'
                    : selectedSection.type === 'hero-centered'
                      ? 'backgroundAsset'
                      : 'mediaAsset';
                const role: AssetRole =
                  selectedSection.type === 'site-header'
                    ? 'logo'
                    : selectedSection.type === 'hero-centered'
                      ? 'background'
                      : selectedSection.type === 'hero-split'
                        ? 'hero'
                        : 'section';
                const category: AssetCategory =
                  role === 'logo' ? 'logo' : role === 'hero' ? 'hero' : role === 'background' ? 'background' : 'photo';
                const label =
                  selectedSection.type === 'site-header'
                    ? 'Header Logo'
                    : selectedSection.type === 'hero-centered'
                      ? 'Hero Background Image'
                      : 'Section Featured Image';
                const boundRef = props[propKey] as AssetReference | undefined;

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      {boundRef?.assetId ? (
                        <AssetPreviewThumbnail assetId={boundRef.assetId} alt={boundRef.alt || label} />
                      ) : (
                        <div style={{ width: 56, height: 44, borderRadius: 6, border: '1px dashed #475569', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.68rem', color: '#64748b' }}>
                          None
                        </div>
                      )}
                      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 600 }}>{label}</span>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            onClick={() =>
                              setPickerTarget({ kind: 'single', propKey, role, label, category })
                            }
                            style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 9px', fontSize: '0.74rem', cursor: 'pointer', fontWeight: 600 }}
                          >
                            {boundRef?.assetId ? 'Replace Image' : 'Choose Image'}
                          </button>
                          {boundRef?.assetId && (
                            <button
                              type="button"
                              onClick={() => updateSingleAssetProp(propKey, undefined, `Removed ${label}`)}
                              style={{ background: '#334155', color: '#fca5a5', border: 'none', borderRadius: 4, padding: '4px 9px', fontSize: '0.74rem', cursor: 'pointer' }}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    </div>

                    {boundRef?.assetId && (
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                        <input
                          type="text"
                          value={boundRef.alt || ''}
                          placeholder="Image alt text"
                          onChange={(e) =>
                            updateSingleAssetProp(
                              propKey,
                              { ...boundRef, alt: e.target.value.slice(0, 300) },
                              `Updated ${label} alt text`
                            )
                          }
                          style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 4, padding: '5px 7px', fontSize: '0.74rem' }}
                        />
                        <select
                          aria-label={`${label} focal position`}
                          value={boundRef.objectPosition || 'center'}
                          onChange={(e) =>
                            updateSingleAssetProp(
                              propKey,
                              { ...boundRef, objectPosition: e.target.value as AssetReference['objectPosition'] },
                              `Updated ${label} focal position`
                            )
                          }
                          style={{ background: '#1e293b', color: '#f8fafc', border: '1px solid #334155', borderRadius: 4, padding: '5px 7px', fontSize: '0.74rem' }}
                        >
                          <option value="center">Focus: Center</option>
                          <option value="top">Focus: Top</option>
                          <option value="bottom">Focus: Bottom</option>
                          <option value="left">Focus: Left</option>
                          <option value="right">Focus: Right</option>
                        </select>
                      </div>
                    )}
                  </div>
                );
              })()}

              {selectedSection.type === 'service-grid' && Array.isArray(props.services) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {props.services.map((srv: Record<string, any>, idx: number) => (
                    <div key={srv.id || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: '#1e293b', padding: 8, borderRadius: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {srv.mediaAsset?.assetId && (
                          <AssetPreviewThumbnail assetId={srv.mediaAsset.assetId} alt={srv.title || 'Service'} />
                        )}
                        <span style={{ fontSize: '0.76rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {srv.title}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button
                          type="button"
                          onClick={() =>
                            setPickerTarget({ kind: 'service-item', index: idx, label: srv.title || `Service #${idx + 1}` })
                          }
                          style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                        >
                          {srv.mediaAsset?.assetId ? 'Replace' : 'Bind'}
                        </button>
                        {srv.mediaAsset?.assetId && (
                          <button
                            type="button"
                            onClick={() => {
                              const nextServices = props.services.map((s: Record<string, any>, j: number) =>
                                j === idx ? { ...s, mediaAsset: undefined } : s
                              );
                              const result = updateWebsiteSection(document, activeSlug, selectedSection.id, {
                                propsPatch: { services: nextServices },
                              });
                              if (result.success) {
                                onUpdateDocument(result.updatedDoc, `Removed image on service #${idx + 1}`);
                              }
                            }}
                            style={{ background: '#334155', color: '#fca5a5', border: 'none', borderRadius: 4, padding: '4px 6px', fontSize: '0.72rem', cursor: 'pointer' }}
                          >
                            ✕
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {selectedSection.type === 'gallery-grid' && Array.isArray(props.items) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {props.items.map((item: Record<string, any>, idx: number) => (
                    <div key={item.id || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: '#1e293b', padding: 8, borderRadius: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {item.mediaAsset?.assetId && (
                          <AssetPreviewThumbnail assetId={item.mediaAsset.assetId} alt={item.title || 'Gallery'} />
                        )}
                        <span style={{ fontSize: '0.76rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.title || `Gallery Item #${idx + 1}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerTarget({ kind: 'gallery-item', index: idx, label: item.title || `Gallery #${idx + 1}` })
                        }
                        style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                      >
                        {item.mediaAsset?.assetId ? 'Replace' : 'Bind'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {selectedSection.type === 'testimonial-list' && Array.isArray(props.testimonials) && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {props.testimonials.map((t: Record<string, any>, idx: number) => (
                    <div key={t.id || idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, background: '#1e293b', padding: 8, borderRadius: 6 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                        {t.avatarAsset?.assetId && (
                          <AssetPreviewThumbnail assetId={t.avatarAsset.assetId} alt={t.author || 'Avatar'} />
                        )}
                        <span style={{ fontSize: '0.76rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {t.author || `Item #${idx + 1}`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setPickerTarget({ kind: 'testimonial-item', index: idx, label: t.author || `Avatar #${idx + 1}` })
                        }
                        style={{ background: '#0284c7', color: '#fff', border: 'none', borderRadius: 4, padding: '4px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
                      >
                        {t.avatarAsset?.assetId ? 'Replace Avatar' : 'Bind Avatar'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Site-Wide Favicon Binding */}
          <div style={{ background: '#0f172a', borderRadius: 6, padding: '10px 12px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ fontSize: '0.75rem', color: '#cbd5e1' }}>
              <strong>Site Favicon:</strong> {document.brandAssets?.faviconAsset ? 'Bound' : 'Not set'}
            </div>
            <button
              type="button"
              onClick={() => setPickerTarget({ kind: 'favicon', label: 'Website Favicon' })}
              style={{ background: '#1e293b', color: '#bae6fd', border: '1px solid #334155', borderRadius: 4, padding: '4px 8px', fontSize: '0.72rem', cursor: 'pointer' }}
            >
              {document.brandAssets?.faviconAsset ? 'Change' : 'Set Favicon'}
            </button>
          </div>

          <div style={{ background: '#0f172a', borderRadius: 6, padding: '10px 12px', fontSize: '0.75rem', color: '#64748b' }}>
            🔒 <strong>Strict Isolation Guard:</strong> Modifying this section preserves all other sections identically.
          </div>
        </div>
      )}

      {pickerTarget && (
        <AssetLibraryModal
          isOpen={true}
          mode="select"
          projectId={projectId}
          projectName={projectName}
          activeDraftAssetIds={extractAssetIdsFromWebsiteDocument(document)}
          defaultCategory={pickerTarget.kind === 'single' ? pickerTarget.category : pickerTarget.kind === 'service-item' ? 'service' : pickerTarget.kind === 'gallery-item' ? 'gallery' : pickerTarget.kind === 'testimonial-item' ? 'team' : 'logo'}
          title={`Select Image — ${pickerTarget.label}`}
          onClose={() => setPickerTarget(null)}
          onSelectAsset={handleAssetPicked}
        />
      )}
    </aside>
  );
};
