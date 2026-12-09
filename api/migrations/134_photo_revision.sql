-- An album photo saved over in the editor: the same key, new bytes.
--
-- "Save" in the photo editor puts the edited JPEG in the original's place
-- (src/storage/photo-replace.service.ts). The key stays, so its comments,
-- picks, links and section follow, and the original is deleted at once: the
-- owner chose no way back.
--
-- What it breaks is caching. Every link to a photo is signed to stay the same
-- string for hours (signingWindowFor in storage.config.ts), and the copies it
-- points at are served as immutable, so a browser, a phone or Cloudflare would
-- go on showing the old picture under the old link. The revision goes into
-- the link (StorageService.mediaUrl, MediaLinkService.displaySources): 0 for
-- every photo that was never replaced, which leaves their links as they are.
--
-- Additive only. An older image neither reads nor writes it, and goes back to
-- links without it.
set local lock_timeout = '5s';

alter table user_files
  add column if not exists revision integer not null default 0;
