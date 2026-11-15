import { Global, Module } from "@nestjs/common";
import { BackendLogsService } from "./backend-logs.service";
import { DdbService } from "./ddb.service";
import { S3Service } from "./s3.service";

@Global()
@Module({
  providers: [DdbService, S3Service, BackendLogsService],
  exports: [DdbService, S3Service, BackendLogsService],
})
export class SharedModule {}
