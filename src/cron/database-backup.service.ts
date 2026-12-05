import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { Injectable, Logger } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { Cron, CronExpression } from "@nestjs/schedule";
import { format } from "date-fns";
import { exec } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { createR2Client, requireConfig } from "src/common/storage/r2-client";

const execAsync = promisify(exec);

@Injectable()
export class DatabaseBackupService {
  private readonly logger = new Logger(DatabaseBackupService.name);
  private s3: S3Client;
  private bucket: string;
  private readonly BACKUP_FOLDER = "database-backups";
  private readonly MAX_BACKUPS = 7;

  constructor(private configService: ConfigService) {
    this.s3 = createR2Client(this.configService);
    this.bucket = requireConfig(this.configService, "R2_BACKUP_BUCKET_NAME");
    this.logger.log("R2 storage client initialized for database backups");
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, {
    name: "database-backup",
    timeZone: "America/Bogota",
    waitForCompletion: true,
  })
  async runScheduledBackup(): Promise<void> {
    if (this.configService.get<string>("NODE_ENV") !== "production") {
      this.logger.log("Skipping scheduled database backup outside production");
      return;
    }

    try {
      await this.handleDatabaseBackup();
    } catch (error) {
      this.logger.error(
        "Scheduled database backup failed",
        error instanceof Error ? error.stack : String(error),
      );
    }
  }

  async handleDatabaseBackup(): Promise<void> {
    this.logger.log("Starting database backup cron job...");

    const startTime = Date.now();
    let backupFilePath: string | null = null;

    try {
      backupFilePath = await this.createDatabaseBackup();
      await this.uploadBackupToS3(backupFilePath);
      await this.rotateOldBackups();
      await this.cleanupLocalFile(backupFilePath);

      const duration = ((Date.now() - startTime) / 1000).toFixed(2);
      this.logger.log(`Database backup completed successfully in ${duration}s`);
    } catch (error) {
      this.logger.error("Error during database backup:", error.stack);

      if (backupFilePath) {
        await this.cleanupLocalFile(backupFilePath);
      }

      throw error;
    }
  }

  private async createDatabaseBackup(): Promise<string> {
    this.logger.log("Creating database backup...");

    const nodeEnv = this.configService.get<string>("NODE_ENV");
    const env = nodeEnv === "production" ? "REMOTE" : "LOCAL";
    const prefix = `DB_${env}`;

    const dbHost = this.configService.get<string>(`${prefix}_HOST`);
    const dbPort = this.configService.get<number>(`${prefix}_PORT`);
    const dbUser = this.configService.get<string>(`${prefix}_USERNAME`);
    const dbPassword = this.configService.get<string>(`${prefix}_PASSWORD`);
    const dbName = this.configService.get<string>(`${prefix}_DATABASE`);

    if (!dbHost || !dbPort || !dbUser || !dbPassword || !dbName) {
      throw new Error("Missing database configuration for backup");
    }

    const timestamp = format(new Date(), "yyyy-MM-dd_HH-mm-ss");
    const fileName = `backup_${dbName}_${timestamp}.sql`;
    const backupDir = path.join(os.tmpdir(), "contractme-backups");
    const backupFilePath = path.join(backupDir, fileName);

    if (!fs.existsSync(backupDir)) {
      fs.mkdirSync(backupDir, { recursive: true });
    }

    const dumpCommand = `mariadb-dump --no-tablespaces --skip-ssl-verify-server-cert -h ${dbHost} -P ${dbPort} -u ${dbUser} ${dbName} > "${backupFilePath}"`;

    try {
      await execAsync(dumpCommand, {
        env: { ...process.env, MYSQL_PWD: dbPassword },
      });
      this.logger.log(`Database backup created: ${fileName}`);

      const stats = fs.statSync(backupFilePath);
      if (stats.size === 0) {
        throw new Error("Backup file is empty");
      }

      this.logger.log(
        `Backup file size: ${(stats.size / 1024 / 1024).toFixed(2)} MB`,
      );

      return backupFilePath;
    } catch (error) {
      this.logger.error("Error creating database backup:", error.message);
      throw new Error(`Failed to create database backup: ${error.message}`);
    }
  }

  private async uploadBackupToS3(filePath: string): Promise<void> {
    this.logger.log(`Uploading backup to R2: ${filePath}`);

    try {
      const fileContent = fs.readFileSync(filePath);
      const fileName = path.basename(filePath);
      const s3Key = `${this.BACKUP_FOLDER}/${fileName}`;

      const params = {
        Bucket: this.bucket,
        Key: s3Key,
        Body: fileContent,
        ContentType: "application/sql",
        Metadata: {
          "backup-date": new Date().toISOString(),
          "backup-type": "daily",
          "database-name":
            this.configService.get<string>(
              `DB_${
                this.configService.get<string>("NODE_ENV") === "production"
                  ? "REMOTE"
                  : "LOCAL"
              }_DATABASE`,
            ) || "unknown",
        },
      };

      await this.s3.send(new PutObjectCommand(params));
      this.logger.log(`Backup uploaded successfully to R2: ${s3Key}`);
    } catch (error) {
      this.logger.error("Error uploading backup to R2:", error.stack);
      throw new Error(`Failed to upload backup to R2: ${error.message}`);
    }
  }

  private async rotateOldBackups(): Promise<void> {
    this.logger.log(
      `Rotating old backups (keeping last ${this.MAX_BACKUPS})...`,
    );

    try {
      const listParams = {
        Bucket: this.bucket,
        Prefix: `${this.BACKUP_FOLDER}/`,
      };

      const listResponse = await this.s3.send(
        new ListObjectsV2Command(listParams),
      );

      if (!listResponse.Contents || listResponse.Contents.length === 0) {
        this.logger.log("No backups found in R2");
        return;
      }

      const sortedBackups = listResponse.Contents.sort((a, b) => {
        const dateA = a.LastModified ? a.LastModified.getTime() : 0;
        const dateB = b.LastModified ? b.LastModified.getTime() : 0;
        return dateB - dateA;
      });

      this.logger.log(`Found ${sortedBackups.length} backups in R2`);

      if (sortedBackups.length > this.MAX_BACKUPS) {
        const backupsToDelete = sortedBackups.slice(this.MAX_BACKUPS);

        this.logger.log(`Deleting ${backupsToDelete.length} old backup(s)...`);

        for (const backup of backupsToDelete) {
          if (backup.Key) {
            try {
              await this.s3.send(
                new DeleteObjectCommand({
                  Bucket: this.bucket,
                  Key: backup.Key,
                }),
              );
              this.logger.log(`Deleted old backup: ${backup.Key}`);
            } catch (error) {
              this.logger.error(
                `Error deleting backup ${backup.Key}:`,
                error.message,
              );
            }
          }
        }
      } else {
        this.logger.log(
          `No rotation needed. Current backups: ${sortedBackups.length}/${this.MAX_BACKUPS}`,
        );
      }
    } catch (error) {
      this.logger.error("Error rotating old backups:", error.stack);
    }
  }

  private async cleanupLocalFile(filePath: string): Promise<void> {
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
        this.logger.log(`Local backup file deleted: ${filePath}`);
      }
    } catch (error) {
      this.logger.warn(
        `Failed to delete local file ${filePath}:`,
        error.message,
      );
    }
  }

  async executeManualBackup(): Promise<{ message: string; backupKey: string }> {
    this.logger.log("Manual backup triggered");

    let backupFilePath: string | null = null;

    try {
      backupFilePath = await this.createDatabaseBackup();
      await this.uploadBackupToS3(backupFilePath);
      await this.rotateOldBackups();
      await this.cleanupLocalFile(backupFilePath);

      const fileName = path.basename(backupFilePath);
      return {
        message: "Backup completed successfully",
        backupKey: `${this.BACKUP_FOLDER}/${fileName}`,
      };
    } catch (error) {
      if (backupFilePath) {
        await this.cleanupLocalFile(backupFilePath);
      }
      throw error;
    }
  }
}
