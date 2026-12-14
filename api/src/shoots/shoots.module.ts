import { Module } from '@nestjs/common';
import { StorageModule } from '../storage/storage.module';
import { ShootsController } from './shoots.controller';
import { ShootsService } from './shoots.service';

/** Desktop Library shoots also edited on the phone. See migrations/136_shoot_shares.sql. */
@Module({
  imports: [StorageModule],
  controllers: [ShootsController],
  providers: [ShootsService],
})
export class ShootsModule {}
