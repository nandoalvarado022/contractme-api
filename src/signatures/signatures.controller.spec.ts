import { UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { SignaturesController } from "./signatures.controller";
import { SignaturesService } from "./signatures.service";

describe("SignaturesController", () => {
  const build = (secret: string | undefined) => {
    const service = { handleWebhook: jest.fn().mockResolvedValue("signed") };
    const controller = new SignaturesController(
      service as unknown as SignaturesService,
      { get: () => secret } as unknown as ConfigService,
    );
    return { controller, service };
  };

  it("processes the webhook with the right token", async () => {
    const { controller, service } = build("s3cret");
    const payload = { token: "req-1" };

    await expect(controller.handle("s3cret", payload)).resolves.toEqual({
      received: true,
      outcome: "signed",
    });
    expect(service.handleWebhook).toHaveBeenCalledWith(payload);
  });

  it.each([
    ["a wrong token", "s3cret", "nope"],
    ["a wrong token of the same length", "s3cret", "s3creT"],
    ["a token of another length", "s3cret", "s3cret-longer"],
    ["no token", "s3cret", undefined],
    ["no configured secret", undefined, "anything"],
  ])("rejects %s", async (_case, secret, token) => {
    const { controller, service } = build(secret);

    await expect(controller.handle(token, {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(service.handleWebhook).not.toHaveBeenCalled();
  });
});
