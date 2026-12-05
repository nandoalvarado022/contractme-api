import { ConfigService } from "@nestjs/config";
import { SignatureStatus } from "../signature-provider.port";
import { ZapSignSignatureProvider } from "./zapsign-signature.provider";

const config = (values: Record<string, string | undefined>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const jsonResponse = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  }) as Response;

describe("ZapSignSignatureProvider", () => {
  const fetchMock = jest.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });

  it("creates the document with automatic provider e-mails disabled", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        token: "doc-1",
        status: "pending",
        signed_file: null,
        signers: [
          {
            token: "s1",
            sign_url: "https://sign/s1",
            name: "Ana",
            email: "ana@x.co",
            external_id: "lessor",
          },
        ],
      }),
    );
    const provider = new ZapSignSignatureProvider(
      config({ ZAPSIGN_API_TOKEN: "secret-token" }),
    );

    const result = await provider.createRequest({
      externalId: "42",
      documentName: "Contrato #42",
      pdf: Buffer.from("%PDF"),
      signers: [{ externalId: "lessor", name: "Ana", email: "ana@x.co" }],
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.zapsign.com.br/api/v1/docs/");
    expect(init.method).toBe("POST");
    expect(init.headers.Authorization).toBe("Bearer secret-token");
    const body = JSON.parse(init.body);
    expect(body.base64_pdf).toBe(Buffer.from("%PDF").toString("base64"));
    expect(body.external_id).toBe("42");
    expect(body.signers[0]).toMatchObject({
      email: "ana@x.co",
      send_automatic_email: false,
      send_automatic_whatsapp: false,
    });
    expect(result).toEqual({
      requestId: "doc-1",
      status: SignatureStatus.PENDING,
      signers: [
        {
          externalId: "lessor",
          name: "Ana",
          email: "ana@x.co",
          signUrl: "https://sign/s1",
        },
      ],
    });
  });

  it("uses ZAPSIGN_API_URL when configured", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({
        token: "d",
        status: "pending",
        signed_file: null,
        signers: [],
      }),
    );
    const provider = new ZapSignSignatureProvider(
      config({
        ZAPSIGN_API_TOKEN: "t",
        ZAPSIGN_API_URL: "https://sandbox.example/",
      }),
    );

    await provider.getRequest("d");

    expect(fetchMock.mock.calls[0][0]).toBe(
      "https://sandbox.example/api/v1/docs/d/",
    );
  });

  it("fails without an API token and never calls the provider", async () => {
    const provider = new ZapSignSignatureProvider(config({}));

    await expect(provider.getRequest("d")).rejects.toThrow("ZAPSIGN_API_TOKEN");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("raises on a non-2xx provider response", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ detail: "bad" }, 403));
    const provider = new ZapSignSignatureProvider(
      config({ ZAPSIGN_API_TOKEN: "t" }),
    );

    await expect(provider.getRequest("d")).rejects.toThrow("403");
  });

  it("only exposes the signed file once the document is fully signed", async () => {
    const provider = new ZapSignSignatureProvider(
      config({ ZAPSIGN_API_TOKEN: "t" }),
    );

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: "d",
        status: "pending",
        signed_file: "https://partial",
        signers: [],
      }),
    );
    expect(await provider.getRequest("d")).toEqual({
      requestId: "d",
      status: SignatureStatus.PENDING,
      signedFileUrl: null,
    });

    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        token: "d",
        status: "signed",
        signed_file: "https://final",
        signers: [],
      }),
    );
    expect(await provider.getRequest("d")).toEqual({
      requestId: "d",
      status: SignatureStatus.SIGNED,
      signedFileUrl: "https://final",
    });
  });

  it.each([
    [{ status: "signed" }, SignatureStatus.SIGNED],
    [{ status: "refused" }, SignatureStatus.REFUSED],
    [{ status: "recusado" }, SignatureStatus.REFUSED],
    [{ status: "pending" }, SignatureStatus.PENDING],
    [{ status: "signed", deleted: true }, SignatureStatus.CANCELLED],
  ])("maps %j to %s", (document, expected) => {
    expect(ZapSignSignatureProvider.toStatus(document)).toBe(expected);
  });

  it("extracts the document token from webhook payloads", () => {
    const provider = new ZapSignSignatureProvider(config({}));

    expect(
      provider.extractRequestId({ event_type: "doc_signed", token: "d" }),
    ).toBe("d");
    expect(provider.extractRequestId({ token: "" })).toBeNull();
    expect(provider.extractRequestId("nope")).toBeNull();
    expect(provider.extractRequestId(null)).toBeNull();
  });
});
