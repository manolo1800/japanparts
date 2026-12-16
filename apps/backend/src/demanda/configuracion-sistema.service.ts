import { Injectable, BadRequestException, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ConfiguracionSistema } from '../entities/configuracion-sistema.entity';
import {
  ConfiguracionDemandaSistema,
  ParametroSistemaItem,
  PeriodoDemanda,
} from '@japonparts/shared';

const DEFAULTS: Record<
  string,
  { valor: string; tipo: 'boolean' | 'number' | 'string'; descripcion: string }
> = {
  bot_permitir_encargos: {
    valor: 'false',
    tipo: 'boolean',
    descripcion:
      'Permite que el chatbot ofrezca gestionar pedidos por encargo cuando un producto no está registrado en el catálogo.',
  },
  demanda_alerta_umbral: {
    valor: '5',
    tipo: 'number',
    descripcion:
      'Cantidad mínima de consultas de un producto no catalogado para disparar una alerta web.',
  },
  demanda_alerta_periodo: {
    valor: 'mes',
    tipo: 'string',
    descripcion:
      'Período de evaluación para la alerta web de productos no catalogados (semana, mes, anio).',
  },
};

@Injectable()
export class ConfiguracionSistemaService {
  private readonly logger = new Logger(ConfiguracionSistemaService.name);
  private cache: { data: ConfiguracionDemandaSistema; expiresAt: number } | null = null;
  private readonly cacheTtlMs = 30_000;

  constructor(
    @InjectRepository(ConfiguracionSistema)
    private readonly configRepo: Repository<ConfiguracionSistema>,
  ) {}

  async listarParametros(): Promise<ParametroSistemaItem[]> {
    const rows = await this.configRepo.find({ order: { clave: 'ASC' } });
    const map = new Map(rows.map((r) => [r.clave, r]));

    // Asegurar que siempre se devuelvan los parámetros conocidos aunque la tabla esté vacía
    const result: ParametroSistemaItem[] = [];
    for (const [clave, def] of Object.entries(DEFAULTS)) {
      const existing = map.get(clave);
      result.push({
        clave,
        valor: existing?.valor ?? def.valor,
        tipo: (existing?.tipo as any) ?? def.tipo,
        descripcion: existing?.descripcion ?? def.descripcion,
        updated_at: existing?.updated_at
          ? existing.updated_at.toISOString()
          : new Date().toISOString(),
      });
      map.delete(clave);
    }

    for (const extra of map.values()) {
      result.push({
        clave: extra.clave,
        valor: extra.valor,
        tipo: extra.tipo,
        descripcion: extra.descripcion,
        updated_at: extra.updated_at.toISOString(),
      });
    }

    return result;
  }

  async getConfiguracionDemanda(): Promise<ConfiguracionDemandaSistema> {
    if (this.cache && this.cache.expiresAt > Date.now()) {
      return this.cache.data;
    }

    try {
      const rows = await this.configRepo.find();
      const map = new Map(rows.map((r) => [r.clave, r.valor]));

      const permitirEncargosRaw =
        map.get('bot_permitir_encargos') ?? DEFAULTS.bot_permitir_encargos.valor;
      const umbralRaw =
        map.get('demanda_alerta_umbral') ?? DEFAULTS.demanda_alerta_umbral.valor;
      const periodoRaw =
        map.get('demanda_alerta_periodo') ?? DEFAULTS.demanda_alerta_periodo.valor;

      const umbralNum = Math.max(1, parseInt(umbralRaw, 10) || 5);
      const periodo: PeriodoDemanda =
        periodoRaw === 'semana' || periodoRaw === 'mes' || periodoRaw === 'anio'
          ? periodoRaw
          : 'mes';

      const data: ConfiguracionDemandaSistema = {
        bot_permitir_encargos: permitirEncargosRaw.toLowerCase() === 'true',
        demanda_alerta_umbral: umbralNum,
        demanda_alerta_periodo: periodo,
      };

      this.cache = { data, expiresAt: Date.now() + this.cacheTtlMs };
      return data;
    } catch (err: any) {
      this.logger.warn(
        `No se pudo leer configuracion_sistema, usando valores por defecto: ${err?.message}`,
      );
      return {
        bot_permitir_encargos: false,
        demanda_alerta_umbral: 5,
        demanda_alerta_periodo: 'mes',
      };
    }
  }

  async actualizarParametro(
    clave: string,
    valor: string | number | boolean,
  ): Promise<ParametroSistemaItem> {
    const def = DEFAULTS[clave];
    const existing = await this.configRepo.findOne({ where: { clave } });
    const tipo = existing?.tipo || def?.tipo || 'string';

    let valorNormalizado: string;

    if (clave === 'bot_permitir_encargos' || tipo === 'boolean') {
      const str = String(valor).trim().toLowerCase();
      if (str !== 'true' && str !== 'false') {
        throw new BadRequestException(`El parámetro '${clave}' debe ser booleano (true/false).`);
      }
      valorNormalizado = str;
    } else if (clave === 'demanda_alerta_umbral' || tipo === 'number') {
      const num = Number(valor);
      if (!Number.isFinite(num) || num < 1 || !Number.isInteger(num)) {
        throw new BadRequestException(
          `El parámetro '${clave}' debe ser un número entero mayor o igual a 1.`,
        );
      }
      valorNormalizado = String(num);
    } else if (clave === 'demanda_alerta_periodo') {
      const str = String(valor).trim().toLowerCase();
      if (str !== 'semana' && str !== 'mes' && str !== 'anio') {
        throw new BadRequestException(
          `El parámetro 'demanda_alerta_periodo' debe ser 'semana', 'mes' o 'anio'.`,
        );
      }
      valorNormalizado = str;
    } else {
      valorNormalizado = String(valor).trim();
    }

    const entity = this.configRepo.create({
      clave,
      valor: valorNormalizado,
      tipo,
      descripcion: existing?.descripcion ?? def?.descripcion ?? null,
    });
    const saved = await this.configRepo.save(entity);
    this.cache = null;

    return {
      clave: saved.clave,
      valor: saved.valor,
      tipo: saved.tipo,
      descripcion: saved.descripcion,
      updated_at: saved.updated_at.toISOString(),
    };
  }
}

