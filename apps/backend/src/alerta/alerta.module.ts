import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlertaService } from './alerta.service';
import { AlertaController } from './alerta.controller';
import { Sku, Conversacion, Compra } from '../entities';
import { AuthModule } from '../auth/auth.module';
import { IntegrationsModule } from '../integrations/integrations.module';
import { DemandaModule } from '../demanda/demanda.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Sku, Conversacion, Compra]),
    AuthModule,
    IntegrationsModule,
    DemandaModule,
  ],
  controllers: [AlertaController],
  providers: [AlertaService],
  exports: [AlertaService],
})
export class AlertaModule {}
