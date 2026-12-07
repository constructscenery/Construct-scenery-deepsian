import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn } from 'typeorm';
import { InspectionResult, LadderEventKind } from '../enums';

/**
 * Ladder inspections and clearances. Never edited — a correction is a new row.
 * ladders has no TypeORM entity (created by the server.js schema guard), so ladder_id is a plain FK column.
 */
@Entity('ladder_events')
export class LadderEvent {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'ladder_id', type: 'uuid' })
  ladderId: string;

  @Column({ type: 'text' })
  kind: LadderEventKind;

  @Column({ type: 'text', nullable: true })
  result: InspectionResult | null;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @Column({ name: 'next_inspection_due', type: 'date', nullable: true })
  nextInspectionDue: string | null;

  @Column({ name: 'recorded_by', type: 'uuid', nullable: true })
  recordedBy: string | null;

  @Column({ name: 'recorded_by_name', type: 'text', nullable: true })
  recordedByName: string | null;

  @CreateDateColumn({ name: 'recorded_at', type: 'timestamptz' })
  recordedAt: Date;

  @Column({ name: 'request_id', type: 'uuid', unique: true })
  requestId: string;
}
