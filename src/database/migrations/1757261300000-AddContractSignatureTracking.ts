import { MigrationInterface, QueryRunner } from "typeorm";

export class AddContractSignatureTracking1757261300000
  implements MigrationInterface
{
  name = "AddContractSignatureTracking1757261300000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE \`contracts\` ADD \`signature_request_id\` varchar(100) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` ADD \`signature_status\` varchar(20) NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` ADD \`signed_file_url\` text NULL`,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` ADD \`signed_at\` datetime NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX \`IDX_contracts_signature_request_id\` ON \`contracts\` (\`signature_request_id\`)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX \`IDX_contracts_signature_request_id\` ON \`contracts\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` DROP COLUMN \`signed_at\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` DROP COLUMN \`signed_file_url\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` DROP COLUMN \`signature_status\``,
    );
    await queryRunner.query(
      `ALTER TABLE \`contracts\` DROP COLUMN \`signature_request_id\``,
    );
  }
}
