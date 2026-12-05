import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { matchesSecret } from "src/common/security/matches-secret";

export const BACKUP_TOKEN_HEADER = "x-backup-token";

@Injectable()
export class BackupTokenGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context
      .switchToHttp()
      .getRequest<{ headers: Record<string, unknown> }>();
    const secret = this.config.get<string>("BACKUP_API_TOKEN");

    if (!matchesSecret(secret, request.headers[BACKUP_TOKEN_HEADER])) {
      throw new UnauthorizedException();
    }

    return true;
  }
}
