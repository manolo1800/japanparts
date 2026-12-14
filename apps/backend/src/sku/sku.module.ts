import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Sku } from '../entities/sku.entity';
import { SkuImagen } from '../entities/sku-imagen.entity';
import { SkuService } from './sku.service';
import { SkuController } from './sku.controller';
import { SkuImagenService } from './sku-imagen.service';
import { SkuImageProcessorService } from './sku-image-processor.service';
import { AuthModule } from '../auth/auth.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { StorageModule } from '../storage/storage.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Sku, SkuImagen]),
    AuthModule,
    IntegrationsModule,
    StorageModule,
  ],
  controllers: [SkuController],
  providers: [SkuService, SkuImagenService, SkuImageProcessorService],
  exports: [SkuService, SkuImagenService],
})
export class SkuModule {}
