'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
  DemandaNoCatalogadaReporteResponse,
  ProductoNoCatalogadoDetalleResponse,
  ConfiguracionDemandaSistema,
  EstadoProductoNoCatalogado,
  PeriodoDemanda,
  ParametroSistemaItem,
} from '@japonparts/shared';
import { apiClient } from '../lib/api-client';
import {
  AlertTriangle,
  Search,
  FileSpreadsheet,
  FileText,
  SlidersHorizontal,
  Eye,
  X,
  Merge,
  MessageSquareText,
  Calendar,
  Users,
  PackageSearch,
  CheckCircle2,
  Save,
} from 'lucide-react';

const ESTADO_LABELS: Record<EstadoProductoNoCatalogado, { label: string; cls: string }> = {
  [EstadoProductoNoCatalogado.NUEVO]: {
    label: 'Nuevo',
    cls: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  [EstadoProductoNoCatalogado.EN_EVALUACION]: {
    label: 'En evaluación',
    cls: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  [EstadoProductoNoCatalogado.APROBADO_COMPRA]: {
    label: 'Aprobado compra',
    cls: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  [EstadoProductoNoCatalogado.INCORPORADO_STOCK]: {
    label: 'Incorporado stock',
    cls: 'bg-purple-50 text-purple-700 border-purple-200',
  },
  [EstadoProductoNoCatalogado.DESCARTADO]: {
    label: 'Descartado',
    cls: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

export function DemandaNoCatalogadaTab() {
  const queryClient = useQueryClient();

  // Filtros
  const [search, setSearch] = useState('');
  const [estadoFiltro, setEstadoFiltro] = useState<string>('todos');
  const [anioFiltro, setAnioFiltro] = useState<string>('todos');
  const [orden, setOrden] = useState<
    'mes_desc' | 'semana_desc' | 'anio_desc' | 'total_desc' | 'clientes_desc' | 'reciente'
  >('mes_desc');
  const [exporting, setExporting] = useState<string | null>(null);
  const [showConfig, setShowConfig] = useState(false);

  // Selección para fusión
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modal de detalle
  const [detalleId, setDetalleId] = useState<string | null>(null);
  const [notasEdit, setNotasEdit] = useState<string>('');
  const [notasDirty, setNotasDirty] = useState(false);

  // Query principal del reporte
  const { data: reporte, isLoading } = useQuery({
    queryKey: ['demanda-no-catalogada', estadoFiltro, anioFiltro, search, orden],
    queryFn: async () => {
      const params: Record<string, string> = { orden };
      if (estadoFiltro !== 'todos') params.estado = estadoFiltro;
      if (anioFiltro !== 'todos') params.anio = anioFiltro;
      if (search.trim()) params.search = search.trim();
      const qs = new URLSearchParams(params).toString();
      const res = await apiClient.get<DemandaNoCatalogadaReporteResponse>(
        `/reporte/demanda-no-catalogada?${qs}`,
      );
      return res.data;
    },
    refetchInterval: 30000,
  });

  // Query de parámetros configurables
  const { data: paramsData } = useQuery({
    queryKey: ['reporte-parametros'],
    queryFn: async () => {
      const res = await apiClient.get<{
        parametros: ParametroSistemaItem[];
        configuracion: ConfiguracionDemandaSistema;
      }>('/reporte/parametros');
      return res.data;
    },
  });

  // Query de detalle de producto
  const { data: detalle, isLoading: loadingDetalle } = useQuery({
    queryKey: ['demanda-no-catalogada-detalle', detalleId],
    enabled: Boolean(detalleId),
    queryFn: async () => {
      const res = await apiClient.get<ProductoNoCatalogadoDetalleResponse>(
        `/reporte/demanda-no-catalogada/${detalleId}`,
      );
      setNotasEdit(res.data?.producto?.notas_internas || '');
      setNotasDirty(false);
      return res.data;
    },
  });

  const updateParamMutation = useMutation({
    mutationFn: async ({ clave, valor }: { clave: string; valor: string | number | boolean }) => {
      const res = await apiClient.patch<ParametroSistemaItem>(`/reporte/parametros/${clave}`, {
        valor,
      });
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['reporte-parametros'] });
      queryClient.invalidateQueries({ queryKey: ['demanda-no-catalogada'] });
      queryClient.invalidateQueries({ queryKey: ['alertas'] });
    },
    onError: (err: any) => {
      alert(err?.message || 'No se pudo actualizar el parámetro (requiere rol Admin)');
    },
  });

  const updateProductoMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: string;
      payload: { estado?: EstadoProductoNoCatalogado; notas_internas?: string | null };
    }) => {
      const res = await apiClient.patch(`/reporte/demanda-no-catalogada/${id}`, payload);
      return res.data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['demanda-no-catalogada'] });
      queryClient.invalidateQueries({ queryKey: ['alertas'] });
      if (detalleId) {
        queryClient.invalidateQueries({ queryKey: ['demanda-no-catalogada-detalle', detalleId] });
      }
      setNotasDirty(false);
    },
  });

  const fusionarMutation = useMutation({
    mutationFn: async ({ origen_ids, destino_id }: { origen_ids: string[]; destino_id: string }) => {
      const res = await apiClient.post('/reporte/demanda-no-catalogada/fusionar', {
        origen_ids,
        destino_id,
      });
      return res.data;
    },
    onSuccess: () => {
      setSelectedIds([]);
      queryClient.invalidateQueries({ queryKey: ['demanda-no-catalogada'] });
      queryClient.invalidateQueries({ queryKey: ['alertas'] });
    },
    onError: (err: any) => {
      alert(err?.message || 'Error al fusionar productos');
    },
  });

  const handleExport = async (formato: 'excel' | 'csv') => {
    try {
      setExporting(formato);
      const ext = formato === 'excel' ? 'xlsx' : 'csv';
      const defaultName = `reporte_demanda_no_catalogada_${new Date().toISOString().split('T')[0]}.${ext}`;
      await apiClient.downloadFile(`/reporte/exportar/${formato}`, defaultName, {
        tipo: 'demanda_no_catalogada',
      });
    } catch (err: any) {
      alert(`Error al exportar: ${err?.message || 'Error desconocido'}`);
    } finally {
      setExporting(null);
    }
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleFusionar = () => {
    if (selectedIds.length < 2) return;
    const destino_id = selectedIds[0];
    const origen_ids = selectedIds.slice(1);
    if (
      !window.confirm(
        `¿Fusionar ${selectedIds.length} registros en el primero seleccionado? Sus consultas se consolidarán respetando el control diario.`,
      )
    ) {
      return;
    }
    fusionarMutation.mutate({ origen_ids, destino_id });
  };

  const resumen = reporte?.resumen;
  const items = reporte?.items || [];
  const config = paramsData?.configuracion;

  return (
    <div className="space-y-6">
      {/* KPIs de Demanda No Catalogada */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-4">
        <div className="erp-card">
          <span className="text-xs font-semibold text-[#7F8C8D] uppercase">Esta Semana</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-[#1A5276] font-mono">
              {resumen?.consultas_semana ?? 0}
            </span>
            <Calendar className="w-4 h-4 text-[#1A5276]/60" />
          </div>
          <p className="text-[11px] text-[#7F8C8D] mt-1">Consultas sin catálogo</p>
        </div>

        <div className="erp-card">
          <span className="text-xs font-semibold text-[#7F8C8D] uppercase">Este Mes</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-[#2C3E50] font-mono">
              {resumen?.consultas_mes ?? 0}
            </span>
            <Calendar className="w-4 h-4 text-blue-600/70" />
          </div>
          <p className="text-[11px] text-[#7F8C8D] mt-1">Demanda mensual actual</p>
        </div>

        <div className="erp-card">
          <span className="text-xs font-semibold text-[#7F8C8D] uppercase">Este Año</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-[#2C3E50] font-mono">
              {resumen?.consultas_anio ?? 0}
            </span>
            <Calendar className="w-4 h-4 text-indigo-600/70" />
          </div>
          <p className="text-[11px] text-[#7F8C8D] mt-1">Acumulado anual</p>
        </div>

        <div className="erp-card">
          <span className="text-xs font-semibold text-[#7F8C8D] uppercase">Piezas Únicas</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-[#2C3E50] font-mono">
              {resumen?.productos_unicos ?? 0}
            </span>
            <PackageSearch className="w-4 h-4 text-slate-500" />
          </div>
          <p className="text-[11px] text-[#7F8C8D] mt-1">
            {resumen?.clientes_unicos ?? 0} clientes únicos
          </p>
        </div>

        <div className="erp-card border-amber-200 bg-amber-50/40">
          <span className="text-xs font-semibold text-amber-800 uppercase">En Alerta</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-amber-700 font-mono">
              {resumen?.productos_en_alerta ?? 0}
            </span>
            <AlertTriangle className="w-4 h-4 text-amber-600" />
          </div>
          <p className="text-[11px] text-amber-800/80 mt-1">
            Umbral: ≥ {resumen?.umbral_alerta ?? 5} / {resumen?.periodo_alerta ?? 'mes'}
          </p>
        </div>

        <div className="erp-card border-emerald-200 bg-emerald-50/30">
          <span className="text-xs font-semibold text-emerald-800 uppercase">Aprobados Compra</span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-black text-emerald-700 font-mono">
              {resumen?.productos_aprobados_compra ?? 0}
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          </div>
          <p className="text-[11px] text-emerald-800/80 mt-1">Listos para adquirir</p>
        </div>
      </div>

      {/* Barra de Parámetros Configurables (Bot Encargos + Umbral de Alerta Web) */}
      <div className="erp-card">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-slate-100 text-[#1A5276] flex items-center justify-center">
              <SlidersHorizontal className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-[#2C3E50]">
                Parámetros del Chatbot y Alertas de Demanda
              </h3>
              <p className="text-xs text-[#7F8C8D]">
                Encargos en bot:{' '}
                <strong className={config?.bot_permitir_encargos ? 'text-emerald-700' : 'text-slate-600'}>
                  {config?.bot_permitir_encargos ? 'Activado' : 'Apagado (Default)'}
                </strong>{' '}
                · Umbral alerta web:{' '}
                <strong className="text-amber-700">
                  {config?.demanda_alerta_umbral ?? 5} consultas / {config?.demanda_alerta_periodo ?? 'mes'}
                </strong>
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowConfig((v) => !v)}
            className="px-3 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 transition self-start sm:self-auto"
          >
            {showConfig ? 'Ocultar parámetros' : 'Configurar parámetros'}
          </button>
        </div>

        {showConfig && config && (
          <div className="mt-4 pt-4 border-t border-slate-200 grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Parámetro 1: Permitir encargos */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#2C3E50]">Permitir encargos en chatbot</p>
                <p className="text-[11px] text-[#7F8C8D] mt-0.5">
                  Si está activo, el bot ofrece gestionar piezas no registradas por encargo.
                </p>
              </div>
              <button
                disabled={updateParamMutation.isPending}
                onClick={() =>
                  updateParamMutation.mutate({
                    clave: 'bot_permitir_encargos',
                    valor: !config.bot_permitir_encargos,
                  })
                }
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition shrink-0 ${
                  config.bot_permitir_encargos
                    ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'bg-slate-300 text-slate-800 hover:bg-slate-400'
                }`}
              >
                {config.bot_permitir_encargos ? 'Activado' : 'Apagado'}
              </button>
            </div>

            {/* Parámetro 2: Umbral de alerta */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#2C3E50]">Umbral de alerta web</p>
                <p className="text-[11px] text-[#7F8C8D] mt-0.5">
                  Consultas mínimas para alertar a compras.
                </p>
              </div>
              <input
                type="number"
                min={1}
                max={999}
                defaultValue={config.demanda_alerta_umbral}
                onBlur={(e) => {
                  const val = parseInt(e.target.value, 10);
                  if (Number.isFinite(val) && val >= 1 && val !== config.demanda_alerta_umbral) {
                    updateParamMutation.mutate({ clave: 'demanda_alerta_umbral', valor: val });
                  }
                }}
                className="w-20 px-2.5 py-1.5 text-sm font-mono font-bold border border-slate-300 rounded-lg bg-white text-center"
              />
            </div>

            {/* Parámetro 3: Período de alerta */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-bold text-[#2C3E50]">Período del umbral</p>
                <p className="text-[11px] text-[#7F8C8D] mt-0.5">
                  Ventana sobre la cual se evalúa la alerta.
                </p>
              </div>
              <select
                value={config.demanda_alerta_periodo}
                disabled={updateParamMutation.isPending}
                onChange={(e) =>
                  updateParamMutation.mutate({
                    clave: 'demanda_alerta_periodo',
                    valor: e.target.value as PeriodoDemanda,
                  })
                }
                className="px-2.5 py-1.5 text-xs font-semibold border border-slate-300 rounded-lg bg-white"
              >
                <option value="semana">Semanal</option>
                <option value="mes">Mensual</option>
                <option value="anio">Anual</option>
              </select>
            </div>
          </div>
        )}
      </div>

      {/* Filtros, fusión y exportación */}
      <div className="erp-card space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar pieza, marca, modelo o código..."
                className="w-full pl-9 pr-3 py-2 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1A5276]/20"
              />
            </div>

            <select
              value={estadoFiltro}
              onChange={(e) => setEstadoFiltro(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="todos">Todos los estados</option>
              <option value={EstadoProductoNoCatalogado.NUEVO}>Nuevo</option>
              <option value={EstadoProductoNoCatalogado.EN_EVALUACION}>En evaluación</option>
              <option value={EstadoProductoNoCatalogado.APROBADO_COMPRA}>Aprobado compra</option>
              <option value={EstadoProductoNoCatalogado.INCORPORADO_STOCK}>Incorporado stock</option>
              <option value={EstadoProductoNoCatalogado.DESCARTADO}>Descartado</option>
            </select>

            <select
              value={anioFiltro}
              onChange={(e) => setAnioFiltro(e.target.value)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="todos">Todos los años</option>
              <option value="general">Solo General (sin año)</option>
            </select>

            <select
              value={orden}
              onChange={(e) => setOrden(e.target.value as any)}
              className="px-3 py-2 text-xs border border-slate-200 rounded-xl bg-white"
            >
              <option value="mes_desc">Orden: Más consultados (Mes)</option>
              <option value="semana_desc">Orden: Más consultados (Semana)</option>
              <option value="anio_desc">Orden: Más consultados (Año)</option>
              <option value="clientes_desc">Orden: Clientes únicos</option>
              <option value="total_desc">Orden: Total histórico</option>
              <option value="reciente">Orden: Más recientes</option>
            </select>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {selectedIds.length >= 2 && (
              <button
                onClick={handleFusionar}
                disabled={fusionarMutation.isPending}
                className="px-3 py-2 text-xs font-semibold rounded-xl bg-indigo-600 text-white hover:bg-indigo-700 transition flex items-center gap-1.5"
              >
                <Merge className="w-3.5 h-3.5" />
                <span>Fusionar ({selectedIds.length})</span>
              </button>
            )}
            <button
              onClick={() => handleExport('excel')}
              disabled={exporting !== null}
              className="px-3 py-2 text-xs font-semibold rounded-xl bg-emerald-600 text-white hover:bg-emerald-700 transition flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>{exporting === 'excel' ? 'Exportando...' : 'Excel'}</span>
            </button>
            <button
              onClick={() => handleExport('csv')}
              disabled={exporting !== null}
              className="px-3 py-2 text-xs font-semibold rounded-xl bg-slate-700 text-white hover:bg-slate-800 transition flex items-center gap-1.5"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{exporting === 'csv' ? 'Exportando...' : 'CSV'}</span>
            </button>
          </div>
        </div>

        {/* Tabla Analítica */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 text-[11px] font-bold text-[#7F8C8D] uppercase tracking-wider">
                <th className="py-3 px-2 w-8"></th>
                <th className="py-3 px-3">Repuesto Solicitado</th>
                <th className="py-3 px-3">Vehículo / Año</th>
                <th className="py-3 px-3 text-center">Semana</th>
                <th className="py-3 px-3 text-center">Mes</th>
                <th className="py-3 px-3 text-center">Año</th>
                <th className="py-3 px-3 text-center">Clientes</th>
                <th className="py-3 px-3">Última Consulta</th>
                <th className="py-3 px-3">Estado</th>
                <th className="py-3 px-3 text-right">Detalle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-sm">
              {isLoading ? (
                <tr>
                  <td colSpan={10} className="py-10 text-center text-xs text-[#7F8C8D]">
                    Cargando reporte de demanda no catalogada...
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-xs text-[#7F8C8D]">
                    Aún no hay consultas registradas de productos no catalogados con estos filtros.
                  </td>
                </tr>
              ) : (
                items.map((item) => {
                  const vehiculo = [item.marca_vehiculo, item.modelo_vehiculo]
                    .filter(Boolean)
                    .join(' ');
                  const estadoInfo = ESTADO_LABELS[item.estado] || ESTADO_LABELS.nuevo;

                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-slate-50/80 transition ${
                        item.supera_umbral ? 'bg-amber-50/30' : ''
                      }`}
                    >
                      <td className="py-3 px-2">
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(item.id)}
                          onChange={() => toggleSelect(item.id)}
                          title="Seleccionar para fusionar duplicados"
                          className="rounded border-slate-300"
                        />
                      </td>
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-[#2C3E50]">{item.nombre_pieza}</span>
                          {item.supera_umbral && (
                            <span
                              title="Supera el umbral de alerta configurado"
                              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800 border border-amber-300"
                            >
                              <AlertTriangle className="w-3 h-3" />
                              Alerta
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#7F8C8D] flex items-center gap-2 mt-0.5">
                          {item.categoria && <span>{item.categoria}</span>}
                          {item.codigo_referencia && (
                            <span className="font-mono bg-slate-100 px-1.5 rounded">
                              Ref: {item.codigo_referencia}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-3">
                        <div className="text-xs font-medium text-[#2C3E50]">
                          {vehiculo || 'Sin vehículo especificado'}
                        </div>
                        <span
                          className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            item.anio_vehiculo
                              ? 'bg-blue-50 text-blue-700 border border-blue-200'
                              : 'bg-slate-100 text-slate-600 border border-slate-200'
                          }`}
                        >
                          {item.anio_vehiculo ? `Año ${item.anio_vehiculo}` : 'General'}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-[#1A5276]">
                        {item.consultas_semana}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-[#2C3E50]">
                        {item.consultas_mes}
                      </td>
                      <td className="py-3 px-3 text-center font-mono font-bold text-indigo-700">
                        {item.consultas_anio}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <span className="inline-flex items-center gap-1 font-mono text-xs font-semibold text-slate-700">
                          <Users className="w-3.5 h-3.5 text-slate-400" />
                          {item.clientes_unicos}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-xs text-[#7F8C8D]">
                        {new Date(item.ultima_consulta_at).toLocaleDateString('es-VE', {
                          day: '2-digit',
                          month: 'short',
                          year: 'numeric',
                        })}
                      </td>
                      <td className="py-3 px-3">
                        <select
                          value={item.estado}
                          onChange={(e) =>
                            updateProductoMutation.mutate({
                              id: item.id,
                              payload: { estado: e.target.value as EstadoProductoNoCatalogado },
                            })
                          }
                          className={`text-[11px] font-bold px-2 py-1 rounded-lg border cursor-pointer ${estadoInfo.cls}`}
                        >
                          {Object.entries(ESTADO_LABELS).map(([val, meta]) => (
                            <option key={val} value={val}>
                              {meta.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="py-3 px-3 text-right">
                        <button
                          onClick={() => setDetalleId(item.id)}
                          className="p-1.5 rounded-lg text-[#1A5276] hover:bg-blue-50 transition"
                          title="Ver evolución y mensajes de clientes"
                        >
                          <Eye className="w-4 h-4" />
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

      {/* Modal de Detalle */}
      {detalleId && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-[#2C3E50]">
                  {detalle?.producto.nombre_pieza || 'Cargando detalle...'}
                </h3>
                {detalle && (
                  <p className="text-xs text-[#7F8C8D]">
                    {[detalle.producto.marca_vehiculo, detalle.producto.modelo_vehiculo]
                      .filter(Boolean)
                      .join(' ') || 'Vehículo general'}{' '}
                    · {detalle.producto.anio_vehiculo ? `Año ${detalle.producto.anio_vehiculo}` : 'Categoría General'}
                  </p>
                )}
              </div>
              <button
                onClick={() => setDetalleId(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-5">
              {loadingDetalle || !detalle ? (
                <p className="text-center text-xs text-[#7F8C8D] py-8">Cargando historial...</p>
              ) : (
                <>
                  {/* Evolución rápida */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-[11px] font-bold text-[#7F8C8D] uppercase mb-2">
                        Por Semana
                      </p>
                      <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                        {detalle.evolucion_semanal.map((e) => (
                          <div key={e.periodo} className="flex justify-between">
                            <span className="font-mono text-slate-600">{e.periodo}</span>
                            <span className="font-bold text-[#1A5276]">{e.consultas}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-[11px] font-bold text-[#7F8C8D] uppercase mb-2">
                        Por Mes
                      </p>
                      <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                        {detalle.evolucion_mensual.map((e) => (
                          <div key={e.periodo} className="flex justify-between">
                            <span className="font-mono text-slate-600">{e.periodo}</span>
                            <span className="font-bold text-[#2C3E50]">{e.consultas}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                      <p className="text-[11px] font-bold text-[#7F8C8D] uppercase mb-2">
                        Por Año
                      </p>
                      <div className="space-y-1 max-h-28 overflow-y-auto text-xs">
                        {detalle.evolucion_anual.map((e) => (
                          <div key={e.periodo} className="flex justify-between">
                            <span className="font-mono text-slate-600">{e.periodo}</span>
                            <span className="font-bold text-indigo-700">{e.consultas}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Notas de compras */}
                  <div className="space-y-2">
                    <label className="text-xs font-bold text-[#2C3E50]">
                      Notas del Departamento de Compras
                    </label>
                    <textarea
                      rows={2}
                      value={notasEdit}
                      onChange={(e) => {
                        setNotasEdit(e.target.value);
                        setNotasDirty(true);
                      }}
                      placeholder="Ej: Cotizado con proveedor X a $24 FOB, evaluar pedido mínimo de 10 unidades..."
                      className="w-full p-2.5 text-xs border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#1A5276]/20"
                    />
                    {notasDirty && (
                      <button
                        onClick={() =>
                          updateProductoMutation.mutate({
                            id: detalle.producto.id,
                            payload: { notas_internas: notasEdit },
                          })
                        }
                        disabled={updateProductoMutation.isPending}
                        className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#1A5276] text-white hover:bg-[#154360] flex items-center gap-1.5"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>Guardar notas</span>
                      </button>
                    )}
                  </div>

                  {/* Historial de consultas */}
                  <div>
                    <h4 className="text-xs font-bold text-[#2C3E50] uppercase mb-2">
                      Historial de Consultas ({detalle.consultas.length})
                    </h4>
                    <div className="space-y-2 max-h-60 overflow-y-auto">
                      {detalle.consultas.map((c) => (
                        <div
                          key={c.id}
                          className="p-3 rounded-xl border border-slate-200 bg-white flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-xs text-[#2C3E50] font-medium">
                              “{c.texto_consulta_original}”
                            </p>
                            <p className="text-[11px] text-[#7F8C8D] mt-1">
                              {c.fecha_dia} · {c.cliente_nombre || c.telefono || 'Cliente'}
                              {c.ubicacion_solicitada ? ` · ${c.ubicacion_solicitada}` : ''}
                            </p>
                          </div>
                          {c.conversacion_id && (
                            <Link
                              href="/whatsapp"
                              className="text-[11px] font-semibold text-[#1A5276] hover:underline flex items-center gap-1 shrink-0"
                            >
                              <MessageSquareText className="w-3.5 h-3.5" />
                              <span>Ver chat</span>
                            </Link>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

