import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import {
  CreateSignatureRequestInput,
  CreatedSignatureRequest,
  SignatureProvider,
  SignatureRequestDetails,
  SignatureStatus,
} from "../signature-provider.port";

const DEFAULT_API_URL = "https://api.zapsign.com.br";
const REQUEST_TIMEOUT_MS = 30_000;

interface ZapSignSigner {
  token: string;
  sign_url: string;
  name: string;
  email: string;
  external_id?: string;
}

interface ZapSignDocument {
  token: string;
  status: string;
  deleted?: boolean;
  signed_file: string | null;
  signers: ZapSignSigner[];
}

@Injectable()
export class ZapSignSignatureProvider implements SignatureProvider {
  private readonly logger = new Logger(ZapSignSignatureProvider.name);

  constructor(private readonly config: ConfigService) {}

  async createRequest(
    input: CreateSignatureRequestInput,
  ): Promise<CreatedSignatureRequest> {
    const document = await this.request<ZapSignDocument>(
      "POST",
      "/api/v1/docs/",
      {
        name: input.documentName,
        base64_pdf: input.pdf.toString("base64"),
        external_id: input.externalId,
        lang: "es",
        signers: input.signers.map((signer) => ({
          name: signer.name,
          email: signer.email,
          external_id: signer.externalId,
          lock_name: true,
          lock_email: true,
          send_automatic_email: false,
          send_automatic_whatsapp: false,
        })),
      },
    );

    return {
      requestId: document.token,
      status: ZapSignSignatureProvider.toStatus(document),
      signers: document.signers.map((signer, index) => ({
        externalId: signer.external_id || input.signers[index]?.externalId,
        name: signer.name,
        email: signer.email || input.signers[index]?.email,
        signUrl: signer.sign_url,
      })),
    };
  }

  async getRequest(requestId: string): Promise<SignatureRequestDetails> {
    const document = await this.request<ZapSignDocument>(
      "GET",
      `/api/v1/docs/${encodeURIComponent(requestId)}/`,
    );
    const status = ZapSignSignatureProvider.toStatus(document);

    return {
      requestId: document.token,
      status,
      signedFileUrl:
        status === SignatureStatus.SIGNED ? document.signed_file : null,
    };
  }

  extractRequestId(webhookPayload: unknown): string | null {
    if (!webhookPayload || typeof webhookPayload !== "object") return null;
    const token = (webhookPayload as Record<string, unknown>).token;
    return typeof token === "string" && token.length > 0 ? token : null;
  }

  static toStatus(document: Pick<ZapSignDocument, "status" | "deleted">) {
    if (document.deleted) return SignatureStatus.CANCELLED;
    switch (document.status) {
      case "signed":
        return SignatureStatus.SIGNED;
      case "refused":
      case "recusado":
        return SignatureStatus.REFUSED;
      default:
        return SignatureStatus.PENDING;
    }
  }

  private async request<T>(
    method: "GET" | "POST",
    path: string,
    body?: unknown,
  ): Promise<T> {
    const token = this.config.get<string>("ZAPSIGN_API_TOKEN");
    if (!token) {
      throw new Error("Missing required configuration: ZAPSIGN_API_TOKEN");
    }
    const baseUrl = (
      this.config.get<string>("ZAPSIGN_API_URL") || DEFAULT_API_URL
    ).replace(/\/+$/, "");

    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      this.logger.error(
        `Signature provider ${method} ${path} failed with ${
          response.status
        }: ${detail.slice(0, 500)}`,
      );
      throw new Error(`Signature provider request failed (${response.status})`);
    }

    return (await response.json()) as T;
  }
}
