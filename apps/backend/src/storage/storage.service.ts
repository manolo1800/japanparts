import { Injectable, Logger, OnModuleInit, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as Minio from 'minio';
import * as fs from 'fs';

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private minioClient: Minio.Client;
  private bucket: string;

  constructor(private configService: ConfigService) {
    const rawEndpoint = this.configService.get<string>('MINIO_ENDPOINT') || 'minio';
    const isDocker = fs.existsSync('/.dockerenv') || process.env.IS_DOCKER === 'true';
    const endPoint = isDocker ? rawEndpoint : (rawEndpoint === 'minio' ? 'localhost' : rawEndpoint);
    const port = parseInt(this.configService.get<string>('MINIO_PORT') || '9000', 10);
    const useSSL = this.configService.get<string>('MINIO_USE_SSL') === 'true';
    const accessKey = this.configService.get<string>('MINIO_ROOT_USER') || 'minioadmin';
    const secretKey = this.configService.get<string>('MINIO_ROOT_PASSWORD') || 'minioadmin';

    this.bucket = this.configService.get<string>('MINIO_BUCKET') || 'japonparts';

    this.minioClient = new Minio.Client({
      endPoint,
      port,
      useSSL,
      accessKey,
      secretKey,
    });
  }

  async onModuleInit() {
    try {
      const exists = await this.minioClient.bucketExists(this.bucket);
      if (!exists) {
        await this.minioClient.makeBucket(this.bucket, 'us-east-1');
        this.logger.log(`✅ MinIO Bucket '${this.bucket}' creado exitosamente.`);
      } else {
        this.logger.log(`ℹ️ MinIO Bucket '${this.bucket}' disponible.`);
      }
    } catch (error) {
      this.logger.warn(`MinIO connection check: ${error.message}`);
    }
  }

  async uploadFile(
    fileBuffer: Buffer,
    originalName: string,
    mimeType: string,
  ): Promise<{ filename: string; url: string }> {
    const timestamp = Date.now();
    const cleanName = originalName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const objectName = `facturas/${timestamp}-${cleanName}`;

    try {
      await this.minioClient.putObject(
        this.bucket,
        objectName,
        fileBuffer,
        fileBuffer.length,
        { 'Content-Type': mimeType },
      );

      const url = `/storage/${objectName}`;
      return { filename: objectName, url };
    } catch (error) {
      this.logger.error(`Error al subir a MinIO: ${error.message}`);
      // Fallback local storage si MinIO no responde
      const fallbackDir = '/tmp/japonparts_uploads';
      if (!fs.existsSync(fallbackDir)) {
        fs.mkdirSync(fallbackDir, { recursive: true });
      }
      fs.writeFileSync(`${fallbackDir}/${cleanName}`, fileBuffer);
      return {
        filename: cleanName,
        url: `/storage/local/${cleanName}`,
      };
    }
  }

  async getFileBuffer(objectName: string): Promise<Buffer> {
    const stream = await this.minioClient.getObject(this.bucket, objectName);
    return new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      stream.on('data', (chunk) => chunks.push(chunk));
      stream.on('end', () => resolve(Buffer.concat(chunks)));
      stream.on('error', reject);
    });
  }

  // ---------------------------------------------------------------------------
  // Imágenes de SKU (prefijo skus/<skuId>/)
  // ---------------------------------------------------------------------------

  async uploadSkuImage(
    buffer: Buffer,
    skuId: string,
    filename: string,
    mimeType: string,
  ): Promise<{ objectKey: string; filename: string }> {
    const objectKey = `skus/${skuId}/${filename}`;
    try {
      await this.minioClient.putObject(this.bucket, objectKey, buffer, buffer.length, {
        'Content-Type': mimeType,
      });
      return { objectKey, filename };
    } catch (error) {
      this.logger.error(`Error al subir imagen de SKU a MinIO: ${error.message}`);
      throw new ServiceUnavailableException(
        'No se pudo guardar la imagen en el almacenamiento. Intenta nuevamente.',
      );
    }
  }

  async getFileStreamWithMeta(objectName: string): Promise<{
    stream: NodeJS.ReadableStream;
    contentType: string;
    size: number;
    etag: string;
  }> {
    const stat = await this.minioClient.statObject(this.bucket, objectName);
    const stream = await this.minioClient.getObject(this.bucket, objectName);
    const meta = (stat.metaData || {}) as Record<string, string>;
    return {
      stream,
      contentType: meta['content-type'] || 'application/octet-stream',
      size: stat.size,
      etag: stat.etag,
    };
  }

  async deleteObject(objectName: string): Promise<void> {
    try {
      await this.minioClient.removeObject(this.bucket, objectName);
    } catch (error) {
      this.logger.warn(`No se pudo borrar objeto ${objectName}: ${error.message}`);
    }
  }

  buildPublicSkuImageUrl(skuId: string, filename: string): string {
    const base = (
      this.configService.get<string>('PUBLIC_MEDIA_BASE_URL') || 'http://localhost:3005/media'
    ).replace(/\/+$/, '');
    return `${base}/skus/${skuId}/${filename}`;
  }

  buildRelativeSkuImageUrl(skuId: string, filename: string): string {
    return `/media/skus/${skuId}/${filename}`;
  }
}
