import { S3Client } from "@aws-sdk/client-s3";
import { ConfigService } from "@nestjs/config";

export function requireConfig(config: ConfigService, key: string): string {
  const value = config.get<string>(key);
  if (!value) {
    throw new Error(`Missing required configuration: ${key}`);
  }
  return value;
}

export function createR2Client(config: ConfigService): S3Client {
  const accountId = requireConfig(config, "R2_ACCOUNT_ID");

  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: requireConfig(config, "R2_ACCESS_KEY_ID"),
      secretAccessKey: requireConfig(config, "R2_SECRET_ACCESS_KEY"),
    },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
}
