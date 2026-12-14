import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Sku } from './sku.entity';

@Entity('sku_imagen')
export class SkuImagen {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index('idx_sku_imagen_sku_id')
  @Column({ type: 'uuid' })
  sku_id: string;

  @ManyToOne(() => Sku, (sku) => sku.imagenes, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'sku_id' })
  sku: Sku;

  @Column({ type: 'varchar', length: 500, unique: true })
  object_key: string;

  @Column({ type: 'varchar', length: 255 })
  filename: string;

  @Column({ type: 'varchar', length: 255 })
  original_name: string;

  @Column({ type: 'varchar', length: 100 })
  mime_type: string;

  @Column({ type: 'int' })
  tamano_bytes: number;

  @Column({ type: 'int' })
  ancho: number;

  @Column({ type: 'int' })
  alto: number;

  @Column({ type: 'smallint', default: 0 })
  orden: number;

  @Column({ type: 'boolean', default: false })
  es_principal: boolean;

  @Column({ type: 'boolean', default: false })
  procesada: boolean;

  @Column({ type: 'varchar', length: 50, nullable: true })
  formato_original: string | null;

  @Column({ type: 'jsonb', default: () => "'[]'::jsonb" })
  motivos_procesamiento: string[];

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  // Se completa en el servicio (no es columna)
  url_publica?: string;
  url_relativa?: string;
}

