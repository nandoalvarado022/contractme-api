import { MailService } from "src/common/emails/mail.service";
import { ContractEntity } from "src/entities/contract/entities/contract.entity";
import { FilesService } from "src/files/files.service";
import { Repository } from "typeorm";
import { SignatureProvider, SignatureStatus } from "./signature-provider.port";
import { SignaturesService } from "./signatures.service";

const makeContract = (overrides: Partial<ContractEntity> = {}) =>
  ({
    cid: 7,
    lessor_uid: 3,
    lessor_name: "Ana",
    lessor_lastname: "Pérez",
    lessor_email: "ana@x.co",
    tenant_name: "<b>Luis</b>",
    tenant_email: "luis@x.co",
    ...overrides,
  }) as ContractEntity;

describe("SignaturesService", () => {
  let provider: jest.Mocked<SignatureProvider>;
  let repository: { save: jest.Mock; findOne: jest.Mock };
  let files: { uploadBuffer: jest.Mock };
  let mail: { sendEmailBrevo: jest.Mock };
  let service: SignaturesService;
  const fetchMock = jest.fn();

  beforeEach(() => {
    provider = {
      createRequest: jest.fn(),
      getRequest: jest.fn(),
      extractRequestId: jest.fn(),
    };
    repository = {
      save: jest.fn(async (entity) => entity),
      findOne: jest.fn(),
    };
    files = {
      uploadBuffer: jest.fn(async (path: string) => ({
        path,
        url: `https://cdn/${path}`,
      })),
    };
    mail = { sendEmailBrevo: jest.fn().mockResolvedValue(undefined) };
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;

    service = new SignaturesService(
      provider,
      repository as unknown as Repository<ContractEntity>,
      files as unknown as FilesService,
      mail as unknown as MailService,
    );
  });

  describe("buildSigners", () => {
    it("includes lessor and tenant, and the cosigner only with an e-mail", () => {
      expect(
        SignaturesService.buildSigners(makeContract()).map((s) => s.externalId),
      ).toEqual(["lessor", "tenant"]);

      const withCosigner = SignaturesService.buildSigners(
        makeContract({ cosigner_name: "Eva", cosigner_email: "eva@x.co" }),
      );
      expect(withCosigner[2]).toEqual({
        externalId: "cosigner",
        name: "Eva",
        email: "eva@x.co",
      });
      expect(withCosigner[0].name).toBe("Ana Pérez");

      expect(
        SignaturesService.buildSigners(
          makeContract({ cosigner_name: " ", cosigner_email: "eva@x.co" }),
        ),
      ).toHaveLength(2);
    });
  });

  describe("requestForContract", () => {
    it("stores the request and e-mails every signer its own link", async () => {
      provider.createRequest.mockResolvedValue({
        requestId: "req-1",
        status: SignatureStatus.PENDING,
        signers: [
          {
            externalId: "lessor",
            name: "Ana Pérez",
            email: "ana@x.co",
            signUrl: "https://s/1?a=1&b=2",
          },
          {
            externalId: "tenant",
            name: "<b>Luis</b>",
            email: "luis@x.co",
            signUrl: "https://s/2",
          },
        ],
      });

      const result = await service.requestForContract(
        makeContract(),
        Buffer.from("pdf"),
      );

      expect(provider.createRequest).toHaveBeenCalledWith(
        expect.objectContaining({ externalId: "7", pdf: Buffer.from("pdf") }),
      );
      expect(result.signature_request_id).toBe("req-1");
      expect(result.signature_status).toBe(SignatureStatus.PENDING);
      expect(repository.save).toHaveBeenCalledWith(result);
      expect(mail.sendEmailBrevo).toHaveBeenCalledTimes(2);
      expect(mail.sendEmailBrevo).toHaveBeenCalledWith(
        "ana@x.co",
        "Ana Pérez",
        "signature_request",
        expect.objectContaining({
          contractId: "7",
          signUrl: "https://s/1?a=1&amp;b=2",
          tenantName: "&lt;b&gt;Luis&lt;/b&gt;",
        }),
      );
      expect(mail.sendEmailBrevo).toHaveBeenCalledWith(
        "luis@x.co",
        "&lt;b&gt;Luis&lt;/b&gt;",
        "signature_request",
        expect.objectContaining({ signUrl: "https://s/2" }),
      );
    });

    it("marks the contract as failed instead of throwing when the provider fails", async () => {
      provider.createRequest.mockRejectedValue(new Error("provider down"));

      const result = await service.requestForContract(
        makeContract(),
        Buffer.from("pdf"),
      );

      expect(result.signature_status).toBe(SignatureStatus.FAILED);
      expect(result.signature_request_id).toBeUndefined();
      expect(repository.save).toHaveBeenCalledWith(result);
      expect(mail.sendEmailBrevo).not.toHaveBeenCalled();
    });
  });

  describe("handleWebhook", () => {
    it("ignores payloads without a request id", async () => {
      provider.extractRequestId.mockReturnValue(null);

      expect(await service.handleWebhook({})).toBe("ignored");
      expect(repository.findOne).not.toHaveBeenCalled();
    });

    it("ignores requests that belong to no contract", async () => {
      provider.extractRequestId.mockReturnValue("req-x");
      repository.findOne.mockResolvedValue(null);

      expect(await service.handleWebhook({})).toBe("unknown_request");
      expect(provider.getRequest).not.toHaveBeenCalled();
    });

    it("stores the signed PDF in our storage once fully signed", async () => {
      const contract = makeContract({
        signature_request_id: "req-1",
        signature_status: SignatureStatus.PENDING,
      });
      provider.extractRequestId.mockReturnValue("req-1");
      repository.findOne.mockResolvedValue(contract);
      provider.getRequest.mockResolvedValue({
        requestId: "req-1",
        status: SignatureStatus.SIGNED,
        signedFileUrl: "https://provider/tmp.pdf",
      });
      fetchMock.mockResolvedValue({
        ok: true,
        status: 200,
        arrayBuffer: async () => new TextEncoder().encode("signed").buffer,
      });

      expect(await service.handleWebhook({ token: "req-1" })).toBe("signed");

      expect(repository.findOne).toHaveBeenCalledWith({
        where: { signature_request_id: "req-1" },
      });
      expect(fetchMock.mock.calls[0][0]).toBe("https://provider/tmp.pdf");
      expect(files.uploadBuffer).toHaveBeenCalledWith(
        "files/signed/3/contract-7.pdf",
        Buffer.from("signed"),
        "application/pdf",
      );
      expect(contract.signature_status).toBe(SignatureStatus.SIGNED);
      expect(contract.signed_file_url).toBe(
        "https://cdn/files/signed/3/contract-7.pdf",
      );
      expect(contract.signed_at).toBeInstanceOf(Date);
      expect(repository.save).toHaveBeenCalledWith(contract);
    });

    it("trusts the provider state, not the webhook payload", async () => {
      const contract = makeContract({
        signature_request_id: "req-1",
        signature_status: SignatureStatus.PENDING,
      });
      provider.extractRequestId.mockReturnValue("req-1");
      repository.findOne.mockResolvedValue(contract);
      provider.getRequest.mockResolvedValue({
        requestId: "req-1",
        status: SignatureStatus.PENDING,
        signedFileUrl: null,
      });

      const outcome = await service.handleWebhook({
        token: "req-1",
        status: "signed",
        signed_file: "https://attacker/evil.pdf",
      });

      expect(outcome).toBe("unchanged");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(contract.signature_status).toBe(SignatureStatus.PENDING);
      expect(files.uploadBuffer).not.toHaveBeenCalled();
      expect(repository.save).not.toHaveBeenCalled();
    });

    it("updates non-final status changes", async () => {
      const contract = makeContract({
        signature_request_id: "req-1",
        signature_status: SignatureStatus.PENDING,
      });
      provider.extractRequestId.mockReturnValue("req-1");
      repository.findOne.mockResolvedValue(contract);
      provider.getRequest.mockResolvedValue({
        requestId: "req-1",
        status: SignatureStatus.REFUSED,
        signedFileUrl: null,
      });

      expect(await service.handleWebhook({})).toBe("updated");
      expect(contract.signature_status).toBe(SignatureStatus.REFUSED);
      expect(repository.save).toHaveBeenCalledWith(contract);
    });

    it("is idempotent for contracts already signed and stored", async () => {
      provider.extractRequestId.mockReturnValue("req-1");
      repository.findOne.mockResolvedValue(
        makeContract({
          signature_request_id: "req-1",
          signature_status: SignatureStatus.SIGNED,
          signed_file_url: "https://cdn/x.pdf",
        }),
      );

      expect(await service.handleWebhook({})).toBe("unchanged");
      expect(provider.getRequest).not.toHaveBeenCalled();
      expect(files.uploadBuffer).not.toHaveBeenCalled();
    });
  });
});
