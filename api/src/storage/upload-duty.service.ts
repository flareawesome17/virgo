import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { WorkerDuty } from './worker-duty';

/**
 * Says every few seconds that this upload worker is there, for the alert when
 * one is gone (MediaAlertsService).
 *
 * In a worker's process alone. The API does not look for these as it does for
 * the other two kinds: whoever a request reaches answers it, and the balancer
 * decides who that is.
 */
@Injectable()
export class UploadDutyService extends WorkerDuty {
  constructor(db: DatabaseService) {
    super(
      db,
      'upload_workers',
      {
        worker: 'Upload worker',
        doing: 'taking uploads',
        doneHere: 'uploads are signed and recorded',
        work: 'uploads',
      },
      true,
    );
  }
}
