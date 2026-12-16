import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import * as fs from 'fs';
import * as path from 'path';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { DatabaseSeedModule } from './database/seeds/seed.module';
import { SkuModule } from './sku/sku.module';
import { CompatibilidadModule } from './compatibilidad/compatibilidad.module';
import { PublicacionModule } from './publicacion/publicacion.module';
import { MovimientoStockModule } from './movimiento-stock/movimiento-stock.module';
import { StorageModule } from './storage/storage.module';
import { ProveedorModule } from './proveedor/proveedor.module';
import { CompraModule } from './compra/compra.module';
import { ClienteModule } from './cliente/cliente.module';
import { OrdenModule } from './orden/orden.module';
import { IntegrationsModule } from './integrations/integrations.module';
import { ConversacionModule } from './conversacion/conversacion.module';
import { ReporteModule } from './reporte/reporte.module';
import { AlertaModule } from './alerta/alerta.module';
import { DemandaModule } from './demanda/demanda.module';
import {
  Usuario,
  Sku,
  Compatibilidad,
  CuentaCanal,
  Publicacion,
  MovimientoStock,
  Proveedor,
  Compra,
  CompraDetalle,
  PagoCompra,
  Cliente,
  Orden,
  OrdenDetalle,
  DocumentoVenta,
  Conversacion,
  Mensaje,
  OrdenCompra,
  OrdenCompraDetalle,
  SkuImagen,
  ConfiguracionSistema,
  ProductoNoCatalogado,
  ConsultaProductoNoCatalogado,
} from './entities';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env.local', '.env.dev', '.env'],
    }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => {
        const host = config.get<string>('POSTGRES_HOST') || 'localhost';

        return {
          type: 'postgres',
          host,
          port: parseInt(config.get<string>('POSTGRES_PORT') || '5432', 10),
          username: config.get<string>('POSTGRES_USER') || 'postgres',
          password: config.get<string>('POSTGRES_PASSWORD') || 'postgres',
          database: config.get<string>('POSTGRES_DB') || 'japonparts_dev',
          entities: [
            Usuario,
            Sku,
            Compatibilidad,
            CuentaCanal,
            Publicacion,
            MovimientoStock,
            Proveedor,
            Compra,
            CompraDetalle,
            PagoCompra,
            Cliente,
            Orden,
            OrdenDetalle,
            DocumentoVenta,
            Conversacion,
            Mensaje,
            OrdenCompra,
            OrdenCompraDetalle,
            SkuImagen,
            ConfiguracionSistema,
            ProductoNoCatalogado,
            ConsultaProductoNoCatalogado,
          ],
          synchronize: false,
          migrations: [path.join(__dirname, 'database/migrations/*{.ts,.js}')],
          // Ejecuta migraciones pendientes durante dataSource.initialize(), antes de cualquier onModuleInit
          migrationsRun: config.get<string>('RUN_MIGRATIONS') !== 'false',
          logging: false,
        };
      },
    }),
    HealthModule,
    AuthModule,
    DatabaseSeedModule,
    SkuModule,
    CompatibilidadModule,
    PublicacionModule,
    MovimientoStockModule,
    StorageModule,
    ProveedorModule,
    CompraModule,
    ClienteModule,
    OrdenModule,
    IntegrationsModule,
    ConversacionModule,
    ReporteModule,
    AlertaModule,
    DemandaModule,
  ],
})
export class AppModule {}

