import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Editable Sunday rate on the rate card (follows RC-01 versioning).
 *
 * bectu_rates
 *   sunday_rate             NULL = Auto: 2 × day rate (the rule until now); a value = Set, used as entered.
 *   commercial_sunday_rate  NULL = Auto: Set standard Sunday rate × uplift, else 2 × the commercial day rate.
 * timesheets
 *   applied_sunday_rate     the Sunday rate a timesheet was priced with (snapshot). Existing timesheets are
 *                           backfilled with 2 × their applied day rate — exactly how they were priced.
 */
export class AddSundayRates1795959376674 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE bectu_rates
        ADD COLUMN IF NOT EXISTS sunday_rate            NUMERIC(10,2),
        ADD COLUMN IF NOT EXISTS commercial_sunday_rate NUMERIC(10,2)
    `);
    await queryRunner.query(`ALTER TABLE bectu_rates DROP CONSTRAINT IF EXISTS bectu_rates_sunday_rates_check`);
    await queryRunner.query(`
      ALTER TABLE bectu_rates ADD CONSTRAINT bectu_rates_sunday_rates_check CHECK (
        (sunday_rate IS NULL OR sunday_rate >= 0) AND (commercial_sunday_rate IS NULL OR commercial_sunday_rate >= 0))
    `);
    await queryRunner.query(`ALTER TABLE timesheets ADD COLUMN IF NOT EXISTS applied_sunday_rate NUMERIC(10,2)`);
    await queryRunner.query(`
      UPDATE timesheets SET applied_sunday_rate = applied_daily_rate * 2
       WHERE applied_sunday_rate IS NULL AND applied_daily_rate IS NOT NULL
    `);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`ALTER TABLE timesheets DROP COLUMN IF EXISTS applied_sunday_rate`);
    await queryRunner.query(`ALTER TABLE bectu_rates DROP CONSTRAINT IF EXISTS bectu_rates_sunday_rates_check`);
    await queryRunner.query(`
      ALTER TABLE bectu_rates
        DROP COLUMN IF EXISTS commercial_sunday_rate,
        DROP COLUMN IF EXISTS sunday_rate
    `);
  }
}
