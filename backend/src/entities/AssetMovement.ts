import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { AssetMovementSource } from '../enums';
import { Asset } from './Asset';

/** One row per asset move. request_id makes a retried/double-tapped save idempotent. */
@Entity('asset_movements')
export class AssetMovement {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'asset_id', type: 'uuid' })
  assetId: string;

  @ManyToOne(() => Asset, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'asset_id' })
  asset: Asset;

  @Column({ name: 'from_location', type: 'text', nullable: true })
  fromLocation: string | null;

  @Column({ name: 'to_location', type: 'text' })
  toLocation: string;

  @Column({ type: 'text', default: AssetMovementSource.SCANNER })
  source: AssetMovementSource;

  @Column({ name: 'moved_by', type: 'uuid', nullable: true })
  movedBy: string | null;

  @Column({ name: 'moved_by_name', type: 'text', nullable: true })
  movedByName: string | null;

  @CreateDateColumn({ name: 'moved_at', type: 'timestamptz' })
  movedAt: Date;

  @Column({ name: 'request_id', type: 'uuid', unique: true })
  requestId: string;
}
