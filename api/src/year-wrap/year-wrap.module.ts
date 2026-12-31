import { Module } from '@nestjs/common';
import { ShowcasesModule } from '../showcases/showcases.module';
import { StorageModule } from '../storage/storage.module';
import { YearWrapController } from './year-wrap.controller';
import { YearWrapService } from './year-wrap.service';

@Module({
  imports: [StorageModule, ShowcasesModule],
  controllers: [YearWrapController],
  providers: [YearWrapService],
})
export class YearWrapModule {}
