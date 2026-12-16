import { Entity, PrimaryColumn, Column, UpdateDateColumn } from 'typeorm';

@Entity('configuracion_sistema')
export class ConfiguracionSistema {
  @PrimaryColumn({ type: 'varchar', length: 100 })
  clave: string;

  @Column({ type: 'varchar', length: 255 })
  valor: string;

  @Column({ type: 'varchar', length: 20, default: 'string' })
  tipo: 'boolean' | 'number' | 'string';

  @Column({ type: 'text', nullable: true })
  descripcion: string | null;

  @UpdateDateColumn({ type: 'timestamptz' })
  updated_at: Date;
}

