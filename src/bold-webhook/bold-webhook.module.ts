import { Module } from "@nestjs/common";
import { TransactionModule } from "../entities/transactions/transactions.module";
import { BoldWebhookController } from "./bold-webhook.controller";
import { BoldWebhookService } from "./bold-webhook.service";

@Module({
  imports: [TransactionModule],
  controllers: [BoldWebhookController],
  providers: [BoldWebhookService],
})
export class BoldWebhookModule {}
