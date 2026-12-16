import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
  Index,
} from 'typeorm';
import { Sku } from './sku.entity';
import { ConsultaProductoNoCatalogado } from './consulta-producto-no-catalogado.entity';
import { EstadoProductoNoCatalogado } from '@japonparts/shared';

@Entity('producto_no_catalogado')
@Index('idx_producto_no_catalogado_estado', ['estado'])
@Index('idx_producto_no_catalogado_marca', ['marca_vehiculo'])
export class ProductoNoCatalogado {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 255, unique: true })
  clave_normalizada: string;

  @Column({ type: 'varchar', length: 255 })
  nombre_pieza: string;

  @Column({ type: 'varchar', length: 100, nullable: true })
  categoria: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  marca_vehiculo: string | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  modelo_vehiculo: string | null;

  /** Año específico si el cliente lo indicó; null representa la categoría General */
  @Column({ type: 'int', nullable: true })
  anio_vehiculo: number | null;

  @Column({ type: 'varchar', length: 100, nullable: true })
  codigo_referencia: string | null;

  @Column({
    type: 'varchar',
    length: 30,
    default: EstadoProductoNoCatalogado.NUEVO,
  })
  estado: EstadoProductoNoCatalogado;

  @Column({ type: 'uuid', nullable: true })
  sku_vinculado_id: string | null;

  @ManyToOne(() => Sku, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'sku_vinculado_id' })
  sku_vinculado: Sku | null;

  @Column({ type: 'text', nullable: true })
  notas_internas: string | null;

  @Column({ type: 'timestamptz', default: () => 'now()' })
  ultima_consulta_at: Date;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;

  @OneToMany(() => ConsultaProductoNoCatalogado, (c) => c.producto)
  consultas: ConsultaProductoNoCatalogado[];
}

