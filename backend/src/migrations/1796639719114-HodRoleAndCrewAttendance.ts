import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Addendum 7 — Crew Attendance (HOD tablet entry), Phase 1. Business rules confirmed by Warren 5 Dec 2026:
 * IN is always a full day, OT is whole hours, one production per HOD, online only.
 *
 * users
 *   role 'hod' (UserRole.HOD) — Head of Department login, sees and edits only their own department.
 *   crew_member_id    — the HOD's own crew record; their department is that record's crew_trade.
 *   hod_production_id — the one production the HOD records attendance for (set by the office, not the tablet).
 *   users_role_check  — the auto-generated 1786720649585 migration dropped it; re-added NOT VALID with all
 *                       five roles so existing rows are never rejected, new/changed rows are checked.
 * attendance_records
 *   One row per production + crew member + day, upserted on every tap (no "submitted" state, live data).
 *   OT needs IN (an absent person can't do overtime).
 */
export class HodRoleAndCrewAttendance1796639719114 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE users
        ADD COLUMN IF NOT EXISTS crew_member_id    UUID REFERENCES crew_members(id) ON DELETE SET NULL,
        ADD COLUMN IF NOT EXISTS hod_production_id UUID REFERENCES productions(id)  ON DELETE SET NULL
    `);
    await queryRunner.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
    await queryRunner.query(`
      ALTER TABLE users ADD CONSTRAINT users_role_check
        CHECK (role IN ('managing_director', 'construction_accountant', 'construction_coordinator', 'guest', 'hod')) NOT VALID
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS attendance_records (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        production_id  UUID NOT NULL REFERENCES productions(id)  ON DELETE CASCADE,
        crew_member_id UUID NOT NULL REFERENCES crew_members(id) ON DELETE CASCADE,
        work_date      DATE NOT NULL,
        is_in          BOOLEAN NOT NULL DEFAULT false,
        ot_hours       SMALLINT NOT NULL DEFAULT 0,
        recorded_by    UUID REFERENCES users(id) ON DELETE SET NULL,
        updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT attendance_records_unique_day UNIQUE (production_id, crew_member_id, work_date),
        CONSTRAINT attendance_records_ot_range CHECK (ot_hours BETWEEN 0 AND 24),
        CONSTRAINT attendance_records_ot_needs_in CHECK (is_in OR ot_hours = 0)
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_attendance_production_date ON attendance_records(production_id, work_date)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS attendance_records`);
    await queryRunner.query(`ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN IF EXISTS hod_production_id`);
    await queryRunner.query(`ALTER TABLE users DROP COLUMN IF EXISTS crew_member_id`);
  }
}
