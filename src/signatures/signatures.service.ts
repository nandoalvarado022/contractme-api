import { Inject, Injectable, Logger } from "@nestjs/common";
import { InjectRepository } from "@nestjs/typeorm";
import { MailService } from "src/common/emails/mail.service";
import { ContractEntity } from "src/entities/contract/entities/contract.entity";
import { FilesService } from "src/files/files.service";
import { Repository } from "typeorm";
import {
  CreatedSigner,
  SIGNATURE_PROVIDER,
  SignatureProvider,
  SignatureStatus,
  SignerInput,
} from "./signature-provider.port";

const DOWNLOAD_TIMEOUT_MS = 60_000;

export type WebhookOutcome =
  | "ignored"
  | "unknown_request"
  | "unchanged"
  | "updated"
  | "signed";

const escapeHtml = (value: string) =>
  value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const fullName = (...parts: (string | undefined | null)[]) =>
  parts
    .map((part) => part?.trim())
    .filter(Boolean)
    .join(" ");

@Injectable()
export class SignaturesService {
  private readonly logger = new Logger(SignaturesService.name);

  constructor(
    @Inject(SIGNATURE_PROVIDER)
    private readonly provider: SignatureProvider,
    @InjectRepository(ContractEntity)
    private readonly contractsRepository: Repository<ContractEntity>,
    private readonly filesService: FilesService,
    private readonly mailService: MailService,
  ) {}

  static buildSigners(contract: ContractEntity): SignerInput[] {
    const signers: SignerInput[] = [
      {
        externalId: "lessor",
        name: fullName(contract.lessor_name, contract.lessor_lastname),
        email: contract.lessor_email,
      },
      {
        externalId: "tenant",
        name: fullName(contract.tenant_name, contract.tenant_lastname),
        email: contract.tenant_email,
      },
    ];

    if (contract.cosigner_email && contract.cosigner_name?.trim()) {
      signers.push({
        externalId: "cosigner",
        name: fullName(contract.cosigner_name),
        email: contract.cosigner_email,
      });
    }

    return signers;
  }

  async requestForContract(contract: ContractEntity, pdf: Buffer) {
    try {
      const created = await this.provider.createRequest({
        externalId: String(contract.cid),
        documentName: `Contrato de arrendamiento #${contract.cid}`,
        pdf,
        signers: SignaturesService.buildSigners(contract),
      });

      contract.signature_request_id = created.requestId;
      contract.signature_status = created.status;
      await this.contractsRepository.save(contract);

      await this.sendSignatureRequestEmails(contract, created.signers);
    } catch (error) {
      this.logger.error(
        `Signature request failed for contract ${contract.cid}`,
        error instanceof Error ? error.stack : String(error),
      );
      contract.signature_status = SignatureStatus.FAILED;
      await this.contractsRepository.save(contract);
    }

    return contract;
  }

  async handleWebhook(payload: unknown): Promise<WebhookOutcome> {
    const requestId = this.provider.extractRequestId(payload);
    if (!requestId) return "ignored";

    const contract = await this.contractsRepository.findOne({
      where: { signature_request_id: requestId },
    });
    if (!contract) {
      this.logger.warn(`Webhook for unknown signature request ${requestId}`);
      return "unknown_request";
    }

    if (
      contract.signature_status === SignatureStatus.SIGNED &&
      contract.signed_file_url
    ) {
      return "unchanged";
    }

    const details = await this.provider.getRequest(requestId);

    if (details.status === SignatureStatus.SIGNED && details.signedFileUrl) {
      const pdf = await this.download(details.signedFileUrl);
      const stored = await this.filesService.uploadBuffer(
        `files/signed/${contract.lessor_uid ?? "unknown"}/contract-${
          contract.cid
        }.pdf`,
        pdf,
        "application/pdf",
      );

      contract.signature_status = SignatureStatus.SIGNED;
      contract.signed_file_url = stored.url;
      contract.signed_at = new Date();
      await this.contractsRepository.save(contract);
      return "signed";
    }

    if (details.status === contract.signature_status) return "unchanged";

    contract.signature_status = details.status;
    await this.contractsRepository.save(contract);
    return "updated";
  }

  private async sendSignatureRequestEmails(
    contract: ContractEntity,
    signers: CreatedSigner[],
  ) {
    const results = await Promise.allSettled(
      signers.map((signer) =>
        this.mailService.sendEmailBrevo(
          signer.email,
          escapeHtml(signer.name),
          "signature_request",
          {
            contractId: String(contract.cid),
            lessorName: escapeHtml(
              fullName(contract.lessor_name, contract.lessor_lastname),
            ),
            tenantName: escapeHtml(
              fullName(contract.tenant_name, contract.tenant_lastname),
            ),
            signUrl: escapeHtml(signer.signUrl),
          },
        ),
      ),
    );

    results.forEach((result, index) => {
      if (result.status === "rejected") {
        this.logger.error(
          `Could not send signature request e-mail to signer "${signers[index].externalId}" of contract ${contract.cid}`,
          String(result.reason),
        );
      }
    });
  }

  private async download(url: string): Promise<Buffer> {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Signed file download failed (${response.status})`);
    }
    return Buffer.from(await response.arrayBuffer());
  }
}
