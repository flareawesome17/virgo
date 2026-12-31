import { Text } from 'react-native';
import { ChoiceChip, ChoiceChips } from '@/components/Form';
import { LoadFailed } from '@/components/LoadFailed';
import { useRoles } from '@/src/hooks';

/**
 * Picks what someone does on a shoot.
 *
 * Chips rather than a list of switches: holding several is normal — a
 * photographer who also cuts the same-day edit holds both — and a control
 * where that reads as an exception gets filled in wrong.
 *
 * Shared by the profile editor, the prompt shown to accounts that predate
 * roles, and the Nearby filter, so all three offer exactly the same thing.
 */
export function RolePicker({
  selected,
  onChange,
  /** Renders counts beside each role, e.g. how many are nearby. */
  counts,
  disabled,
}: {
  selected: string[];
  onChange: (roles: string[]) => void;
  counts?: Record<string, number>;
  disabled?: boolean;
}) {
  const { roles, isLoading, loadFailed, refetch } = useRoles();

  if (loadFailed && roles.length === 0) {
    return <LoadFailed inline what="the roles" onRetry={() => void refetch()} />;
  }

  if (isLoading && roles.length === 0) {
    return <Text className="text-muted-foreground text-meta">Loading roles…</Text>;
  }

  const toggle = (role: string) =>
    onChange(
      selected.includes(role)
        ? selected.filter((r) => r !== role)
        : [...selected, role],
    );

  return (
    <ChoiceChips>
      {roles.map((role) => (
        <ChoiceChip
          key={role}
          multiple
          label={role}
          selected={selected.includes(role)}
          count={counts === undefined ? undefined : (counts[role] ?? 0)}
          disabled={disabled}
          onPress={() => toggle(role)}
        />
      ))}
    </ChoiceChips>
  );
}
