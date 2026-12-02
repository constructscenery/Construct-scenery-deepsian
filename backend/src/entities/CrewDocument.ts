import { Entity, PrimaryGeneratedColumn, Column, CreateDateColumn, ManyToOne, JoinColumn } from 'typeorm';
import { CrewDocumentType } from '../enums';
import { CrewMember } from './CrewMember';
import { Production } from './Production';

@Entity('crew_documents')
export class CrewDocument {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'uuid', name: 'crew_member_id' })
  crewMemberId: string;

  @ManyToOne(() => CrewMember, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'crew_member_id' })
  crewMember: CrewMember;

  @Column({ type: 'text', name: 'document_type' })
  documentType: CrewDocumentType;

  @Column({ type: 'uuid', name: 'production_id', nullable: true })
  productionId: string | null;

  @ManyToOne(() => Production, { nullable: true })
  @JoinColumn({ name: 'production_id' })
  production: Production | null;

  @Column({ type: 'text', name: 'file_url' })
  fileUrl: string;

  @Column({ type: 'text', name: 'file_name' })
  fileName: string;

  // 'crew_identity' | 'crew_contract' — declared so `migration:generate` never drops these again
  @Column({ type: 'text', name: 'context_type', nullable: true })
  contextType: string | null;

  @Column({ type: 'text', name: 'file_key', nullable: true })
  fileKey: string | null;

  @Column({ type: 'bigint', name: 'file_size', nullable: true })
  fileSize: string | null;

  @Column({ type: 'text', name: 'file_mime_type', nullable: true })
  fileMimeType: string | null;

  // Optional label to categorise the document (e.g. "Passport", "PLI certificate")
  @Column({ type: 'text', name: 'label', nullable: true })
  label: string | null;

  @CreateDateColumn({ name: 'uploaded_at', type: 'timestamptz' })
  uploadedAt: Date;
}
