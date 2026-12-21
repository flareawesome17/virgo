'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import { Briefcase, ChevronRight, Loader2, MapPin, User, UserCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RolePicker } from '@/components/role-picker';
import { LocationField } from '@/components/location-field';
import type { AuthUser } from '@/api/types';
import { useAuth } from '@/hooks/useAuth';
import { LATER_DAYS, setupLeft, setupLeftLine, type SetupStep } from '@/lib/setup-left';

/**
 * Finish setting up on the web and in the desktop app (Round 6, board 308):
 * the same banner as the phone, in one line on Home, and the same short steps
 * as a dialog. What is missing is read from the profile the server sends, so
 * finishing on any device clears it on all of them. Later hides the banner
 * for three days in this browser. Nothing here ever blocks a page.
 *
 * Replaces the roles dialog older accounts got each session (roles-required).
 */

const LATER_MS = LATER_DAYS * 24 * 60 * 60 * 1000;
const laterKey = (userId: string) => `virgo.finishSetup.later.${userId}`;

// The dialog, opened from the banner or anywhere else. `opens` counts the
// openings, so the steps start afresh each time (they remount on it).
let dialogOpen = false;
let opens = 0;
const dialogListeners = new Set<() => void>();
function subscribeDialog(listener: () => void) {
  dialogListeners.add(listener);
  return () => {
    dialogListeners.delete(listener);
  };
}
export function openFinishSetup() {
  if (!dialogOpen) opens += 1;
  dialogOpen = true;
  dialogListeners.forEach((listener) => listener());
}
function closeFinishSetup() {
  dialogOpen = false;
  dialogListeners.forEach((listener) => listener());
}
function useDialogOpen() {
  return useSyncExternalStore(subscribeDialog, () => dialogOpen, () => false);
}
function useDialogOpens() {
  return useSyncExternalStore(subscribeDialog, () => opens, () => 0);
}

// Later, kept in localStorage and read as a store, so the banner updates the
// moment it is pressed or undone, and in other tabs through `storage`.
const laterListeners = new Set<() => void>();
function subscribeLater(listener: () => void) {
  laterListeners.add(listener);
  window.addEventListener('storage', listener);
  return () => {
    laterListeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}
function notifyLater() {
  laterListeners.forEach((listener) => listener());
}
function isLaterActive(userId: string): boolean {
  const until = readLater(userId);
  return until !== null && until > Date.now();
}
/**
 * Whether Later is hiding the banner; undefined while the page renders on
 * the server, where there is no localStorage, so the banner never flashes in
 * and out during hydration.
 */
function useLaterActive(userId: string | null): boolean | undefined {
  return useSyncExternalStore(
    subscribeLater,
    () => (userId ? isLaterActive(userId) : false),
    () => undefined,
  );
}

function readLater(userId: string): number | null {
  try {
    const raw = window.localStorage.getItem(laterKey(userId));
    const until = raw ? Date.parse(raw) : NaN;
    return Number.isFinite(until) ? until : null;
  } catch {
    return null;
  }
}

function writeLater(userId: string, until: number | null) {
  try {
    if (until === null) window.localStorage.removeItem(laterKey(userId));
    else window.localStorage.setItem(laterKey(userId), new Date(until).toISOString());
  } catch {
    // Storage refused (private mode): Later then lasts until the page reloads.
  }
}

/** "Finish setting up · 2 things left", Finish and Later, at the top of Home. */
export function FinishSetupBanner() {
  const { profile } = useAuth();
  const userId = profile?.id ?? null;
  const laterActive = useLaterActive(userId);

  const later = useCallback(() => {
    if (!userId) return;
    writeLater(userId, Date.now() + LATER_MS);
    notifyLater();
    toast(`We’ll remind you in ${LATER_DAYS} days.`, {
      action: {
        label: 'Undo',
        onClick: () => {
          writeLater(userId, null);
          notifyLater();
        },
      },
    });
  }, [userId]);

  const left = setupLeft(profile);
  if (!profile || left.length === 0 || laterActive !== false) return null;

  return (
    <section
      aria-label="Finish setting up"
      className="flex flex-wrap items-center gap-3.5 rounded-2xl border border-primary/25 bg-primary/10 px-4 py-3.5"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/15 text-primary">
        <UserCheck className="size-[18px]" />
      </span>
      <div className="min-w-[200px] flex-1">
        <h2 className="text-[15px] font-bold">Finish setting up</h2>
        <p className="text-[13px] text-muted-foreground">{setupLeftLine(left)}</p>
      </div>
      <Button onClick={openFinishSetup}>Finish</Button>
      <Button variant="ghost" onClick={later} title={`Hides this for ${LATER_DAYS} days`}>
        Later
      </Button>
    </section>
  );
}

const ROWS: Record<SetupStep, { title: string; body: string; Icon: typeof User }> = {
  name: { title: 'Your name', body: 'As clients and other photographers see it', Icon: User },
  roles: { title: 'What you do on a shoot', body: 'So jobs that need you find you', Icon: Briefcase },
  city: { title: 'Where you work', body: 'Your city and province. Never your street.', Icon: MapPin },
};

/** The steps, as one dialog that moves from the list to each step and back. */
export function FinishSetupDialog() {
  const open = useDialogOpen();
  const openings = useDialogOpens();
  const { profile } = useAuth();
  if (!profile) return null;

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? openFinishSetup() : closeFinishSetup())}>
      <DialogContent className="sm:max-w-md">
        {/* Remounted on each opening, so the steps start from the profile as
            it is then; a refresh while typing does not reset them. */}
        <FinishSetupSteps key={openings} profile={profile} />
      </DialogContent>
    </Dialog>
  );
}

function FinishSetupSteps({ profile }: { profile: AuthUser }) {
  const { updateProfile } = useAuth();
  const left = setupLeft(profile);
  const total = left.includes('name') ? 3 : 2;

  const [view, setView] = useState<'list' | SetupStep>(() => (left.length === 1 ? left[0] : 'list'));
  const [name, setName] = useState(profile.displayName ?? '');
  const [roles, setRoles] = useState<string[]>(profile.roles ?? []);
  const [city, setCity] = useState(profile.addressCity ?? '');
  const [province, setProvince] = useState(profile.addressProvince ?? '');

  const ready =
    view === 'name'
      ? !!name.trim()
      : view === 'roles'
        ? roles.length + (profile.customRoles ?? []).length > 0
        : view === 'city'
          ? city.trim().length >= 2 && province.trim().length >= 2
          : false;

  const save = (step: SetupStep) => {
    if (!ready || updateProfile.isPending) return;
    const input =
      step === 'name'
        ? { displayName: name.trim() }
        : step === 'roles'
          ? { roles }
          : { addressCity: city.trim(), addressProvince: province.trim(), addressCountry: 'PH' };
    updateProfile.mutate(input, {
      onSuccess: (updated) => {
        const stillLeft = setupLeft(updated);
        if (stillLeft.length === 0) {
          closeFinishSetup();
          toast.success('You’re all set up');
          return;
        }
        setView(stillLeft.length === 1 ? stillLeft[0] : 'list');
      },
      onError: (err: Error) => toast.error('That did not save', { description: err.message }),
    });
  };

  const saveButton = (step: SetupStep) => (
    <Button className="w-full" disabled={!ready || updateProfile.isPending} onClick={() => save(step)}>
      {updateProfile.isPending && <Loader2 className="size-4 animate-spin" />}
      Save
    </Button>
  );

  return (
    <>
        {view === 'list' ? (
          <>
            <DialogHeader>
              <DialogTitle>Finish setting up</DialogTitle>
              <DialogDescription>
                {total - left.length} of {total} done
              </DialogDescription>
            </DialogHeader>
            <div className="divide-y divide-border/60">
              {left.map((step) => {
                const { title, body, Icon } = ROWS[step];
                return (
                  <button
                    key={step}
                    type="button"
                    onClick={() => setView(step)}
                    className="flex min-h-16 w-full items-center gap-3 text-left hover:opacity-80"
                  >
                    <span className="grid size-8 place-items-center rounded-lg bg-primary/10 text-primary">
                      <Icon className="size-4" />
                    </span>
                    <span className="flex-1">
                      <span className="block text-sm font-semibold">{title}</span>
                      <span className="block text-xs text-muted-foreground">{body}</span>
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                );
              })}
            </div>
          </>
        ) : null}

        {view === 'name' ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>What should we call you?</DialogTitle>
              <DialogDescription>Apple kept your name private. Clients see this on your albums.</DialogDescription>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="finish-name">Your name</Label>
              <Input id="finish-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="name" />
            </div>
            {saveButton('name')}
          </div>
        ) : null}

        {view === 'roles' ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>What do you do on a shoot?</DialogTitle>
              <DialogDescription>Pick everything you do. You can change it in Settings.</DialogDescription>
            </DialogHeader>
            <RolePicker selected={roles} onChange={setRoles} />
            {saveButton('roles')}
          </div>
        ) : null}

        {view === 'city' ? (
          <div className="space-y-4">
            <DialogHeader>
              <DialogTitle>Where do you work?</DialogTitle>
            </DialogHeader>
            <div className="space-y-1.5">
              <Label htmlFor="finish-city">City or municipality</Label>
              <LocationField id="finish-city" value={city} onChange={setCity} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="finish-province">Province</Label>
              <Input id="finish-province" value={province} onChange={(e) => setProvince(e.target.value)} placeholder="Cebu" maxLength={120} />
              <p className="text-xs text-muted-foreground">
                Your profile shows the city. Nearby uses it to place you. Virgo doesn&rsquo;t ask for your street.
              </p>
            </div>
            {saveButton('city')}
          </div>
        ) : null}
    </>
  );
}
