export const SIGNATURE_PROVIDER = Symbol("SIGNATURE_PROVIDER");

export enum SignatureStatus {
  PENDING = "pending",
  SIGNED = "signed",
  REFUSED = "refused",
  CANCELLED = "cancelled",
  FAILED = "failed",
}

export interface SignerInput {
  externalId: string;
  name: string;
  email: string;
  phone?: string;
}

export interface CreateSignatureRequestInput {
  externalId: string;
  documentName: string;
  pdf: Buffer;
  signers: SignerInput[];
}

export interface CreatedSigner {
  externalId: string;
  email: string;
  name: string;
  signUrl: string;
}

export interface CreatedSignatureRequest {
  requestId: string;
  status: SignatureStatus;
  signers: CreatedSigner[];
}

export interface SignatureRequestDetails {
  requestId: string;
  status: SignatureStatus;
  signedFileUrl: string | null;
}

export interface SignatureProvider {
  createRequest(
    input: CreateSignatureRequestInput,
  ): Promise<CreatedSignatureRequest>;

  getRequest(requestId: string): Promise<SignatureRequestDetails>;

  extractRequestId(webhookPayload: unknown): string | null;
}
