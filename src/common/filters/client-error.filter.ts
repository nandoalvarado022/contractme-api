import { ArgumentsHost, Catch, HttpException } from "@nestjs/common";
import { BaseExceptionFilter } from "@nestjs/core";
import type { Response } from "express";

type ExposedClientError = Error & {
  status: number;
  expose: true;
  type?: string;
};

function isExposedClientError(error: unknown): error is ExposedClientError {
  if (!(error instanceof Error) || error instanceof HttpException) {
    return false;
  }
  const candidate = error as Partial<ExposedClientError>;
  return (
    candidate.expose === true &&
    typeof candidate.status === "number" &&
    candidate.status >= 400 &&
    candidate.status < 500
  );
}

@Catch()
export class ClientErrorFilter extends BaseExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost) {
    if (!isExposedClientError(exception) || host.getType() !== "http") {
      return super.catch(exception, host);
    }

    const response = host.switchToHttp().getResponse<Response>();
    response.status(exception.status).json({
      statusCode: exception.status,
      message: exception.message,
      error: exception.type ?? exception.name,
    });
  }
}
