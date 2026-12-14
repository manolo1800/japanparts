'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ConversacionSummary, SkuImagenSummary, SkuSummary } from '@japonparts/shared';
import { apiClient } from '../lib/api-client';
import { getDisplaySkuImageUrl, getPublicSkuImageUrl } from '../lib/utils';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  Loader2,
  MessageCircle,
  Send,
  Share2,
  Star,
  Wand2,
  X,
} from 'lucide-react';

interface Props {
  sku: Pick<SkuSummary, 'id' | 'sku_interno' | 'nombre' | 'precio_base'> & {
    imagenes?: SkuImagenSummary[];
  };
  initialIndex?: number;
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function buildSkuCaption(
  sku: Pick<SkuSummary, 'sku_interno' | 'nombre' | 'precio_base'>,
): string {
  return `${sku.nombre}\nSKU: ${sku.sku_interno}\nPrecio: $${Number(sku.precio_base || 0).toFixed(2)}`;
}

export function SkuImagenesCarouselModal({ sku, initialIndex = 0, onClose }: Props) {
  const imagenes = useMemo(
    () =>
      [...(sku.imagenes || [])].sort(
        (a, b) => Number(b.es_principal) - Number(a.es_principal) || a.orden - b.orden,
      ),
    [sku.imagenes],
  );
  const [index, setIndex] = useState(Math.min(initialIndex, Math.max(0, imagenes.length - 1)));
  const [feedback, setFeedback] = useState<string | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const [chatPickerOpen, setChatPickerOpen] = useState(false);
  const [convs, setConvs] = useState<ConversacionSummary[] | null>(null);
  const [convSearch, setConvSearch] = useState('');
  const [caption, setCaption] = useState(buildSkuCaption(sku));
  const [sendingTo, setSendingTo] = useState<string | null>(null);

  const current = imagenes[index];

  const next = useCallback(
    () => setIndex((i) => (imagenes.length ? (i + 1) % imagenes.length : 0)),
    [imagenes.length],
  );
  const prev = useCallback(
    () => setIndex((i) => (imagenes.length ? (i - 1 + imagenes.length) % imagenes.length : 0)),
    [imagenes.length],
  );

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowLeft') prev();
      else if (e.key === 'ArrowRight') next();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose, next, prev]);

  const flash = (msg: string) => {
    setFeedback(msg);
    setTimeout(() => setFeedback(null), 2200);
  };

  const copyText = async (text: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      flash(okMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        flash(okMsg);
      } catch {
        flash('No se pudo copiar al portapapeles');
      }
      ta.remove();
    }
  };

  const openChatPicker = async () => {
    setChatPickerOpen(true);
    if (convs) return;
    try {
      const res = await apiClient.get<ConversacionSummary[]>('/conversacion');
      setConvs(res.data || []);
    } catch (err: any) {
      setConvs([]);
      flash(err.message || 'No se pudieron cargar las conversaciones');
    }
  };

  const sendToConversation = async (convId: string) => {
    if (!current) return;
    setSendingTo(convId);
    try {
      await apiClient.post(`/conversacion/${convId}/enviar-imagen-sku`, {
        sku_id: sku.id,
        imagen_ids: [current.id],
        caption: caption.trim() || undefined,
      });
      flash('¡Imagen enviada por WhatsApp!');
      setChatPickerOpen(false);
      setShareOpen(false);
    } catch (err: any) {
      flash(err.message || 'No se pudo enviar la imagen');
    } finally {
      setSendingTo(null);
    }
  };

  const shareWaMe = () => {
    if (!current) return;
    const text = `${sku.nombre} (SKU ${sku.sku_interno})\n${getPublicSkuImageUrl(current)}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    setShareOpen(false);
  };

  const shareNative = async () => {
    if (!current) return;
    try {
      await navigator.share({
        title: sku.nombre,
        text: `${sku.nombre} (SKU ${sku.sku_interno})`,
        url: getPublicSkuImageUrl(current),
      });
    } catch {
      /* cancelado por el usuario */
    }
    setShareOpen(false);
  };

  const openNewTab = () => {
    if (!current) return;
    window.open(getDisplaySkuImageUrl(current), '_blank', 'noopener,noreferrer');
    setShareOpen(false);
  };

  const filteredConvs = (convs || []).filter((c) => {
    const q = convSearch.trim().toLowerCase();
    if (!q) return true;
    return (
      c.telefono?.toLowerCase().includes(q) || c.cliente?.nombre?.toLowerCase().includes(q)
    );
  });

  if (!current) return null;

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-slate-900/80 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="w-full max-w-4xl bg-white rounded-2xl shadow-2xl overflow-hidden max-h-[94vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header / acciones */}
        <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8F9FA] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <h3 className="text-sm font-bold text-[#2C3E50] truncate">{sku.nombre}</h3>
            <p className="text-[11px] text-[#7F8C8D] font-mono">{sku.sku_interno}</p>
          </div>
          <div className="flex items-center gap-1.5 relative">
            <button
              type="button"
              onClick={() => copyText(getPublicSkuImageUrl(current), '¡URL copiada!')}
              className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] hover:bg-slate-50 text-[#2C3E50] text-[11px] font-semibold flex items-center gap-1.5"
            >
              <Copy className="w-3.5 h-3.5" /> Copiar URL
            </button>
            {imagenes.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  copyText(
                    imagenes.map((i) => getPublicSkuImageUrl(i)).join(','),
                    '¡URLs copiadas para MercadoLibre!',
                  )
                }
                className="px-2.5 py-1.5 rounded-lg bg-white border border-[#E2E8F0] hover:bg-slate-50 text-[#2C3E50] text-[11px] font-semibold flex items-center gap-1.5"
              >
                <Copy className="w-3.5 h-3.5" /> Copiar todas las URLs (ML)
              </button>
            )}
            <button
              type="button"
              onClick={() => setShareOpen((v) => !v)}
              className="px-2.5 py-1.5 rounded-lg bg-[#1A5276] hover:bg-[#154360] text-white text-[11px] font-semibold flex items-center gap-1.5"
            >
              <Share2 className="w-3.5 h-3.5" /> Compartir
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100"
              title="Cerrar (Esc)"
            >
              <X className="w-5 h-5" />
            </button>

            {shareOpen && (
              <div className="absolute right-0 top-full mt-2 w-72 bg-white border border-[#E2E8F0] rounded-xl shadow-xl z-10 p-1.5 text-xs">
                {!chatPickerOpen ? (
                  <>
                    <button
                      type="button"
                      onClick={openChatPicker}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center gap-2 font-medium text-[#2C3E50]"
                    >
                      <Send className="w-3.5 h-3.5 text-emerald-600" /> Enviar a un chat de WhatsApp del ERP
                    </button>
                    <button
                      type="button"
                      onClick={shareWaMe}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center gap-2 font-medium text-[#2C3E50]"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-emerald-600" /> Compartir por WhatsApp Web (enlace)
                    </button>
                    {canNativeShare && (
                      <button
                        type="button"
                        onClick={shareNative}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center gap-2 font-medium text-[#2C3E50]"
                      >
                        <Share2 className="w-3.5 h-3.5 text-sky-600" /> Compartir del sistema
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={openNewTab}
                      className="w-full text-left px-3 py-2 rounded-lg hover:bg-slate-50 flex items-center gap-2 font-medium text-[#2C3E50]"
                    >
                      <ExternalLink className="w-3.5 h-3.5 text-[#7F8C8D]" /> Abrir imagen en nueva pestaña
                    </button>
                  </>
                ) : (
                  <div className="p-1.5 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-[#2C3E50]">Enviar a conversación</span>
                      <button
                        type="button"
                        onClick={() => setChatPickerOpen(false)}
                        className="text-[10px] text-[#1A5276] hover:underline"
                      >
                        Volver
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={caption}
                      onChange={(e) => setCaption(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F9FA] border border-[#E2E8F0] text-[11px] focus:outline-none focus:border-[#4A90E2]"
                    />
                    <input
                      type="text"
                      placeholder="Buscar cliente o teléfono..."
                      value={convSearch}
                      onChange={(e) => setConvSearch(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-[#F8F9FA] border border-[#E2E8F0] text-[11px] focus:outline-none focus:border-[#4A90E2]"
                    />
                    <div className="max-h-44 overflow-y-auto divide-y divide-[#E2E8F0] border border-[#E2E8F0] rounded-lg">
                      {convs === null ? (
                        <div className="p-3 text-center text-[#7F8C8D]">
                          <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                        </div>
                      ) : filteredConvs.length === 0 ? (
                        <p className="p-3 text-center text-[#7F8C8D]">Sin conversaciones</p>
                      ) : (
                        filteredConvs.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            disabled={!!sendingTo}
                            onClick={() => sendToConversation(c.id)}
                            className="w-full text-left px-2.5 py-2 hover:bg-emerald-50 flex items-center justify-between gap-2 disabled:opacity-50"
                          >
                            <span className="min-w-0">
                              <span className="block font-semibold text-[#2C3E50] truncate">
                                {c.cliente?.nombre || c.telefono}
                              </span>
                              <span className="block text-[10px] text-[#7F8C8D] font-mono">{c.telefono}</span>
                            </span>
                            {sendingTo === c.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : (
                              <Send className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                            )}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Imagen principal */}
        <div className="relative flex-1 min-h-[280px] bg-[#F1F5F9] flex items-center justify-center overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={getDisplaySkuImageUrl(current)}
            alt={sku.nombre}
            className="max-h-[60vh] max-w-full object-contain"
          />
          {imagenes.length > 1 && (
            <>
              <button
                type="button"
                onClick={prev}
                className="absolute left-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white shadow border border-[#E2E8F0]"
                title="Anterior (←)"
              >
                <ChevronLeft className="w-5 h-5 text-[#2C3E50]" />
              </button>
              <button
                type="button"
                onClick={next}
                className="absolute right-3 top-1/2 -translate-y-1/2 p-2 rounded-full bg-white/90 hover:bg-white shadow border border-[#E2E8F0]"
                title="Siguiente (→)"
              >
                <ChevronRight className="w-5 h-5 text-[#2C3E50]" />
              </button>
            </>
          )}
          {feedback && (
            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 px-3 py-1.5 rounded-lg bg-slate-900/90 text-white text-xs font-semibold flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5 text-emerald-400" /> {feedback}
            </div>
          )}
        </div>

        {/* Metadatos */}
        <div className="px-5 py-2 border-t border-[#E2E8F0] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#7F8C8D] font-mono shrink-0">
          <span className="font-bold text-[#2C3E50]">
            {index + 1} / {imagenes.length}
          </span>
          <span>
            {current.ancho}×{current.alto} px
          </span>
          <span>{formatBytes(current.tamano_bytes)}</span>
          <span className="uppercase">{current.mime_type?.replace('image/', '')}</span>
          {current.es_principal && (
            <span className="flex items-center gap-1 text-amber-600 font-bold">
              <Star className="w-3 h-3 fill-amber-400" /> Principal
            </span>
          )}
          {current.procesada && (
            <span
              title={(current.motivos_procesamiento || []).join('\n') || 'Imagen procesada'}
              className="flex items-center gap-1 text-sky-600 font-bold cursor-help"
            >
              <Wand2 className="w-3 h-3" /> Procesada
            </span>
          )}
        </div>

        {/* Miniaturas */}
        {imagenes.length > 1 && (
          <div className="px-5 pb-4 pt-1 flex items-center gap-2 overflow-x-auto shrink-0">
            {imagenes.map((img, i) => (
              <button
                key={img.id}
                type="button"
                onClick={() => setIndex(i)}
                className={`relative w-14 h-14 rounded-lg overflow-hidden border-2 shrink-0 ${
                  i === index ? 'border-[#1A5276]' : 'border-[#E2E8F0] opacity-70 hover:opacity-100'
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={getDisplaySkuImageUrl(img)} alt="" className="w-full h-full object-cover" />
                {img.es_principal && (
                  <Star className="absolute top-0.5 left-0.5 w-3 h-3 text-amber-400 fill-amber-400 drop-shadow" />
                )}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
