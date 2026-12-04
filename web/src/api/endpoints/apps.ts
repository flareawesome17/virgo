import { api } from '../client';

/**
 * What an installed app and the download page tell the API about themselves,
 * for the console's install and download counts. Nothing here names an
 * account: the install id is a random UUID the app made for itself.
 */
export interface InstallReport {
  installId: string;
  platform: 'ios' | 'android' | 'windows' | 'macos';
  version?: string;
  build?: string;
  runtimeVersion?: string;
}

export const appsApi = {
  reportInstall(report: InstallReport): Promise<void> {
    return api.post<void>('/apps/installs', { body: report, anonymous: true });
  },

  reportDownloadClick(platform: 'android' | 'windows' | 'macos', filename?: string): Promise<void> {
    return api.post<void>('/apps/download-clicks', {
      body: { platform, filename },
      anonymous: true,
    });
  },
};
