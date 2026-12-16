import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ConfiguracionSistema } from '../entities/configuracion-sistema.entity';
import { ProductoNoCatalogado } from '../entities/producto-no-catalogado.entity';
import { ConsultaProductoNoCatalogado } from '../entities/consulta-producto-no-catalogado.entity';
import { ConfiguracionSistemaService } from './configuracion-sistema.service';
import { DemandaService } from './demanda.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      ConfiguracionSistema,
      ProductoNoCatalogado,
      ConsultaProductoNoCatalogado,
    ]),
  ],
  providers: [ConfiguracionSistemaService, DemandaService],
  exports: [ConfiguracionSistemaService, DemandaService],
})
export class DemandaModule {}

