import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Barcode tracking (Warren's spec, 3 Dec 2026) for Assets and Hire → Assets/Plant and the Ladder Register.
 *
 * assets
 *   barcode           — label identifier; unique (case-insensitive, trimmed) across assets.
 *                       Cross-register uniqueness with ladders.barcode is checked by the API on every write.
 *   location          — current location (movements are recorded separately in asset_movements).
 *   last_service_date — latest recorded service; NULL shows "Not recorded".
 *   image_key / image_name / image_mime_type — optional thumbnail stored in S3.
 * ladders
 *   Created by the server.js startup guard; recreated here IF NOT EXISTS so a fresh database migrates cleanly.
 *   status — LadderStatus: in_service | out_of_service. A failed inspection sets out_of_service; only a
 *            separate clearance event returns it to service (a later pass never clears it).
 * asset_movements   — one row per move; request_id makes retries/double taps idempotent.
 * asset_documents   — receipts, service certificates (same shape as the other *_documents tables).
 * ladder_events     — inspections (pass/fail) and clearances; never edited, corrections are new rows.
 */
export class AssetBarcodeTrackingAndLadderInspections1796639719113 implements MigrationInterface {
  async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE assets
        ADD COLUMN IF NOT EXISTS barcode           TEXT,
        ADD COLUMN IF NOT EXISTS location          TEXT,
        ADD COLUMN IF NOT EXISTS last_service_date DATE,
        ADD COLUMN IF NOT EXISTS image_key         TEXT,
        ADD COLUMN IF NOT EXISTS image_name        TEXT,
        ADD COLUMN IF NOT EXISTS image_mime_type   TEXT
    `);
    await queryRunner.query(`
      CREATE UNIQUE INDEX IF NOT EXISTS uq_assets_barcode
        ON assets (UPPER(BTRIM(barcode))) WHERE barcode IS NOT NULL AND BTRIM(barcode) <> ''
    `);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ladders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        barcode VARCHAR(100) NOT NULL,
        ladder_type VARCHAR(100) DEFAULT 'Step Ladder',
        inspection_date DATE NOT NULL,
        condition VARCHAR(100) NOT NULL DEFAULT 'Good',
        next_inspection_due DATE NOT NULL,
        location VARCHAR(255),
        inspector_name VARCHAR(255),
        reminder_days INTEGER DEFAULT 14,
        notes TEXT,
        is_archived BOOLEAN NOT NULL DEFAULT false,
        deleted_at TIMESTAMP NULL,
        created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
        updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
      )
    `);
    // LadderStatus enum
    await queryRunner.query(`
      ALTER TABLE ladders
        ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'in_service'
    `);
    await queryRunner.query(`ALTER TABLE ladders DROP CONSTRAINT IF EXISTS ladders_status_check`);
    await queryRunner.query(`
      ALTER TABLE ladders ADD CONSTRAINT ladders_status_check CHECK (status IN ('in_service', 'out_of_service'))
    `);

    // AssetMovementSource enum
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS asset_movements (
        id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id      UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        from_location TEXT,
        to_location   TEXT NOT NULL,
        source        TEXT NOT NULL DEFAULT 'scanner' CHECK (source IN ('scanner', 'cms')),
        moved_by      UUID REFERENCES users(id) ON DELETE SET NULL,
        moved_by_name TEXT,
        moved_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        request_id    UUID NOT NULL UNIQUE
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_asset_movements_asset ON asset_movements(asset_id, moved_at DESC)`);

    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS asset_documents (
        id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        asset_id       UUID NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
        file_key       TEXT NOT NULL,
        file_name      TEXT NOT NULL,
        file_size      BIGINT NOT NULL,
        file_mime_type TEXT NOT NULL,
        uploaded_by    UUID REFERENCES users(id) ON DELETE SET NULL,
        uploaded_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_asset_documents_asset ON asset_documents(asset_id)`);

    // LadderEventKind + InspectionResult enums
    await queryRunner.query(`
      CREATE TABLE IF NOT EXISTS ladder_events (
        id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        ladder_id           UUID NOT NULL REFERENCES ladders(id) ON DELETE CASCADE,
        kind                TEXT NOT NULL CHECK (kind IN ('inspection', 'clearance')),
        result              TEXT CHECK (result IN ('pass', 'fail')),
        notes               TEXT,
        next_inspection_due DATE,
        recorded_by         UUID REFERENCES users(id) ON DELETE SET NULL,
        recorded_by_name    TEXT,
        recorded_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        request_id          UUID NOT NULL UNIQUE,
        CONSTRAINT ladder_events_result_matches_kind
          CHECK ((kind = 'inspection' AND result IS NOT NULL) OR (kind = 'clearance' AND result IS NULL)),
        CONSTRAINT ladder_events_note_required
          CHECK ((kind = 'inspection' AND result = 'pass') OR COALESCE(BTRIM(notes), '') <> '')
      )
    `);
    await queryRunner.query(`CREATE INDEX IF NOT EXISTS idx_ladder_events_ladder ON ladder_events(ladder_id, recorded_at DESC)`);
  }

  async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS ladder_events`);
    await queryRunner.query(`DROP TABLE IF EXISTS asset_documents`);
    await queryRunner.query(`DROP TABLE IF EXISTS asset_movements`);
    await queryRunner.query(`ALTER TABLE ladders DROP CONSTRAINT IF EXISTS ladders_status_check`);
    await queryRunner.query(`ALTER TABLE ladders DROP COLUMN IF EXISTS status`);
    await queryRunner.query(`DROP INDEX IF EXISTS uq_assets_barcode`);
    await queryRunner.query(`
      ALTER TABLE assets
        DROP COLUMN IF EXISTS image_mime_type,
        DROP COLUMN IF EXISTS image_name,
        DROP COLUMN IF EXISTS image_key,
        DROP COLUMN IF EXISTS last_service_date,
        DROP COLUMN IF EXISTS location,
        DROP COLUMN IF EXISTS barcode
    `);
  }
}
