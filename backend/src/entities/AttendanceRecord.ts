import { Entity, PrimaryGeneratedColumn, Column, UpdateDateColumn, ManyToOne, JoinColumn, Unique } from 'typeorm';
import { Production } from './Production';
import { CrewMember } from './CrewMember';

/** Addendum 7: one row per production + crew member + day. IN = full day; OT = whole hours (needs IN). */
@Entity('attendance_records')
@Unique('attendance_records_unique_day', ['productionId', 'crewMemberId', 'workDate'])
export class AttendanceRecord {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'production_id', type: 'uuid' })
  productionId: string;

  @ManyToOne(() => Production, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'production_id' })
  production: Production;

  @Column({ name: 'crew_member_id', type: 'uuid' })
  crewMemberId: string;

  @ManyToOne(() => CrewMember, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'crew_member_id' })
  crewMember: CrewMember;

  @Column({ name: 'work_date', type: 'date' })
  workDate: string;

  @Column({ name: 'is_in', type: 'boolean', default: false })
  isIn: boolean;

  @Column({ name: 'ot_hours', type: 'smallint', default: 0 })
  otHours: number;

  @Column({ name: 'recorded_by', type: 'uuid', nullable: true })
  recordedBy: string | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
