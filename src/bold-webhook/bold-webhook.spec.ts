/// <reference types="jest" />

import { INestApplication, ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Test } from "@nestjs/testing";
import { createHmac } from "crypto";
import * as request from "supertest";
import { DataSource, EntityManager, QueryFailedError } from "typeorm";
import { TransactionsService } from "../entities/transactions/transaction.service";
import { CreateTransactionDto } from "../entities/transactions/dtos/create-transaction.dto";
import { BoldWebhookController } from "./bold-webhook.controller";
import { BoldWebhookService } from "./bold-webhook.service";

describe("Bold webhook", () => {
  let app: INestApplication;
  const secret = "test-secret";
  const config: Record<string, string> = {
    BOLD_WEBHOOK_SECRET: secret,
    NODE_ENV: "production",
  };
  const processed = new Set<string>();
  const createTransaction = jest.fn<
    Promise<object>,
    [CreateTransactionDto, EntityManager]
  >();
  const dataSource = {
    transaction: jest.fn(
      async (callback: (manager: object) => Promise<unknown>) => {
        let pending: string | undefined;
        const manager = {
          query: jest.fn((_sql: string, [paymentId]: string[]) => {
            if (processed.has(paymentId)) {
              throw new QueryFailedError("INSERT", [paymentId], {
                name: "Error",
                message: "Duplicate entry",
                code: "ER_DUP_ENTRY",
              });
            }
            pending = paymentId;
            return Promise.resolve();
          }),
        };
        const result = await callback(manager);
        if (pending) processed.add(pending);
        return result;
      },
    ),
  };

  const payload = `{
    "id": "event-1", "type": "SALE_APPROVED", "time": 1761060600000000000,
    "data": {"payment_id": "payment-1", "payer_email": "user@example.com",
      "amount": {"currency": "COP", "total": 1000}, "extra": {"foo": true}}
  }`;

  function sign(body: string, key = secret) {
    return createHmac("sha256", key)
      .update(Buffer.from(body).toString("base64"))
      .digest("hex");
  }

  function post(body: string, signature = sign(body)) {
    return request(app.getHttpServer())
      .post("/webhooks/bold")
      .set("Content-Type", "application/json")
      .set("x-bold-signature", signature)
      .send(body);
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      controllers: [BoldWebhookController],
      providers: [
        BoldWebhookService,
        {
          provide: ConfigService,
          useValue: { get: (key: string) => config[key] },
        },
        { provide: DataSource, useValue: dataSource },
        { provide: TransactionsService, useValue: { createTransaction } },
      ],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true }),
    );
    await app.init();
  });

  beforeEach(() => {
    processed.clear();
    jest.clearAllMocks();
    config.BOLD_WEBHOOK_SECRET = secret;
    config.NODE_ENV = "production";
    delete config.BOLD_WEBHOOK_TEST_MODE;
    createTransaction.mockResolvedValue({});
  });

  afterAll(async () => {
    await app.close();
  });

  it("verifies the raw body and credits the payer once across duplicate notifications", async () => {
    await post(payload).expect(200);
    await post(payload.replace("event-1", "event-2")).expect(200);
    expect(createTransaction).toHaveBeenCalledTimes(1);
    expect(createTransaction.mock.calls[0][0]).toEqual({
      email: "user@example.com",
      amount: 1000,
      concept: "Recarga de saldo Bold",
      type: "add",
    });
    expect(typeof createTransaction.mock.calls[0][1].query).toBe("function");
  });

  it("rejects altered, missing and malformed signatures", async () => {
    await post(payload, sign(payload + " ")).expect(400);
    await post(payload, "invalid").expect(400);
    await request(app.getHttpServer())
      .post("/webhooks/bold")
      .send(JSON.parse(payload))
      .expect(400);
    expect(createTransaction).not.toHaveBeenCalled();
  });

  it("acknowledges other event types without crediting", async () => {
    for (const type of ["SALE_REJECTED", "VOID_APPROVED", "VOID_REJECTED"]) {
      await post(JSON.stringify({ type })).expect(200);
    }
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it("rejects approved payments without valid payment details", async () => {
    for (const data of [
      {},
      { payment_id: "id", payer_email: "bad", amount: { total: 1 } },
      {
        payment_id: "id",
        payer_email: "user@example.com",
        amount: { total: 1.5 },
      },
      {
        payment_id: "id",
        payer_email: "user@example.com",
        amount: { total: 2147483648 },
      },
    ]) {
      await post(JSON.stringify({ type: "SALE_APPROVED", data })).expect(400);
    }
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it("does not mark a payment as processed when crediting fails", async () => {
    createTransaction.mockRejectedValueOnce(new Error("database failure"));
    await post(payload).expect(500);
    await post(payload).expect(200);
    expect(createTransaction).toHaveBeenCalledTimes(2);
  });

  it("rejects missing secrets and permits empty-key test signatures only outside production", async () => {
    config.BOLD_WEBHOOK_SECRET = "";
    await post(payload, sign(payload, "")).expect(503);
    config.BOLD_WEBHOOK_TEST_MODE = "true";
    await post(payload, sign(payload, "")).expect(503);
    config.NODE_ENV = "test";
    await post(payload, sign(payload, "")).expect(200);
  });
});
