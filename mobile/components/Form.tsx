import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { ChevronRightIcon, CircleAlertIcon, CloudOffIcon, RotateCwIcon, type LucideIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { useTheme } from '@/src/hooks';
import { AppSwitch } from '@/components/AppSwitch';
import { Button, TextButton } from '@/components/Button';
import { useCaret } from '@/components/caret';
import { SectionHeading } from '@/components/SectionHeading';
import { PALETTES } from '@/theme';
import { useFooterInset, useKeyboardReveal } from '@/components/KeyboardForm';
import { fieldBlurred, fieldFocused } from '@/src/lib/keyboard';
import { INK_ROOM } from '@/src/lib/ink-room';
import { announce } from '@/src/lib/announce';
import { sayError } from '@/src/lib/say-error';

cssInterop(ChevronRightIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * The parts every form is made of.
 *
 * Each form drew its own: a label in small capitals here and in bold there, a
 * field on a shadow with large corners or flat with small ones, placeholder
 * text in three greys, the chosen chip in the button's own terracotta, and a
 * Cancel beside the X that already closed the form. These are the one set.
 *
 *   FormField    a label, what it labels, and a line under it
 *   FormInput    the text field: a hairline, terracotta while typed in
 *   ChoiceChip   one of several; the chosen one is dark, never terracotta
 *   FormCard     rows that open something (FormRow) or switch (FormSwitchRow)
 *   FormSection  a titled group of the above
 *   FormFooter   the one filled button, pinned to the bottom
 */

/**
 * Placeholder text, in the theme's quiet ink. One grey, not three, and one
 * dark enough to read: the lighter grey it had was 3:1 on the field.
 */
export function usePlaceholderColor(): string {
  const { isDark } = useTheme();
  return (isDark ? PALETTES.dark : PALETTES.light).mutedForeground;
}

export function FormLabel({ children, optional }: { children: ReactNode; optional?: boolean }) {
  return (
    <Text textBreakStrategy="simple" className="text-foreground text-body font-semibold">
      {children}
      {optional ? <Text className="text-muted-foreground font-normal"> optional</Text> : null}
      {INK_ROOM}
    </Text>
  );
}

/**
 * A line under a field: what it is for, or, in red, what is wrong with it.
 *
 * When it says what is wrong it is also read out — "Category. Pick a
 * category." — because on an iPhone a red line appearing was silent: the live
 * region it had is Android only.
 */
export function FormHint({ children, wrong, field }: { children: ReactNode; wrong?: boolean; field?: string }) {
  const words = typeof children === 'string' ? children : null;
  useEffect(() => {
    if (wrong && words) announce(field ? `${field}. ${words}` : words);
  }, [wrong, words, field]);
  return (
    <View className="flex-row items-start gap-1.5">
      {wrong ? <WrongMark /> : null}
      <Text className={`flex-1 text-meta ${wrong ? 'text-destructive' : 'text-muted-foreground'}`}>{children}</Text>
    </View>
  );
}

/** The small (!) before a field's error, so red is not the only sign. */
function WrongMark() {
  const { isDark } = useTheme();
  return (
    <View style={{ marginTop: 1 }}>
      <CircleAlertIcon size={16} color={(isDark ? PALETTES.dark : PALETTES.light).destructive} />
    </View>
  );
}

/** What the field inside is called: a FormInput reads it out without being told. */
const FieldName = createContext<string | undefined>(undefined);

export function FormField({
  label,
  optional,
  hint,
  wrong,
  children,
}: {
  label: string;
  optional?: boolean;
  /** Under the field. With `wrong`, it is the sentence that says what is. */
  hint?: ReactNode;
  wrong?: boolean;
  children: ReactNode;
}) {
  return (
    <View className="gap-2">
      <FormLabel optional={optional}>{label}</FormLabel>
      <FieldName.Provider value={label}>{children}</FieldName.Provider>
      {hint ? (
        <FormHint wrong={wrong} field={label}>
          {hint}
        </FormHint>
      ) : null}
    </View>
  );
}

/**
 * The text field.
 *
 * Flat on the page with a hairline, so it reads as a place to type rather
 * than a card to tap; the hairline turns terracotta while it has the
 * keyboard, and red when what is in it is wrong. 52 points high, 16 point
 * text: iOS zooms the page for anything smaller.
 */
export function FormInput({
  wrong,
  lead,
  multiline,
  minHeight = 96,
  onFocus,
  onBlur,
  onContentSizeChange,
  style,
  ...props
}: TextInputProps & {
  wrong?: boolean;
  /** Before the text: a peso sign, a glyph. */
  lead?: ReactNode;
  /** For a multiline field. */
  minHeight?: number;
}) {
  const caret = useCaret();
  const [focused, setFocused] = useState(false);
  const placeholder = usePlaceholderColor();
  const name = useContext(FieldName);
  // Inside a KeyboardFrame: kept above the keyboard while typed in.
  const keyboard = useKeyboardReveal();
  return (
    <View
      className={`flex-row gap-2.5 px-4 rounded-[14px] bg-card ${multiline ? 'items-start' : 'items-center'} ${
        wrong ? 'border-[1.5px] border-destructive' : focused ? 'border-[1.5px] border-primary' : 'border border-input'
      }`}
      style={{ minHeight: multiline ? minHeight : 52 }}
    >
      {lead}
      <TextInput
        {...caret}
        placeholderTextColor={placeholder}
        multiline={multiline}
        textAlignVertical={multiline ? 'top' : 'center'}
        accessibilityLabel={name}
        {...props}
        onFocus={(event) => {
          setFocused(true);
          fieldFocused(props.keyboardType);
          keyboard.onFocus?.(event);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          fieldBlurred();
          onBlur?.(event);
        }}
        onContentSizeChange={(event) => {
          // A note's new line can drop below the keyboard as it is typed.
          if (multiline && focused) keyboard.onGrow?.();
          onContentSizeChange?.(event);
        }}
        className="flex-1 min-w-0 text-foreground text-control"
        style={[{ paddingVertical: multiline ? 14 : 0, minHeight: multiline ? minHeight - 2 : 50 }, style]}
      />
    </View>
  );
}

/**
 * One choice among several, or one of several that can each be on.
 *
 * Dark when chosen. Terracotta is the button's, and a row of chips with one in
 * terracotta put a second "do this" on the screen above the real one.
 */
export function ChoiceChip({
  label,
  selected,
  onPress,
  icon: Icon,
  count,
  disabled,
  multiple,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  icon?: LucideIcon;
  /** How many there are of it, after its name. None, and the name is greyed with it. */
  count?: number;
  disabled?: boolean;
  /** Several can be on at once: announced as a checkbox, not a radio. */
  multiple?: boolean;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      // 40 to look at, 44 to touch.
      hitSlop={{ top: 2, bottom: 2 }}
      accessibilityRole={multiple ? 'checkbox' : 'radio'}
      accessibilityLabel={count === undefined ? label : `${label}, ${count}`}
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      className={`min-h-[40px] px-4 rounded-full flex-row items-center gap-1.5 active:opacity-60 ${
        selected ? 'bg-foreground' : 'bg-muted'
      } ${disabled ? 'opacity-50' : ''}`}
    >
      {Icon ? <Icon size={15} color={selected ? palette.background : palette.foreground} /> : null}
      <Text className={`text-body font-semibold ${selected ? 'text-background' : count === 0 ? 'text-muted-foreground' : 'text-foreground'}`}>
        {label}
        {INK_ROOM}
      </Text>
      {count !== undefined ? (
        <Text className={`text-meta ${selected ? 'text-background' : 'text-muted-foreground'}`}>{count}</Text>
      ) : null}
    </Pressable>
  );
}

export function ChoiceChips({ children }: { children: ReactNode }) {
  return <View className="flex-row flex-wrap gap-2">{children}</View>;
}

/** The card that holds a form's rows. */
export function FormCard({ children }: { children: ReactNode }) {
  return <View className="rounded-[20px] border border-border/40 bg-card overflow-hidden">{children}</View>;
}

const ROW = 'min-h-[52px] flex-row items-center gap-3 px-4 py-2';

/**
 * A row that opens something: a date, a workspace, a receipt. What is chosen
 * sits on the right; nothing chosen yet is said in grey.
 */
export function FormRow({
  icon: Icon,
  label,
  value,
  empty,
  first,
  onPress,
  trailing,
  accessibilityHint,
}: {
  icon?: LucideIcon;
  label: string;
  value?: string;
  /** `value` is a prompt ("Nobody yet"), not a choice. */
  empty?: boolean;
  first?: boolean;
  onPress?: () => void;
  /** After the value, in place of the chevron. */
  trailing?: ReactNode;
  accessibilityHint?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  const look = `${ROW} ${first ? '' : 'border-t border-border/40'}`;
  const said = `${label}${value ? `, ${value}` : ''}`;
  const parts = (
    <>
      {Icon ? <Icon size={20} color={palette.secondaryForeground} /> : null}
      <Text textBreakStrategy="simple" className="text-foreground text-body font-semibold">
        {label}
      </Text>
      <Text
        className={`flex-1 text-right text-body ${empty ? 'text-muted-foreground' : 'text-foreground'}`}
        // Two, so that at a large text size a long name is not all dots.
        numberOfLines={2}
      >
        {value}
      </Text>
      {trailing ?? (onPress ? <ChevronRightIcon size={16} className="text-muted-foreground" /> : null)}
    </>
  );

  // A plain fact, as in ListRow: not a button that is turned off.
  if (!onPress) {
    return (
      <View accessible={!trailing} accessibilityLabel={trailing ? undefined : said} className={look}>
        {parts}
      </View>
    );
  }

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityHint={accessibilityHint}
      className={`${look} active:opacity-60`}
    >
      {parts}
    </Pressable>
  );
}

/** A row that is on or off. */
export function FormSwitchRow({
  icon: Icon,
  label,
  value,
  onValueChange,
  first,
  disabled,
  busy,
  hint,
}: {
  icon?: LucideIcon;
  label: string;
  value: boolean;
  onValueChange: (next: boolean) => void;
  first?: boolean;
  disabled?: boolean;
  /**
   * Being read or changed: a spinner stands where the switch was. The switch
   * keeps its place unseen, so the words beside it do not wrap again and the
   * row does not move.
   */
  busy?: boolean;
  /** What turning it on does, in a line under the label. */
  hint?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  return (
    <View className={`${ROW} ${first ? '' : 'border-t border-border/40'}`}>
      {Icon ? <Icon size={20} color={palette.secondaryForeground} /> : null}
      {hint ? (
        <View className="flex-1">
          <Text className="text-foreground text-body font-semibold">{label}</Text>
          <Text className="text-muted-foreground text-meta">{hint}</Text>
        </View>
      ) : (
        <Text className="flex-1 text-foreground text-body font-semibold">{label}</Text>
      )}
      <View>
        <View
          style={busy ? { opacity: 0 } : undefined}
          accessibilityElementsHidden={busy}
          importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}
        >
          <AppSwitch
            value={value}
            onValueChange={onValueChange}
            disabled={disabled || busy}
            accessibilityLabel={label}
          />
        </View>
        {busy ? (
          <View className="absolute inset-0 items-end justify-center">
            <ActivityIndicator size="small" color={palette.mutedForeground} accessibilityLabel={`${label}, loading`} />
          </View>
        ) : null}
      </View>
    </View>
  );
}

/**
 * Something the form has to say before it can be filled in: a plan's limit
 * reached. One quiet card with the fact in bold and, where there is one, the
 * way out as a word on the right. It was an amber block with an amber button.
 */
export function FormNotice({
  title,
  body,
  action,
  tone = 'quiet',
  icon: Icon,
}: {
  title: string;
  body: string;
  action?: { label: string; onPress: () => void; icon?: LucideIcon };
  /** 'error': the save itself failed. Red-tinted, read out, its way out a button. */
  tone?: 'quiet' | 'error';
  icon?: LucideIcon;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? PALETTES.dark : PALETTES.light;
  useEffect(() => {
    if (tone === 'error') announce(`${title}. ${body}`);
  }, [tone, title, body]);
  if (tone === 'error') {
    return (
      <View
        className="flex-row items-start gap-3 rounded-[14px] bg-destructive/10 p-4"
        accessibilityRole="alert"
      >
        {Icon ? <Icon size={20} color={palette.destructive} /> : null}
        <View className="flex-1 gap-0.5">
          <Text className="text-foreground text-body font-bold">{title}</Text>
          <Text className="text-secondary-foreground text-body">{body}</Text>
          {action ? (
            <Button size="sm" tone="quiet" label={action.label} icon={action.icon} onPress={action.onPress} className="self-start mt-2" />
          ) : null}
        </View>
      </View>
    );
  }
  // Quiet with an icon (boards 271, 276): a note about where you are, on the
  // muted ground, rather than a card that reads as content.
  return (
    <View
      className={`flex-row items-start gap-3 rounded-[14px] p-4 ${Icon ? 'bg-muted' : 'border border-border/40 bg-card'}`}
      accessibilityRole="alert"
    >
      {Icon ? <Icon size={20} color={palette.primary} /> : null}
      <View className="flex-1 gap-0.5">
        <Text className="text-foreground text-body font-semibold">{title}</Text>
        <Text className="text-muted-foreground text-meta">{body}</Text>
      </View>
      {action ? (
        <TextButton label={action.label} icon={action.icon} onPress={action.onPress} className="-my-2" />
      ) : null}
    </View>
  );
}

/** The app's line for a failure, less its claim that nothing was changed. */
function withoutNothing(line: string): string {
  return line
    .replace(', so nothing was changed.', '.')
    .replace(/\s*Nothing was changed\.\s*/g, ' ')
    .trim();
}

/**
 * Why a form's save failed, said where you are (boards 262, 263).
 *
 * It was an alert with the server's words — "Request failed (409)" — and an
 * OK that put you back on a form that showed nothing wrong. Now the form says
 * it above its button, in the app's one wording (src/lib/say-error.ts), and
 * always says that what you typed is still there. Put it last in the form's
 * scroller, or in FormFooter's `notice`.
 */
export function FormSaveError({
  error,
  title,
  thing,
  onReload,
  unsure,
  partly,
}: {
  error: unknown;
  /** What failed, as a failure: "Couldn't save". */
  title: string;
  /** "workspace": "Someone changed this workspace first". */
  thing?: string;
  /** For a conflict: fetch theirs again. */
  onReload?: () => void;
  /**
   * The error says "couldn't reach the server" for a timeout too (useAuth's
   * do), so it cannot be promised that nothing was saved.
   */
  unsure?: boolean;
  /**
   * What did go through before it failed, when a save is more than one step:
   * "The role was saved, but not the albums." Takes the place of saying that
   * nothing was.
   */
  partly?: string;
}) {
  const said = sayError(error, title);
  if (partly) {
    const why = said.kind === 'offline' ? 'Check your connection and try again.' : withoutNothing(said.message);
    return (
      <FormNotice
        tone="error"
        icon={said.kind === 'offline' || said.kind === 'timeout' ? CloudOffIcon : CircleAlertIcon}
        title={said.title}
        body={`${partly} ${why} What you chose stays here.`}
      />
    );
  }
  if (said.kind === 'offline') {
    return (
      <FormNotice
        tone="error"
        icon={CloudOffIcon}
        title="No connection"
        body={
          unsure
            ? 'Check your connection. It may have gone through, so check before you try again.'
            : 'Nothing was saved yet. Your words are still here — try again when you’re back online.'
        }
      />
    );
  }
  if (said.kind === 'conflict') {
    return (
      <FormNotice
        tone="error"
        icon={CircleAlertIcon}
        title={thing ? `Someone changed this ${thing} first` : said.title}
        body={`Your change wasn’t saved. ${onReload ? 'Reload to see theirs, then make yours again. ' : ''}What you typed stays here.`}
        action={onReload ? { label: 'Reload', onPress: onReload, icon: RotateCwIcon } : undefined}
      />
    );
  }
  return (
    <FormNotice
      tone="error"
      icon={said.kind === 'timeout' ? CloudOffIcon : CircleAlertIcon}
      title={said.title}
      body={said.kind === 'timeout' ? said.message : `${said.message} What you typed stays here.`.replace('Nothing was changed. What you typed', 'Nothing was saved, and what you typed')}
    />
  );
}

/** A titled group: "When", "Where it goes". */
export function FormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View className="gap-2.5">
      <SectionHeading>{title}</SectionHeading>
      {children}
    </View>
  );
}

/**
 * The one button, across the bottom of the form.
 *
 * In the layout, under the scroller, not floating over it: the last field is
 * never under the button, and the keyboard lifts both. There is no Cancel
 * beside it. The X in the header closes the form, and asks first when
 * something has been typed.
 */
export function FormFooter({
  label,
  onPress,
  disabled,
  busy,
  note,
  notice,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  /** Above the button: what is still missing, or what happens next. */
  note?: string;
  /** Above that: why the last save failed (FormSaveError), so it is never scrolled away. */
  notice?: ReactNode;
}) {
  const bottomInset = useFooterInset();
  return (
    <View
      className="px-5 pt-3 bg-background border-t border-border/40 gap-2"
      style={{ paddingBottom: Math.max(bottomInset, 12) }}
    >
      {notice}
      {note ? <Text className="text-muted-foreground text-meta text-center">{note}</Text> : null}
      <Button size="lg" label={label} onPress={onPress} disabled={disabled} busy={busy ? label : false} />
    </View>
  );
}
