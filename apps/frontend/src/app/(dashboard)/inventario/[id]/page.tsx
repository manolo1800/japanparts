'use client';

import React, { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import {
  SkuSummary,
  CompatibilidadSummary,
  PublicacionSummary,
  MovimientoStockSummary,
  calculateItemChannelFinancials,
  MERCADOLIBRE_COMMISSION_RATE,
} from '@japonparts/shared';
import { apiClient } from '../../../../lib/api-client';
import { getDisplaySkuImageUrl, getPublicSkuImageUrl } from '../../../../lib/utils';
import { useAuth } from '../../../../context/auth-context';
import { Header } from '../../../../components/header';
import { AjusteStockModal } from '../../../../components/ajuste-stock-modal';
import { CompatibilidadModal } from '../../../../components/compatibilidad-modal';
import { PublicacionModal } from '../../../../components/publicacion-modal';
import { EditarSkuModal } from '../../../../components/editar-sku-modal';
import { SkuImagenesCarouselModal } from '../../../../components/sku-imagenes-carousel-modal';
import {
  ArrowLeft,
  SlidersHorizontal,
  Car,
  Share2,
  History,
  Info,
  Plus,
  Trash2,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  User,
  Pencil,
  Image as ImageIcon,
  Copy,
  Check,
  Star,
  ZoomIn,
} from 'lucide-react';
import Link from 'next/link';

export default function SkuDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { isAdmin } = useAuth();
  const id = params.id as string;

  const [activeTab, setActiveTab] = useState<'info' | 'compat' | 'pubs' | 'history'>('info');

  // Modales
  const [isStockModalOpen, setIsStockModalOpen] = useState(false);
  const [isCompatModalOpen, setIsCompatModalOpen] = useState(false);
  const [isPubModalOpen, setIsPubModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [carouselIndex, setCarouselIndex] = useState<number | null>(null);
  const [copiedFeedback, setCopiedFeedback] = useState<string | null>(null);
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deletingSku, setDeletingSku] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  // Queries
  const { data: sku, isLoading: isSkuLoading, refetch: refetchSku } = useQuery<SkuSummary>({
    queryKey: ['sku', id],
    queryFn: async () => {
      const res = await apiClient.get<SkuSummary>(`/sku/${id}`);
      return res.data!;
    },
  });

  const { data: compatibilidades, refetch: refetchCompat } = useQuery<CompatibilidadSummary[]>({
    queryKey: ['sku-compat', id],
    queryFn: async () => {
      const res = await apiClient.get<CompatibilidadSummary[]>(`/sku/${id}/compatibilidad`);
      return res.data!;
    },
  });

  const { data: publicaciones, refetch: refetchPubs } = useQuery<PublicacionSummary[]>({
    queryKey: ['sku-pubs', id],
    queryFn: async () => {
      const res = await apiClient.get<PublicacionSummary[]>(`/sku/${id}/publicaciones`);
      return res.data!;
    },
  });

  const { data: movimientos, refetch: refetchMovs } = useQuery<MovimientoStockSummary[]>({
    queryKey: ['sku-movs', id],
    queryFn: async () => {
      const res = await apiClient.get<MovimientoStockSummary[]>(`/sku/${id}/movimientos`);
      return res.data!;
    },
  });

  const handleDeleteCompat = async (compId: string) => {
    if (!confirm('¿Eliminar esta compatibilidad vehicular?')) return;
    try {
      await apiClient.delete(`/sku/${id}/compatibilidad/${compId}`);
      refetchCompat();
      refetchSku();
    } catch (err: any) {
      alert(err.message || 'Error al eliminar');
    }
  };

  const handleDeletePub = async (pubId: string) => {
    if (!confirm('¿Eliminar esta publicación?')) return;
    try {
      await apiClient.delete(`/publicacion/${pubId}`);
      refetchPubs();
      refetchSku();
    } catch (err: any) {
      alert(err.message || 'Error al eliminar');
    }
  };

  const handleCopyUrls = async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedFeedback(label);
      setTimeout(() => setCopiedFeedback(null), 2200);
    } catch {
      alert('No se pudo copiar al portapapeles');
    }
  };

  const handleSoftDeleteSku = async () => {
    setDeletingSku(true);
    setDeleteError(null);
    try {
      await apiClient.delete(`/sku/${id}`);
      router.push('/inventario');
    } catch (err: any) {
      setDeleteError(err?.message || 'No se pudo eliminar el SKU');
      setDeletingSku(false);
    }
  };

  if (isSkuLoading || !sku) {
    return (
      <div className="min-h-screen bg-[#080c14] flex items-center justify-center">
        <div className="w-8 h-8 border-4 border-rose-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  const isCritico = sku.stock_actual <= sku.stock_minimo;
  const isAgotado = sku.stock_actual <= 0;

  return (
    <div className="pb-16">
      <Header
        title={`Ficha de Repuesto: ${sku.sku_interno}`}
        subtitle={`${sku.nombre} — ${sku.marca}`}
        onRefresh={() => {
          refetchSku();
          refetchCompat();
          refetchPubs();
          refetchMovs();
        }}
        showNewSkuBtn={false}
      />

      <div className="p-8 max-w-7xl mx-auto space-y-6">
        {/* Back button and quick actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <Link
            href="/inventario"
            className="inline-flex items-center gap-2 text-xs font-semibold text-[#7F8C8D] hover:text-[#1A5276] transition"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver al Inventario</span>
          </Link>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setIsEditModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#E2E8F0] text-[#2C3E50] text-xs font-semibold shadow-sm transition"
              title="Editar todos los datos iniciales"
            >
              <Pencil className="w-3.5 h-3.5 text-[#1A5276]" />
              <span>Editar Datos</span>
            </button>

            <button
              onClick={() => setIsStockModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#E2E8F0] text-[#2C3E50] text-xs font-semibold shadow-sm transition"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-[#1A5276]" />
              <span>Ajustar Stock</span>
            </button>

            <button
              onClick={() => setIsCompatModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-slate-50 border border-[#E2E8F0] text-[#2C3E50] text-xs font-semibold shadow-sm transition"
            >
              <Car className="w-3.5 h-3.5 text-[#7F8C8D]" />
              <span>+ Vehículo</span>
            </button>

            <button
              onClick={() => setIsPubModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-[#1A5276] hover:bg-[#154360] text-white text-xs font-bold shadow-md shadow-[#1A5276]/20 transition"
            >
              <Share2 className="w-3.5 h-3.5" />
              <span>+ Publicación</span>
            </button>

            {isAdmin && (
              <button
                onClick={() => {
                  setDeleteError(null);
                  setIsDeleteModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white hover:bg-red-50 border border-red-200 text-red-600 text-xs font-semibold shadow-sm transition"
                title="Eliminar SKU (borrado suave)"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Eliminar</span>
              </button>
            )}
          </div>
        </div>

        {/* Hero Card with Status */}
        <div className="bg-white p-6 rounded-2xl border border-[#E2E8F0] shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div className="space-y-1.5">
            <div className="flex items-center gap-3">
              <span className="font-mono font-black text-xl text-[#1A5276] bg-[#EFF6FF] px-3.5 py-1.5 rounded-xl border border-[#BFDBFE]">
                {sku.sku_interno}
              </span>
              <span className="text-sm font-bold text-[#2C3E50] bg-[#F8F9FA] px-2.5 py-1 rounded-lg border border-[#E2E8F0]">
                {sku.marca}
              </span>
              {sku.codigo_fabricante && (
                <span className="text-xs text-[#7F8C8D] font-mono">
                  OEM: {sku.codigo_fabricante}
                </span>
              )}
            </div>
            <h2 className="text-lg font-bold text-[#2C3E50]">{sku.nombre}</h2>
            {sku.ubicacion && (
              <p className="text-xs text-[#7F8C8D]">
                Ubicación almacén: <span className="text-[#2C3E50] font-mono font-semibold">{sku.ubicacion}</span>
              </p>
            )}
          </div>

          <div className="flex items-center gap-6 divide-x divide-[#E2E8F0]">
            <div className="text-right">
              <span className="text-[11px] text-[#7F8C8D] uppercase font-semibold tracking-wider block">
                Stock Actual
              </span>
              <div className="flex items-center gap-2 mt-1 justify-end">
                {isAgotado ? (
                  <span className="text-red-600 font-black text-xl flex items-center gap-1 font-mono">
                    <XCircle className="w-4 h-4" /> 0
                  </span>
                ) : isCritico ? (
                  <span className="text-amber-600 font-black text-xl flex items-center gap-1 font-mono">
                    <AlertTriangle className="w-4 h-4" /> {sku.stock_actual}
                  </span>
                ) : (
                  <span className="text-emerald-600 font-black text-xl flex items-center gap-1 font-mono">
                    <CheckCircle2 className="w-4 h-4" /> {sku.stock_actual}
                  </span>
                )}
                <span className="text-[11px] text-[#95A5A6] font-mono">/ mín {sku.stock_minimo}</span>
              </div>
            </div>

            <div className="pl-6 text-right">
              <span className="text-[11px] text-[#7F8C8D] uppercase font-semibold tracking-wider block">
                Precio Base
              </span>
              <span className="text-2xl font-black text-[#2C3E50] font-mono block mt-0.5">
                ${Number(sku.precio_base).toFixed(2)}
              </span>
              <span className="text-[10px] text-[#7F8C8D] font-mono">
                Costo: ${Number(sku.costo_promedio).toFixed(2)}
              </span>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="flex items-center gap-2 border-b border-[#E2E8F0] pb-px">
          {[
            { id: 'info', label: 'Información General', icon: Info, count: null },
            { id: 'compat', label: 'Compatibilidad Vehicular', icon: Car, count: compatibilidades?.length || 0 },
            { id: 'pubs', label: 'Publicaciones Canales', icon: Share2, count: publicaciones?.length || 0 },
            { id: 'history', label: 'Historial de Stock', icon: History, count: movimientos?.length || 0 },
          ].map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id as any)}
                className={`flex items-center gap-2 px-4 py-3 text-xs font-bold border-b-2 transition -mb-px ${
                  isActive
                    ? 'border-[#1A5276] text-[#1A5276]'
                    : 'border-transparent text-[#7F8C8D] hover:text-[#2C3E50] hover:border-slate-300'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
                {tab.count !== null && (
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-mono ${
                    isActive ? 'bg-[#EFF6FF] text-[#1A5276]' : 'bg-[#F8F9FA] text-[#7F8C8D] border border-[#E2E8F0]'
                  }`}>
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Tab 1: Info General */}
        {activeTab === 'info' && (
          <div className="space-y-6">
            {/* Galería de Imágenes del SKU */}
            <div className="bg-white p-6 rounded-2xl border border-[#E2E8F0] shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2">
                  <ImageIcon className="w-4 h-4 text-[#1A5276]" />
                  <h3 className="text-sm font-bold text-[#2C3E50] uppercase tracking-wider">
                    Galería de Imágenes ({sku.imagenes?.length || 0} / 5)
                  </h3>
                </div>
                <div className="flex items-center gap-2">
                  {copiedFeedback && (
                    <span className="text-[11px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg flex items-center gap-1">
                      <Check className="w-3 h-3" /> {copiedFeedback}
                    </span>
                  )}
                  {(sku.imagenes?.length || 0) > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        handleCopyUrls(
                          (sku.imagenes || []).map((i) => getPublicSkuImageUrl(i)).join(','),
                          'URLs copiadas para ML',
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#F8F9FA] hover:bg-slate-100 border border-[#E2E8F0] text-[#2C3E50] text-xs font-semibold transition"
                    >
                      <Copy className="w-3.5 h-3.5 text-[#1A5276]" />
                      <span>Copiar URLs (ML)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setIsEditModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EFF6FF] hover:bg-blue-100 border border-[#BFDBFE] text-[#1A5276] text-xs font-bold transition"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Gestionar Imágenes</span>
                  </button>
                </div>
              </div>

              {(sku.imagenes?.length || 0) === 0 ? (
                <div className="py-8 text-center rounded-xl border border-dashed border-[#CBD5E1] bg-[#F8F9FA] text-xs text-[#7F8C8D]">
                  Este repuesto no tiene imágenes cargadas aún.{' '}
                  <button
                    type="button"
                    onClick={() => setIsEditModalOpen(true)}
                    className="text-[#1A5276] font-bold hover:underline"
                  >
                    Agregar fotos
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                  {(sku.imagenes || []).map((img, idx) => (
                    <div
                      key={img.id}
                      className={`group relative rounded-xl overflow-hidden border bg-[#F8F9FA] ${
                        img.es_principal
                          ? 'border-amber-400 ring-1 ring-amber-300'
                          : 'border-[#E2E8F0]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setCarouselIndex(idx)}
                        className="block w-full aspect-square relative overflow-hidden"
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={getDisplaySkuImageUrl(img)}
                          alt={img.original_name}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-slate-900/35 opacity-0 group-hover:opacity-100 transition flex items-center justify-center">
                          <ZoomIn className="w-5 h-5 text-white" />
                        </span>
                        {img.es_principal && (
                          <span className="absolute top-1.5 left-1.5 text-[9px] font-bold bg-amber-400 text-white px-1.5 py-0.5 rounded flex items-center gap-0.5">
                            <Star className="w-2.5 h-2.5 fill-white" /> Principal
                          </span>
                        )}
                      </button>
                      <div className="px-2 py-1.5 bg-white border-t border-[#E2E8F0] flex items-center justify-between gap-1">
                        <span className="text-[10px] font-mono text-[#7F8C8D] truncate">
                          {img.ancho}×{img.alto}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            handleCopyUrls(getPublicSkuImageUrl(img), 'URL copiada')
                          }
                          className="p-1 rounded hover:bg-slate-100 text-[#7F8C8D] hover:text-[#1A5276]"
                          title="Copiar URL pública"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-white p-6 rounded-2xl border border-[#E2E8F0] shadow-sm grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-[#2C3E50] uppercase tracking-wider">
                  Detalles Técnicos
                </h3>
                <button
                  onClick={() => setIsEditModalOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-[#1A5276] hover:text-[#154360] font-semibold hover:underline"
                >
                  <Pencil className="w-3 h-3" />
                  <span>Editar</span>
                </button>
              </div>
              <div className="space-y-3 text-xs">
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">SKU Interno:</span>
                  <span className="font-mono font-bold text-[#1A5276]">{sku.sku_interno}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Marca:</span>
                  <span className="text-[#2C3E50] font-semibold">{sku.marca}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Código Fabricante:</span>
                  <span className="font-mono text-[#2C3E50]">{sku.codigo_fabricante || 'N/A'}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Ubicación Almacén:</span>
                  <span className="text-[#2C3E50] font-medium">{sku.ubicacion || 'Sin asignar'}</span>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-bold text-[#2C3E50] uppercase tracking-wider">
                Métricas & Descripción
              </h3>
              <div className="space-y-3 text-xs">
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Precio Base Venta:</span>
                  <span className="font-mono font-bold text-emerald-700">${Number(sku.precio_base).toFixed(2)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Costo Promedio:</span>
                  <span className="font-mono text-[#2C3E50]">${Number(sku.costo_promedio).toFixed(2)}</span>
                </div>
                <div className="flex justify-between py-2 border-b border-[#E2E8F0]">
                  <span className="text-[#7F8C8D]">Margen Venta Directa (0% com.):</span>
                  <span className="font-mono text-[#1A5276] font-bold">
                    ${(Number(sku.precio_base) - Number(sku.costo_promedio)).toFixed(2)}
                  </span>
                </div>
                <div className="p-2.5 rounded-xl border border-amber-200 bg-amber-50/70 space-y-1">
                  <div className="flex justify-between items-center text-xs">
                    <span className="text-amber-900 font-bold flex items-center gap-1">
                      <span>Ganancia MercadoLibre</span>
                      <span className="text-[10px] bg-amber-200/80 text-amber-800 px-1.5 py-0.2 rounded font-mono">
                        -12% com.
                      </span>
                    </span>
                    <span className="font-mono font-bold text-amber-900 text-sm">
                      ${((Number(sku.precio_base) * 0.88) - Number(sku.costo_promedio)).toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between text-[11px] text-amber-800/80 font-mono">
                    <span>Retención ML (12%): -${(Number(sku.precio_base) * MERCADOLIBRE_COMMISSION_RATE).toFixed(2)}</span>
                    <span>Neto recibido: ${(Number(sku.precio_base) * 0.88).toFixed(2)}</span>
                  </div>
                </div>
                <div className="pt-2">
                  <span className="text-[#7F8C8D] block mb-1">Descripción:</span>
                  <p className="text-[#2C3E50] text-xs bg-[#F8F9FA] p-3.5 rounded-xl border border-[#E2E8F0]">
                    {sku.descripcion || 'Sin descripción registrada para esta pieza.'}
                  </p>
                </div>
              </div>
            </div>
            </div>
          </div>
        )}

        {/* Tab 2: Compatibilidad Vehicular */}
        {activeTab === 'compat' && (
          <div className="bg-white rounded-2xl border border-[#E2E8F0] overflow-hidden shadow-sm">
            <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8F9FA]">
              <div className="text-xs text-[#2C3E50] font-semibold">
                Vehículos compatibles con este repuesto ({compatibilidades?.length || 0})
              </div>
              <button
                onClick={() => setIsCompatModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A5276] hover:bg-[#154360] text-white text-xs font-bold shadow-md shadow-[#1A5276]/20 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar Vehículo</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F9FA] text-[#7F8C8D] uppercase tracking-wider text-[10px] font-bold border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Marca Vehículo</th>
                    <th className="py-3 px-4">Modelo</th>
                    <th className="py-3 px-4 text-center">Rango Años</th>
                    <th className="py-3 px-4">Motorización</th>
                    <th className="py-3 px-4">Notas Técnicas</th>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {compatibilidades?.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#7F8C8D]">
                        No hay vehículos compatibles registrados aún.
                      </td>
                    </tr>
                  ) : (
                    compatibilidades?.map((comp) => (
                      <tr key={comp.id} className="hover:bg-[#F8FBFF] transition">
                        <td className="py-3 px-4 font-bold text-[#2C3E50]">{comp.marca_vehiculo}</td>
                        <td className="py-3 px-4 font-semibold text-[#1A5276]">{comp.modelo}</td>
                        <td className="py-3 px-4 text-center font-mono text-[#2C3E50]">
                          {comp.anio_desde} — {comp.anio_hasta || 'Presente'}
                        </td>
                        <td className="py-3 px-4 font-mono text-[#7F8C8D]">{comp.motor || 'Todos'}</td>
                        <td className="py-3 px-4 text-[#7F8C8D] text-[11px] max-w-xs">{comp.notas || '—'}</td>
                        <td className="py-3 px-4 text-right">
                          <button
                            onClick={() => handleDeleteCompat(comp.id)}
                            className="p-1 rounded text-[#7F8C8D] hover:text-red-600 hover:bg-red-50 transition"
                            title="Eliminar"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Publicaciones Multicanal */}
        {activeTab === 'pubs' && (
          <div className="bg-white rounded-2xl border border-[#E2E8F0] overflow-hidden shadow-sm">
            <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8F9FA]">
              <div className="text-xs text-[#2C3E50] font-semibold">
                Publicaciones en Canales de Venta ({publicaciones?.length || 0})
              </div>
              <button
                onClick={() => setIsPubModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1A5276] hover:bg-[#154360] text-white text-xs font-bold shadow-md shadow-[#1A5276]/20 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nueva Publicación</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F9FA] text-[#7F8C8D] uppercase tracking-wider text-[10px] font-bold border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Canal</th>
                    <th className="py-3 px-4">Título Publicación</th>
                    <th className="py-3 px-4 text-right">Precio Canal</th>
                    <th className="py-3 px-4 text-right">Comisión / Neto</th>
                    <th className="py-3 px-4 text-right">Ganancia Neta</th>
                    <th className="py-3 px-4 text-center">Stock</th>
                    <th className="py-3 px-4 text-center">Estado</th>
                    <th className="py-3 px-4 text-right">Acción</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0]">
                  {publicaciones?.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-[#7F8C8D]">
                        No hay publicaciones registradas para este SKU.
                      </td>
                    </tr>
                  ) : (
                    publicaciones?.map((pub) => {
                      const fin = calculateItemChannelFinancials(pub.precio, sku.costo_promedio, pub.canal);
                      return (
                        <tr key={pub.id} className="hover:bg-[#F8FBFF] transition">
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase font-bold ${
                                pub.canal === 'ml'
                                  ? 'bg-amber-50 text-amber-700 border border-amber-200'
                                  : pub.canal === 'whatsapp'
                                    ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                    : 'bg-blue-50 text-blue-700 border border-blue-200'
                              }`}
                            >
                              {pub.canal}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-semibold text-[#2C3E50]">{pub.titulo}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold text-[#2C3E50]">
                            ${Number(pub.precio).toFixed(2)}
                          </td>
                          <td className="py-3 px-4 text-right font-mono">
                            {fin.esMercadoLibre ? (
                              <div>
                                <span className="text-amber-700 font-bold block text-[11px]">
                                  ML (12%): -${fin.comision.toFixed(2)}
                                </span>
                                <span className="text-[10px] text-[#7F8C8D]">Neto: ${fin.ingresoNeto.toFixed(2)}</span>
                              </div>
                            ) : (
                              <span className="text-emerald-700 font-medium text-[11px]">0% comisión</span>
                            )}
                          </td>
                          <td className="py-3 px-4 text-right font-mono">
                            <span
                              className={`font-bold block text-xs ${
                                fin.gananciaNeta >= 0 ? 'text-emerald-700' : 'text-red-600'
                              }`}
                            >
                              ${fin.gananciaNeta.toFixed(2)}
                            </span>
                            <span className="text-[10px] text-[#7F8C8D]">({fin.margenPorcentaje}%)</span>
                          </td>
                          <td className="py-3 px-4 text-center font-mono text-[#2C3E50]">
                            {pub.stock_publicado}
                          </td>
                          <td className="py-3 px-4 text-center">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                              {pub.estado}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <button
                              onClick={() => handleDeletePub(pub.id)}
                              className="p-1 rounded text-[#7F8C8D] hover:text-red-600 hover:bg-red-50 transition"
                              title="Eliminar"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 4: Historial de Stock */}
        {activeTab === 'history' && (
          <div className="bg-white rounded-2xl border border-[#E2E8F0] overflow-hidden shadow-sm">
            <div className="p-4 border-b border-[#E2E8F0] flex items-center justify-between bg-[#F8F9FA]">
              <div className="text-xs text-[#2C3E50] font-semibold">
                Trazabilidad y Auditoría de Movimientos ({movimientos?.length || 0})
              </div>
              <button
                onClick={() => setIsStockModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-[#E2E8F0] text-[#2C3E50] text-xs font-semibold shadow-sm transition"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#1A5276]" />
                <span>Registrar Ajuste</span>
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#F8F9FA] text-[#7F8C8D] uppercase tracking-wider text-[10px] font-bold border-b border-[#E2E8F0]">
                  <tr>
                    <th className="py-3 px-4">Fecha / Hora</th>
                    <th className="py-3 px-4">Tipo Movimiento</th>
                    <th className="py-3 px-4 text-center">Cantidad</th>
                    <th className="py-3 px-4">Referencia</th>
                    <th className="py-3 px-4">Usuario Auditor</th>
                    <th className="py-3 px-4">Notas del Movimiento</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] font-medium">
                  {movimientos?.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-[#7F8C8D]">
                        No hay movimientos registrados para este repuesto.
                      </td>
                    </tr>
                  ) : (
                    movimientos?.map((mov) => {
                      const isEntrada = mov.tipo === 'entrada';
                      const isSalida = mov.tipo === 'salida';

                      return (
                        <tr key={mov.id} className="hover:bg-[#F8FBFF] transition">
                          <td className="py-3 px-4 font-mono text-[11px] text-[#7F8C8D] whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <Clock className="w-3.5 h-3.5 text-[#95A5A6]" />
                              <span>{new Date(mov.created_at).toLocaleString()}</span>
                            </div>
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded font-mono text-[10px] uppercase font-bold ${
                                isEntrada
                                  ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                  : isSalida
                                    ? 'bg-blue-50 text-blue-700 border border-blue-200'
                                    : 'bg-amber-50 text-amber-700 border border-amber-200'
                              }`}
                            >
                              {mov.tipo}
                            </span>
                          </td>
                          <td className="py-3 px-4 text-center font-mono font-bold whitespace-nowrap">
                            <span
                              className={
                                isEntrada
                                  ? 'text-emerald-700'
                                  : isSalida
                                    ? 'text-blue-700'
                                    : 'text-[#2C3E50]'
                              }
                            >
                              {isEntrada ? `+${mov.cantidad}` : isSalida ? `-${mov.cantidad}` : mov.cantidad}
                            </span>
                          </td>
                          <td className="py-3 px-4 font-mono text-[11px] text-[#7F8C8D]">
                            {mov.referencia_tipo || 'Manual'}
                          </td>
                          <td className="py-3 px-4 whitespace-nowrap text-[#2C3E50] text-[11px]">
                            <div className="flex items-center gap-1.5">
                              <User className="w-3.5 h-3.5 text-[#95A5A6]" />
                              <span>{mov.usuario?.nombre || 'Sistema'}</span>
                            </div>
                          </td>
                          <td className="py-3 px-4 text-[#7F8C8D] text-[11px]">
                            {mov.notas || '—'}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Modales */}
      <AjusteStockModal
        sku={sku}
        isOpen={isStockModalOpen}
        onClose={() => setIsStockModalOpen(false)}
        onSuccess={() => {
          refetchSku();
          refetchMovs();
        }}
      />

      <CompatibilidadModal
        sku={sku}
        isOpen={isCompatModalOpen}
        onClose={() => setIsCompatModalOpen(false)}
        onSuccess={() => {
          refetchCompat();
          refetchSku();
        }}
      />

      <PublicacionModal
        sku={sku}
        isOpen={isPubModalOpen}
        onClose={() => setIsPubModalOpen(false)}
        onSuccess={() => {
          refetchPubs();
          refetchSku();
        }}
      />

      <EditarSkuModal
        sku={sku}
        isOpen={isEditModalOpen}
        onClose={() => setIsEditModalOpen(false)}
        onSuccess={() => {
          refetchSku();
        }}
      />

      {carouselIndex !== null && (sku.imagenes?.length || 0) > 0 && (
        <SkuImagenesCarouselModal
          sku={sku}
          initialIndex={carouselIndex}
          onClose={() => setCarouselIndex(null)}
        />
      )}

      {isDeleteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm"
          onClick={() => !deletingSku && setIsDeleteModalOpen(false)}
        >
          <div
            className="w-full max-w-md bg-white rounded-2xl border border-[#E2E8F0] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-6 py-4 border-b border-[#E2E8F0] bg-red-50 flex items-center gap-2.5">
              <Trash2 className="w-4 h-4 text-red-600 shrink-0" />
              <h3 className="text-sm font-bold text-red-900">Eliminar SKU del catálogo activo</h3>
            </div>
            <div className="p-6 space-y-3 text-xs text-[#2C3E50]">
              <p>
                ¿Seguro que deseas eliminar{' '}
                <strong className="font-mono text-[#1A5276]">{sku.sku_interno}</strong> —{' '}
                <strong>{sku.nombre}</strong>?
              </p>
              <p className="text-[#7F8C8D] bg-[#F8F9FA] p-3 rounded-xl border border-[#E2E8F0]">
                Este repuesto se ocultará del catálogo activo, pero se conservará en el historial de
                órdenes y facturas.
              </p>
              {deleteError && <p className="text-red-600 font-semibold">{deleteError}</p>}
            </div>
            <div className="px-6 py-3.5 border-t border-[#E2E8F0] bg-[#F8F9FA] flex justify-end gap-2.5">
              <button
                type="button"
                disabled={deletingSku}
                onClick={() => setIsDeleteModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-[#E2E8F0] bg-white text-[#2C3E50] hover:bg-slate-50 font-semibold text-xs transition"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingSku}
                onClick={handleSoftDeleteSku}
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white font-bold text-xs shadow-sm transition disabled:opacity-50"
              >
                {deletingSku ? 'Eliminando...' : 'Sí, eliminar del catálogo'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
