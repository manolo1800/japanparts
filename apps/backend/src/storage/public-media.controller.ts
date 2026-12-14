import {
  BadRequestException,
  Controller,
  Get,
  Head,
  NotFoundException,
  Param,
  Req,
  Res,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { StorageService } from './storage.service';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const FILENAME_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9._-]*\.(jpg|jpeg|png)$/i;

/**
 * Endpoint PÚBLICO (sin JwtAuthGuard) para servir imágenes de SKU.
 * Solo accede al prefijo skus/<uuid>/<archivo>.
 */
@Controller('public/skus')
export class PublicMediaController {
  constructor(private readonly storageService: StorageService) {}

  @Get(':skuId/:filename')
  async get(
    @Param('skuId') skuId: string,
    @Param('filename') filename: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.serve(skuId, filename, req, res, false);
  }

  @Head(':skuId/:filename')
  async head(
    @Param('skuId') skuId: string,
    @Param('filename') filename: string,
    @Req() req: Request,
    @Res() res: Response,
  ) {
    return this.serve(skuId, filename, req, res, true);
  }

  private async serve(
    skuId: string,
    filename: string,
    req: Request,
    res: Response,
    headOnly: boolean,
  ) {
    if (!UUID_REGEX.test(skuId) || !FILENAME_REGEX.test(filename) || filename.includes('..')) {
      throw new BadRequestException('Ruta de imagen inválida');
    }

    let meta;
    try {
      meta = await this.storageService.getFileStreamWithMeta(`skus/${skuId}/${filename}`);
    } catch {
      throw new NotFoundException('Imagen no encontrada');
    }

    const lower = filename.toLowerCase();
    const contentType = lower.endsWith('.png') ? 'image/png' : 'image/jpeg';
    const etag = `"${meta.etag}"`;

    res.setHeader('Content-Type', contentType);
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    res.setHeader('Access-Control-Allow-Origin', '*');

    if (req.headers['if-none-match'] === etag) {
      (meta.stream as any).destroy?.();
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Length', String(meta.size));

    if (headOnly) {
      (meta.stream as any).destroy?.();
      res.status(200).end();
      return;
    }

    meta.stream.on('error', () => {
      if (!res.headersSent) res.status(500);
      res.end();
    });
    res.status(200);
    meta.stream.pipe(res);
  }
}
