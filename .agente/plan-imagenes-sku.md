# Plan de Implementación — Gestión de Imágenes de SKUs (MinIO Público, MercadoLibre, WhatsApp y Soft Delete)

**Proyecto:** Tokugawa Spare Parts / ERP Repuestos Multichannel  
**Dominio público de producción:** `https://tokugawa.mayorealo.com`  
**Stack:** NestJS + TypeORM (PostgreSQL) + MinIO + Sharp + Next.js (App Router) + Baileys (WhatsApp)  
**Formato de URL pública de imágenes:** `https://tokugawa.mayorealo.com/media/skus/<sku_id>/<archivo>.<ext>`

> **Reglas de ejecución para el agente implementador:**
> 1. No avanzar a la siguiente fase sin cumplir todos los criterios de aceptación de la fase actual.
> 2. No romper el acceso actual a archivos de compras/facturas (`/storage/:folder/:filename`).
> 3. Nunca procesar ni modificar silenciosamente una imagen sin que el usuario conozca explícitamente que será procesada y el motivo exacto.
> 4. Nunca ejecutar borrado físico (`DELETE`) sobre un SKU; preservar siempre trazabilidad histórica en órdenes, facturas, compras y movimientos de stock.
> 5. **Cero pérdida de datos en producción:** todas las migraciones deben ser estrictamente aditivas e idempotentes (`IF NOT EXISTS`), nunca activar `synchronize: true`, nunca modificar nombres de volúmenes Docker (`pgdata_prod`, `miniodata_prod`), y asegurar que las migraciones se ejecuten **antes** de inicializar módulos/servicios al arrancar el contenedor de producción.

---

## 1. Decisiones Técnicas Cerradas

| Aspecto | Decisión | Justificación |
|---|---|---|
| **Almacenamiento** | MinIO existente (prefijo dedicado `skus/<sku_id>/`) | Ya opera en dev y prod (`japonparts-minio-prod`). Sin costos ni servicios externos adicionales. |
| **Exposición pública sin login** | Endpoint público en backend (`GET/HEAD /public/skus/:skuId/:filename`) haciendo **stream directo desde MinIO**, expuesto en Next.js mediante `rewrites` en `/media/skus/:path*` | URL limpia `https://tokugawa.mayorealo.com/media/skus/...`, sin requerir login ni abrir un subdominio nuevo en Dokploy/Traefik. Compatible con `GET`/`HEAD`, cabeceras `Content-Type`, `Content-Length`, `ETag` y `Cache-Control: public, max-age=31536000, immutable`. |
| **Límite de imágenes por SKU** | Máximo **5 imágenes** por SKU (campo **opcional** al crear o editar) | Validado en Frontend y Backend dentro de transacción/verificación atómica. |
| **Procesamiento de imágenes** | Librería `sharp` en backend, ejecutado **solo si es necesario** y bajo **confirmación consciente del usuario** | Garantiza compatibilidad estricta con plantilla de MercadoLibre y límites de WhatsApp sin degradar imágenes que ya cumplen. |
| **Borrado de SKUs** | **Soft Delete** (`deleted_at` con `@DeleteDateColumn` + `activo = false`) | Oculta el SKU al usuario en catálogo/POS/bot pero mantiene intacta la trazabilidad en órdenes, facturas, compras y movimientos. Las imágenes de un SKU eliminado suavemente NO se borran de MinIO. |
| **Envío por WhatsApp** | Envío de imagen real vía Baileys (`sendMessage({ image: buffer, caption })`) + opción de compartir/copiar URL | Permite enviar fotos del repuesto tanto manualmente (desde `/whatsapp` y desde el carrusel de inventario) como a través del bot DeepSeek cuando el cliente pide fotos. |

---

## 2. Especificación de Procesamiento Condicional (MercadoLibre + WhatsApp)

El objetivo es que toda imagen guardada sea 100% aceptada tanto al pegar su URL en la **plantilla masiva de MercadoLibre** como al enviarse como foto por **WhatsApp**, evitando recomprimir archivos que ya cumplen.

### 2.1 Matriz de Reglas y Motivos

| Condición detectada en el archivo original | ¿Requiere procesamiento? | Acción de procesamiento (`sharp`) | Mensaje claro al usuario (motivo) |
|---|---|---|---|
| **Formato incompatible:** MIME distinto a `image/jpeg` o `image/png` (ej. `webp`, `heic`, `avif`, `gif`, `bmp`, `tiff`) | **Sí** | Convertir a `JPEG` (`quality: 88`, `mozjpeg: true`, fondo blanco `#FFFFFF` si tenía transparencia, extensión `.jpg`) | *"El formato [WEBP/HEIC/...] puede ser rechazado por la plantilla de MercadoLibre; se convertirá a JPG compatible."* |
| **Peso excesivo:** `tamano_bytes > 4.5 MB` (4,718,592 bytes) *(margen seguro bajo el límite de 5 MB de WhatsApp y 10 MB de ML)* | **Sí** | Recompresión adaptativa a `JPEG` (bajando calidad progresivamente 85 → 78 → 70 y si aún supera 4.5 MB, reduciendo lado mayor a 1600 px) hasta quedar `<= 4.5 MB` | *"La imagen pesa X.X MB y supera el límite seguro de 4.5 MB para envío por WhatsApp; se optimizará su peso manteniendo nitidez."* |
| **Resolución excesiva:** `width > 2000` o `height > 2000` | **Sí** | Redimensionar proporcionalmente con `fit: 'inside'` (`max 2000×2000`, `withoutEnlargement: true`) | *"La resolución (WxH px) excede el máximo recomendado de 2000×2000 px; se redimensionará proporcionalmente para acelerar la carga en MercadoLibre y WhatsApp."* |
| **Resolución inferior al mínimo de MercadoLibre:** `Math.max(width, height) < 500` *(o `width < 500 && height < 500`)* | **Sí** | Escalar proporcionalmente hasta alcanzar al menos `500 px` en el lado mínimo/recomendado o encuadrar en lienzo blanco `#FFFFFF` de `600×600 px` (sin deformar) + advertencia visual de baja resolución original | *"La resolución (WxH px) es menor al mínimo de 500 px exigido por MercadoLibre; se ajustará sobre fondo blanco a ≥ 500 px para evitar rechazo."* |
| **Espacio de color no-sRGB (ej. CMYK)** o **orientación EXIF distinta de 1** | **Sí** | Aplicar `.rotate()` (normalizar orientación física) y `.toColorspace('srgb')` eliminando EXIF innecesario | *"La foto contiene rotación EXIF de cámara o perfil de color no estándar (CMYK) que puede verse girada o alterada en MercadoLibre; se normalizará a orientación estándar y sRGB."* |
| **Cumple todas las condiciones anteriores** (`JPG`/`PNG`, `<= 4.5 MB`, `500px <= dimensiones <= 2000px`, `sRGB`, orientación normal) | **No** | **Guardar buffer original intacto sin recomprimir ni modificar píxeles** | *"Lista sin cambios — cumple los requisitos de MercadoLibre y WhatsApp."* |

### 2.2 Límites de entrada y validación dura (rechazo inmediato)
- Archivos que **no sean imagen válida** (verificación de magic bytes con `sharp().metadata()`, no solo `mimetype` del header) → `400 Bad Request`.
- Peso bruto de subida máximo aceptado antes de procesar: **20 MB** por archivo (para permitir fotos de celulares actuales y optimizarlas).
- Máximo **5 archivos por solicitud** y máximo **5 imágenes totales por SKU**.

### 2.3 Contrato de Transparencia Obligatoria (Sin Procesamiento Silencioso)
1. **Inspección previa (`POST /sku/imagenes/analizar`)**:
   - Recibe los archivos seleccionados (multipart `files[]`) sin guardarlos en MinIO ni en BD.
   - Devuelve por cada archivo (identificado por índice y `originalName`):
     ```json
     {
       "index": 0,
       "originalName": "foto-bujia.webp",
       "valido": true,
       "requiere_procesamiento": true,
       "motivos": [
         "El formato WEBP puede ser rechazado por la plantilla de MercadoLibre; se convertirá a JPG compatible.",
         "La resolución (4032x3024 px) excede el máximo recomendado de 2000x2000 px; se redimensionará proporcionalmente."
       ],
       "acciones_previstas": [
         "Convertir a JPEG (.jpg)",
         "Redimensionar proporcionalmente a máx. 2000px",
         "Normalizar orientación EXIF y perfil sRGB"
       ],
       "metadata_original": {
         "formato": "webp",
         "mimeType": "image/webp",
         "ancho": 4032,
         "alto": 3024,
         "tamano_bytes": 5420100,
         "espacio_color": "srgb",
         "orientacion_exif": 6
       },
       "advertencia": null
     }
     ```
2. **Confirmación explícita al subir (`POST /sku/:id/imagenes`)**:
   - Recibe `files[]` y campo `confirmar_procesamiento` (`'true' | 'false'`).
   - Si **alguna** imagen requiere procesamiento y `confirmar_procesamiento !== 'true'`:
     - El backend **aborta la subida** y responde `422 Unprocessable Entity` con el desglose completo de archivos, motivos y acciones previstas para forzar confirmación en el cliente.
   - Si `confirmar_procesamiento === 'true'` (o ninguna imagen necesita procesamiento):
     - Procesa **únicamente** las imágenes que lo necesitan, conserva intactas las demás, sube a MinIO y guarda trazabilidad en `sku_imagen` (`procesada`, `motivos_procesamiento`, `formato_original`).

---

## 3. Garantía de Cero Pérdida de Datos y Migración Automática en Producción

Al hacer un build y redeploy en producción (Dokploy + `docker-compose.prod.yml`), el sistema debe **preservar 100% de los datos existentes** (PostgreSQL + MinIO + sesiones WhatsApp) y **aplicar automáticamente solo los cambios nuevos de esquema**. El agente implementador debe respetar y verificar estos 5 controles:

1. **Persistencia de volúmenes Docker intacta:**
   - En `docker-compose.prod.yml`, los datos residen en los volúmenes nombrados `pgdata_prod`, `miniodata_prod`, `redisdata_prod` y `whatsappdata_prod` bajo `name: japonparts-prod`.
   - **Prohibido** cambiar `name: japonparts-prod`, renombrar esos volúmenes, o documentar/ejecutar `docker compose down -v`. Un rebuild de las imágenes `backend`/`frontend`/`worker` conserva intactos todos los datos de BD y MinIO.
2. **Esquema controlado solo por migraciones (`synchronize: false`):**
   - Mantener estrictamente `synchronize: false` en `apps/backend/src/app.module.ts` y `apps/backend/src/database/data-source.ts`.
   - Registrar la nueva entidad `SkuImagen` explícitamente en el array `entities: [...]` de `apps/backend/src/app.module.ts` (además de `entities/index.ts`), para evitar `EntityMetadataNotFoundError` en producción.
3. **Ejecución segura y temprana de migraciones al arrancar el backend en producción:**
   - Actualmente `docker-compose.prod.yml` ya pasa `RUN_MIGRATIONS: "true"`, pero `SeedService.onApplicationBootstrap()` corre las migraciones *después* de `onModuleInit()` (donde `ConversacionService` ya puede consultar `mensaje` al reconectar WhatsApp) y atrapa errores sin detener el arranque.
   - **Mejora obligatoria en `apps/backend/src/app.module.ts`:** configurar `migrationsRun: config.get<string>('RUN_MIGRATIONS') !== 'false'` directamente en `TypeOrmModule.forRootAsync` para que TypeORM ejecute las migraciones pendientes **durante `dataSource.initialize()`**, *antes* de cualquier `onModuleInit` y antes de aceptar tráfico HTTP (y falle rápido si una migración tiene error, en vez de arrancar con esquema incompleto). Dejar `SeedService` sin duplicar migraciones (o verificando si ya corrieron).
   - Verificar que `pnpm --filter @japonparts/backend build` compila `src/database/migrations/1700000000008-*.ts` dentro de `dist/database/migrations/` para que `path.join(__dirname, 'database/migrations/*{.ts,.js}')` lo detecte automáticamente al ejecutar `node dist/main.js`.
4. **Migración `1700000000008` 100% aditiva, no destructiva e idempotente:**
   - **Ningún `DROP TABLE`, `TRUNCATE` ni `DELETE`** en `up()`.
   - Todas las columnas nuevas en tablas existentes son `NULL` o tienen `DEFAULT` seguro compatible con PostgreSQL 16 (instantáneo, sin pérdida ni bloqueo prolongado):
     - `sku.deleted_at` (`timestamptz NULL`) → todos los SKUs actuales quedan visibles intactos.
     - `mensaje.tipo_mensaje` (`varchar(20) NOT NULL DEFAULT 'texto'`) → todos los mensajes históricos quedan como `'texto'`.
     - `mensaje.media_url`, `mensaje.media_object_key`, `mensaje.sku_id` (`NULL`).
   - Para reemplazar la unicidad global de `sku.sku_interno` por un índice único parcial (`WHERE deleted_at IS NULL`), eliminar **únicamente** la restricción `UNIQUE` existente (`sku_sku_interno_key` / inspección segura en `pg_constraint`) sin alterar ni borrar ninguna fila de `sku`.
   - TypeORM registra cada migración ejecutada en su tabla `migrations`, por lo que en deploys posteriores no se re-ejecuta, y el uso de `IF NOT EXISTS` agrega una segunda capa de seguridad.
5. **Verificación de `AUTO_SEED`:**
   - `executeSeed()` (`apps/backend/src/database/seeds/seed-core.ts`) no toca `sku`, `sku_imagen`, `orden`, `compra` ni `mensaje`; únicamente verifica el usuario administrador y los 2 canales iniciales. No agregar lógica destructiva en el seed.

---

## 4. Fases de Implementación y Lista de Tareas

---

### FASE 1 — Modelo de Datos, Migraciones y Soft Delete de SKUs

**Objetivo:** crear la tabla `sku_imagen`, soportar borrado suave real en `sku` preservando trazabilidad histórica, y extender `mensaje` para soportar historial de imágenes enviadas por WhatsApp.

#### 1.1 Migración de Base de Datos
- [ ] Crear migración `apps/backend/src/database/migrations/1700000000008-AddSkuImagenesSoftDeleteAndMediaMessages.ts`:
  - **Soft Delete en `sku`:**
    - `ALTER TABLE "sku" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz NULL;`
    - Reemplazar la restricción única global de `sku_interno` (creada en `1700000000000-InitialCoreSchema.ts` con `"sku_interno" varchar(100) NOT NULL UNIQUE`, nombre por defecto `sku_sku_interno_key`) por un índice único parcial sin tocar ninguna fila existente:
      - Ejecutar bloque `DO $$ ... $$` idempotente que elimine `sku_sku_interno_key` (y cualquier constraint `UNIQUE` sobre `sku(sku_interno)` encontrado en `pg_constraint`).
      - Crear `CREATE UNIQUE INDEX IF NOT EXISTS "idx_sku_sku_interno_active" ON "sku" ("sku_interno") WHERE "deleted_at" IS NULL;`
    - Crear índice `CREATE INDEX IF NOT EXISTS "idx_sku_deleted_at" ON "sku" ("deleted_at");`
  - **Tabla `sku_imagen`:**
    - `id` `uuid PRIMARY KEY DEFAULT uuid_generate_v4()`
    - `sku_id` `uuid NOT NULL REFERENCES "sku"("id") ON DELETE RESTRICT` *(RESTRICT para reforzar que los SKUs nunca se borran físicamente)*
    - `object_key` `varchar(500) NOT NULL UNIQUE` (ej. `skus/<sku_id>/<uuid>.jpg`)
    - `filename` `varchar(255) NOT NULL`
    - `original_name` `varchar(255) NOT NULL`
    - `mime_type` `varchar(100) NOT NULL`
    - `tamano_bytes` `integer NOT NULL`
    - `ancho` `integer NOT NULL`
    - `alto` `integer NOT NULL`
    - `orden` `smallint NOT NULL DEFAULT 0`
    - `es_principal` `boolean NOT NULL DEFAULT false`
    - `procesada` `boolean NOT NULL DEFAULT false`
    - `formato_original` `varchar(50) NULL`
    - `motivos_procesamiento` `jsonb NOT NULL DEFAULT '[]'::jsonb`
    - `created_at` `timestamptz NOT NULL DEFAULT now()`
    - `updated_at` `timestamptz NOT NULL DEFAULT now()`
    - Índices: `idx_sku_imagen_sku_id` en `(sku_id)`, `idx_sku_imagen_sku_orden` en `(sku_id, orden)`.
  - **Soporte de media en `mensaje` (WhatsApp):**
    - `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "tipo_mensaje" varchar(20) NOT NULL DEFAULT 'texto';`
    - `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "media_url" text NULL;`
    - `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "media_object_key" varchar(500) NULL;`
    - `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "sku_id" uuid NULL REFERENCES "sku"("id") ON DELETE SET NULL;`

#### 1.2 Entidades TypeORM, Arranque Seguro de Migraciones y Tipos Compartidos
- [ ] Crear entidad `apps/backend/src/entities/sku-imagen.entity.ts` y exportarla en `apps/backend/src/entities/index.ts`.
- [ ] Actualizar `apps/backend/src/app.module.ts`:
  - Importar y registrar `SkuImagen` dentro de `entities: [...]` en `TypeOrmModule.forRootAsync`.
  - Mantener `synchronize: false`.
  - Activar `migrationsRun: config.get<string>('RUN_MIGRATIONS') !== 'false'` para que las migraciones pendientes se ejecuten automáticamente durante `dataSource.initialize()` (antes de `onModuleInit` de `ConversacionService`/Baileys y antes de abrir el puerto HTTP).
- [ ] Actualizar `apps/backend/src/database/seeds/seed.service.ts` para evitar doble ejecución de `runMigrations()` si `migrationsRun` ya está activo en `TypeOrmModule` (manteniendo `AUTO_SEED` intacto).
- [ ] Actualizar `apps/backend/src/entities/sku.entity.ts`:
  - Agregar `@DeleteDateColumn({ type: 'timestamptz', nullable: true }) deleted_at: Date | null;`
  - Quitar `unique: true` directo de `@Column` en `sku_interno` si se usa índice único parcial en migración (manteniendo documentación clara).
  - Agregar relación `@OneToMany(() => SkuImagen, (img) => img.sku) imagenes: SkuImagen[];`.
- [ ] Actualizar `apps/backend/src/entities/mensaje.entity.ts` agregando `tipo_mensaje`, `media_url`, `media_object_key`, `sku_id`.
- [ ] Actualizar `packages/shared/src/index.ts`:
  - Agregar interfaces:
    - `SkuImagenSummary` (`id`, `sku_id`, `filename`, `original_name`, `url_publica`, `url_relativa`, `mime_type`, `tamano_bytes`, `ancho`, `alto`, `orden`, `es_principal`, `procesada`, `formato_original`, `motivos_procesamiento`, `created_at`).
    - `AnalisisImagenItem` y `AnalisisImagenesResponse`.
    - `SKU_MAX_IMAGES = 5`.
  - Extender `SkuSummary` con `imagenes?: SkuImagenSummary[]` y `deleted_at?: string | null`.
  - Extender `MensajeSummary` con `tipo_mensaje?: 'texto' | 'imagen'`, `media_url?: string | null`, `sku_id?: string | null`.
  - Compilar `@japonparts/shared`.

#### 1.3 Adaptación de Soft Delete en todos los Servicios del Backend
- [ ] Actualizar `apps/backend/src/sku/sku.service.ts`:
  - Cambiar `remove(id)` de `this.skuRepository.remove(sku)` a **borrado suave**:
    - Marcar `sku.activo = false` y ejecutar `await this.skuRepository.softRemove(sku)` (o `softDelete(id)`).
    - **NO** eliminar objetos de MinIO ni filas de `sku_imagen`.
  - Incluir relación `imagenes` en `findAll`, `findOne` y `findBySkuInterno`, ordenadas por `es_principal DESC, orden ASC, created_at ASC`, enriqueciendo cada imagen con `url_publica` construida a partir de `PUBLIC_MEDIA_BASE_URL`.
  - Verificar que `create` y `update` validen duplicados de `sku_interno` solo entre SKUs no eliminados suavemente (comportamiento automático con `@DeleteDateColumn`).
- [ ] Auditar y actualizar servicios históricos para que **NO fallen ni oculten el SKU** en registros históricos al hacer joins con `sku`:
  - `apps/backend/src/orden/orden.service.ts` y `apps/backend/src/orden/pdf-generator.service.ts`: cargar relación `detalles.sku` con `withDeleted()` (o `withDeleted: true`).
  - `apps/backend/src/compra/compra.service.ts` y `apps/backend/src/compra/orden-compra.service.ts`: cargar `detalles.sku` con `withDeleted: true`.
  - `apps/backend/src/movimiento-stock/movimiento-stock.service.ts`: cargar `sku` con `withDeleted: true`.
  - `apps/backend/src/reporte/reporte.service.ts`: asegurar que reportes históricos de ventas/márgenes incluyan los SKUs eliminados suavemente en órdenes pasadas, pero que métricas de catálogo activo/alertas de stock excluyan `deleted_at IS NOT NULL`.
  - `apps/backend/src/alerta/alerta.service.ts`, `apps/backend/src/compatibilidad/compatibilidad.service.ts`, `apps/backend/src/conversacion/conversacion.service.ts`: verificar que excluyan automáticamente SKUs con `deleted_at IS NOT NULL`.

**Criterios de aceptación Fase 1:**
- `pnpm db:migrate` ejecuta limpiamente sin errores en BD nueva y existente.
- `DELETE /sku/:id` oculta el SKU de `GET /sku`, POS y búsquedas del bot, establece `deleted_at` y `activo = false`, y mantiene visibles sus datos en órdenes, facturas PDF, compras y movimientos históricos.

---

### FASE 2 — Almacenamiento Público en MinIO, Streaming y Procesamiento Condicional con `sharp`

**Objetivo:** configurar MinIO + endpoint público de streaming sin login + servicio de análisis y procesamiento condicional de imágenes.

#### 2.1 Dependencias y Entorno (Docker / `.env`)
- [ ] Instalar `sharp` en `apps/backend` (`pnpm --filter @japonparts/backend add sharp`).
- [ ] Verificar compatibilidad de `sharp` en `node:22-alpine` dentro de `apps/backend/Dockerfile` y `apps/backend/Dockerfile.dev`:
  - Asegurar que `pnpm` permita scripts/binarios nativos de `sharp` (si aplica `pnpm.onlyBuiltDependencies: ["sharp"]` en `package.json` raíz) y validar que `docker build` corre sin error de `libvips`.
- [ ] Agregar variable de entorno `PUBLIC_MEDIA_BASE_URL`:
  - En `.env.dev` y `docker-compose.dev.yml`: `PUBLIC_MEDIA_BASE_URL=http://localhost:3005/media`
  - En `docker-compose.prod.yml` (en `backend` y `worker`): `PUBLIC_MEDIA_BASE_URL: ${PUBLIC_MEDIA_BASE_URL:-https://tokugawa.mayorealo.com/media}`
  - En `apps/frontend/next.config.mjs`: agregar rewrite dedicado (antes o junto al de `/api`):
    ```js
    {
      source: '/media/skus/:path*',
      destination: `${backendInternalUrl}/public/skus/:path*`,
    }
    ```
    *(Esto evita pasar imágenes por el Route Handler en memoria `app/api/[...path]/route.ts`, permite streaming real, soporta `HEAD` y expone `https://tokugawa.mayorealo.com/media/skus/...`).*

#### 2.2 Extensiones en `StorageService` y Endpoint Público de Imágenes
- [ ] Extender `apps/backend/src/storage/storage.service.ts`:
  - Mantener `uploadFile(...)` existente para facturas sin romper compatibilidad.
  - Agregar `uploadSkuImage(buffer: Buffer, skuId: string, filename: string, mimeType: string): Promise<{ objectKey: string; filename: string }>` guardando bajo el prefijo `skus/${skuId}/${filename}` con `Content-Type` explícito y sin fallback silencioso a `/tmp` (si MinIO falla al subir imagen de SKU, lanzar error controlado `503`/`500` para evitar guardar URLs rotas en BD).
  - Agregar `getFileStreamWithMeta(objectName: string): Promise<{ stream: NodeJS.ReadableStream; contentType: string; size: number; etag: string }>` usando `statObject` + `getObject` de MinIO.
  - Agregar `deleteObject(objectName: string): Promise<void>` para borrar archivos de MinIO cuando el usuario elimina una imagen individual de un SKU.
  - Agregar helper `buildPublicSkuImageUrl(skuId: string, filename: string): string` usando `PUBLIC_MEDIA_BASE_URL` (normalizado sin `/` final) → `${baseUrl}/skus/${skuId}/${filename}`.
- [ ] Crear controlador público `apps/backend/src/storage/public-media.controller.ts` (registrado en `StorageModule`) **SIN `JwtAuthGuard`**:
  - Ruta `@Controller('public/skus')`.
  - Endpoints `@Get(':skuId/:filename')` y `@Head(':skuId/:filename')`:
    - Validar formato estricto de `skuId` (UUID) y `filename` (regex `^[a-zA-Z0-9._-]+\.(jpg|jpeg|png)$`, bloqueando cualquier `..`, `/` o intento de path traversal).
    - Consultar MinIO estrictamente en `skus/${skuId}/${filename}` (nunca permitir acceso a `facturas/` ni otras carpetas desde este endpoint).
    - Configurar headers HTTP óptimos para MercadoLibre, WhatsApp y navegadores:
      - `Content-Type` (`image/jpeg` o `image/png`)
      - `Content-Length`
      - `ETag` (con soporte `If-None-Match` → `304 Not Modified`)
      - `Cache-Control: public, max-age=31536000, immutable`
      - `Cross-Origin-Resource-Policy: cross-origin`
      - `Access-Control-Allow-Origin: *`
    - En `HEAD`: enviar solo headers (`res.status(200).end()`).
    - En `GET`: hacer `stream.pipe(res)` con manejo de errores (`404 NotFoundException` si no existe en MinIO).

#### 2.3 Servicio de Análisis y Procesamiento Condicional (`SkuImageProcessorService`)
- [ ] Crear `apps/backend/src/sku/sku-image-processor.service.ts`:
  - Método `analizarImagen(buffer: Buffer, originalName: string, claimedMime?: string)`:
    - Lee metadata real con `sharp(buffer).metadata()`. Si falla → marca `valido: false` con motivo claro (*"El archivo no es una imagen válida o está corrupto"*).
    - Evalúa las 5 reglas de la sección **2.1** (formato, peso `> 4.5 MB`, dimensiones `> 2000px`, dimensiones `< 500px`, espacio de color `!== 'srgb'` / orientación EXIF `> 1`).
    - Retorna `AnalisisImagenItem` con `requiere_procesamiento`, `motivos[]`, `acciones_previstas[]`, `metadata_original` y `advertencia` (por ejemplo si la imagen original era muy pequeña `< 500px`).
  - Método `procesarSiEsNecesario(buffer: Buffer, originalName: string, confirmarProcesamiento: boolean)`:
    - Ejecuta `analizarImagen(...)`.
    - Si `!analisis.requiere_procesamiento`:
      - Retorna el **buffer original intacto**, `procesada: false`, `motivos_procesamiento: []`, extensión original normalizada (`.jpg` o `.png`).
    - Si `analisis.requiere_procesamiento && !confirmarProcesamiento`:
      - Lanza `UnprocessableEntityException` con payload estructurado `{ requiere_procesamiento: true, archivo: originalName, motivos, acciones_previstas, metadata_original }`.
    - Si `analisis.requiere_procesamiento && confirmarProcesamiento`:
      - Aplica pipeline `sharp` según los motivos detectados:
        1. `.rotate()` (normaliza EXIF) y `.toColorspace('srgb')`.
        2. Si lado mayor `> 2000`: `.resize({ width: 2000, height: 2000, fit: 'inside', withoutEnlargement: true })`.
        3. Si lado mayor `< 500`: encuadrar en lienzo blanco `#FFFFFF` o escalar proporcionalmente a mínimo `600×600` sin deformación (preservando aspect ratio con `fit: 'contain', background: '#ffffff'`).
        4. Si el formato no era `jpeg`/`png` o el peso excedía `4.5 MB`: convertir a `JPEG` (`flatten({ background: '#ffffff' })` si tenía canal alfa, `quality: 88, mozjpeg: true`).
        5. Si el buffer resultante aún excede `4.5 MB`: iterar compresión (`quality: 80`, luego `72`, y finalmente `resize(1600, 1600)` + `quality: 75`) hasta garantizar `<= 4.5 MB`.
      - Retorna `{ buffer: finalBuffer, mimeType, extension, ancho, alto, tamanoBytes, procesada: true, formatoOriginal, motivosProcesamiento }`.

**Criterios de aceptación Fase 2:**
- Acceder en ventana incógnita (sin token ni cookies) a `http://localhost:3005/media/skus/<skuId>/<archivo>.jpg` devuelve `200 OK`, la imagen visible y `Content-Type: image/jpeg`.
- `curl -I` (`HEAD`) sobre la misma URL devuelve `200 OK`, `Content-Length`, `ETag` y `Cache-Control`.
- Subir una imagen JPG de `1000×1000` y `400 KB` en sRGB guarda los bytes originales sin recomprimir (`procesada = false`).
- Subir una imagen WebP o de `6 MB` con `confirmar_procesamiento=false` devuelve `422` explicando los motivos; con `confirmar_procesamiento=true` la convierte y guarda `procesada = true` con los motivos registrados.

---

### FASE 3 — Endpoints REST de Gestión de Imágenes de SKU

**Objetivo:** exponer la API autenticada completa para analizar, subir, listar, reordenar, marcar principal y eliminar imágenes de un SKU.

#### 3.1 Módulo y Controlador de Imágenes de SKU
- [ ] Actualizar `apps/backend/src/sku/sku.module.ts` para importar `TypeOrmModule.forFeature([Sku, SkuImagen])`, `StorageModule`, y registrar `SkuImageProcessorService` y `SkuImagenService`.
- [ ] Crear `apps/backend/src/sku/sku-imagen.service.ts`:
  - `analizarArchivos(files: Express.Multer.File[]): Promise<AnalisisImagenesResponse>`
  - `subirImagenes(skuId: string, files: Express.Multer.File[], confirmarProcesamiento: boolean): Promise<SkuImagenSummary[]>`
    - Verifica que el SKU exista (no borrado suavemente).
    - Valida que `imagenesActuales.length + files.length <= 5` (si excede, `400 Bad Request` indicando cuántas quedan disponibles).
    - Pre-analiza todos los archivos antes de subir ninguno (todo o nada: si alguno requiere confirmación y no vino confirmada, no sube parcialmente).
    - Genera nombres únicos seguros (`<sku_interno_sanitizado>-<uuid-corto>.<ext>`, ej. `den-ykt22-a1b2c3d4.jpg` — excelente para identificación en MercadoLibre).
    - Sube cada imagen a MinIO (`skus/<skuId>/<filename>`) y crea el registro en `sku_imagen` con `orden` secuencial.
    - Si el SKU no tenía imágenes previas, marca la primera automáticamente como `es_principal = true`.
    - En caso de error en BD tras subir a MinIO, limpia los objetos subidos en esa transacción (rollback de storage).
  - `listarImagenes(skuId: string): Promise<SkuImagenSummary[]>`
  - `reordenarImagenes(skuId: string, imagenIdsOrdenados: string[]): Promise<SkuImagenSummary[]>`
    - Actualiza `orden` (`0..N-1`) y marca el índice `0` como `es_principal = true` (y el resto `false`).
  - `marcarPrincipal(skuId: string, imagenId: string): Promise<SkuImagenSummary[]>`
    - Marca la imagen seleccionada como `es_principal = true` y la mueve a `orden = 0` (reordenando las demás).
  - `eliminarImagen(skuId: string, imagenId: string): Promise<void>`
    - Elimina la fila de `sku_imagen` y borra el archivo físico en MinIO (`storageService.deleteObject`).
    - Si era la principal y quedan otras imágenes, promueve la siguiente (`orden` más bajo) a `es_principal = true`.
- [ ] Agregar endpoints en `apps/backend/src/sku/sku.controller.ts` (o `SkuImagenController` bajo `@Controller('sku')`):
  - `POST /sku/imagenes/analizar` (`@Roles(ADMIN, BODEGA)`, `FilesInterceptor('files', 5, { limits: { fileSize: 20 * 1024 * 1024 } })`): analiza archivos antes de subir (sin requerir que el SKU exista aún, clave para la pantalla de Crear SKU).
  - `GET /sku/:id/imagenes` (todos los roles autenticados): lista imágenes del SKU con `url_publica`.
  - `POST /sku/:id/imagenes` (`@Roles(ADMIN, BODEGA)`, `FilesInterceptor('files', 5, { limits: { fileSize: 20 * 1024 * 1024 } })`, body `confirmar_procesamiento`): sube hasta completar 5 imágenes.
  - `PATCH /sku/:id/imagenes/reordenar` (`@Roles(ADMIN, BODEGA)`, body `{ imagen_ids: string[] }`): reordena la galería.
  - `PATCH /sku/:id/imagenes/:imagenId/principal` (`@Roles(ADMIN, BODEGA)`): define la imagen principal (miniatura en tabla).
  - `DELETE /sku/:id/imagenes/:imagenId` (`@Roles(ADMIN, BODEGA)`): elimina una imagen individual del SKU y de MinIO.
- [ ] Verificar orden de rutas en `SkuController`: registrar `POST /sku/imagenes/analizar` **antes** de cualquier ruta con parámetro `:id` para evitar colisiones de enrutamiento en NestJS.

**Criterios de aceptación Fase 3:**
- Intentar subir una 6ta imagen a un SKU devuelve `400 Bad Request` con mensaje claro (`Máximo 5 imágenes por SKU`).
- `GET /sku` y `GET /sku/:id` devuelven el arreglo `imagenes[]` ordenado con `url_publica` completa apuntando a `PUBLIC_MEDIA_BASE_URL`.
- Reordenar, marcar principal y borrar una imagen actualiza inmediatamente el orden y limpia el archivo en MinIO.

---

### FASE 4 — Integración con WhatsApp (Baileys + Chat Manual + Bot DeepSeek)

**Objetivo:** permitir enviar imágenes reales de un repuesto al cliente por WhatsApp, tanto desde el panel (chat `/whatsapp` o carrusel de inventario) como desde el bot de atención al cliente.

#### 4.1 Envío de Imágenes en `BaileysService`
- [ ] Actualizar `apps/backend/src/integrations/whatsapp/baileys.service.ts`:
  - Agregar método `enviarImagenDetallado(jidOrPhone: string, imageBuffer: Buffer, caption?: string, mimetype = 'image/jpeg'): Promise<SendResult>`:
    - Reutiliza la misma resolución de JID (`@lid` vs `@s.whatsapp.net`) y presencia `composing`.
    - Envía `await this.sock.sendMessage(targetJid, { image: imageBuffer, caption, mimetype })`.
    - Registra `messageId` en `processedMessageIds` para evitar bucles de eco y devuelve `{ success, messageId, error }`.

#### 4.2 Cola Outbox, Historial y Endpoints en `ConversacionService`
- [ ] Actualizar `apps/backend/src/conversacion/conversacion.module.ts` importando `SkuImagen` en `TypeOrmModule.forFeature` y `StorageModule`.
- [ ] Actualizar `apps/backend/src/conversacion/conversacion.service.ts`:
  - Agregar método `encolarMensajeImagenSalida(conversacionId: string, rol: MessageRole, caption: string, mediaObjectKey: string, mediaUrl: string, skuId?: string): Promise<Mensaje>`.
  - Actualizar `procesarColaSalida()` para detectar `mensaje.tipo_mensaje === 'imagen'`:
    - Lee el buffer desde MinIO vía `storageService.getFileBuffer(mensaje.media_object_key)`.
    - Envía con `baileysService.enviarImagenDetallado(jid, buffer, mensaje.contenido, mimeType)`.
    - Actualiza `estado_envio` (`enviado` / `fallido`), `id_whatsapp` y reintentos igual que los mensajes de texto.
  - Agregar método `enviarImagenesSkuManual(conversacionId: string, skuId: string, imagenIds?: string[], captionPersonalizado?: string)`:
    - Valida que la conversación y el SKU existan y que el SKU tenga al menos una imagen.
    - Si `imagenIds` no se especifica, envía la imagen principal; si se pasan varios IDs, envía esas imágenes en orden (poniendo el caption con nombre/SKU/precio en la primera imagen).
    - Encola los mensajes en `mensaje` con rol `HUMANO` para trazabilidad en el chat y despacho seguro.
  - Actualizar tools del bot DeepSeek en `ConversacionService`:
    - En `buscar_repuesto` y `consultar_disponibilidad`: cargar relación `imagenes` del SKU y exponer `tiene_imagenes`, `cantidad_imagenes`, `imagen_principal_url`.
    - Agregar tool `enviar_imagen_repuesto(sku_id, sku_interno?, cantidad?)` (máximo 3 fotos por solicitud del bot para no hacer spam): cuando el cliente pida fotos de un repuesto por WhatsApp, el bot encola y envía las imágenes reales del SKU con un pie de foto descriptivo (Nombre + Marca + SKU + Precio).
    - Actualizar el system prompt del bot para indicarle que puede usar `enviar_imagen_repuesto` cuando el cliente pida ver fotos de un repuesto disponible.
- [ ] Agregar endpoint en `apps/backend/src/conversacion/conversacion.controller.ts`:
  - `POST /conversacion/:id/enviar-imagen-sku` (`@Roles(ADMIN, VENDEDOR)`, body `{ sku_id: string; imagen_ids?: string[]; caption?: string }`).

**Criterios de aceptación Fase 4:**
- Desde el backend/panel se puede enviar una o varias imágenes de un SKU a una conversación de WhatsApp y el cliente recibe la foto nativa con caption.
- El mensaje con la miniatura de la imagen queda guardado en el historial de la conversación (`GET /conversacion/:id`).
- Si WhatsApp está temporalmente desconectado, la imagen queda en estado `pendiente` en la cola outbox y se envía al reconectar.
- Si un cliente escribe *"¿me pasas foto de esa pieza?"*, el bot DeepSeek invoca `enviar_imagen_repuesto` y envía la foto real desde MinIO.

---

### FASE 5 — Frontend: Carga Opcional Transparente, Miniatura en Tabla, Carrusel y Compartir

**Objetivo:** entregar una experiencia limpia, opcional y transparente para gestionar imágenes al crear/editar SKUs, visualizarlas desde la tabla en un carrusel, copiar URLs para MercadoLibre y enviar/compartir por WhatsApp.

#### 5.1 Mejoras en `apiClient` y Utilidades Frontend
- [ ] Actualizar `apps/frontend/src/lib/api-client.ts`:
  - Asegurar que `apiClient.upload<T>(endpoint, formData)` también soporte el refresh automático de token ante `401` (igual que `request`) y propague el payload estructurado de errores (`422` de confirmación de procesamiento) para que el UI pueda leer `motivos` si ocurriera.
- [ ] Agregar helper en `apps/frontend/src/lib/utils.ts`:
  - `getPublicSkuImageUrl(img: SkuImagenSummary): string` que prioriza `img.url_publica` (absoluta `https://tokugawa.mayorealo.com/media/skus/...` para copiar/compartir) y `getDisplaySkuImageUrl(img)` para renderizado local (`/media/skus/...` en el navegador).

#### 5.2 Componente Reutilizable: `SkuImagenesUploader`
- [ ] Crear `apps/frontend/src/components/sku-imagenes-uploader.tsx`:
  - **Modos de uso:**
    - Modo **creación** (SKU aún no guardado): mantiene archivos locales pendientes + resultado de `POST /sku/imagenes/analizar`; expone los archivos y estado de confirmación al formulario padre para subirlos inmediatamente después de `POST /sku`.
    - Modo **edición** (SKU existente con `skuId`): muestra imágenes ya guardadas + permite agregar nuevas (hasta completar 5), reordenar, marcar portada (estrella) y eliminar imágenes individuales con confirmación.
  - **Interacción y UX:**
    - Campo claramente etiquetado como **Opcional (máx. 5 imágenes)**.
    - Drag & drop, selector de archivos múltiple (`accept="image/*"`) y soporte de pegado (`Ctrl+V`).
    - Contador visual `X / 5 imágenes` (deshabilita el selector al llegar a 5).
    - **Flujo transparente de procesamiento (requisito clave):**
      - Apenas el usuario selecciona imágenes, llama automáticamente a `POST /sku/imagenes/analizar`.
      - Muestra cada archivo en cola con su vista previa, dimensiones, peso y estado:
        - **Verde (`Lista sin cambios`):** cumple MercadoLibre y WhatsApp; se guardará tal cual.
        - **Ámbar (`Se procesará antes de guardar`):** despliega un bloque claro listando **cada motivo y acción** (ej. *"Convertir WEBP → JPG para compatibilidad con plantilla de MercadoLibre"*, *"Reducir de 6.2 MB a < 4.5 MB para envío por WhatsApp"*).
        - **Rojo (`Archivo inválido`):** permite quitarlo antes de continuar.
      - Cuando al menos una imagen requiere procesamiento, muestra un **banner/checkbox de confirmación explícita**: *"Entiendo que N imagen(es) serán procesadas por los motivos indicados arriba para cumplir con MercadoLibre y WhatsApp"* (el botón de subir/guardar imágenes procesables solo se habilita al aceptar, o el usuario puede retirar esas imágenes).
    - Muestra también badge informativo en imágenes ya guardadas que fueron procesadas (tooltip con los motivos históricos).

#### 5.3 Integración en Flujos de Creación, Edición y Detalle de SKU
- [ ] **`apps/frontend/src/app/(dashboard)/inventario/nuevo/page.tsx`**:
  - Agregar sección opcional **"Imágenes del Repuesto (Opcional — máx. 5)"** usando `SkuImagenesUploader` en modo creación.
  - Al enviar el formulario:
    1. Ejecuta `POST /sku`.
    2. Si el usuario adjuntó imágenes, ejecuta `POST /sku/:newId/imagenes` con `confirmar_procesamiento` según lo confirmado.
    3. Si el SKU se creó pero falló la subida de imágenes, mostrar aviso claro y redirigir a `/inventario/:newId` para reintentar sin duplicar el SKU.
- [ ] **`apps/frontend/src/components/editar-sku-modal.tsx`**:
  - Agregar sección **"Galería de Imágenes (Opcional — máx. 5)"** con `SkuImagenesUploader` en modo edición.
- [ ] **`apps/frontend/src/app/(dashboard)/inventario/[id]/editar/page.tsx`**:
  - Agregar la misma sección `SkuImagenesUploader` en modo edición para mantener paridad entre el modal y la página completa de edición.
- [ ] **`apps/frontend/src/app/(dashboard)/inventario/[id]/page.tsx`**:
  - Mostrar galería de imágenes del SKU en la ficha (con clic para abrir el carrusel y acceso rápido a copiar URLs para MercadoLibre).
  - Agregar opción de **Eliminar SKU (borrado suave)** visible solo para `ADMIN` con modal explicativo (*"Este repuesto se ocultará del catálogo activo, pero se conservará en el historial de órdenes y facturas"*).

#### 5.4 Miniatura en la Tabla de Inventario + Modal Carrusel Lightbox
- [ ] Crear componente `apps/frontend/src/components/sku-imagenes-carousel-modal.tsx`:
  - Modal expandido (backdrop oscuro, cierre con `Esc` o clic fuera).
  - Carrusel interactivo con:
    - Imagen principal en gran tamaño (`object-contain` sobre fondo neutro/claro para ver detalles del repuesto).
    - Botones **Anterior / Siguiente** y navegación con teclas `ArrowLeft` / `ArrowRight`.
    - Tira inferior de miniaturas (hasta 5) indicando la imagen activa y cuál es la **Principal**.
    - Metadatos discretos: `1 / 5`, resolución (`WxH px`), tamaño (`KB/MB`), formato y badge si fue procesada (con tooltip de motivos).
  - **Acciones en la barra del carrusel:**
    - **Botón "Copiar URL"**: copia `https://tokugawa.mayorealo.com/media/skus/...` de la imagen actual al portapapeles con feedback visual (`¡URL copiada!`).
    - **Botón "Copiar todas las URLs (ML)"** *(cuando hay > 1 imagen)*: copia todas las URLs públicas ordenadas separadas por coma `,` (o salto de línea) listas para pegar en la columna de imágenes de la plantilla de MercadoLibre.
    - **Botón "Compartir"**: abre un popover/menú con:
      1. **Enviar a un chat de WhatsApp del ERP** (despliega selector rápido de conversaciones activas + caption prellenado con SKU/Nombre/Precio → llama a `POST /conversacion/:convId/enviar-imagen-sku`).
      2. **Compartir por WhatsApp Web / enlace externo** (`https://wa.me/?text=...` con nombre del repuesto y URL pública).
      3. **Compartir nativo del sistema** (`navigator.share`, si el navegador lo soporta).
      4. **Abrir imagen en nueva pestaña**.
- [ ] Actualizar `apps/frontend/src/app/(dashboard)/inventario/page.tsx`:
  - Agregar columna **"Imagen"** en la tabla de SKUs (actualizar `colSpan` de estados loading/empty de `8` a `9`).
  - Renderizar miniatura clickeable (`44×44 px`, bordes redondeados, `object-cover`, efecto hover con ícono de zoom y badge `+N` si tiene más de 1 imagen).
  - Si el SKU no tiene imágenes, mostrar placeholder sutil (`ImageIcon` / "Sin foto") que al hacer clic permite abrir el modal de edición o no rompe el layout.
  - Al hacer clic en una miniatura con imágenes, abrir `SkuImagenesCarouselModal` para ese SKU.
  - Agregar botón de **Eliminar (borrado suave)** en acciones para rol `ADMIN` con modal de confirmación claro.

#### 5.5 Envío y Visualización de Imágenes en el Módulo de WhatsApp (`/whatsapp`)
- [ ] Actualizar `apps/frontend/src/app/(dashboard)/whatsapp/page.tsx`:
  - Renderizar burbujas de mensajes cuando `mensaje.tipo_mensaje === 'imagen'` mostrando la imagen clickeable (`media_url`) + su texto/caption debajo.
  - Agregar botón **"Enviar foto de repuesto"** junto a la barra de texto del chat:
    - Abre un modal/popover buscador de SKUs (filtra solo SKUs con imágenes o muestra cuáles tienen fotos).
    - Permite seleccionar 1 o varias imágenes del SKU, ajustar el pie de foto (prellenado con Nombre, SKU y Precio) y enviarlo vía `POST /conversacion/:id/enviar-imagen-sku`.

**Criterios de aceptación Fase 5:**
- Se puede crear un SKU **sin imágenes** (opcional) y también **con 1 a 5 imágenes**.
- Al seleccionar una imagen que requiere procesamiento (ej. WebP o > 4.5 MB), el usuario ve claramente qué se procesará y por qué, y debe confirmarlo antes de guardar.
- En `/inventario`, cada fila muestra la miniatura de la imagen principal; al hacer clic se abre el carrusel con las hasta 5 imágenes, botón de copiar URL (individual y todas para ML) y botón de compartir (incluyendo envío a WhatsApp).
- En `/whatsapp`, un vendedor puede enviar fotos de cualquier repuesto al cliente y verlas renderizadas en el chat.
- Al eliminar un SKU como admin, desaparece de `/inventario` pero sigue intacto en `/ventas` y `/compras`.

---

### FASE 6 — Verificación End-to-End, Seguridad y Despliegue (Dokploy)

**Objetivo:** asegurar que todo funciona en dev y producción sin regresiones ni huecos de seguridad.

#### 6.1 Pruebas de Verificación Obligatorias
- [ ] **Acceso público sin sesión (requisito MercadoLibre):**
  - Probar `curl -i https://tokugawa.mayorealo.com/media/skus/<skuId>/<archivo>.jpg` (y en dev `http://localhost:3005/media/skus/...`) sin cookies ni headers `Authorization` → `200 OK`, `Content-Type: image/jpeg` o `image/png`.
  - Probar `curl -I` (`HEAD`) → `200 OK` con `Content-Length` y `Cache-Control`.
  - Probar intento de path traversal (`/media/skus/../../facturas/algo.pdf` y `/public/skus/../../facturas/algo.pdf`) → `400` o `404` bloqueado.
- [ ] **Procesamiento condicional y consentimiento:**
  - Caso A (JPG `1000×1000`, `300 KB`, sRGB): muestra "Lista sin cambios", se guarda sin recomprimir (`procesada = false`).
  - Caso B (WebP `800×800`): avisa conversión a JPG para MercadoLibre, bloquea con `422` si no está confirmado, guarda `.jpg` con `procesada = true` al confirmar.
  - Caso C (Foto celular `4000×3000`, `7 MB`, con EXIF rotación): avisa redimensionado + compresión `< 4.5 MB` + rotación, guarda JPG optimizado `< 4.5 MB` y `<= 2000 px`.
  - Caso D (Imagen pequeña `250×250`): avisa que es menor a `500 px` (mínimo ML), ajusta a `>= 500 px` sobre fondo blanco con advertencia visible.
- [ ] **Límite de 5 imágenes:**
  - Subir 5 imágenes → OK. Intentar subir una 6ta (por UI y directo por API) → rechazado con `400`.
- [ ] **Soft Delete y Trazabilidad:**
  - Crear orden de venta y/o compra con un SKU que tiene imágenes → generar factura PDF → eliminar suavemente el SKU → verificar que el SKU ya no aparece en `/inventario`, POS ni búsquedas del bot, **pero** la orden, la factura PDF y el historial de compras siguen mostrando el repuesto sin errores y las imágenes siguen intactas en MinIO.
- [ ] **WhatsApp:**
  - Enviar imagen desde el carrusel de `/inventario` a una conversación activa → cliente recibe imagen por WhatsApp y aparece en el chat `/whatsapp`.
  - Enviar imagen desde el chat `/whatsapp` → cliente la recibe correctamente.
  - Probar solicitud por chat al bot DeepSeek (*"¿tienes foto de [repuesto]?"*) → el bot envía la imagen del SKU.
- [ ] **Build de Producción, Persistencia y Migración sin Pérdida de Datos:**
  - Verificar `pnpm build` (shared + backend + frontend + worker) sin errores de TypeScript ni Next.js, y confirmar que `apps/backend/dist/database/migrations/1700000000008-*.js` existe en el build compilado.
  - Verificar build de `apps/backend/Dockerfile` (`node:22-alpine`) comprobando que `sharp` carga correctamente dentro del contenedor.
  - **Prueba de upgrade sobre datos existentes (simulando producción):** levantar sobre una BD con SKUs, órdenes, facturas, compras y mensajes previos → construir y arrancar el backend nuevo con `RUN_MIGRATIONS=true` → verificar en logs que solo se ejecuta la migración `1700000000008`, que el conteo de filas existentes en `sku`, `orden`, `compra`, `mensaje` es idéntico, y que al reiniciar el contenedor una segunda vez reporta `0 migraciones pendientes`.
  - **Checklist antes de desplegar en Dokploy:**
    1. Tomar respaldo preventivo de PostgreSQL (`pg_dump`) del contenedor `japonparts-postgres-prod`.
    2. Confirmar que `PUBLIC_MEDIA_BASE_URL=https://tokugawa.mayorealo.com/media` y `RUN_MIGRATIONS=true` estén configurados en las variables de entorno de producción.
    3. Desplegar con rebuild normal de Dokploy (nunca borrar volúmenes `pgdata_prod` ni `miniodata_prod`).

---

## 5. Resumen de Archivos a Crear / Modificar

### Archivos Nuevos
- `apps/backend/src/database/migrations/1700000000008-AddSkuImagenesSoftDeleteAndMediaMessages.ts`
- `apps/backend/src/entities/sku-imagen.entity.ts`
- `apps/backend/src/storage/public-media.controller.ts`
- `apps/backend/src/sku/sku-image-processor.service.ts`
- `apps/backend/src/sku/sku-imagen.service.ts`
- `apps/frontend/src/components/sku-imagenes-uploader.tsx`
- `apps/frontend/src/components/sku-imagenes-carousel-modal.tsx`

### Archivos Modificados
- `packages/shared/src/index.ts`
- `apps/backend/package.json` (+ `package.json` raíz si requiere `onlyBuiltDependencies` para `sharp`)
- `apps/backend/Dockerfile` y `apps/backend/Dockerfile.dev` (verificación de `sharp` en Alpine)
- `.env.dev`, `docker-compose.dev.yml`, `docker-compose.prod.yml` (`PUBLIC_MEDIA_BASE_URL`)
- `apps/backend/src/app.module.ts` (registrar `SkuImagen` en `entities` + `migrationsRun` antes de `onModuleInit`)
- `apps/backend/src/database/seeds/seed.service.ts` (evitar doble ejecución de migraciones)
- `apps/backend/src/entities/index.ts`
- `apps/backend/src/entities/sku.entity.ts`
- `apps/backend/src/entities/mensaje.entity.ts`
- `apps/backend/src/storage/storage.service.ts` y `apps/backend/src/storage/storage.module.ts`
- `apps/backend/src/sku/sku.module.ts`, `apps/backend/src/sku/sku.service.ts`, `apps/backend/src/sku/sku.controller.ts`
- `apps/backend/src/orden/orden.service.ts`, `apps/backend/src/compra/compra.service.ts`, `apps/backend/src/compra/orden-compra.service.ts`, `apps/backend/src/movimiento-stock/movimiento-stock.service.ts`, `apps/backend/src/reporte/reporte.service.ts` *(soporte `withDeleted` en consultas históricas)*
- `apps/backend/src/integrations/whatsapp/baileys.service.ts`
- `apps/backend/src/conversacion/conversacion.module.ts`, `apps/backend/src/conversacion/conversacion.service.ts`, `apps/backend/src/conversacion/conversacion.controller.ts`
- `apps/frontend/next.config.mjs` (rewrite `/media/skus/:path*`)
- `apps/frontend/src/lib/api-client.ts` y `apps/frontend/src/lib/utils.ts`
- `apps/frontend/src/app/(dashboard)/inventario/page.tsx`
- `apps/frontend/src/app/(dashboard)/inventario/nuevo/page.tsx`
- `apps/frontend/src/app/(dashboard)/inventario/[id]/page.tsx`
- `apps/frontend/src/app/(dashboard)/inventario/[id]/editar/page.tsx`
- `apps/frontend/src/components/editar-sku-modal.tsx`
- `apps/frontend/src/app/(dashboard)/whatsapp/page.tsx`

