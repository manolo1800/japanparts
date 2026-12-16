import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { ProductoNoCatalogado } from './producto-no-catalogado.entity';
import { Conversacion } from './conversacion.entity';
import { Cliente } from './cliente.entity';

@Entity('consulta_producto_no_catalogado')
@Index('idx_consulta_pnc_created_at', ['created_at'])
@Index('idx_consulta_pnc_producto_fecha', ['producto_no_catalogado_id', 'fecha_dia'])
export class ConsultaProductoNoCatalogado {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid' })
  producto_no_catalogado_id: string;

  @ManyToOne(() => ProductoNoCatalogado, (p) => p.consultas, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'producto_no_catalogado_id' })
  producto: ProductoNoCatalogado;

  @Column({ type: 'uuid', nullable: true })
  conversacion_id: string | null;

  @ManyToOne(() => Conversacion, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'conversacion_id' })
  conversacion: Conversacion | null;

  @Column({ type: 'uuid', nullable: true })
  cliente_id: string | null;

  @ManyToOne(() => Cliente, { nullable: true, onDelete: 'SET NULL' })
  @JoinColumn({ name: 'cliente_id' })
  cliente: Cliente | null;

  @Column({ type: 'varchar', length: 50, nullable: true })
  telefono: string | null;

  @Column({ type: 'varchar', length: 120 })
  clave_cliente_dedup: string;

  /** Fecha calendario YYYY-MM-DD para control de duplicados por día */
  @Column({ type: 'date' })
  fecha_dia: string;

  @Column({ type: 'text' })
  texto_consulta_original: string;

  @Column({ type: 'int', default: 1 })
  cantidad_solicitada: number;

  @Column({ type: 'varchar', length: 100, nullable: true })
  ubicacion_solicitada: string | null;

  @CreateDateColumn({ type: 'timestamptz' })
  created_at: Date;
}

