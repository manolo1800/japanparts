import { BadRequestException, Injectable, UnprocessableEntityException } from '@nestjs/common';
import sharp, { type Metadata } from 'sharp';
import { AnalisisImagenItem } from '@japonparts/shared';

export const MAX_SAFE_BYTES = 4.5 * 1024 * 1024; // 4,718,592
export const MAX_DIMENSION = 2000;
export const MIN_DIMENSION = 500;

export interface ImagenProcesada {
  buffer: Buffer;
  mimeType: string;
  extension: 'jpg' | 'png';
  ancho: number;
  alto: number;
  tamanoBytes: number;
  procesada: boolean;
  formatoOriginal: string | null;
  motivosProcesamiento: string[];
}

const fmtMb = (b: number) => (b / (1024 * 1024)).toFixed(1);

@Injectable()
export class SkuImageProcessorService {
  async analizarImagen(
    buffer: Buffer,
    originalName: string,
    index = 0,
  ): Promise<AnalisisImagenItem> {
    let meta: Metadata;
    try {
      meta = await sharp(buffer).metadata();
    } catch {
      return this.invalido(index, originalName);
    }

    if (!meta.format || !meta.width || !meta.height) {
      return this.invalido(index, originalName);
    }

    const formato = meta.format;
    const ancho = meta.width;
    const alto = meta.height;
    const peso = buffer.length;
    const espacio = meta.space || 'srgb';
    const orientacion = meta.orientation || 1;
    const hasAlpha = !!meta.hasAlpha;

    const motivos: string[] = [];
    const acciones: string[] = [];
    let advertencia: string | null = null;

    const formatoOk = formato === 'jpeg' || formato === 'png';
    if (!formatoOk) {
      motivos.push(
        `El formato ${formato.toUpperCase()} puede ser rechazado por la plantilla de MercadoLibre; se convertirá a JPG compatible.`,
      );
      acciones.push('Convertir a JPEG (.jpg)');
    }

    if (peso > MAX_SAFE_BYTES) {
      motivos.push(
        `La imagen pesa ${fmtMb(peso)} MB y supera el límite seguro de 4.5 MB para envío por WhatsApp; se optimizará su peso manteniendo nitidez.`,
      );
      acciones.push('Optimizar peso a ≤ 4.5 MB');
    }

    if (ancho > MAX_DIMENSION || alto > MAX_DIMENSION) {
      motivos.push(
        `La resolución (${ancho}x${alto} px) excede el máximo recomendado de ${MAX_DIMENSION}x${MAX_DIMENSION} px; se redimensionará proporcionalmente para acelerar la carga en MercadoLibre y WhatsApp.`,
      );
      acciones.push(`Redimensionar proporcionalmente a máx. ${MAX_DIMENSION}px`);
    }

    if (Math.max(ancho, alto) < MIN_DIMENSION) {
      motivos.push(
        `La resolución (${ancho}x${alto} px) es menor al mínimo de ${MIN_DIMENSION} px exigido por MercadoLibre; se ajustará sobre fondo blanco a ≥ ${MIN_DIMENSION} px para evitar rechazo.`,
      );
      acciones.push('Encuadrar sobre lienzo blanco ≥ 500px sin deformar');
      advertencia = `La imagen original es de baja resolución (${ancho}x${alto} px); se recomienda subir una foto más grande para mejor calidad.`;
    }

    const colorNoSrgb = !['srgb', 'b-w'].includes(espacio);
    if (orientacion > 1 || colorNoSrgb) {
      motivos.push(
        'La foto contiene rotación EXIF de cámara o perfil de color no estándar (CMYK) que puede verse girada o alterada en MercadoLibre; se normalizará a orientación estándar y sRGB.',
      );
      acciones.push('Normalizar orientación EXIF y perfil sRGB');
    }

    void hasAlpha;
    return {
      index,
      originalName,
      valido: true,
      requiere_procesamiento: motivos.length > 0,
      motivos,
      acciones_previstas: acciones,
      metadata_original: {
        formato,
        mimeType: `image/${formato}`,
        ancho,
        alto,
        tamano_bytes: peso,
        espacio_color: espacio,
        orientacion_exif: orientacion,
      },
      advertencia,
    };
  }

  async procesarSiEsNecesario(
    buffer: Buffer,
    originalName: string,
    confirmarProcesamiento: boolean,
  ): Promise<ImagenProcesada> {
    const analisis = await this.analizarImagen(buffer, originalName);
    if (!analisis.valido || !analisis.metadata_original) {
      throw new BadRequestException(
        `${originalName}: El archivo no es una imagen válida o está corrupto`,
      );
    }
    const meta = analisis.metadata_original;

    if (!analisis.requiere_procesamiento) {
      const isPng = meta.formato === 'png';
      return {
        buffer,
        mimeType: isPng ? 'image/png' : 'image/jpeg',
        extension: isPng ? 'png' : 'jpg',
        ancho: meta.ancho,
        alto: meta.alto,
        tamanoBytes: buffer.length,
        procesada: false,
        formatoOriginal: meta.formato,
        motivosProcesamiento: [],
      };
    }

    if (!confirmarProcesamiento) {
      throw new UnprocessableEntityException({
        requiere_procesamiento: true,
        archivo: originalName,
        motivos: analisis.motivos,
        acciones_previstas: analisis.acciones_previstas,
        metadata_original: meta,
      });
    }

    const formatoOk = meta.formato === 'jpeg' || meta.formato === 'png';
    const sobrepeso = meta.tamano_bytes > MAX_SAFE_BYTES;
    const mantenerPng = meta.formato === 'png' && !sobrepeso;

    // 1) Normalización base: orientación EXIF + sRGB
    let pipeline = sharp(buffer).rotate().toColorspace('srgb');

    // 2) Redimensionado máximo
    const lado = Math.max(meta.ancho, meta.alto);
    if (lado > MAX_DIMENSION) {
      pipeline = pipeline.resize({
        width: MAX_DIMENSION,
        height: MAX_DIMENSION,
        fit: 'inside',
        withoutEnlargement: true,
      });
    } else if (lado < MIN_DIMENSION) {
      // 3) Lienzo blanco 600x600 sin deformar
      pipeline = pipeline.resize({
        width: 600,
        height: 600,
        fit: 'contain',
        background: '#ffffff',
        withoutEnlargement: false,
      });
    }

    // 4) Formato de salida
    if (mantenerPng && formatoOk) {
      const out = await pipeline.flatten({ background: '#ffffff' }).png().toBuffer();
      if (out.length <= MAX_SAFE_BYTES) {
        return this.resultado(out, 'png', meta.formato, analisis.motivos);
      }
    }

    const base = pipeline.flatten({ background: '#ffffff' });
    let out = await base.clone().jpeg({ quality: 88, mozjpeg: true }).toBuffer();

    // 5) Compresión adaptativa
    for (const q of [80, 72]) {
      if (out.length <= MAX_SAFE_BYTES) break;
      out = await base.clone().jpeg({ quality: q, mozjpeg: true }).toBuffer();
    }
    if (out.length > MAX_SAFE_BYTES) {
      out = await sharp(out)
        .resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true })
        .jpeg({ quality: 75, mozjpeg: true })
        .toBuffer();
    }

    return this.resultado(out, 'jpg', meta.formato, analisis.motivos);
  }

  private async resultado(
    buffer: Buffer,
    extension: 'jpg' | 'png',
    formatoOriginal: string,
    motivos: string[],
  ): Promise<ImagenProcesada> {
    const meta = await sharp(buffer).metadata();
    return {
      buffer,
      mimeType: extension === 'png' ? 'image/png' : 'image/jpeg',
      extension,
      ancho: meta.width || 0,
      alto: meta.height || 0,
      tamanoBytes: buffer.length,
      procesada: true,
      formatoOriginal,
      motivosProcesamiento: motivos,
    };
  }

  private invalido(index: number, originalName: string): AnalisisImagenItem {
    return {
      index,
      originalName,
      valido: false,
      requiere_procesamiento: false,
      motivos: ['El archivo no es una imagen válida o está corrupto'],
      acciones_previstas: [],
      metadata_original: null,
      advertencia: null,
    };
  }
}

