import {
  Injectable,
  Logger,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, DataSource } from 'typeorm';
import * as ExcelJS from 'exceljs';
import { ProductoNoCatalogado } from '../entities/producto-no-catalogado.entity';
import { ConsultaProductoNoCatalogado } from '../entities/consulta-producto-no-catalogado.entity';
import { ConfiguracionSistemaService } from './configuracion-sistema.service';
import {
  EstadoProductoNoCatalogado,
  PeriodoDemanda,
  DemandaNoCatalogadaReporteResponse,
  ProductoNoCatalogadoReporteItem,
  ProductoNoCatalogadoDetalleResponse,
} from '@japonparts/shared';

const STOPWORDS = new Set([
  'de',
  'del',
  'la',
  'las',
  'el',
  'los',
  'para',
  'con',
  'sin',
  'por',
  'un',
  'una',
  'unos',
  'unas',
  'en',
  'y',
  'o',
  'al',
]);

export interface RegistrarConsultaNoCatalogadaInput {
  nombre_pieza: string;
  marca_vehiculo?: string | null;
  modelo_vehiculo?: string | null;
  anio_vehiculo?: number | string | null;
  codigo_referencia?: string | null;
  categoria?: string | null;
  cantidad_solicitada?: number | null;
  ubicacion_solicitada?: string | null;
  texto_consulta_original: string;
  conversacion_id?: string | null;
  cliente_id?: string | null;
  telefono?: string | null;
}

export interface FiltrosReporteDemanda {
  estado?: EstadoProductoNoCatalogado | string;
  marca_vehiculo?: string;
  anio?: string; // 'general' o número ej. '2012'
  search?: string;
  orden?: 'mes_desc' | 'semana_desc' | 'anio_desc' | 'total_desc' | 'clientes_desc' | 'reciente';
}

@Injectable()
export class DemandaService {
  private readonly logger = new Logger(DemandaService.name);
  private readonly timeZone = 'America/Caracas';

  constructor(
    @InjectRepository(ProductoNoCatalogado)
    private readonly productoRepo: Repository<ProductoNoCatalogado>,
    @InjectRepository(ConsultaProductoNoCatalogado)
    private readonly consultaRepo: Repository<ConsultaProductoNoCatalogado>,
    private readonly configSistemaService: ConfiguracionSistemaService,
    private readonly dataSource: DataSource,
  ) {}

  /**
   * Obtiene la fecha calendario YYYY-MM-DD en la zona horaria del negocio
   */
  getFechaDiaActual(date: Date = new Date()): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);

    const y = parts.find((p) => p.type === 'year')?.value;
    const m = parts.find((p) => p.type === 'month')?.value;
    const d = parts.find((p) => p.type === 'day')?.value;
    return `${y}-${m}-${d}`;
  }

  private cleanText(value?: string | null): string {
    if (!value) return '';
    return value
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private normalizeSegment(value?: string | null): string {
    const cleaned = this.cleanText(value);
    if (!cleaned) return '';
    return cleaned
      .split(' ')
      .filter((w) => w.length > 0 && !STOPWORDS.has(w))
      .map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w))
      .join(' ')
      .trim();
  }

  parseAnioValido(anio?: number | string | null): number | null {
    if (anio === null || anio === undefined || anio === '') return null;
    const parsed = parseInt(String(anio).trim(), 10);
    if (!Number.isFinite(parsed) || parsed < 1970 || parsed > 2035) {
      return null;
    }
    return parsed;
  }

  /**
   * Genera la clave determinística:
   * - Si el cliente indicó año: pieza|marca|modelo|<anio>
   * - Si NO indicó año: pieza|marca|modelo|general
   */
  normalizarClave(
    nombrePieza: string,
    marcaVehiculo?: string | null,
    modeloVehiculo?: string | null,
    anioVehiculo?: number | null,
  ): string {
    const p = this.normalizeSegment(nombrePieza) || 'repuesto';
    const m = this.normalizeSegment(marcaVehiculo) || 'sin_marca';
    const mod = this.normalizeSegment(modeloVehiculo) || 'sin_modelo';
    const a = anioVehiculo ? String(anioVehiculo) : 'general';
    return `${p}|${m}|${mod}|${a}`.slice(0, 255);
  }

  /**
   * Registra una consulta de producto no catalogado aplicando deduplicación diaria por cliente/producto.
   */
  async registrarConsultaNoCatalogada(input: RegistrarConsultaNoCatalogadaInput): Promise<{
    registrado: boolean;
    duplicado_hoy: boolean;
    producto_id: string;
    clave_normalizada: string;
    anio_vehiculo: number | null;
  }> {
    const nombrePieza = (input.nombre_pieza || '').trim().slice(0, 255);
    if (!nombrePieza) {
      throw new BadRequestException('El nombre de la pieza es obligatorio');
    }

    const marca = input.marca_vehiculo?.trim().slice(0, 100) || null;
    const modelo = input.modelo_vehiculo?.trim().slice(0, 100) || null;
    const anio = this.parseAnioValido(input.anio_vehiculo);
    const categoria = input.categoria?.trim().slice(0, 100) || null;
    const codigoRef = input.codigo_referencia?.trim().slice(0, 100) || null;
    const cantidad = Math.max(1, Number(input.cantidad_solicitada) || 1);
    const ubicacion = input.ubicacion_solicitada?.trim().slice(0, 100) || null;
    const textoOriginal = (input.texto_consulta_original || nombrePieza).trim();

    const claveNormalizada = this.normalizarClave(nombrePieza, marca, modelo, anio);
    const fechaDia = this.getFechaDiaActual();
    const claveClienteDedup =
      input.cliente_id ||
      (input.telefono ? `tel:${input.telefono.replace(/\D/g, '')}` : null) ||
      (input.conversacion_id ? `conv:${input.conversacion_id}` : 'anonimo');

    // 1. Buscar o crear producto_no_catalogado
    let producto = await this.productoRepo.findOne({
      where: { clave_normalizada: claveNormalizada },
    });

    if (!producto) {
      producto = this.productoRepo.create({
        clave_normalizada: claveNormalizada,
        nombre_pieza: nombrePieza,
        categoria,
        marca_vehiculo: marca,
        modelo_vehiculo: modelo,
        anio_vehiculo: anio,
        codigo_referencia: codigoRef,
        estado: EstadoProductoNoCatalogado.NUEVO,
        ultima_consulta_at: new Date(),
      });
      try {
        producto = await this.productoRepo.save(producto);
      } catch (err: any) {
        // Condición de carrera en inserción concurrente
        producto = await this.productoRepo.findOne({
          where: { clave_normalizada: claveNormalizada },
        });
        if (!producto) throw err;
      }
    } else {
      let dirty = false;
      if (!producto.categoria && categoria) {
        producto.categoria = categoria;
        dirty = true;
      }
      if (!producto.codigo_referencia && codigoRef) {
        producto.codigo_referencia = codigoRef;
        dirty = true;
      }
      producto.ultima_consulta_at = new Date();
      dirty = true;
      if (dirty) {
        await this.productoRepo.save(producto);
      }
    }

    // 2. Verificar deduplicación diaria (mismo cliente + mismo producto + mismo día calendario)
    const existenteHoy = await this.consultaRepo.findOne({
      where: {
        producto_no_catalogado_id: producto.id,
        clave_cliente_dedup: claveClienteDedup,
        fecha_dia: fechaDia,
      },
    });

    if (existenteHoy) {
      if (textoOriginal.length > (existenteHoy.texto_consulta_original?.length || 0)) {
        existenteHoy.texto_consulta_original = textoOriginal;
        await this.consultaRepo.save(existenteHoy);
      }
      this.logger.debug(
        `[Demanda] Consulta duplicada omitida hoy (${fechaDia}) para '${claveNormalizada}' cliente=${claveClienteDedup}`,
      );
      return {
        registrado: false,
        duplicado_hoy: true,
        producto_id: producto.id,
        clave_normalizada: claveNormalizada,
        anio_vehiculo: anio,
      };
    }

    // 3. Insertar evento de consulta
    const nuevaConsulta = this.consultaRepo.create({
      producto_no_catalogado_id: producto.id,
      conversacion_id: input.conversacion_id || null,
      cliente_id: input.cliente_id || null,
      telefono: input.telefono || null,
      clave_cliente_dedup: claveClienteDedup,
      fecha_dia: fechaDia,
      texto_consulta_original: textoOriginal,
      cantidad_solicitada: cantidad,
      ubicacion_solicitada: ubicacion,
    });

    try {
      await this.consultaRepo.save(nuevaConsulta);
    } catch (err: any) {
      if (err?.code === '23505') {
        return {
          registrado: false,
          duplicado_hoy: true,
          producto_id: producto.id,
          clave_normalizada: claveNormalizada,
          anio_vehiculo: anio,
        };
      }
      throw err;
    }

    this.logger.log(
      `[Demanda] Registrada consulta no catalogada: '${nombrePieza}' (${marca || '-'} ${modelo || '-'} ${anio ?? 'General'})`,
    );

    return {
      registrado: true,
      duplicado_hoy: false,
      producto_id: producto.id,
      clave_normalizada: claveNormalizada,
      anio_vehiculo: anio,
    };
  }

  /**
   * Obtiene el reporte completo (KPIs + tabla) con desglose semanal, mensual y anual
   */
  async obtenerReporte(
    filtros: FiltrosReporteDemanda = {},
  ): Promise<DemandaNoCatalogadaReporteResponse> {
    const config = await this.configSistemaService.getConfiguracionDemanda();

    const qb = this.productoRepo
      .createQueryBuilder('p')
      .leftJoin('p.consultas', 'c')
      .select('p.id', 'id')
      .addSelect('p.clave_normalizada', 'clave_normalizada')
      .addSelect('p.nombre_pieza', 'nombre_pieza')
      .addSelect('p.categoria', 'categoria')
      .addSelect('p.marca_vehiculo', 'marca_vehiculo')
      .addSelect('p.modelo_vehiculo', 'modelo_vehiculo')
      .addSelect('p.anio_vehiculo', 'anio_vehiculo')
      .addSelect('p.codigo_referencia', 'codigo_referencia')
      .addSelect('p.estado', 'estado')
      .addSelect('p.sku_vinculado_id', 'sku_vinculado_id')
      .addSelect('p.notas_internas', 'notas_internas')
      .addSelect('p.ultima_consulta_at', 'ultima_consulta_at')
      .addSelect('p.created_at', 'created_at')
      .addSelect(
        `COALESCE(SUM(CASE WHEN c.fecha_dia >= date_trunc('week', (now() AT TIME ZONE '${this.timeZone}')::date)::date THEN 1 ELSE 0 END), 0)`,
        'consultas_semana',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN c.fecha_dia >= date_trunc('month', (now() AT TIME ZONE '${this.timeZone}')::date)::date THEN 1 ELSE 0 END), 0)`,
        'consultas_mes',
      )
      .addSelect(
        `COALESCE(SUM(CASE WHEN c.fecha_dia >= date_trunc('year', (now() AT TIME ZONE '${this.timeZone}')::date)::date THEN 1 ELSE 0 END), 0)`,
        'consultas_anio',
      )
      .addSelect('COUNT(c.id)', 'consultas_total')
      .addSelect('COUNT(DISTINCT c.clave_cliente_dedup)', 'clientes_unicos')
      .addSelect('COALESCE(SUM(c.cantidad_solicitada), 0)', 'unidades_solicitadas_total')
      .groupBy('p.id');

    if (filtros.estado && filtros.estado !== 'todos') {
      qb.andWhere('p.estado = :estado', { estado: filtros.estado });
    }

    if (filtros.marca_vehiculo && filtros.marca_vehiculo.trim()) {
      qb.andWhere('LOWER(COALESCE(p.marca_vehiculo, \'\')) LIKE :marca', {
        marca: `%${filtros.marca_vehiculo.trim().toLowerCase()}%`,
      });
    }

    if (filtros.anio && filtros.anio !== 'todos') {
      if (filtros.anio.toLowerCase() === 'general') {
        qb.andWhere('p.anio_vehiculo IS NULL');
      } else {
        const anioNum = this.parseAnioValido(filtros.anio);
        if (anioNum) {
          qb.andWhere('p.anio_vehiculo = :anioNum', { anioNum });
        }
      }
    }

    if (filtros.search && filtros.search.trim()) {
      const term = `%${filtros.search.trim().toLowerCase()}%`;
      qb.andWhere(
        `(LOWER(p.nombre_pieza) LIKE :term OR LOWER(COALESCE(p.marca_vehiculo, '')) LIKE :term OR LOWER(COALESCE(p.modelo_vehiculo, '')) LIKE :term OR LOWER(COALESCE(p.codigo_referencia, '')) LIKE :term OR LOWER(COALESCE(p.categoria, '')) LIKE :term)`,
        { term },
      );
    }

    const rawItems = await qb.getRawMany();

    const items: ProductoNoCatalogadoReporteItem[] = rawItems.map((r) => {
      const consultasSemana = Number(r.consultas_semana) || 0;
      const consultasMes = Number(r.consultas_mes) || 0;
      const consultasAnio = Number(r.consultas_anio) || 0;
      const consultasTotal = Number(r.consultas_total) || 0;
      const estado = r.estado as EstadoProductoNoCatalogado;

      const valorPeriodoAlerta =
        config.demanda_alerta_periodo === 'semana'
          ? consultasSemana
          : config.demanda_alerta_periodo === 'anio'
            ? consultasAnio
            : consultasMes;

      const esActivoParaAlerta =
        estado === EstadoProductoNoCatalogado.NUEVO ||
        estado === EstadoProductoNoCatalogado.EN_EVALUACION;

      return {
        id: r.id,
        clave_normalizada: r.clave_normalizada,
        nombre_pieza: r.nombre_pieza,
        categoria: r.categoria || null,
        marca_vehiculo: r.marca_vehiculo || null,
        modelo_vehiculo: r.modelo_vehiculo || null,
        anio_vehiculo: r.anio_vehiculo !== null && r.anio_vehiculo !== undefined ? Number(r.anio_vehiculo) : null,
        codigo_referencia: r.codigo_referencia || null,
        estado,
        sku_vinculado_id: r.sku_vinculado_id || null,
        notas_internas: r.notas_internas || null,
        consultas_semana: consultasSemana,
        consultas_mes: consultasMes,
        consultas_anio: consultasAnio,
        consultas_total: consultasTotal,
        clientes_unicos: Number(r.clientes_unicos) || 0,
        unidades_solicitadas_total: Number(r.unidades_solicitadas_total) || 0,
        supera_umbral: esActivoParaAlerta && valorPeriodoAlerta >= config.demanda_alerta_umbral,
        ultima_consulta_at: new Date(r.ultima_consulta_at).toISOString(),
        created_at: new Date(r.created_at).toISOString(),
      };
    });

    // Ordenamiento
    const orden = filtros.orden || 'mes_desc';
    items.sort((a, b) => {
      if (orden === 'semana_desc') {
        return b.consultas_semana - a.consultas_semana || b.consultas_mes - a.consultas_mes;
      }
      if (orden === 'anio_desc') {
        return b.consultas_anio - a.consultas_anio || b.consultas_mes - a.consultas_mes;
      }
      if (orden === 'total_desc') {
        return b.consultas_total - a.consultas_total;
      }
      if (orden === 'clientes_desc') {
        return b.clientes_unicos - a.clientes_unicos || b.consultas_mes - a.consultas_mes;
      }
      if (orden === 'reciente') {
        return new Date(b.ultima_consulta_at).getTime() - new Date(a.ultima_consulta_at).getTime();
      }
      // mes_desc por defecto
      return b.consultas_mes - a.consultas_mes || b.consultas_anio - a.consultas_anio;
    });

    // KPIs globales (sobre todos los productos o los filtrados)
    const clientesUnicosGlobalRaw = await this.consultaRepo
      .createQueryBuilder('c')
      .select('COUNT(DISTINCT c.clave_cliente_dedup)', 'total')
      .getRawOne();

    const resumen = {
      consultas_semana: items.reduce((acc, i) => acc + i.consultas_semana, 0),
      consultas_mes: items.reduce((acc, i) => acc + i.consultas_mes, 0),
      consultas_anio: items.reduce((acc, i) => acc + i.consultas_anio, 0),
      productos_unicos: items.length,
      clientes_unicos: Number(clientesUnicosGlobalRaw?.total) || 0,
      productos_en_alerta: items.filter((i) => i.supera_umbral).length,
      productos_aprobados_compra: items.filter(
        (i) => i.estado === EstadoProductoNoCatalogado.APROBADO_COMPRA,
      ).length,
      umbral_alerta: config.demanda_alerta_umbral,
      periodo_alerta: config.demanda_alerta_periodo,
    };

    return { resumen, items };
  }

  /**
   * Detalle de un producto no catalogado con evolución semanal, mensual y anual + historial
   */
  async obtenerDetalleProducto(id: string): Promise<ProductoNoCatalogadoDetalleResponse> {
    const reporte = await this.obtenerReporte({});
    const producto = reporte.items.find((i) => i.id === id);
    if (!producto) {
      throw new NotFoundException(`Producto no catalogado con ID ${id} no encontrado`);
    }

    const [evSemanal, evMensual, evAnual, consultasRaw] = await Promise.all([
      this.consultaRepo
        .createQueryBuilder('c')
        .select(`TO_CHAR(date_trunc('week', c.fecha_dia::timestamp), 'IYYY-"S"IW')`, 'periodo')
        .addSelect('COUNT(c.id)', 'consultas')
        .addSelect('COUNT(DISTINCT c.clave_cliente_dedup)', 'clientes_unicos')
        .where('c.producto_no_catalogado_id = :id', { id })
        .groupBy(`date_trunc('week', c.fecha_dia::timestamp)`)
        .orderBy(`date_trunc('week', c.fecha_dia::timestamp)`, 'DESC')
        .limit(12)
        .getRawMany(),
      this.consultaRepo
        .createQueryBuilder('c')
        .select(`TO_CHAR(date_trunc('month', c.fecha_dia::timestamp), 'YYYY-MM')`, 'periodo')
        .addSelect('COUNT(c.id)', 'consultas')
        .addSelect('COUNT(DISTINCT c.clave_cliente_dedup)', 'clientes_unicos')
        .where('c.producto_no_catalogado_id = :id', { id })
        .groupBy(`date_trunc('month', c.fecha_dia::timestamp)`)
        .orderBy(`date_trunc('month', c.fecha_dia::timestamp)`, 'DESC')
        .limit(12)
        .getRawMany(),
      this.consultaRepo
        .createQueryBuilder('c')
        .select(`TO_CHAR(date_trunc('year', c.fecha_dia::timestamp), 'YYYY')`, 'periodo')
        .addSelect('COUNT(c.id)', 'consultas')
        .addSelect('COUNT(DISTINCT c.clave_cliente_dedup)', 'clientes_unicos')
        .where('c.producto_no_catalogado_id = :id', { id })
        .groupBy(`date_trunc('year', c.fecha_dia::timestamp)`)
        .orderBy(`date_trunc('year', c.fecha_dia::timestamp)`, 'DESC')
        .limit(5)
        .getRawMany(),
      this.consultaRepo.find({
        where: { producto_no_catalogado_id: id },
        relations: ['cliente'],
        order: { created_at: 'DESC' },
        take: 100,
      }),
    ]);

    return {
      producto,
      evolucion_semanal: evSemanal.reverse().map((r) => ({
        periodo: r.periodo,
        consultas: Number(r.consultas) || 0,
        clientes_unicos: Number(r.clientes_unicos) || 0,
      })),
      evolucion_mensual: evMensual.reverse().map((r) => ({
        periodo: r.periodo,
        consultas: Number(r.consultas) || 0,
        clientes_unicos: Number(r.clientes_unicos) || 0,
      })),
      evolucion_anual: evAnual.reverse().map((r) => ({
        periodo: r.periodo,
        consultas: Number(r.consultas) || 0,
        clientes_unicos: Number(r.clientes_unicos) || 0,
      })),
      consultas: consultasRaw.map((c) => ({
        id: c.id,
        conversacion_id: c.conversacion_id,
        cliente_id: c.cliente_id,
        cliente_nombre: c.cliente?.nombre || null,
        telefono: c.telefono || c.cliente?.telefono || null,
        fecha_dia: String(c.fecha_dia),
        texto_consulta_original: c.texto_consulta_original,
        cantidad_solicitada: c.cantidad_solicitada,
        ubicacion_solicitada: c.ubicacion_solicitada,
        created_at: c.created_at.toISOString(),
      })),
    };
  }

  /**
   * Actualiza estado, notas o datos normalizados de un producto no catalogado
   */
  async actualizarProducto(
    id: string,
    payload: {
      estado?: EstadoProductoNoCatalogado;
      notas_internas?: string | null;
      nombre_pieza?: string;
      categoria?: string | null;
      marca_vehiculo?: string | null;
      modelo_vehiculo?: string | null;
      anio_vehiculo?: number | null;
      codigo_referencia?: string | null;
      sku_vinculado_id?: string | null;
    },
  ) {
    const producto = await this.productoRepo.findOne({ where: { id } });
    if (!producto) {
      throw new NotFoundException(`Producto no catalogado con ID ${id} no encontrado`);
    }

    if (payload.estado !== undefined) {
      if (!Object.values(EstadoProductoNoCatalogado).includes(payload.estado)) {
        throw new BadRequestException(`Estado inválido: ${payload.estado}`);
      }
      producto.estado = payload.estado;
    }
    if (payload.notas_internas !== undefined) {
      producto.notas_internas = payload.notas_internas?.trim() || null;
    }
    if (payload.categoria !== undefined) {
      producto.categoria = payload.categoria?.trim() || null;
    }
    if (payload.codigo_referencia !== undefined) {
      producto.codigo_referencia = payload.codigo_referencia?.trim() || null;
    }
    if (payload.sku_vinculado_id !== undefined) {
      producto.sku_vinculado_id = payload.sku_vinculado_id || null;
    }

    let recalcularClave = false;
    if (payload.nombre_pieza !== undefined && payload.nombre_pieza.trim()) {
      producto.nombre_pieza = payload.nombre_pieza.trim();
      recalcularClave = true;
    }
    if (payload.marca_vehiculo !== undefined) {
      producto.marca_vehiculo = payload.marca_vehiculo?.trim() || null;
      recalcularClave = true;
    }
    if (payload.modelo_vehiculo !== undefined) {
      producto.modelo_vehiculo = payload.modelo_vehiculo?.trim() || null;
      recalcularClave = true;
    }
    if (payload.anio_vehiculo !== undefined) {
      producto.anio_vehiculo = this.parseAnioValido(payload.anio_vehiculo);
      recalcularClave = true;
    }

    if (recalcularClave) {
      const nuevaClave = this.normalizarClave(
        producto.nombre_pieza,
        producto.marca_vehiculo,
        producto.modelo_vehiculo,
        producto.anio_vehiculo,
      );
      if (nuevaClave !== producto.clave_normalizada) {
        const colision = await this.productoRepo.findOne({
          where: { clave_normalizada: nuevaClave },
        });
        if (colision && colision.id !== producto.id) {
          throw new BadRequestException(
            'Ya existe otro producto con la misma combinación de pieza, marca, modelo y año. Usa la opción de fusionar.',
          );
        }
        producto.clave_normalizada = nuevaClave;
      }
    }

    await this.productoRepo.save(producto);
    return producto;
  }

  /**
   * Fusiona uno o más productos duplicados hacia un producto destino conservando consultas únicas por día
   */
  async fusionarProductos(origenIds: string[], destinoId: string) {
    const cleanOrigen = origenIds.filter((id) => id && id !== destinoId);
    if (cleanOrigen.length === 0) {
      throw new BadRequestException('Debes seleccionar al menos un producto origen distinto al destino');
    }

    return this.dataSource.transaction(async (manager) => {
      const destino = await manager.findOne(ProductoNoCatalogado, {
        where: { id: destinoId },
      });
      if (!destino) {
        throw new NotFoundException(`Producto destino ${destinoId} no encontrado`);
      }

      let consultasMovidas = 0;
      let consultasDuplicadasOmitidas = 0;

      for (const origenId of cleanOrigen) {
        const consultasOrigen = await manager.find(ConsultaProductoNoCatalogado, {
          where: { producto_no_catalogado_id: origenId },
        });

        for (const c of consultasOrigen) {
          const existeEnDestino = await manager.findOne(ConsultaProductoNoCatalogado, {
            where: {
              producto_no_catalogado_id: destinoId,
              clave_cliente_dedup: c.clave_cliente_dedup,
              fecha_dia: c.fecha_dia,
            },
          });

          if (existeEnDestino) {
            await manager.remove(ConsultaProductoNoCatalogado, c);
            consultasDuplicadasOmitidas++;
          } else {
            c.producto_no_catalogado_id = destinoId;
            await manager.save(ConsultaProductoNoCatalogado, c);
            consultasMovidas++;
          }
        }

        await manager.delete(ProductoNoCatalogado, { id: origenId });
      }

      const ultima = await manager.findOne(ConsultaProductoNoCatalogado, {
        where: { producto_no_catalogado_id: destinoId },
        order: { created_at: 'DESC' },
      });
      if (ultima) {
        destino.ultima_consulta_at = ultima.created_at;
        await manager.save(ProductoNoCatalogado, destino);
      }

      return {
        destino_id: destinoId,
        productos_fusionados: cleanOrigen.length,
        consultas_movidas: consultasMovidas,
        consultas_duplicadas_omitidas: consultasDuplicadasOmitidas,
      };
    });
  }

  /**
   * Obtiene los productos que superan el umbral de alerta configurado (usado por AlertaService)
   */
  async obtenerProductosSobreUmbral(): Promise<{
    umbral: number;
    periodo: PeriodoDemanda;
    productos: ProductoNoCatalogadoReporteItem[];
  }> {
    const reporte = await this.obtenerReporte({ orden: 'mes_desc' });
    return {
      umbral: reporte.resumen.umbral_alerta,
      periodo: reporte.resumen.periodo_alerta,
      productos: reporte.items.filter((i) => i.supera_umbral),
    };
  }

  /**
   * Exporta el reporte de demanda no catalogada a Excel (.xlsx) con 2 hojas
   */
  async exportarExcel(filtros: FiltrosReporteDemanda = {}): Promise<Buffer> {
    const reporte = await this.obtenerReporte(filtros);
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Tokugawa Spare Parts ERP';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Demanda No Catalogada');
    sheet.columns = [
      { header: 'Pieza / Repuesto', key: 'nombre_pieza', width: 32 },
      { header: 'Marca Vehículo', key: 'marca_vehiculo', width: 18 },
      { header: 'Modelo', key: 'modelo_vehiculo', width: 18 },
      { header: 'Año', key: 'anio', width: 12 },
      { header: 'Categoría', key: 'categoria', width: 16 },
      { header: 'Código Ref.', key: 'codigo_referencia', width: 16 },
      { header: 'Consultas Semana', key: 'consultas_semana', width: 18 },
      { header: 'Consultas Mes', key: 'consultas_mes', width: 16 },
      { header: 'Consultas Año', key: 'consultas_anio', width: 16 },
      { header: 'Total Histórico', key: 'consultas_total', width: 16 },
      { header: 'Clientes Únicos', key: 'clientes_unicos', width: 16 },
      { header: 'Estado', key: 'estado', width: 18 },
      { header: 'Alerta Umbral', key: 'supera_umbral', width: 14 },
      { header: 'Última Consulta', key: 'ultima_consulta_at', width: 20 },
      { header: 'Notas Compras', key: 'notas_internas', width: 32 },
    ];

    sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    sheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };

    for (const item of reporte.items) {
      sheet.addRow({
        nombre_pieza: item.nombre_pieza,
        marca_vehiculo: item.marca_vehiculo || '-',
        modelo_vehiculo: item.modelo_vehiculo || '-',
        anio: item.anio_vehiculo ? String(item.anio_vehiculo) : 'General',
        categoria: item.categoria || '-',
        codigo_referencia: item.codigo_referencia || '-',
        consultas_semana: item.consultas_semana,
        consultas_mes: item.consultas_mes,
        consultas_anio: item.consultas_anio,
        consultas_total: item.consultas_total,
        clientes_unicos: item.clientes_unicos,
        estado: item.estado,
        supera_umbral: item.supera_umbral ? 'SI' : 'NO',
        ultima_consulta_at: new Date(item.ultima_consulta_at).toLocaleString('es-VE'),
        notas_internas: item.notas_internas || '',
      });
    }

    // Hoja 2: Historial reciente de consultas
    const histSheet = workbook.addWorksheet('Historial Consultas');
    histSheet.columns = [
      { header: 'Fecha', key: 'fecha_dia', width: 14 },
      { header: 'Pieza', key: 'nombre_pieza', width: 28 },
      { header: 'Vehículo', key: 'vehiculo', width: 24 },
      { header: 'Año', key: 'anio', width: 12 },
      { header: 'Teléfono', key: 'telefono', width: 18 },
      { header: 'Cantidad', key: 'cantidad', width: 12 },
      { header: 'Mensaje Original', key: 'texto', width: 50 },
    ];
    histSheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    histSheet.getRow(1).fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF1E293B' },
    };

    const consultas = await this.consultaRepo.find({
      relations: ['producto'],
      order: { created_at: 'DESC' },
      take: 1000,
    });
    for (const c of consultas) {
      histSheet.addRow({
        fecha_dia: String(c.fecha_dia),
        nombre_pieza: c.producto?.nombre_pieza || '-',
        vehiculo: `${c.producto?.marca_vehiculo || ''} ${c.producto?.modelo_vehiculo || ''}`.trim() || '-',
        anio: c.producto?.anio_vehiculo ? String(c.producto.anio_vehiculo) : 'General',
        telefono: c.telefono || '-',
        cantidad: c.cantidad_solicitada,
        texto: c.texto_consulta_original,
      });
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }

  /**
   * Exporta el reporte de demanda no catalogada a CSV (UTF-8 con BOM)
   */
  async exportarCsv(filtros: FiltrosReporteDemanda = {}): Promise<string> {
    const reporte = await this.obtenerReporte(filtros);
    const escapeCsv = (val: any) => `"${String(val ?? '').replace(/"/g, '""')}"`;

    const headers = [
      'Pieza',
      'Marca Vehículo',
      'Modelo',
      'Año',
      'Categoría',
      'Código Ref.',
      'Consultas Semana',
      'Consultas Mes',
      'Consultas Año',
      'Total Histórico',
      'Clientes Únicos',
      'Estado',
      'Alerta Umbral',
      'Última Consulta',
      'Notas Compras',
    ];

    const rows = reporte.items.map((i) => [
      i.nombre_pieza,
      i.marca_vehiculo || '',
      i.modelo_vehiculo || '',
      i.anio_vehiculo ? String(i.anio_vehiculo) : 'General',
      i.categoria || '',
      i.codigo_referencia || '',
      i.consultas_semana,
      i.consultas_mes,
      i.consultas_anio,
      i.consultas_total,
      i.clientes_unicos,
      i.estado,
      i.supera_umbral ? 'SI' : 'NO',
      i.ultima_consulta_at,
      i.notas_internas || '',
    ]);

    return (
      '\uFEFF' +
      [headers.map(escapeCsv).join(','), ...rows.map((r) => r.map(escapeCsv).join(','))].join('\n')
    );
  }
}

