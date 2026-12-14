import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Migración 100% aditiva e idempotente:
 *  - Soft delete en `sku` (deleted_at) + índice único parcial de sku_interno.
 *  - Tabla `sku_imagen`.
 *  - Soporte de mensajes con imagen en `mensaje`.
 * No ejecuta DROP TABLE, TRUNCATE ni DELETE.
 */
export class AddSkuImagenesSoftDeleteAndMediaMessages1700000000008
  implements MigrationInterface
{
  name = 'AddSkuImagenesSoftDeleteAndMediaMessages1700000000008';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`CREATE EXTENSION IF NOT EXISTS "uuid-ossp";`);

    // --- Soft delete en sku ---
    await queryRunner.query(
      `ALTER TABLE "sku" ADD COLUMN IF NOT EXISTS "deleted_at" timestamptz NULL;`,
    );

    // Eliminar únicamente restricciones UNIQUE sobre sku(sku_interno) (no toca filas)
    await queryRunner.query(`
      DO $$
      DECLARE r record;
      BEGIN
        FOR r IN
          SELECT c.conname
          FROM pg_constraint c
          JOIN pg_class t ON t.oid = c.conrelid
          JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY (c.conkey)
          WHERE t.relname = 'sku'
            AND c.contype = 'u'
            AND array_length(c.conkey, 1) = 1
            AND a.attname = 'sku_interno'
        LOOP
          EXECUTE format('ALTER TABLE "sku" DROP CONSTRAINT %I', r.conname);
        END LOOP;
      END $$;
    `);

    // El índice único global previo (idx_sku_sku_interno) se reemplaza por uno parcial
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_sku_sku_interno";`);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS "idx_sku_sku_interno_active"
      ON "sku" ("sku_interno") WHERE "deleted_at" IS NULL;
    `);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS "idx_sku_sku_interno_lookup" ON "sku" ("sku_interno");
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_sku_deleted_at" ON "sku" ("deleted_at");`,
    );

    // --- Tabla sku_imagen ---
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS "sku_imagen" (
        "id" uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        "sku_id" uuid NOT NULL REFERENCES "sku"("id") ON DELETE RESTRICT,
        "object_key" varchar(500) NOT NULL UNIQUE,
        "filename" varchar(255) NOT NULL,
        "original_name" varchar(255) NOT NULL,
        "mime_type" varchar(100) NOT NULL,
        "tamano_bytes" integer NOT NULL,
        "ancho" integer NOT NULL,
        "alto" integer NOT NULL,
        "orden" smallint NOT NULL DEFAULT 0,
        "es_principal" boolean NOT NULL DEFAULT false,
        "procesada" boolean NOT NULL DEFAULT false,
        "formato_original" varchar(50) NULL,
        "motivos_procesamiento" jsonb NOT NULL DEFAULT '[]'::jsonb,
        "created_at" timestamptz NOT NULL DEFAULT now(),
        "updated_at" timestamptz NOT NULL DEFAULT now()
      );
    `);
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_sku_imagen_sku_id" ON "sku_imagen" ("sku_id");`,
    );
    await queryRunner.query(
      `CREATE INDEX IF NOT EXISTS "idx_sku_imagen_sku_orden" ON "sku_imagen" ("sku_id", "orden");`,
    );

    // --- Soporte de media en mensaje ---
    await queryRunner.query(
      `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "tipo_mensaje" varchar(20) NOT NULL DEFAULT 'texto';`,
    );
    await queryRunner.query(
      `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "media_url" text NULL;`,
    );
    await queryRunner.query(
      `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "media_object_key" varchar(500) NULL;`,
    );
    await queryRunner.query(
      `ALTER TABLE "mensaje" ADD COLUMN IF NOT EXISTS "sku_id" uuid NULL REFERENCES "sku"("id") ON DELETE SET NULL;`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE "mensaje" DROP COLUMN IF EXISTS "sku_id";`);
    await queryRunner.query(`ALTER TABLE "mensaje" DROP COLUMN IF EXISTS "media_object_key";`);
    await queryRunner.query(`ALTER TABLE "mensaje" DROP COLUMN IF EXISTS "media_url";`);
    await queryRunner.query(`ALTER TABLE "mensaje" DROP COLUMN IF EXISTS "tipo_mensaje";`);
    await queryRunner.query(`DROP TABLE IF EXISTS "sku_imagen";`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_sku_deleted_at";`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_sku_sku_interno_lookup";`);
    await queryRunner.query(`DROP INDEX IF EXISTS "idx_sku_sku_interno_active";`);
    await queryRunner.query(`ALTER TABLE "sku" DROP COLUMN IF EXISTS "deleted_at";`);
  }
}

