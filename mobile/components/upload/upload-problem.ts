import { isDeveloperText } from '@/src/lib/say-error';
import type { UploadTask } from '@/src/providers/UploadProvider';

/**
 * Why a file did not upload, for the person whose file it is. The queue keeps
 * whatever it was given, and that is sometimes an exception's own words.
 */
export function uploadProblem(task: Pick<UploadTask, 'error'>): string {
  return task.error && !isDeveloperText(task.error) ? task.error : 'This file did not upload.';
}
