/// <reference types="jest" />

import { BadRequestException } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { getRepositoryToken } from "@nestjs/typeorm";
import { DataSource } from "typeorm";
import { BalanceEntity } from "../balance/entities/balance.entity";
import { UserEntity } from "../user/user.entity";
import { TRANSACTION_TYPE } from "./consts/transactions.const";
import { TransactionsEntity } from "./entities/transactions.entity";
import { TransactionsService } from "./transaction.service";

describe("TransactionsService transaction handling", () => {
  const user = { uid: 1 };
  const balance = { uid: 1, amount: 100, id: 2 };
  const savedTransaction = {
    id: 3,
    concept: "Recarga",
    amount: 50,
    type: "add",
    status: "completed",
    createdAt: new Date("2026-01-01"),
  };
  const users = { findOne: jest.fn().mockResolvedValue(user) };
  const balances = {
    findOne: jest.fn().mockResolvedValue(balance),
    save: jest.fn().mockResolvedValue(balance),
  };
  const transactions = {
    create: jest.fn().mockReturnValue(savedTransaction),
    save: jest.fn().mockResolvedValue(savedTransaction),
  };
  const manager = {
    getRepository: (entity: unknown) => {
      if (entity === UserEntity) return users;
      if (entity === BalanceEntity) return balances;
      if (entity === TransactionsEntity) return transactions;
      throw new Error("Unexpected repository");
    },
  };
  const dataSource = {
    transaction: jest.fn(
      async (callback: (manager: object) => Promise<unknown>) =>
        callback(manager),
    ),
  };
  let service: TransactionsService;

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      providers: [
        TransactionsService,
        {
          provide: getRepositoryToken(TransactionsEntity),
          useValue: transactions,
        },
        { provide: getRepositoryToken(UserEntity), useValue: users },
        { provide: DataSource, useValue: dataSource },
      ],
    }).compile();
    service = module.get(TransactionsService);
  });

  beforeEach(() => {
    jest.clearAllMocks();
    users.findOne.mockResolvedValue(user);
    balances.findOne.mockResolvedValue(balance);
    balances.save.mockResolvedValue(balance);
    transactions.save.mockResolvedValue(savedTransaction);
  });

  it("uses a database transaction and locks the balance for a credit", async () => {
    const result = await service.createTransaction({
      email: "user@example.com",
      concept: "Recarga",
      amount: 50,
      type: TRANSACTION_TYPE.ADD,
    });
    expect(dataSource.transaction).toHaveBeenCalledTimes(1);
    expect(balances.findOne).toHaveBeenCalledWith({
      where: { uid: 1 },
      lock: { mode: "pessimistic_write" },
    });
    expect(balances.save).toHaveBeenCalledWith({
      ...balance,
      amount: 150,
      last_transaction_id: 3,
    });
    expect(result.id).toBe(3);
  });

  it("does not save a debit when the balance is insufficient", async () => {
    await expect(
      service.createTransaction({
        uid: 1,
        concept: "Compra",
        amount: 101,
        type: TRANSACTION_TYPE.REMOVE,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(transactions.save).not.toHaveBeenCalled();
  });

  it("propagates balance persistence errors to the transaction", async () => {
    balances.save.mockRejectedValueOnce(new Error("save failed"));
    await expect(
      service.createTransaction({
        uid: 1,
        concept: "Recarga",
        amount: 50,
        type: TRANSACTION_TYPE.ADD,
      }),
    ).rejects.toThrow("save failed");
  });
});
