import {
  Controller,
  HttpCode,
  HttpStatus,
  Post,
  RawBodyRequest,
  Req,
} from "@nestjs/common";
import {
  ApiBody,
  ApiHeader,
  ApiOperation,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import { Request } from "express";
import { BoldWebhookService } from "./bold-webhook.service";

@ApiTags("Webhooks")
@Controller("webhooks/bold")
export class BoldWebhookController {
  constructor(private readonly webhookService: BoldWebhookService) {}

  // Webhook de Bold: valida la firma y, ante un pago aprobado (SALE_APPROVED),
  // recarga el saldo del usuario con el correo del pagador (una vez por pago).
  @Post()
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Receive Bold payment notifications" })
  @ApiHeader({ name: "x-bold-signature", required: true })
  @ApiBody({
    schema: {
      type: "object",
      description:
        "Bold CloudEvents notification; additional fields are accepted.",
      properties: {
        id: { type: "string" },
        type: { type: "string", example: "SALE_APPROVED" },
        subject: { type: "string" },
        source: { type: "string" },
        spec_version: { type: "string" },
        time: { type: "number" },
        datacontenttype: { type: "string" },
        data: {
          type: "object",
          properties: {
            payment_id: { type: "string" },
            payer_email: { type: "string" },
            amount: {
              type: "object",
              properties: {
                currency: { type: "string" },
                total: { type: "number" },
              },
            },
          },
        },
      },
    },
  })
  @ApiResponse({ status: 200, description: "Notification received" })
  @ApiResponse({
    status: 400,
    description: "Invalid signature or notification",
  })
  async receive(@Req() request: RawBodyRequest<Request>): Promise<void> {
    await this.webhookService.receive(
      request.rawBody,
      request.header("x-bold-signature"),
      request.body,
    );
  }
}
