import { Inject, Injectable, Optional } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { WorkerDuty } from './worker-duty';

/** Provided as true in a download worker's process, and nowhere else. */
export const IS_DOWNLOAD_WORKER = Symbol('IS_DOWNLOAD_WORKER');

/**
 * Whether this process is the one building zips. See WorkerDuty.
 *
 * Only building: a download that reaches a process is always sent by it. The
 * API is sent some when no worker answers the balancer.
 */
@Injectable()
export class DownloadDutyService extends WorkerDuty {
  constructor(db: DatabaseService, @Optional() @Inject(IS_DOWNLOAD_WORKER) isWorker?: boolean) {
    super(
      db,
      'download_workers',
      {
        worker: 'Download worker',
        doing: 'taking downloads',
        doneHere: 'zips are built',
        work: 'building zips',
      },
      isWorker ?? false,
    );
  }
}
