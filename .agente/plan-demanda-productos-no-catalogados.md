# Plan de Implementación: Registro y Reporte de Productos Consultados No Catalogados

> **Estado:** Especificaciones confirmadas — listo para aprobación final e implementación  
> **Fecha:** 2026-12-16  
> **Módulos involucrados:** `conversacion` (Bot WhatsApp / DeepSeek), `reporte`, `alerta`, `configuracion` (parámetros del sistema), `packages/shared`, `apps/frontend` (`reportes`).

---

## 1. Objetivo y Alcance Confirmado

Permitir que el chatbot de WhatsApp detecte y registre de forma estructurada **únicamente los productos consultados que no están registrados en el catálogo (`sku`)**, consolidándolos en un **reporte web con métricas y tabla analítica** (consultas por semana, mes y año) y generando **alertas web configurables** para que el departamento de compras evalúe su adquisición.

### Reglas de Negocio Confirmadas
1. **Alcance estricto**: Solo productos **no registrados** en el catálogo (`sku`). No incluye SKUs existentes con stock `0`.
2. **Formato de visualización**: Estilo **reporte ejecutivo** con tarjetas de métricas (KPIs) y **tabla analítica** con desglose semanal, mensual y anual, filtros y exportación Excel/CSV.
3. **Agrupación por año del vehículo**:
   - **Si el cliente indica el año**: se registra y agrupa separado por ese año (`Pieza + Marca + Modelo + Año`, ej. *Pastillas de freno | Toyota Corolla | 2012*).
   - **Si el cliente NO indica el año**: se agrupa en una categoría **General** (`Pieza + Marca + Modelo + General`, con `anio_vehiculo = NULL`).
4. **Control de duplicados por día calendario**:
   - Si un mismo cliente consulta por el mismo producto varias veces **en el mismo día**, se cuenta como **1 sola consulta** (no se duplica).
   - Si el mismo cliente vuelve a consultar **en un día diferente**, **sí se registra** como una nueva consulta.
5. **Respuesta del chatbot y parámetro de encargos**:
   - Por defecto (`bot_permitir_encargos = false`): el bot indica al cliente que actualmente no se cuenta con el repuesto en stock/catálogo y que su solicitud quedó registrada para ser evaluada por el departamento de compras.
   - Si `bot_permitir_encargos = true`: el bot además ofrece gestionar la pieza **por encargo** (escalando a un asesor o tomando datos para cotización especial).
6. **Alertas web con umbral configurable**:
   - Cuando un producto no catalogado (aún no incorporado ni descartado) alcance o supere el umbral configurado en `demanda_alerta_umbral` (ej. default `5` consultas dentro de `demanda_alerta_periodo`, default `mes`), se mostrará automáticamente en el sistema de **Alertas de la web** (`AlertaService`).

---

## 2. Arquitectura de Datos

### 2.1. Tabla `configuracion_sistema` (Parámetros configurables en tiempo real)
Permite modificar el comportamiento del bot y de las alertas desde la web (rol `ADMIN`) sin reiniciar el servidor ni tocar variables de entorno.

| Campo | Tipo | Descripción |
|---|---|---|
| `clave` | `varchar(100)` (PK) | Identificador único del parámetro |
| `valor` | `varchar(255)` | Valor serializado (`'false'`, `'5'`, `'mes'`, etc.) |
| `tipo` | `varchar(20)` | `'boolean'` \| `'number'` \| `'string'` |
| `descripcion` | `text` | Descripción legible para mostrar en el panel |
| `updated_at` | `timestamptz` | Última modificación |

**Semilla inicial en migración:**
- `bot_permitir_encargos` = `'false'` (`boolean`) — Habilita que el chatbot ofrezca gestión por encargo para productos no registrados.
- `demanda_alerta_umbral` = `'5'` (`number`) — Cantidad mínima de consultas para disparar una alerta web de demanda.
- `demanda_alerta_periodo` = `'mes'` (`string`: `'semana'` \| `'mes'` \| `'anio'`) — Período sobre el cual se evalúa el umbral de alerta.

### 2.2. Tabla `producto_no_catalogado` (Catálogo consolidado de demanda)
Representa cada producto único demandado que aún no existe en `sku`.

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | `uuid` (PK) | Identificador único |
| `clave_normalizada` | `varchar(255)` (UNIQUE) | Clave determinística: `pieza\|marca\|modelo\|anio` (o `pieza\|marca\|modelo\|general` cuando `anio_vehiculo IS NULL`) |
| `nombre_pieza` | `varchar(255)` | Nombre canónico del repuesto (ej. *"Alternador"*, *"Pastillas de freno delanteras"*) |
| `categoria` | `varchar(100)` (nullable) | Categoría inferida (ej. *Frenos, Motor, Suspensión, Eléctrico, Filtros*) |
| `marca_vehiculo` | `varchar(100)` (nullable) | Marca del vehículo (ej. *Toyota, Nissan*) |
| `modelo_vehiculo` | `varchar(100)` (nullable) | Modelo del vehículo (ej. *Corolla, Hilux*) |
| `anio_vehiculo` | `int` (nullable) | Año exacto si el cliente lo indicó; `NULL` = categoría **General** |
| `codigo_referencia` | `varchar(100)` (nullable) | Código OEM / número de parte si el cliente lo proporcionó |
| `estado` | `varchar(30)` | `'nuevo'` \| `'en_evaluacion'` \| `'aprobado_compra'` \| `'incorporado_stock'` \| `'descartado'` |
| `sku_vinculado_id` | `uuid` (FK -> `sku.id`, nullable) | SKU asociado cuando finalmente se incorpora al inventario |
| `notas_internas` | `text` (nullable) | Observaciones del departamento de compras |
| `ultima_consulta_at` | `timestamptz` | Fecha de la última consulta recibida |
| `created_at` / `updated_at` | `timestamptz` | Auditoría |

### 2.3. Tabla `consulta_producto_no_catalogado` (Eventos diarios de consulta)
Registra cada consulta válida (1 por cliente/producto/día) para métricas exactas por semana, mes y año.

| Campo | Tipo | Descripción |
|---|---|---|
| `id` | `uuid` (PK) | Identificador del evento |
| `producto_no_catalogado_id` | `uuid` (FK -> `producto_no_catalogado.id`, CASCADE) | Producto consolidado |
| `conversacion_id` | `uuid` (FK -> `conversacion.id`, SET NULL, nullable) | Conversación de WhatsApp |
| `cliente_id` | `uuid` (FK -> `cliente.id`, SET NULL, nullable) | Cliente asociado |
| `telefono` | `varchar(50)` (nullable) | Teléfono del cliente (clave de respaldo para deduplicación) |
| `fecha_dia` | `date` | Fecha calendario (`YYYY-MM-DD` en zona horaria del negocio, ej. `America/Caracas`) usada para el control de duplicados diario |
| `texto_consulta_original` | `text` | Mensaje o frase original del cliente |
| `cantidad_solicitada` | `int` (default `1`) | Unidades mencionadas por el cliente |
| `ubicacion_solicitada` | `varchar(100)` (nullable) | Ciudad/sede mencionada |
| `created_at` | `timestamptz` (INDEX) | Timestamp exacto del evento |

**Regla técnica de deduplicación diaria:**
- Índice único parcial o verificación previa en servicio por `(producto_no_catalogado_id, COALESCE(cliente_id::text, telefono), fecha_dia)`:
  - Si ya existe registro para ese cliente + producto en la misma `fecha_dia`: **no se inserta un nuevo evento** (opcionalmente se actualiza `texto_consulta_original` si el nuevo mensaje aporta más detalle).
  - Si es un día distinto (`fecha_dia` diferente): **se inserta el nuevo evento** y se actualiza `ultima_consulta_at`.

---

## 3. Plan de Implementación por Fases

### Fase 1: Migración, Entidades y Contratos Compartidos
1. Crear migración `apps/backend/src/database/migrations/1700000000009-AddDemandaProductosNoCatalogadosSchema.ts`:
   - Crear tablas `configuracion_sistema`, `producto_no_catalogado` y `consulta_producto_no_catalogado`.
   - Crear índices:
     - `UNIQUE` en `producto_no_catalogado(clave_normalizada)`.
     - Índice en `consulta_producto_no_catalogado(created_at)` y `(producto_no_catalogado_id, fecha_dia)`.
     - Índice único de deduplicación diaria por producto + cliente/teléfono + `fecha_dia`.
   - Insertar los 3 parámetros por defecto en `configuracion_sistema`.
2. Crear entidades TypeORM en `apps/backend/src/entities/`:
   - `configuracion-sistema.entity.ts`
   - `producto-no-catalogado.entity.ts`
   - `consulta-producto-no-catalogado.entity.ts`
   - Exportarlas en `apps/backend/src/entities/index.ts` y registrarlas en `app.module.ts`.
3. Actualizar `packages/shared/src/index.ts`:
   - Enums/tipos: `EstadoProductoNoCatalogado`, `PeriodoDemanda` (`'semana' | 'mes' | 'anio'`).
   - Extender `AlertaItem['tipo']` agregando `'demanda_no_catalogada'`.
   - Interfaces de DTO/respuesta: `ParametroSistemaItem`, `ProductoNoCatalogadoReporteItem`, `DemandaNoCatalogadaResumen`, `DemandaEvolucionItem`.

### Fase 2: Servicio de Configuración y Demanda + Integración Chatbot
1. **Servicio de Configuración (`ConfiguracionSistemaService`)**:
   - Lectura tipada con caché corto en memoria (ej. 30s) e invalidación inmediata al actualizar desde el endpoint `PATCH`.
   - Endpoints en `ReporteController` (o `ConfiguracionController`):
     - `GET /api/reporte/parametros` (`ADMIN`, `VENDEDOR`)
     - `PATCH /api/reporte/parametros/:clave` (`ADMIN`)
2. **Servicio de Demanda (`DemandaService` o integrado en `ReporteModule` / nuevo `DemandaModule`)**:
   - `normalizarClave(pieza, marca, modelo, anio)`:
     - Minúsculas, sin tildes, remoción de stopwords comunes (*"de", "del", "para", "la", "el", "los", "las", "un", "una"*), singularización simple, orden consistente.
     - Sufijo `|<anio>` si el cliente indicó año válido (ej. 1970–2035), o `|general` si no lo indicó.
   - `registrarConsultaNoCatalogada(input)`:
     - Busca o crea `producto_no_catalogado` por `clave_normalizada`.
     - Verifica deduplicación diaria con `fecha_dia` (zona horaria `America/Caracas`).
     - Inserta en `consulta_producto_no_catalogado` si corresponde y actualiza `ultima_consulta_at`.
3. **Actualización de `ConversacionService` (`apps/backend/src/conversacion/conversacion.service.ts`)**:
   - Añadir herramienta `registrar_producto_no_encontrado` a `botTools`:
     - Parámetros: `nombre_pieza` (requerido), `marca_vehiculo`, `modelo_vehiculo`, `anio` (opcional; omitir si el cliente no lo dijo), `codigo_referencia`, `categoria`, `cantidad_solicitada`, `ubicacion_cliente`, `texto_original`.
   - Inyectar dinámicamente en el `systemPrompt` el valor actual de `bot_permitir_encargos`:
     - Regla fija: Primero consultar `buscar_repuesto` / `consultar_disponibilidad`. Si no existe en el catálogo (0 resultados o los resultados del fallback `OR` no corresponden a la pieza solicitada), **llamar obligatoriamente a `registrar_producto_no_encontrado`** (pasando `anio` solo si el cliente lo mencionó).
     - **Si `bot_permitir_encargos === false`**: Informar amablemente que actualmente no se tiene ese repuesto en stock/catálogo y que quedó registrado para ser analizado por el departamento de compras. **No** ofrecer encargos.
     - **Si `bot_permitir_encargos === true`**: Además de registrar la solicitud, ofrecer al cliente gestionar un encargo especial y, si acepta, recopilar datos / escalar a un asesor humano (`escalar_a_humano`).
   - En `motorHeuristico` (fallback sin DeepSeek): si una consulta de repuesto no devuelve SKUs y no es saludo/humano, registrar la consulta en categoría `General` para no perder demanda si el LLM falla.

### Fase 3: Endpoints del Reporte, Exportación y Alertas Web
1. **Endpoints en `ReporteController` (`/api/reporte/...`)**:
   - `GET /api/reporte/demanda-no-catalogada`:
     - Query params: `periodo` (`semana` | `mes` | `anio` | `todo`), `fecha_desde`, `fecha_hasta`, `estado`, `marca_vehiculo`, `anio` (`general` o número), `search`, `orden`.
     - Devuelve `{ resumen, items }`:
       - **`resumen` (métricas KPI)**: consultas esta semana, consultas este mes, consultas este año, productos únicos solicitados, clientes únicos, productos sobre umbral de alerta, productos aprobados para compra.
       - **`items` (tabla)**: cada fila incluye `nombre_pieza`, `marca_vehiculo`, `modelo_vehiculo`, `anio_vehiculo` (o `"General"`), `codigo_referencia`, `estado`, `consultas_semana`, `consultas_mes`, `consultas_anio`, `consultas_total`, `clientes_unicos`, `supera_umbral`, `ultima_consulta_at`, `notas_internas`.
   - `GET /api/reporte/demanda-no-catalogada/:id`:
     - Detalle del producto: serie temporal agrupada (por semana / mes / año) + listado de consultas individuales con fecha, cliente, teléfono, mensaje original y enlace a la conversación.
   - `PATCH /api/reporte/demanda-no-catalogada/:id`:
     - Actualizar `estado`, `notas_internas`, normalización (`nombre_pieza`, `marca_vehiculo`, `modelo_vehiculo`, `anio_vehiculo`, `categoria`) o `sku_vinculado_id`.
   - `POST /api/reporte/demanda-no-catalogada/fusionar`:
     - Fusionar duplicados semánticos (`origen_ids` -> `destino_id`) reasignando sus eventos (respetando deduplicación diaria).
   - **Exportación**: Extender `GET /api/reporte/exportar/excel` y `GET /api/reporte/exportar/csv` con `tipo=demanda_no_catalogada` (Excel con 2 hojas: Resumen Consolidado + Historial de Consultas).
2. **Alertas Web (`apps/backend/src/alerta/alerta.service.ts`)**:
   - Leer `demanda_alerta_umbral` y `demanda_alerta_periodo` desde `ConfiguracionSistemaService`.
   - Consultar productos en `producto_no_catalogado` con estado en `['nuevo', 'en_evaluacion']` cuyo conteo de consultas en el período configurado sea `>= umbral`.
   - Emitir `AlertaItem` con:
     - `tipo: 'demanda_no_catalogada'`
     - `nivel`: `'critico'` si supera `2x` el umbral, `'advertencia'` si alcanza el umbral.
     - `titulo`: `Alta Demanda No Catalogada: <pieza> <marca> <modelo> (<año o General>)`
     - `mensaje`: `"<N> consultas (<M> clientes únicos) en el período actual (<periodo>). Umbral configurado: <umbral>."`
     - `accion_url`: `/reportes?tab=demanda` y `accion_label`: `'Analizar para Compra'`.

### Fase 4: Interfaz Web (`apps/frontend/src/app/(dashboard)/reportes/page.tsx`)
1. **Nueva pestaña `"Demanda No Catalogada"` en `/reportes`**:
   - **Tarjetas de métricas (KPIs)** arriba:
     - Consultas esta semana / este mes / este año.
     - Productos únicos no catalogados.
     - Productos en alerta (sobre umbral).
     - Aprobados para compra.
   - **Panel de parámetros configurables** (visible/editable para `ADMIN`, colapsable o barra superior):
     - Toggle: **Permitir encargos desde el chatbot** (default: Apagado).
     - Input numérico + selector: **Umbral de alerta web** (ej. `5` consultas por `semana` / `mes` / `anio`).
   - **Filtros de tabla**: buscador, estado, marca de vehículo, filtro de año (Todos / Solo General / Año específico), ordenamiento y botones **Exportar Excel** / **Exportar CSV**.
   - **Tabla analítica principal**:
     - Columnas: Producto | Vehículo y Año (`2012` o badge `General`) | Semana | Mes | Año | Clientes Únicos | Última Consulta | Estado | Acciones (Ver detalle, cambiar estado, fusionar).
     - Indicador visual (badge de alerta) en filas que superen el umbral configurado.
   - **Modal/Drawer de detalle**:
     - Historial de consultas de clientes (fecha, teléfono, texto original, botón para abrir conversación en `/whatsapp`), desglose semanal/mensual/anual y campo para notas de compra.
2. **Integración en pestaña `"Alertas"`**:
   - Mostrar las alertas de tipo `demanda_no_catalogada` junto a las de stock bajo y WhatsApp, con icono y enlace directo a la pestaña de Demanda.

### Fase 5: Verificación y Pruebas
1. Migración arriba y abajo (`up`/`down`) sin errores.
2. Pruebas de normalización y agrupación:
   - Consulta con año (`Corolla 2012`) vs. consulta sin año (`Corolla` -> `General`) quedan separadas correctamente.
   - Mismo cliente el mismo día -> 1 sola consulta; mismo cliente al día siguiente -> 2 consultas.
3. Pruebas del chatbot:
   - Con `bot_permitir_encargos = false`: registra solicitud y responde que no hay stock y pasa a análisis de compras.
   - Con `bot_permitir_encargos = true`: registra solicitud y ofrece gestionar encargo.
4. Pruebas del reporte, alertas web (cambiando el umbral dinámicamente) y exportación Excel/CSV.
5. Compilación limpia (`pnpm build` en `shared`, `backend` y `frontend`).
