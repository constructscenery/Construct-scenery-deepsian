import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Percentometer: reset the active department ratios to Ben's spreadsheet (Percentometer_FINAL.xlsx).
 *
 * The formula was already right; the live ratios were mixed up (Painters 42%, Timber 18%, Carpenters 9%),
 * so Painters came out larger than Carpenters. Same write as "Save Ratios" in Forecasting (delete + insert).
 * The previous rows are kept in app_settings so down() puts them back exactly.
 */
const BACKUP_KEY = 'percentometer_ratios_backup_1796059648689';

const SHEET_RATIOS: Array<[string, number]> = [
  ['Carpenters', 0.42], ['Painters', 0.18], ['Stagehands', 0.09], ['Riggers', 0.06],
  ['Sculptors', 0.02], ['Plasterwork', 0.06], ['Glass', 0.01], ['Metalwork', 0.02],
  ['Paint', 0.02], ['Timber', 0.09], ['Misc', 0.03],
];

export class FixPercentometerRatios1796059648689 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    // Back up once (re-running up() never overwrites the original backup).
    await queryRunner.query(
      `INSERT INTO app_settings (key, value)
       SELECT $1, COALESCE(jsonb_agg(jsonb_build_object('cost_type', cost_type, 'percentage', percentage)), '[]'::jsonb)
       FROM percentometer_ratios
       ON CONFLICT (key) DO NOTHING`,
      [BACKUP_KEY]
    );
    await queryRunner.query(`DELETE FROM percentometer_ratios`);
    for (const [costType, pct] of SHEET_RATIOS) {
      await queryRunner.query(
        `INSERT INTO percentometer_ratios (cost_type, percentage) VALUES ($1, $2)`,
        [costType, pct]
      );
    }
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    const rows: Array<{ value: unknown }> = await queryRunner.query(
      `SELECT value FROM app_settings WHERE key = $1`, [BACKUP_KEY]
    );
    if (!rows.length) return;
    await queryRunner.query(`DELETE FROM percentometer_ratios`);
    await queryRunner.query(
      `INSERT INTO percentometer_ratios (cost_type, percentage)
       SELECT r.cost_type, r.percentage
       FROM app_settings s, jsonb_to_recordset(s.value) AS r(cost_type TEXT, percentage NUMERIC)
       WHERE s.key = $1`,
      [BACKUP_KEY]
    );
    await queryRunner.query(`DELETE FROM app_settings WHERE key = $1`, [BACKUP_KEY]);
  }
}
