import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 100% aditiva e idempotente:
 *  - Tabla `configuracion_sistema` con parámetros configurables del bot y alertas.
 *  - Tabla `producto_no_catalogado` (catálogo consolidado de demanda insatisfecha).
 *  - Tabla `consulta_producto_no_catalogado` (eventos diarios deduplicados por cliente/producto/día).
 */
export class AddDemandaProductosNoCatalogadosSchema1700000000009
  implements MigrationInterface
{
  name = 'AddDemandaProductosNoCatalogadosSchema1700000000009';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

    // 1. Tabla configuracion_sistema
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "configuracion_sistema" (
        "clave" varchar(100) PRIMARY KEY,
        "valor" varchar(255) NOT NULL,
        "tipo" varchar(20) NOT NULL DEFAULT 'string',
        "descripcion" text NULL,
        "updated_at" timestamptz NOT NULL DEFAULT now()
      );
    `);

    // Semilla inicial de parámetros (idempotente)
    await queryRunner.query(`
      INSERT INTO "configuracion_sistema" ("clave", "valor", "tipo", "descripcion")
      VALUES
        (
          'bot_permitir_encargos',
          'false',
          'boolean',
          'Permite que el chatbot ofrezca gestionar pedidos por encargo cuando un producto no está registrado en el catálogo.'
        ),
        (
          'demanda_alerta_umbral',
          '5',
          'number',
          'Cantidad mínima de consultas de un producto no catalogado para disparar una alerta web.'
        ),
        (
          'demanda_alerta_periodo',
          'mes',
          'string',
          'Período de evaluación para la alerta web de productos no catalogados (semana, mes, anio).'
        )
      ON CONFLICT ("clave") DO NOTHING;
    `);

    // 2. Tabla producto_no_catalogado
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "producto_no_catalogado" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "clave_normalizada" varchar(255) NOT NULL UNIQUE,
        "nombre_pieza" varchar(255) NOT NULL,
        "categoria" varchar(100) NULL,
        "marca_vehiculo" varchar(100) NULL,
        "modelo_vehiculo" varchar(100) NULL,
        "anio_vehiculo" integer NULL,
        "codigo_referencia" varchar(100) NULL,
        "estado" varchar(30) NOT NULL DEFAULT 'nuevo',
        "sku_vinculado_id" uuid NULL REFERENCES "sku"("id") ON DELETE SET NULL,
        "notas_internas" text NULL,
        "ultima_consulta_at" timestamptz NOT NULL DEFAULT now(),
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_producto_no_catalogado_estado" ON "producto_no_catalogado" ("estado");`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_producto_no_catalogado_marca" ON "producto_no_catalogado" ("marca_vehiculo");`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_producto_no_catalogado_ultima" ON "producto_no_catalogado" ("ultima_consulta_at" DESC);`,
    );

    // 3. Tabla consulta_producto_no_catalogado
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "consulta_producto_no_catalogado" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "producto_no_catalogado_id" uuid NOT NULL REFERENCES "producto_no_catalogado"("id") ON DELETE CASCADE,
        "conversacion_id" uuid NULL REFERENCES "conversacion"("id") ON DELETE SET NULL,
        "cliente_id" uuid NULL REFERENCES "cliente"("id") ON DELETE SET NULL,
        "telefono" varchar(50) NULL,
        "clave_cliente_dedup" varchar(120) NOT NULL,
        "fecha_dia" date NOT NULL,
        "texto_consulta_original" text NOT NULL,
        "cantidad_solicitada" integer NOT NULL DEFAULT 1,
        "ubicacion_solicitada" varchar(100) NULL,
        "created_at" timestamptz NOT NULL DEFAULT now()
      );
    `);

    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_consulta_pnc_created_at" ON "consulta_producto_no_catalogado" ("created_at");`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_consulta_pnc_producto_fecha" ON "consulta_producto_no_catalogado" ("producto_no_catalogado_id", "fecha_dia");`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX IF NOT EXISTS "uq_consulta_pnc_dedup_diaria" ON "consulta_producto_no_catalogado" ("producto_no_catalogado_id", "clave_cliente_dedup", "fecha_dia");`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS "consulta_producto_no_catalogado";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "producto_no_catalogado";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "configuracion_sistema";`);
  }
}

