import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Crew tickets (Dec 2026).
 *
 * crew_documents
 *   context_type, file_key, file_size, file_mime_type — restored. They come from 1748000000008-CrewDocumentsMeta
 *     but the auto-generated 1786720649585-AddTimesheetAmendedAt dropped them and
 *     1789475480273-RestoreLegacyModuleColumns did not put them back, so every crew document upload failed
 *     (the INSERT names context_type). down() leaves them: they belong to 1748000000008.
 *   label — optional free-text label to categorise a document (e.g. "Passport", "PLI certificate").
 * crew_members
 *   supporting_doc_passport, supporting_doc_pli — "Supporting Docs" tick boxes.
 *   primary_phone, secondary_phone — optional; AES-256-GCM encrypted by the API (personal phone numbers).
 */
export class CrewDocsLabelsPhonesAndSupportingDocs1796199746349 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE crew_documents
        ADD COLUMN IF NOT EXISTS context_type   TEXT,
        ADD COLUMN IF NOT EXISTS file_key       TEXT,
        ADD COLUMN IF NOT EXISTS file_size      BIGINT,
        ADD COLUMN IF NOT EXISTS file_mime_type TEXT,
        ADD COLUMN IF NOT EXISTS label          TEXT
    `);
    await queryRunner.query(`
      UPDATE crew_documents
         SET context_type = CASE WHEN document_type = 'contract' THEN 'crew_contract' ELSE 'crew_identity' END
       WHERE context_type IS NULL
    `);
    await queryRunner.query(`
      ALTER TABLE crew_members
        ADD COLUMN IF NOT EXISTS supporting_doc_passport BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS supporting_doc_pli      BOOLEAN NOT NULL DEFAULT false,
        ADD COLUMN IF NOT EXISTS primary_phone           TEXT,
        ADD COLUMN IF NOT EXISTS secondary_phone         TEXT
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE crew_members
        DROP COLUMN IF EXISTS secondary_phone,
        DROP COLUMN IF EXISTS primary_phone,
        DROP COLUMN IF EXISTS supporting_doc_pli,
        DROP COLUMN IF EXISTS supporting_doc_passport
    `);
    await queryRunner.query(`ALTER TABLE crew_documents DROP COLUMN IF EXISTS label`);
  }
}
