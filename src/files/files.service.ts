import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { InjectRepository } from "@nestjs/typeorm";
import { createR2Client, requireConfig } from "src/common/storage/r2-client";
import { UserEntity } from "src/entities/user/user.entity";
import { Repository } from "typeorm";

@Injectable()
export class FilesService {
  private readonly logger = new Logger(FilesService.name);
  private s3: S3Client;
  private bucket: string;
  private publicUrl: string;

  constructor(
    private configService: ConfigService,
    @InjectRepository(UserEntity)
    private userRepository: Repository<UserEntity>,
  ) {
    this.s3 = createR2Client(this.configService);
    this.bucket = requireConfig(this.configService, "R2_BUCKET_NAME");
    this.publicUrl = requireConfig(this.configService, "R2_PUBLIC_URL");
    this.logger.log("R2 storage client initialized successfully");
  }

  private async validateUser(uid: number): Promise<UserEntity> {
    this.logger.log(`Validating user with uid: ${uid}`);

    const user = await this.userRepository.findOne({ where: { uid } });

    if (!user) {
      this.logger.warn(`User not found with uid: ${uid}`);
      throw new NotFoundException(`User with uid ${uid} not found`);
    }

    this.logger.log(`User validation successful for uid: ${uid}`);
    return user;
  }

  private validateFile(file: Express.Multer.File): void {
    if (!file) {
      this.logger.warn("No file provided in upload request");
      throw new BadRequestException("File is required");
    }

    if (!file.buffer || file.buffer.length === 0) {
      this.logger.warn("Empty file provided in upload request");
      throw new BadRequestException("File cannot be empty");
    }

    this.logger.log(
      `File validation successful: ${file.originalname}, size: ${file.size}, type: ${file.mimetype}`,
    );
  }

  async uploadFile(file: Express.Multer.File, uid: number) {
    this.logger.log(`Starting file upload for user uid: ${uid}`);

    try {
      await this.validateUser(uid);

      this.validateFile(file);

      const fileName = `${file.originalname.replace(/[^a-zA-Z0-9.-]/g, "_")}`;
      const path = `files/saved/${uid}/${fileName}`;

      const params = {
        Bucket: this.bucket,
        Key: path,
        Body: file.buffer,
        ContentType: file.mimetype,
        Metadata: {
          "uploaded-by": uid.toString(),
          "original-name": file.originalname,
          "upload-date": new Date().toISOString(),
        },
      };

      this.logger.log(`Uploading file to R2: ${path}`);
      await this.s3.send(new PutObjectCommand(params));

      const result = {
        path,
        url: `${this.publicUrl}/${path}`,
        originalName: file.originalname,
        size: file.size,
        mimetype: file.mimetype,
        uploadedAt: new Date(),
      };

      this.logger.log(`File uploaded successfully for user ${uid}: ${path}`);
      return result;
    } catch (error) {
      this.logger.error(`Error uploading file for user ${uid}:`, error.stack);

      if (
        error instanceof NotFoundException ||
        error instanceof BadRequestException
      ) {
        throw error;
      }

      throw new InternalServerErrorException(
        "Failed to upload file to storage",
      );
    }
  }

  async uploadBuffer(path: string, body: Buffer, contentType: string) {
    await this.s3.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: path,
        Body: body,
        ContentType: contentType,
      }),
    );
    this.logger.log(`Stored generated file in R2: ${path}`);
    return { path, url: `${this.publicUrl}/${path}` };
  }

  async deleteFile(filePath: string, uid: number) {
    this.logger.log(`Starting file deletion: ${filePath} for user ${uid}`);

    try {
      await this.validateUser(uid);
      const checkParams = {
        Bucket: this.bucket,
        Key: filePath,
      };

      try {
        await this.s3.send(new GetObjectCommand(checkParams));
      } catch (error) {
        if (error.name === "NoSuchKey") {
          this.logger.warn(`File not found: ${filePath}`);
          throw new NotFoundException(`File not found: ${filePath}`);
        }
        throw error;
      }

      const deleteParams = {
        Bucket: this.bucket,
        Key: filePath,
      };

      await this.s3.send(new DeleteObjectCommand(deleteParams));

      this.logger.log(`File deleted successfully: ${filePath}`);
      return { message: "File deleted successfully", filePath };
    } catch (error) {
      this.logger.error(`Error deleting file ${filePath}:`, error.stack);

      if (error instanceof NotFoundException) {
        throw error;
      }

      throw new InternalServerErrorException(
        "Failed to delete file from storage",
      );
    }
  }

  async getFileInfo(filePath: string, uid: number) {
    this.logger.log(`Getting file info: ${filePath} for user ${uid}`);

    try {
      await this.validateUser(uid);

      const params = {
        Bucket: this.bucket,
        Key: filePath,
      };

      const result = await this.s3.send(new GetObjectCommand(params));

      const fileInfo = {
        path: filePath,
        url: `${this.publicUrl}/${filePath}`,
        size: result.ContentLength,
        lastModified: result.LastModified,
        contentType: result.ContentType,
        metadata: result.Metadata,
      };

      this.logger.log(`File info retrieved successfully: ${filePath}`);
      return fileInfo;
    } catch (error) {
      this.logger.error(`Error getting file info ${filePath}:`, error.stack);

      if (error.name === "NoSuchKey") {
        throw new NotFoundException(`File not found: ${filePath}`);
      }

      throw new InternalServerErrorException(
        "Failed to retrieve file information",
      );
    }
  }
}
