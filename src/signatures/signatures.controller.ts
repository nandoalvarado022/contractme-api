import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Post,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { ApiExcludeController } from "@nestjs/swagger";
import { matchesSecret } from "src/common/security/matches-secret";
import { SignaturesService } from "./signatures.service";

export const WEBHOOK_TOKEN_HEADER = "x-webhook-token";

@ApiExcludeController()
@Controller("webhooks/signatures")
export class SignaturesController {
  constructor(
    private readonly signaturesService: SignaturesService,
    private readonly config: ConfigService,
  ) {}

  @Post()
  @HttpCode(200)
  async handle(
    @Headers(WEBHOOK_TOKEN_HEADER) token: string | undefined,
    @Body() payload: unknown,
  ) {
    this.assertAuthorized(token);
    const outcome = await this.signaturesService.handleWebhook(payload);
    return { received: true, outcome };
  }

  private assertAuthorized(token: string | undefined) {
    const secret = this.config.get<string>("SIGNATURE_WEBHOOK_SECRET");
    if (!matchesSecret(secret, token)) {
      throw new UnauthorizedException();
    }
  }
}
