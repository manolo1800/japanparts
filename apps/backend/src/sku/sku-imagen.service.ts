import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { randomUUID } from 'crypto';
import {
  AnalisisImagenesResponse,
  SKU_MAX_IMAGES,
  SkuImagenSummary,
} from '@japonparts/shared';
import { Sku } from '../entities/sku.entity';
import { SkuImagen } from '../entities/sku-imagen.entity';
import { StorageService } from '../storage/storage.service';
import { SkuImageProcessorService } from './sku-image-processor.service';

@Injectable()
export class SkuImagenService {
  constructor(
    @InjectRepository(Sku) private readonly skuRepo: Repository<Sku>,
    @InjectRepository(SkuImagen) private readonly imagenRepo: Repository<SkuImagen>,
    private readonly storage: StorageService,
    private readonly processor: SkuImageProcessorService,
    private readonly dataSource: DataSource,
  ) {}

  /** Convierte la entidad a resumen con URLs públicas. */
  toSummary(img: SkuImagen): SkuImagenSummary {
    return {
      id: img.id,
      sku_id: img.sku_id,
      filename: img.filename,
      original_name: img.original_name,
      url_publica: this.storage.buildPublicSkuImageUrl(img.sku_id, img.filename),
      url_relativa: this.storage.buildRelativeSkuImageUrl(img.sku_id, img.filename),
      mime_type: img.mime_type,
      tamano_bytes: img.tamano_bytes,
      ancho: img.ancho,
      alto: img.alto,
      orden: img.orden,
      es_principal: img.es_principal,
      procesada: img.procesada,
      formato_original: img.formato_original,
      motivos_procesamiento: img.motivos_procesamiento || [],
      created_at: img.created_at?.toISOString?.() ?? String(img.created_at),
    };
  }

  /** Agrega url_publica/url_relativa a imágenes ya cargadas en un SKU (muta y ordena). */
  enriquecerSku(sku: Sku): void {
    if (!sku.imagenes) return;
    sku.imagenes = this.ordenar(sku.imagenes);
    sku.imagenes.forEach((img) => {
      img.url_publica = this.storage.buildPublicSkuImageUrl(img.sku_id, img.filename);
      img.url_relativa = this.storage.buildRelativeSkuImageUrl(img.sku_id, img.filename);
    });
  }

  private ordenar(imgs: SkuImagen[]): SkuImagen[] {
    return [...imgs].sort((a, b) => {
      if (a.es_principal !== b.es_principal) return a.es_principal ? -1 : 1;
      if (a.orden !== b.orden) return a.orden - b.orden;
      return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
    });
  }

  async analizarArchivos(files: Express.Multer.File[]): Promise<AnalisisImagenesResponse> {
    if (!files || files.length === 0) {
      throw new BadRequestException('No se recibieron archivos');
    }
    const items = await Promise.all(
      files.map((f, i) => this.processor.analizarImagen(f.buffer, f.originalname, i)),
    );
    return {
      items,
      requiere_confirmacion: items.some((i) => i.valido && i.requiere_procesamiento),
    };
  }

  private async getSkuActivo(skuId: string): Promise<Sku> {
    const sku = await this.skuRepo.findOne({ where: { id: skuId } });
    if (!sku) throw new NotFoundException(`SKU con ID '${skuId}' no encontrado`);
    return sku;
  }

  async listarImagenes(skuId: string): Promise<SkuImagenSummary[]> {
    await this.getSkuActivo(skuId);
    const imgs = await this.imagenRepo.find({ where: { sku_id: skuId } });
    return this.ordenar(imgs).map((i) => this.toSummary(i));
  }

  async subirImagenes(
    skuId: string,
    files: Express.Multer.File[],
    confirmarProcesamiento: boolean,
  ): Promise<SkuImagenSummary[]> {
    const sku = await this.getSkuActivo(skuId);
    if (!files || files.length === 0) {
      throw new BadRequestException('No se recibieron archivos');
    }

    const actuales = await this.imagenRepo.find({ where: { sku_id: skuId } });
    const disponibles = SKU_MAX_IMAGES - actuales.length;
    if (files.length > disponibles) {
      throw new BadRequestException(
        `Máximo ${SKU_MAX_IMAGES} imágenes por SKU. Actualmente tiene ${actuales.length}; solo puedes agregar ${Math.max(0, disponibles)} más.`,
      );
    }

    // Todo o nada: procesar (o fallar con 422/400) antes de subir cualquier archivo
    const procesadas = [];
    for (const f of files) {
      procesadas.push(
        await this.processor.procesarSiEsNecesario(f.buffer, f.originalname, confirmarProcesamiento),
      );
    }

    const prefijo = sku.sku_interno.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'sku';
    const subidos: string[] = [];
    const maxOrden = actuales.length ? Math.max(...actuales.map((a) => a.orden)) : -1;

    try {
      const nuevos: SkuImagen[] = [];
      for (let i = 0; i < files.length; i++) {
        const p = procesadas[i];
        const filename = `${prefijo}-${randomUUID().slice(0, 8)}.${p.extension}`;
        const { objectKey } = await this.storage.uploadSkuImage(p.buffer, skuId, filename, p.mimeType);
        subidos.push(objectKey);

        nuevos.push(
          this.imagenRepo.create({
            sku_id: skuId,
            object_key: objectKey,
            filename,
            original_name: files[i].originalname.slice(0, 255),
            mime_type: p.mimeType,
            tamano_bytes: p.tamanoBytes,
            ancho: p.ancho,
            alto: p.alto,
            orden: maxOrden + 1 + i,
            es_principal: actuales.length === 0 && i === 0,
            procesada: p.procesada,
            formato_original: p.formatoOriginal,
            motivos_procesamiento: p.motivosProcesamiento,
          }),
        );
      }

      await this.dataSource.transaction(async (manager) => {
        // Verificación atómica del límite dentro de la transacción
        const count = await manager.count(SkuImagen, { where: { sku_id: skuId } });
        if (count + nuevos.length > SKU_MAX_IMAGES) {
          throw new BadRequestException(`Máximo ${SKU_MAX_IMAGES} imágenes por SKU`);
        }
        await manager.save(SkuImagen, nuevos);
      });
    } catch (err) {
      await Promise.all(subidos.map((k) => this.storage.deleteObject(k)));
      throw err;
    }

    return this.listarImagenes(skuId);
  }

  async reordenarImagenes(skuId: string, imagenIds: string[]): Promise<SkuImagenSummary[]> {
    await this.getSkuActivo(skuId);
    const imgs = await this.imagenRepo.find({ where: { sku_id: skuId } });
    const ids = new Set(imgs.map((i) => i.id));
    if (
      !Array.isArray(imagenIds) ||
      imagenIds.length !== imgs.length ||
      !imagenIds.every((id) => ids.has(id)) ||
      new Set(imagenIds).size !== imagenIds.length
    ) {
      throw new BadRequestException('La lista de imágenes no coincide con las del SKU');
    }
    await this.dataSource.transaction(async (m) => {
      for (let i = 0; i < imagenIds.length; i++) {
        await m.update(SkuImagen, { id: imagenIds[i] }, { orden: i, es_principal: i === 0 });
      }
    });
    return this.listarImagenes(skuId);
  }

  async marcarPrincipal(skuId: string, imagenId: string): Promise<SkuImagenSummary[]> {
    await this.getSkuActivo(skuId);
    const imgs = this.ordenar(await this.imagenRepo.find({ where: { sku_id: skuId } }));
    if (!imgs.some((i) => i.id === imagenId)) {
      throw new NotFoundException('Imagen no encontrada para este SKU');
    }
    const orden = [imagenId, ...imgs.map((i) => i.id).filter((id) => id !== imagenId)];
    return this.reordenarImagenes(skuId, orden);
  }

  async eliminarImagen(skuId: string, imagenId: string): Promise<void> {
    await this.getSkuActivo(skuId);
    const imgs = this.ordenar(await this.imagenRepo.find({ where: { sku_id: skuId } }));
    const img = imgs.find((i) => i.id === imagenId);
    if (!img) throw new NotFoundException('Imagen no encontrada para este SKU');

    await this.imagenRepo.delete({ id: imagenId });
    await this.storage.deleteObject(img.object_key);

    const restantes = imgs.filter((i) => i.id !== imagenId);
    if (restantes.length > 0) {
      await this.reordenarImagenes(skuId, restantes.map((i) => i.id));
    }
  }
}

