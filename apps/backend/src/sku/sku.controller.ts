import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  UseGuards,
  UseInterceptors,
  Patch,
  UploadedFiles,
  HttpCode,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { SkuImagenService } from './sku-imagen.service';
import { SkuService } from './sku.service';
import { CreateSkuDto, UpdateSkuDto, SkuFilterDto } from './dto/sku.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { AuditInterceptor } from '../auth/interceptors/audit.interceptor';
import { UserRole, ApiResponse, PaginatedResult } from '@japonparts/shared';
import { Sku } from '../entities/sku.entity';

@Controller('sku')
@UseGuards(JwtAuthGuard, RolesGuard)
@UseInterceptors(AuditInterceptor)
export class SkuController {
  constructor(
    private readonly skuService: SkuService,
    private readonly skuImagenService: SkuImagenService,
  ) {}

  // IMPORTANTE: rutas estáticas antes de las rutas con :id
  @Post('imagenes/analizar')
  @HttpCode(200)
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  @UseInterceptors(FilesInterceptor('files', 5, { limits: { fileSize: 20 * 1024 * 1024 } }))
  async analizarImagenes(@UploadedFiles() files: Express.Multer.File[]) {
    const data = await this.skuImagenService.analizarArchivos(files);
    return { success: true, data, timestamp: new Date().toISOString() };
  }

  @Get(':id/imagenes')
  async listarImagenes(@Param('id') id: string) {
    const data = await this.skuImagenService.listarImagenes(id);
    return { success: true, data, timestamp: new Date().toISOString() };
  }

  @Post(':id/imagenes')
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  @UseInterceptors(FilesInterceptor('files', 5, { limits: { fileSize: 20 * 1024 * 1024 } }))
  async subirImagenes(
    @Param('id') id: string,
    @UploadedFiles() files: Express.Multer.File[],
    @Body('confirmar_procesamiento') confirmar?: string,
  ) {
    const data = await this.skuImagenService.subirImagenes(id, files, confirmar === 'true');
    return {
      success: true,
      data,
      message: 'Imágenes guardadas exitosamente',
      timestamp: new Date().toISOString(),
    };
  }

  @Patch(':id/imagenes/reordenar')
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  async reordenarImagenes(@Param('id') id: string, @Body() body: { imagen_ids: string[] }) {
    const data = await this.skuImagenService.reordenarImagenes(id, body?.imagen_ids);
    return { success: true, data, timestamp: new Date().toISOString() };
  }

  @Patch(':id/imagenes/:imagenId/principal')
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  async marcarPrincipal(@Param('id') id: string, @Param('imagenId') imagenId: string) {
    const data = await this.skuImagenService.marcarPrincipal(id, imagenId);
    return { success: true, data, timestamp: new Date().toISOString() };
  }

  @Delete(':id/imagenes/:imagenId')
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  async eliminarImagen(@Param('id') id: string, @Param('imagenId') imagenId: string) {
    await this.skuImagenService.eliminarImagen(id, imagenId);
    return {
      success: true,
      data: null,
      message: 'Imagen eliminada',
      timestamp: new Date().toISOString(),
    };
  }

  @Post()
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  async create(@Body() createSkuDto: CreateSkuDto): Promise<ApiResponse<Sku>> {
    const sku = await this.skuService.create(createSkuDto);
    return {
      success: true,
      data: sku,
      message: 'SKU creado exitosamente',
      timestamp: new Date().toISOString(),
    };
  }

  @Get()
  async findAll(@Query() query: SkuFilterDto): Promise<ApiResponse<PaginatedResult<Sku>>> {
    const result = await this.skuService.findAll(query);
    return {
      success: true,
      data: result,
      timestamp: new Date().toISOString(),
    };
  }

  @Get(':id')
  async findOne(@Param('id') id: string): Promise<ApiResponse<Sku>> {
    const sku = await this.skuService.findOne(id);
    return {
      success: true,
      data: sku,
      timestamp: new Date().toISOString(),
    };
  }

  @Put(':id')
  @Roles(UserRole.ADMIN, UserRole.BODEGA)
  async update(
    @Param('id') id: string,
    @Body() updateSkuDto: UpdateSkuDto,
  ): Promise<ApiResponse<Sku>> {
    const sku = await this.skuService.update(id, updateSkuDto);
    return {
      success: true,
      data: sku,
      message: 'SKU actualizado exitosamente',
      timestamp: new Date().toISOString(),
    };
  }

  @Delete(':id')
  @Roles(UserRole.ADMIN)
  async remove(@Param('id') id: string): Promise<ApiResponse<null>> {
    await this.skuService.remove(id);
    return {
      success: true,
      data: null,
      message: 'SKU eliminado (borrado suave); se conserva el historial',
      timestamp: new Date().toISOString(),
    };
  }

  @Post(':id/sugerir-precio')
  @Roles(UserRole.ADMIN, UserRole.VENDEDOR)
  async sugerirPrecio(
    @Param('id') id: string,
    @Body() payload: { margen_objetivo_pct?: number; notas_adicionales?: string },
  ) {
    const data = await this.skuService.sugerirPrecio(id, payload);
    return {
      success: true,
      data,
      message: 'Análisis de precio generado exitosamente',
      timestamp: new Date().toISOString(),
    };
  }
}
