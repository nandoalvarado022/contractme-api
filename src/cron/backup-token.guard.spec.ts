import { ExecutionContext, UnauthorizedException } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { BACKUP_TOKEN_HEADER, BackupTokenGuard } from "./backup-token.guard";

const contextWithHeaders = (headers: Record<string, string>) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

const guardWithSecret = (secret: string | undefined) =>
  new BackupTokenGuard({ get: () => secret } as unknown as ConfigService);

describe("BackupTokenGuard", () => {
  it("allows requests carrying the configured token", () => {
    const allowed = guardWithSecret("b4ckup").canActivate(
      contextWithHeaders({ [BACKUP_TOKEN_HEADER]: "b4ckup" }),
    );

    expect(allowed).toBe(true);
  });

  it.each([
    ["a wrong token", "b4ckup", { [BACKUP_TOKEN_HEADER]: "nope" }],
    [
      "a wrong token of the same length",
      "b4ckup",
      { [BACKUP_TOKEN_HEADER]: "b4ckuP" },
    ],
    ["no token", "b4ckup", {}],
    ["no configured secret", undefined, { [BACKUP_TOKEN_HEADER]: "anything" }],
  ])("rejects %s", (_case, secret, headers) => {
    expect(() =>
      guardWithSecret(secret).canActivate(contextWithHeaders(headers)),
    ).toThrow(UnauthorizedException);
  });
});
