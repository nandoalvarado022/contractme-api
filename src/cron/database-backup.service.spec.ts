import { ConfigService } from "@nestjs/config";
import { DatabaseBackupService } from "./database-backup.service";

const config = (values: Record<string, string>) =>
  ({ get: (key: string) => values[key] }) as unknown as ConfigService;

const r2Config = {
  R2_ACCOUNT_ID: "account",
  R2_ACCESS_KEY_ID: "key",
  R2_SECRET_ACCESS_KEY: "secret",
  R2_BACKUP_BUCKET_NAME: "contractme-backups",
};

describe("DatabaseBackupService.runScheduledBackup", () => {
  it("runs the backup in production", async () => {
    const service = new DatabaseBackupService(
      config({ ...r2Config, NODE_ENV: "production" }),
    );
    const backup = jest
      .spyOn(service, "handleDatabaseBackup")
      .mockResolvedValue(undefined);

    await service.runScheduledBackup();

    expect(backup).toHaveBeenCalledTimes(1);
  });

  it("skips the backup outside production", async () => {
    const service = new DatabaseBackupService(
      config({ ...r2Config, NODE_ENV: "dev" }),
    );
    const backup = jest
      .spyOn(service, "handleDatabaseBackup")
      .mockResolvedValue(undefined);

    await service.runScheduledBackup();

    expect(backup).not.toHaveBeenCalled();
  });

  it("does not propagate backup failures to the scheduler", async () => {
    const service = new DatabaseBackupService(
      config({ ...r2Config, NODE_ENV: "production" }),
    );
    jest
      .spyOn(service, "handleDatabaseBackup")
      .mockRejectedValue(new Error("dump failed"));

    await expect(service.runScheduledBackup()).resolves.toBeUndefined();
  });

  it("is scheduled daily at 3 AM Bogota time", () => {
    const metadata = Reflect.getMetadata(
      "SCHEDULE_CRON_OPTIONS",
      DatabaseBackupService.prototype.runScheduledBackup,
    );

    expect(metadata).toMatchObject({
      cronTime: "0 03 * * *",
      timeZone: "America/Bogota",
      name: "database-backup",
    });
  });
});
