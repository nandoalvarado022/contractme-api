import { MigrationInterface, QueryRunner } from "typeorm";

export class CreateBoldProcessedPayments1757261300000
  implements MigrationInterface
{
  name = "CreateBoldProcessedPayments1757261300000";

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      "CREATE TABLE `bold_processed_payments` (`payment_id` varchar(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL, PRIMARY KEY (`payment_id`)) ENGINE=InnoDB",
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query("DROP TABLE `bold_processed_payments`");
  }
}
