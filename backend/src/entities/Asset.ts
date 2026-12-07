import {
  Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, UpdateDateColumn,
} from 'typeorm';

@Entity('assets')
export class Asset {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 255 })
  name: string;

  @Column({ length: 100, nullable: true })
  category: string | null;

  @Column({ type: 'text', nullable: true })
  description: string | null;

  @Column({ name: 'purchase_date', type: 'date', nullable: true })
  purchaseDate: string | null;

  @Column({ type: 'decimal', precision: 10, scale: 2, nullable: true })
  cost: number | null;

  @Column({ length: 100, nullable: true })
  condition: string | null;

  @Column({ name: 'assigned_to', length: 255, nullable: true })
  assignedTo: string | null;

  @Column({ name: 'maintenance_schedule', type: 'jsonb', nullable: true })
  maintenanceSchedule: any | null;

  @Column({ type: 'jsonb', nullable: true })
  depreciation: any | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  /** Label identifier — unique across assets (case-insensitive) and checked against ladders.barcode by the API. */
  @Column({ type: 'text', nullable: true })
  barcode: string | null;

  @Column({ type: 'text', nullable: true })
  location: string | null;

  @Column({ name: 'last_service_date', type: 'date', nullable: true })
  lastServiceDate: string | null;

  @Column({ name: 'image_key', type: 'text', nullable: true })
  imageKey: string | null;

  @Column({ name: 'image_name', type: 'text', nullable: true })
  imageName: string | null;

  @Column({ name: 'image_mime_type', type: 'text', nullable: true })
  imageMimeType: string | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
