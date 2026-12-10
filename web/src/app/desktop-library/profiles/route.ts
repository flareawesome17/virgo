/**
 * Profiles people bring (photo-edit/user-profiles.ts), kept on this computer
 * as the files came: GET lists them, or with ?name= sends one's file for the
 * page to bake; POST takes a file (its name in X-Virgo-File-Name) and keeps it
 * once it reads; DELETE ?name= forgets one.
 */
import { removeUserProfile, saveUserProfile, userProfileFile, userProfiles } from '@/lib/library/catalog';
import { jsonError, NO_STORE, refusal } from '@/lib/library/guard';
import { MAX_PROFILE_BYTES, ProfileUnreadable, profileName, readProfile } from '@/lib/photo-edit/user-profiles';

export const dynamic = 'force-dynamic';

export async function GET(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const name = new URL(request.url).searchParams.get('name');
  if (name === null) return Response.json({ profiles: userProfiles() }, { headers: NO_STORE });
  const file = userProfileFile(name);
  if (!file) return jsonError(404, 'There’s no profile by that name.');
  return new Response(file as Uint8Array<ArrayBuffer>, { headers: { ...NO_STORE, 'Content-Type': 'application/octet-stream' } });
}

export async function POST(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const length = Number(request.headers.get('content-length'));
  if (length > MAX_PROFILE_BYTES) return jsonError(413, 'This file is too large to be a profile.');
  let fileName = '';
  try {
    fileName = decodeURIComponent(request.headers.get('x-virgo-file-name') ?? '');
  } catch {
    return jsonError(400, 'That file’s name can’t be read.');
  }
  const bytes = new Uint8Array(await request.arrayBuffer());
  try {
    const { info } = readProfile(fileName, bytes);
    const name = profileName(info, fileName);
    saveUserProfile(name, info.kind, info.camera, fileName.replace(/^.*[\\/]/, ''), bytes);
    return Response.json({ profile: userProfiles().find((p) => p.name.toLowerCase() === name.toLowerCase()) }, { headers: NO_STORE });
  } catch (error) {
    if (error instanceof ProfileUnreadable) return jsonError(400, error.message);
    throw error;
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const refused = refusal(request);
  if (refused) return refused;
  const name = new URL(request.url).searchParams.get('name');
  if (!name || !removeUserProfile(name)) return jsonError(404, 'There’s no profile by that name.');
  return new Response(null, { status: 204, headers: NO_STORE });
}
