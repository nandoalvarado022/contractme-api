import { BadRequestException } from "@nestjs/common";
import { SignaturesService } from "src/signatures/signatures.service";
import { Repository } from "typeorm";
import { GlobalVariablesService } from "../global-variables/global-variables.service";
import { TransactionsService } from "../transactions/transaction.service";
import { ContractService } from "./contract.service";
import { GenerateContractDto } from "./dtos/generate-contract.dto";
import { ContractEntity } from "./entities/contract.entity";
import { ContractTemplateEntity } from "./entities/contract_templates.entity";

describe("ContractService.generateOne", () => {
  let contracts: { create: jest.Mock; save: jest.Mock };
  let transactions: { createTransaction: jest.Mock };
  let signatures: { requestForContract: jest.Mock };
  let service: ContractService;

  const signedDto = (overrides: Partial<GenerateContractDto> = {}) =>
    ({
      hasSignature: true,
      lessorName: "Ana",
      lessorEmail: "ana@x.co",
      tenantName: "Luis",
      tenantEmail: "luis@x.co",
      ...overrides,
    }) as GenerateContractDto;

  beforeEach(() => {
    contracts = {
      create: jest.fn((columns) => ({ ...columns })),
      save: jest.fn(async (entity) => ({ cid: 1, ...entity })),
    };
    transactions = { createTransaction: jest.fn().mockResolvedValue({}) };
    signatures = {
      requestForContract: jest.fn(async (contract) => ({
        ...contract,
        signature_status: "pending",
      })),
    };
    service = new ContractService(
      {} as Repository<ContractTemplateEntity>,
      contracts as unknown as Repository<ContractEntity>,
      transactions as unknown as TransactionsService,
      {
        findByKey: jest.fn().mockResolvedValue({ value: "1" }),
      } as unknown as GlobalVariablesService,
      signatures as unknown as SignaturesService,
    );
  });

  it("keeps generating contracts without signature as before", async () => {
    const result = await service.generateOne(
      { tenantName: "Luis" } as GenerateContractDto,
      "https://cdn/c.pdf",
      3,
    );

    expect(transactions.createTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ uid: 3, amount: 1 }),
    );
    expect(result).toMatchObject({
      cid: 1,
      tenant_name: "Luis",
      url: "https://cdn/c.pdf",
    });
    expect(signatures.requestForContract).not.toHaveBeenCalled();
  });

  it("requests the signature with the uploaded PDF after saving the contract", async () => {
    const pdf = Buffer.from("pdf");

    const result = await service.generateOne(
      signedDto(),
      "https://cdn/c.pdf",
      3,
      pdf,
    );

    expect(signatures.requestForContract).toHaveBeenCalledWith(
      expect.objectContaining({ cid: 1, hasSignature: true }),
      pdf,
    );
    expect(result).toMatchObject({ cid: 1, signature_status: "pending" });
  });

  it("rejects a signature request with missing data before charging credits", async () => {
    await expect(
      service.generateOne(signedDto({ tenantEmail: undefined }), null, 3, null),
    ).rejects.toThrow(
      new BadRequestException(
        "La firma electrónica requiere: file, tenantEmail",
      ),
    );

    expect(transactions.createTransaction).not.toHaveBeenCalled();
    expect(contracts.save).not.toHaveBeenCalled();
  });
});
