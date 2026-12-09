import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * "Fill from attendance" (9 Dec 2026): the office can create draft timesheets from the HODs' attendance
 * for a production/week. Those drafts show "Filled in by HOD · Needs review" until someone in the office
 * reviews them (Mark reviewed, or edits the days). Nothing is created automatically (Ben, 8 Dec 2026).
 *   attendance_filled_at / _by   — when / which office user created or last refreshed it from attendance
 *   attendance_reviewed_at / _by — when / who reviewed it (NULL = needs review)
 */
export class TimesheetAttendanceFill1796639719117 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE timesheets
        ADD COLUMN IF NOT EXISTS attendance_filled_at   TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS attendance_filled_by   UUID REFERENCES users(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS attendance_reviewed_at TIMESTAMPTZ,
        ADD COLUMN IF NOT EXISTS attendance_reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL`);
    await queryRunner.query(`
      CREATE INDEX IF NOT EXISTS idx_timesheets_attendance_needs_review
        ON timesheets (production_id, week_ending_date)
        WHERE attendance_filled_at IS NOT NULL AND attendance_reviewed_at IS NULL`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query('DROP INDEX IF EXISTS idx_timesheets_attendance_needs_review');
    await queryRunner.query(`
      ALTER TABLE timesheets
        DROP COLUMN IF EXISTS attendance_reviewed_by,
        DROP COLUMN IF EXISTS attendance_reviewed_at,
        DROP COLUMN IF EXISTS attendance_filled_by,
        DROP COLUMN IF EXISTS attendance_filled_at`);
  }
}
