import {
  Controller,
  Get,
  Patch,
  Post,
  Param,
  Body,
  Query,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { Response } from 'express';
import { ReporteService } from './reporte.service';
import { DemandaService } from '../demanda/demanda.service';
import { ConfiguracionSistemaService } from '../demanda/configuracion-sistema.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuditInterceptor } from '../auth/interceptors/audit.interceptor';
import {
  UserRole,
  ApiResponse,
  DashboardKpis,
  SistemaHealthSummary,
  EstadoProductoNoCatalogado,
} from '@japonparts/shared';

@Controller('reporte')
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(AuditInterceptor)
export class ReporteController {
  constructor(
    private readonly reporteService: ReporteService,
    private readonly demandaService: DemandaService,
    private readonly configSistemaService: ConfiguracionSistemaService,
  ) {}

  @Get('dashboard')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async getDashboardKpis(): Promise<ApiResponse<DashboardKpis>> {
    const data = await this.reporteService.obtenerDashboardKpis();
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('ventas-canal')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async getVentasPorCanal() {
    const data = await this.reporteService.obtenerVentasPorCanal();
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('vendedores')
  @Roles(UserRole.ADMIN)
  async getVentasPorVendedor() {
    const data = await this.reporteService.obtenerVentasPorVendedor();
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('top-skus')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR, UserRole.BODEGA)
  async getTopSkus(@Query('limit') limit?: number) {
    const data = await this.reporteService.obtenerTopSkus(limit ? Number(limit) : 20);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('sistema')
  @Roles(UserRole.ADMIN)
  async getEstadoSistema(): Promise<ApiResponse<SistemaHealthSummary>> {
    const data = await this.reporteService.obtenerEstadoSistema();
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('demanda-no-catalogada')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR, UserRole.BODEGA)
  async getDemandaNoCatalogada(
    @Query('estado') estado?: string,
    @Query('marca_vehiculo') marca_vehiculo?: string,
    @Query('anio') anio?: string,
    @Query('search') search?: string,
    @Query('orden')
    orden?:
      | 'mes_desc'
      | 'semana_desc'
      | 'anio_desc'
      | 'total_desc'
      | 'clientes_desc'
      | 'reciente',
  ) {
    const data = await this.demandaService.obtenerReporte({
      estado,
      marca_vehiculo,
      anio,
      search,
      orden,
    });
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('demanda-no-catalogada/:id')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR, UserRole.BODEGA)
  async getDemandaNoCatalogadaDetalle(@Param('id') id: string) {
    const data = await this.demandaService.obtenerDetalleProducto(id);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Patch('demanda-no-catalogada/:id')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async actualizarDemandaNoCatalogada(
    @Param('id') id: string,
    @Body()
    body: {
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
    const data = await this.demandaService.actualizarProducto(id, body);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Post('demanda-no-catalogada/fusionar')
  @Roles(UserRole.ADMIN)
  async fusionarDemandaNoCatalogada(
    @Body() body: { origen_ids: string[]; destino_id: string },
  ) {
    const data = await this.demandaService.fusionarProductos(
      body.origen_ids || [],
      body.destino_id,
    );
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('parametros')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async getParametrosSistema() {
    const [parametros, configuracion] = await Promise.all([
      this.configSistemaService.listarParametros(),
      this.configSistemaService.getConfiguracionDemanda(),
    ]);
    return {
      success: true,
      data: { parametros, configuracion },
      timestamp: new Date().toISOString(),
    };
  }

  @Patch('parametros/:clave')
  @Roles(UserRole.ADMIN)
  async actualizarParametroSistema(
    @Param('clave') clave: string,
    @Body() body: { valor: string | number | boolean },
  ) {
    const data = await this.configSistemaService.actualizarParametro(clave, body.valor);
    return {
      success: true,
      data,
      timestamp: new Date().toISOString(),
    };
  }

  @Get('exportar/excel')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async exportarExcel(
    @Query('tipo')
    tipo: 'ventas' | 'skus' | 'vendedores' | 'inventario' | 'demanda_no_catalogada',
    @Res() res: Response,
  ) {
    const allowed = ['ventas', 'skus', 'vendedores', 'inventario', 'demanda_no_catalogada'];
    const safeTipo = allowed.includes(tipo) ? tipo : 'ventas';
    const buffer =
      safeTipo === 'demanda_no_catalogada'
        ? await this.demandaService.exportarExcel()
        : await this.reporteService.exportarExcel(safeTipo as any);
    const filename = `reporte_${safeTipo}_${new Date().toISOString().split('T')[0]}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Content-Length', buffer.length);
    res.end(buffer);
  }

  @Get('exportar/csv')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async exportarCsv(
    @Query('tipo')
    tipo: 'ventas' | 'skus' | 'vendedores' | 'inventario' | 'demanda_no_catalogada',
    @Res() res: Response,
  ) {
    const allowed = ['ventas', 'skus', 'vendedores', 'inventario', 'demanda_no_catalogada'];
    const safeTipo = allowed.includes(tipo) ? tipo : 'ventas';
    const csv =
      safeTipo === 'demanda_no_catalogada'
        ? await this.demandaService.exportarCsv()
        : await this.reporteService.exportarCsv(safeTipo as any);
    const filename = `reporte_${safeTipo}_${new Date().toISOString().split('T')[0]}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(csv);
  }
}
