import { Inject, Injectable, Optional } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { WorkerDuty } from './worker-duty';

/** Provided as true in a media worker's process, and nowhere else. */
export const IS_MEDIA_WORKER = Symbol('IS_MEDIA_WORKER');

/** Whether this process is the one making previews and films. See WorkerDuty. */
@Injectable()
export class MediaDutyService extends WorkerDuty {
  constructor(db: DatabaseService, @Optional() @Inject(IS_MEDIA_WORKER) isWorker?: boolean) {
    super(
      db,
      'media_workers',
      {
        worker: 'Media worker',
        doing: 'taking uploads',
        doneHere: 'previews and films are made',
        work: 'previews and films',
      },
      isWorker ?? false,
    );
  }
}
