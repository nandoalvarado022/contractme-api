import { Controller, Post, UseGuards } from "@nestjs/common";
import { ApiHeader, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";
import { BACKUP_TOKEN_HEADER, BackupTokenGuard } from "./backup-token.guard";
import { DatabaseBackupService } from "./database-backup.service";

@ApiTags("Database Backup")
@Controller("backup")
export class BackupController {
  constructor(private readonly backupService: DatabaseBackupService) {}

  @Post("manual")
  @UseGuards(BackupTokenGuard)
  @ApiHeader({ name: BACKUP_TOKEN_HEADER, required: true })
  @ApiOperation({
    summary: "Execute manual database backup",
    description:
      "Triggers a manual database backup. Creates a MySQL dump and uploads it to R2. Keeps only the last 7 backups.",
  })
  @ApiResponse({
    status: 200,
    description: "Backup completed successfully",
    schema: {
      example: {
        message: "Backup completed successfully",
        backupKey: "database-backups/backup_contractme_2026-01-09_15-30-00.sql",
      },
    },
  })
  @ApiResponse({
    status: 401,
    description: "Missing or invalid backup token",
  })
  @ApiResponse({
    status: 500,
    description: "Internal server error during backup",
  })
  async executeManualBackup() {
    return await this.backupService.executeManualBackup();
  }
}
