import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { TypeOrmModule } from "@nestjs/typeorm";
import { MailModule } from "src/common/emails/mail.module";
import { ContractEntity } from "src/entities/contract/entities/contract.entity";
import { FilesModule } from "src/files/files.module";
import { SIGNATURE_PROVIDER } from "./signature-provider.port";
import { SignaturesController } from "./signatures.controller";
import { SignaturesService } from "./signatures.service";
import { ZapSignSignatureProvider } from "./zapsign/zapsign-signature.provider";

@Module({
  imports: [
    ConfigModule,
    FilesModule,
    MailModule,
    TypeOrmModule.forFeature([ContractEntity]),
  ],
  controllers: [SignaturesController],
  providers: [
    SignaturesService,
    { provide: SIGNATURE_PROVIDER, useClass: ZapSignSignatureProvider },
  ],
  exports: [SignaturesService],
})
export class SignaturesModule {}
