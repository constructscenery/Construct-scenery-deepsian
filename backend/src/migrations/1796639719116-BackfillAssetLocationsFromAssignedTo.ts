import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Before barcode tracking, an asset's location was typed into "Assigned To" (assignment_type = 'location').
 * The new Location column (and the managed location list) read assets.location, so copy that text across
 * for assets that have no location yet, and put those names on the location list.
 * assigned_to is left as it was; production assignments (assignment_type = 'production') are untouched.
 */
export class BackfillAssetLocationsFromAssignedTo1796639719116 implements MigrationInterface {
  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      UPDATE assets
      SET location = BTRIM(assigned_to)
      WHERE COALESCE(assignment_type, 'location') = 'location'
        AND assigned_to IS NOT NULL AND BTRIM(assigned_to) <> ''
        AND (location IS NULL OR BTRIM(location) = '')`);
    await queryRunner.query(`
      INSERT INTO asset_locations (name)
      SELECT MIN(BTRIM(location)) FROM assets
      WHERE location IS NOT NULL AND BTRIM(location) <> ''
      GROUP BY LOWER(BTRIM(location))
      ON CONFLICT DO NOTHING`);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // Undo only the copies nobody has touched since: location still equals assigned_to and the asset
    // has never been moved. Locations added to the list stay (they may now be in use elsewhere).
    await queryRunner.query(`
      UPDATE assets a
      SET location = NULL
      WHERE COALESCE(a.assignment_type, 'location') = 'location'
        AND a.location IS NOT NULL AND a.location = BTRIM(a.assigned_to)
        AND NOT EXISTS (SELECT 1 FROM asset_movements m WHERE m.asset_id = a.id)`);
  }
}
