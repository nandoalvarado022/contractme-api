import {
  BadRequestException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { isEmail } from "class-validator";
import { createHmac, timingSafeEqual } from "crypto";
import { DataSource, QueryFailedError } from "typeorm";
import { TRANSACTION_TYPE } from "../entities/transactions/consts/transactions.const";
import { TransactionsService } from "../entities/transactions/transaction.service";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

@Injectable()
export class BoldWebhookService {
  private readonly logger = new Logger(BoldWebhookService.name);

  constructor(
    private readonly config: ConfigService,
    private readonly dataSource: DataSource,
    private readonly transactionsService: TransactionsService,
  ) {}

  async receive(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    body: unknown,
  ) {
    const secret = this.config.get<string>("BOLD_WEBHOOK_SECRET");
    const testMode =
      this.config.get<string>("BOLD_WEBHOOK_TEST_MODE") === "true";
    if (
      !secret &&
      !(testMode && this.config.get<string>("NODE_ENV") !== "production")
    ) {
      this.logger.error("Bold webhook secret is not configured");
      throw new ServiceUnavailableException("Bold webhook is not configured");
    }
    if (!rawBody || !signature || !/^[a-fA-F0-9]{64}$/.test(signature)) {
      throw new BadRequestException("Invalid Bold signature");
    }
    const expected = createHmac("sha256", secret || "")
      .update(rawBody.toString("base64"))
      .digest();
    const received = Buffer.from(signature, "hex");
    if (!timingSafeEqual(expected, received)) {
      throw new BadRequestException("Invalid Bold signature");
    }
    if (!isRecord(body) || typeof body.type !== "string" || !body.type) {
      throw new BadRequestException("Invalid Bold notification");
    }
    if (body.type !== "SALE_APPROVED") {
      this.logger.log("Non-approved Bold notification ignored");
      return;
    }
    const data = body.data;
    if (!isRecord(data) || !isRecord(data.amount)) {
      throw new BadRequestException("Invalid Bold payment data");
    }
    const { payment_id: paymentId, payer_email: email } = data;
    const amount = data.amount.total;
    if (
      typeof paymentId !== "string" ||
      !paymentId.trim() ||
      paymentId.length > 255 ||
      typeof email !== "string" ||
      !isEmail(email) ||
      typeof amount !== "number" ||
      !Number.isInteger(amount) ||
      amount <= 0 ||
      amount > 2147483647
    ) {
      throw new BadRequestException(
        "Invalid Bold payment ID, payer email or amount",
      );
    }

    await this.dataSource.transaction(async (manager) => {
      try {
        await manager.query(
          "INSERT INTO bold_processed_payments (payment_id) VALUES (?)",
          [paymentId],
        );
      } catch (error) {
        if (
          error instanceof QueryFailedError &&
          (error.driverError as { code?: string }).code === "ER_DUP_ENTRY"
        ) {
          return;
        }
        throw error;
      }

      await this.transactionsService.createTransaction(
        {
          email,
          amount,
          concept: "Recarga de saldo Bold",
          type: TRANSACTION_TYPE.ADD,
        },
        manager,
      );
    });
  }
}
