import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Managed location list for Assets/Plant (barcode spec: "select from a managed location list").
 * Maintained by the accountant and coordinator (Warren, 8 Dec 2026). Seeded from the locations already
 * on assets and ladders so nothing in use disappears. assets.location keeps the chosen name (text),
 * so history and existing reports are unchanged.
 */
export class AssetLocationList1796639719115 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS asset_locations (
        id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name       VARCHAR(255) NOT NULL,
        is_active  BOOLEAN NOT NULL DEFAULT true,
        created_by UUID REFERENCES users(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CONSTRAINT asset_locations_name_not_blank CHECK (BTRIM(name) <> '')
      )`);
    await queryRunner.query(`CREATE UNIQUE INDEX IF NOT EXISTS uq_asset_locations_name ON asset_locations (LOWER(BTRIM(name)))`);
    await queryRunner.query(`
      INSERT INTO asset_locations (name)
      SELECT MIN(BTRIM(location)) FROM (
        SELECT location FROM assets  WHERE location IS NOT NULL
        UNION ALL
        SELECT location FROM ladders WHERE location IS NOT NULL
      ) l
      WHERE BTRIM(location) <> ''
      GROUP BY LOWER(BTRIM(location))
      ON CONFLICT DO NOTHING`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP INDEX IF EXISTS uq_asset_locations_name`);
    await queryRunner.query(`DROP TABLE IF EXISTS asset_locations`);
  }
}
