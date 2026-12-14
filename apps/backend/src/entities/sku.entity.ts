import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToMany,
  DeleteDateColumn,
  Index,
} from 'typeorm';
import { Compatibilidad } from './compatibilidad.entity';
import { Publicacion } from './publicacion.entity';
import { MovimientoStock } from './movimiento-stock.entity';
import { SkuImagen } from './sku-imagen.entity';

@Entity('sku')
export class Sku {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  // Unicidad garantizada por índice único parcial (WHERE deleted_at IS NULL) creado en migración 1700000000008
  @Index('idx_sku_sku_interno_lookup')
  @Column({ type: 'varchar', length: 100 })
  sku_interno: string;

  @Column({ type: 'varchar', length: 255 })
  nombre: string;

  @Column({ type: 'varchar', length: 100 })
  marca: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  codigo_fabricante: string | null;

  @Column({ type: 'text', nullable: true })
  descripcion: string | null;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: {
      to: (value: number) => value,
      from: (value: string) => parseFloat(value) || 0,
    },
  })
  costo_promedio: number;

  @Column({
    type: 'numeric',
    precision: 12,
    scale: 2,
    default: 0,
    transformer: {
      to: (value: number) => value,
      from: (value: string) => parseFloat(value) || 0,
    },
  })
  precio_base: number;

  @Column({ type: 'int', default: 0 })
  stock_actual: number;

  @Column({ type: 'int', default: 0 })
  stock_minimo: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  ubicacion: string | null;

  @Column({ type: 'boolean', default: true })
  activo: boolean;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @DeleteDateColumn({ type: 'timestamptz', nullable: true })
  deleted_at: Date | null;

  @OneToMany(() => SkuImagen, (img) => img.sku)
  imagenes: SkuImagen[];

  @OneToMany(() => Compatibilidad, (comp) => comp.sku, { cascade: true })
  compatibilidades: Compatibilidad[];

  @OneToMany(() => Publicacion, (pub) => pub.sku, { cascade: true })
  publicaciones: Publicacion[];

  @OneToMany(() => MovimientoStock, (mov) => mov.sku)
  movimientos: MovimientoStock[];
}
