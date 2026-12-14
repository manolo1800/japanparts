'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AnalisisImagenesResponse,
  AnalisisImagenItem,
  SKU_MAX_IMAGES,
  SkuImagenSummary,
} from '@japonparts/shared';
import { apiClient } from '../lib/api-client';
import { getDisplaySkuImageUrl } from '../lib/utils';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ImagePlus,
  Loader2,
  Star,
  Trash2,
  UploadCloud,
  X,
  Wand2,
} from 'lucide-react';

export interface SkuImagenesPendientesState {
  /** Archivos válidos listos para subir (los inválidos se excluyen). */
  files: File[];
  /** Hay al menos una imagen que será procesada. */
  requiereConfirmacion: boolean;
  /** El usuario aceptó explícitamente el procesamiento. */
  confirmado: boolean;
  analizando: boolean;
  /** Se puede enviar: no está analizando y (no requiere confirmación o ya confirmó). */
  puedeGuardar: boolean;
  /** Valor para `confirmar_procesamiento`. */
  confirmarProcesamiento: boolean;
}

interface PendingItem {
  key: string;
  file: File;
  preview: string;
  analysis?: AnalisisImagenItem;
  analyzing: boolean;
  error?: string;
}

interface Props {
  mode: 'creacion' | 'edicion';
  skuId?: string;
  initialImages?: SkuImagenSummary[];
  /** Modo creación: notifica estado de archivos pendientes al formulario padre. */
  onPendingChange?: (state: SkuImagenesPendientesState) => void;
  /** Modo edición: notifica el listado actualizado de imágenes guardadas. */
  onImagesChange?: (images: SkuImagenSummary[]) => void;
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

let keyCounter = 0;

export function SkuImagenesUploader({
  mode,
  skuId,
  initialImages,
  onPendingChange,
  onImagesChange,
}: Props) {
  const [saved, setSaved] = useState<SkuImagenSummary[]>(initialImages || []);
  const [pending, setPending] = useState<PendingItem[]>([]);
  const [confirmado, setConfirmado] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef<PendingItem[]>([]);
  pendingRef.current = pending;

  // Cargar imágenes guardadas en modo edición si no se entregaron
  useEffect(() => {
    if (mode !== 'edicion' || !skuId) return;
    if (initialImages) {
      setSaved(initialImages);
      return;
    }
    apiClient
      .get<SkuImagenSummary[]>(`/sku/${skuId}/imagenes`)
      .then((res) => setSaved(res.data || []))
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, skuId, initialImages]);

  // Liberar object URLs al desmontar
  useEffect(() => {
    return () => {
      pendingRef.current.forEach((p) => URL.revokeObjectURL(p.preview));
    };
  }, []);

  const validPending = pending.filter((p) => p.analysis?.valido && !p.error);
  const procesables = validPending.filter((p) => p.analysis?.requiere_procesamiento);
  const analizando = pending.some((p) => p.analyzing);
  const requiereConfirmacion = procesables.length > 0;

  useEffect(() => {
    if (!requiereConfirmacion) setConfirmado(false);
  }, [requiereConfirmacion]);

  useEffect(() => {
    if (!onPendingChange) return;
    onPendingChange({
      files: validPending.map((p) => p.file),
      requiereConfirmacion,
      confirmado,
      analizando,
      puedeGuardar: !analizando && (!requiereConfirmacion || confirmado),
      confirmarProcesamiento: requiereConfirmacion && confirmado,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending, confirmado]);

  const capacidad = SKU_MAX_IMAGES - saved.length - pending.length;
  const total = saved.length + pending.length;

  const addFiles = useCallback(
    async (incoming: File[]) => {
      setError(null);
      setSuccess(null);
      const images = incoming.filter((f) => f.type.startsWith('image/') || /\.(heic|heif|avif)$/i.test(f.name));
      if (images.length === 0) {
        if (incoming.length > 0) setError('Solo se aceptan archivos de imagen.');
        return;
      }
      const free = SKU_MAX_IMAGES - saved.length - pendingRef.current.length;
      if (free <= 0) {
        setError(`Máximo ${SKU_MAX_IMAGES} imágenes por repuesto.`);
        return;
      }
      const accepted = images.slice(0, free);
      if (images.length > free) {
        setError(`Solo se agregaron ${free} imagen(es); el máximo es ${SKU_MAX_IMAGES} por repuesto.`);
      }

      const newItems: PendingItem[] = accepted.map((file) => ({
        key: `p-${++keyCounter}`,
        file,
        preview: URL.createObjectURL(file),
        analyzing: true,
      }));
      setPending((prev) => [...prev, ...newItems]);

      try {
        const fd = new FormData();
        accepted.forEach((f) => fd.append('files', f));
        const res = await apiClient.upload<AnalisisImagenesResponse>('/sku/imagenes/analizar', fd);
        const items = res.data?.items || [];
        setPending((prev) =>
          prev.map((p) => {
            const idx = newItems.findIndex((n) => n.key === p.key);
            if (idx < 0) return p;
            const analysis = items.find((i) => i.index === idx) || items[idx];
            return { ...p, analyzing: false, analysis };
          }),
        );
      } catch (err: any) {
        const msg = err?.message || 'No se pudo analizar la imagen';
        setPending((prev) =>
          prev.map((p) =>
            newItems.some((n) => n.key === p.key) ? { ...p, analyzing: false, error: msg } : p,
          ),
        );
      }
    },
    [saved.length],
  );

  const removePending = (key: string) => {
    setPending((prev) => {
      const item = prev.find((p) => p.key === key);
      if (item) URL.revokeObjectURL(item.preview);
      return prev.filter((p) => p.key !== key);
    });
  };

  // Pegado (Ctrl+V) cuando el foco está dentro del componente
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const handler = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files || []).filter((f) => f.type.startsWith('image/'));
      if (files.length > 0) {
        e.preventDefault();
        addFiles(files);
      }
    };
    el.addEventListener('paste', handler);
    return () => el.removeEventListener('paste', handler);
  }, [addFiles]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragOver(false);
    addFiles(Array.from(e.dataTransfer.files || []));
  };

  const updateSaved = (list: SkuImagenSummary[]) => {
    setSaved(list);
    onImagesChange?.(list);
  };

  const uploadPending = async () => {
    if (!skuId || validPending.length === 0) return;
    setError(null);
    setSuccess(null);
    setUploading(true);
    try {
      const fd = new FormData();
      validPending.forEach((p) => fd.append('files', p.file));
      fd.append('confirmar_procesamiento', requiereConfirmacion && confirmado ? 'true' : 'false');
      await apiClient.upload<SkuImagenSummary[]>(`/sku/${skuId}/imagenes`, fd);
      pending.forEach((p) => URL.revokeObjectURL(p.preview));
      setPending([]);
      setConfirmado(false);
      const res = await apiClient.get<SkuImagenSummary[]>(`/sku/${skuId}/imagenes`);
      updateSaved(res.data || []);
      setSuccess('Imágenes guardadas correctamente.');
    } catch (err: any) {
      const motivos: string[] | undefined = err?.payload?.data?.motivos || err?.payload?.motivos;
      setError(
        err?.message
          ? motivos?.length
            ? `${err.message} (${motivos.join('; ')})`
            : err.message
          : 'No se pudieron subir las imágenes',
      );
    } finally {
      setUploading(false);
    }
  };

  const reorder = async (index: number, dir: -1 | 1) => {
    if (!skuId) return;
    const target = index + dir;
    if (target < 0 || target >= saved.length) return;
    const next = [...saved];
    [next[index], next[target]] = [next[target], next[index]];
    setBusy(true);
    setError(null);
    try {
      const res = await apiClient.patch<SkuImagenSummary[]>(`/sku/${skuId}/imagenes/reordenar`, {
        imagen_ids: next.map((i) => i.id),
      });
      updateSaved(Array.isArray(res.data) ? res.data : next);
    } catch (err: any) {
      setError(err.message || 'No se pudo reordenar');
    } finally {
      setBusy(false);
    }
  };

  const makePrincipal = async (img: SkuImagenSummary) => {
    if (!skuId || img.es_principal) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.patch(`/sku/${skuId}/imagenes/${img.id}/principal`);
      const res = await apiClient.get<SkuImagenSummary[]>(`/sku/${skuId}/imagenes`);
      updateSaved(res.data || []);
    } catch (err: any) {
      setError(err.message || 'No se pudo marcar como principal');
    } finally {
      setBusy(false);
    }
  };

  const deleteImage = async (img: SkuImagenSummary) => {
    if (!skuId) return;
    setBusy(true);
    setError(null);
    try {
      await apiClient.delete(`/sku/${skuId}/imagenes/${img.id}`);
      const res = await apiClient.get<SkuImagenSummary[]>(`/sku/${skuId}/imagenes`);
      updateSaved(res.data || []);
      setDeleteId(null);
    } catch (err: any) {
      setError(err.message || 'No se pudo eliminar la imagen');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={rootRef} tabIndex={-1} className="outline-none">
      <div className="flex items-center justify-between mb-2">
        <label className="block text-xs font-bold text-[#2C3E50] uppercase tracking-wider">
          Imágenes del Repuesto{' '}
          <span className="normal-case font-medium text-[#7F8C8D]">
            (Opcional — máx. {SKU_MAX_IMAGES})
          </span>
        </label>
        <span className="text-[11px] font-mono font-bold text-[#1A5276] bg-[#EFF6FF] border border-[#BFDBFE] px-2 py-0.5 rounded">
          {total} / {SKU_MAX_IMAGES} imágenes
        </span>
      </div>

      {error && (
        <div className="mb-3 p-3 rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs flex items-start gap-2">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}
      {success && (
        <div className="mb-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs flex items-start gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{success}</span>
        </div>
      )}

      {/* Imágenes guardadas */}
      {mode === 'edicion' && saved.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 mb-3">
          {saved.map((img, i) => (
            <div
              key={img.id}
              className={`relative rounded-xl border overflow-hidden bg-white ${
                img.es_principal ? 'border-amber-400 ring-1 ring-amber-300' : 'border-[#E2E8F0]'
              }`}
            >
              <div className="aspect-square bg-[#F8F9FA]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={getDisplaySkuImageUrl(img)}
                  alt={img.original_name}
                  className="w-full h-full object-cover"
                />
              </div>
              {img.es_principal && (
                <span className="absolute top-1 left-1 text-[9px] font-bold bg-amber-400 text-white px-1.5 py-0.5 rounded">
                  Principal
                </span>
              )}
              {img.procesada && (
                <span
                  title={(img.motivos_procesamiento || []).join('\n') || 'Imagen procesada'}
                  className="absolute top-1 right-1 text-[9px] font-bold bg-sky-500 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5 cursor-help"
                >
                  <Wand2 className="w-2.5 h-2.5" />
                  Procesada
                </span>
              )}
              <div className="px-1.5 py-1 text-[9px] text-[#7F8C8D] font-mono truncate">
                {img.ancho}×{img.alto} · {formatBytes(img.tamano_bytes)}
              </div>
              {deleteId === img.id ? (
                <div className="flex items-center justify-between gap-1 px-1.5 pb-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => deleteImage(img)}
                    className="flex-1 text-[10px] font-bold py-1 rounded bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    Eliminar
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteId(null)}
                    className="flex-1 text-[10px] font-semibold py-1 rounded border border-[#E2E8F0] text-[#2C3E50] hover:bg-slate-50"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <div className="flex items-center justify-between px-1 pb-1.5">
                  <button
                    type="button"
                    disabled={busy || i === 0}
                    onClick={() => reorder(i, -1)}
                    className="p-1 rounded hover:bg-slate-100 text-[#7F8C8D] disabled:opacity-30"
                    title="Mover a la izquierda"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => makePrincipal(img)}
                    className={`p-1 rounded hover:bg-amber-50 ${
                      img.es_principal ? 'text-amber-500' : 'text-[#95A5A6] hover:text-amber-500'
                    }`}
                    title={img.es_principal ? 'Imagen principal' : 'Marcar como principal'}
                  >
                    <Star className={`w-3.5 h-3.5 ${img.es_principal ? 'fill-amber-400' : ''}`} />
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setDeleteId(img.id)}
                    className="p-1 rounded hover:bg-red-50 text-[#95A5A6] hover:text-red-600"
                    title="Eliminar imagen"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busy || i === saved.length - 1}
                    onClick={() => reorder(i, 1)}
                    className="p-1 rounded hover:bg-slate-100 text-[#7F8C8D] disabled:opacity-30"
                    title="Mover a la derecha"
                  >
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Zona de carga */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => capacidad > 0 && inputRef.current?.click()}
        className={`rounded-xl border-2 border-dashed px-4 py-5 text-center transition ${
          capacidad <= 0
            ? 'border-[#E2E8F0] bg-slate-50 opacity-60 cursor-not-allowed'
            : dragOver
              ? 'border-[#4A90E2] bg-[#EFF6FF] cursor-pointer'
              : 'border-[#CBD5E1] bg-[#F8F9FA] hover:border-[#4A90E2] cursor-pointer'
        }`}
      >
        <UploadCloud className="w-6 h-6 mx-auto text-[#7F8C8D] mb-1" />
        <p className="text-xs font-semibold text-[#2C3E50]">
          {capacidad <= 0
            ? `Alcanzaste el máximo de ${SKU_MAX_IMAGES} imágenes`
            : 'Arrastra imágenes, haz clic para seleccionar o pega con Ctrl+V'}
        </p>
        <p className="text-[10px] text-[#7F8C8D] mt-0.5">
          Se analizan automáticamente para MercadoLibre y WhatsApp antes de guardarse.
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          disabled={capacidad <= 0}
          className="hidden"
          onChange={(e) => {
            addFiles(Array.from(e.target.files || []));
            e.target.value = '';
          }}
        />
      </div>

      {/* Cola pendiente */}
      {pending.length > 0 && (
        <div className="mt-3 space-y-2">
          {pending.map((p) => {
            const a = p.analysis;
            const meta = a?.metadata_original;
            const invalid = !!p.error || (a && !a.valido);
            const process = !invalid && a?.requiere_procesamiento;
            const tone = p.analyzing
              ? 'border-[#E2E8F0] bg-white'
              : invalid
                ? 'border-red-200 bg-red-50'
                : process
                  ? 'border-amber-200 bg-amber-50'
                  : 'border-emerald-200 bg-emerald-50';
            return (
              <div key={p.key} className={`flex gap-3 p-2.5 rounded-xl border ${tone}`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={p.preview} alt={p.file.name} className="w-16 h-16 rounded-lg object-cover bg-white border border-[#E2E8F0] shrink-0" />
                <div className="flex-1 min-w-0 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#2C3E50] truncate">{p.file.name}</p>
                      <p className="text-[10px] font-mono text-[#7F8C8D]">
                        {meta ? `${meta.ancho}×${meta.alto} px · ${meta.formato?.toUpperCase()} · ` : ''}
                        {formatBytes(meta?.tamano_bytes ?? p.file.size)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => removePending(p.key)}
                      className="p-1 rounded hover:bg-white/70 text-[#7F8C8D] hover:text-red-600 shrink-0"
                      title="Quitar"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {p.analyzing && (
                    <p className="mt-1 flex items-center gap-1.5 text-[#7F8C8D]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" /> Analizando imagen...
                    </p>
                  )}
                  {!p.analyzing && invalid && (
                    <div className="mt-1 text-red-700">
                      <p className="font-bold flex items-center gap-1">
                        <AlertCircle className="w-3.5 h-3.5" /> Archivo inválido
                      </p>
                      <p>{p.error || a?.advertencia || a?.motivos?.join('; ') || 'No se puede usar este archivo.'}</p>
                      <p className="text-[10px] mt-0.5">Quítalo para continuar.</p>
                    </div>
                  )}
                  {!p.analyzing && !invalid && !process && a && (
                    <p className="mt-1 font-bold text-emerald-700 flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" /> Lista sin cambios
                      <span className="font-normal text-emerald-700/80">
                        — cumple MercadoLibre y WhatsApp; se guardará tal cual.
                      </span>
                    </p>
                  )}
                  {!p.analyzing && process && a && (
                    <div className="mt-1 text-amber-800">
                      <p className="font-bold flex items-center gap-1">
                        <Wand2 className="w-3.5 h-3.5" /> Se procesará antes de guardar
                      </p>
                      <ul className="list-disc ml-4 mt-0.5 space-y-0.5">
                        {a.motivos.map((m, i) => (
                          <li key={`m${i}`}>{m}</li>
                        ))}
                      </ul>
                      {a.acciones_previstas?.length > 0 && (
                        <ul className="list-disc ml-4 mt-0.5 space-y-0.5 font-semibold">
                          {a.acciones_previstas.map((m, i) => (
                            <li key={`a${i}`}>{m}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                  {!p.analyzing && !invalid && a?.advertencia && (
                    <p className="mt-1 text-[10px] text-amber-700">{a.advertencia}</p>
                  )}
                </div>
              </div>
            );
          })}

          {requiereConfirmacion && (
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-amber-300 bg-amber-50 text-xs text-amber-900 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmado}
                onChange={(e) => setConfirmado(e.target.checked)}
                className="mt-0.5 w-4 h-4 accent-amber-600"
              />
              <span>
                Entiendo que <strong>{procesables.length}</strong> imagen(es) serán procesadas por los
                motivos indicados arriba para cumplir con MercadoLibre y WhatsApp. También puedes quitar
                esas imágenes para subirlas sin cambios.
              </span>
            </label>
          )}

          {mode === 'edicion' && (
            <div className="flex justify-end">
              <button
                type="button"
                onClick={uploadPending}
                disabled={
                  uploading ||
                  analizando ||
                  validPending.length === 0 ||
                  (requiereConfirmacion && !confirmado)
                }
                className="px-4 py-2 rounded-xl bg-[#1A5276] hover:bg-[#154360] text-white font-bold text-xs shadow-md shadow-[#1A5276]/20 transition flex items-center gap-2 disabled:opacity-50"
              >
                {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
                <span>
                  {uploading ? 'Subiendo...' : `Subir ${validPending.length} imagen(es)`}
                </span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
