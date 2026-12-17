// The sheets Team Finance opens — the phone's ports of
// components/finance/RequestDetailSheet, CreateRequestSheet, PaymentsFilterSheet
// and the Set balance sheet in app/my-team/finance/page.tsx.
//
// Every read and write goes through lib/team-finance.ts (the same calls the
// web makes to /api/finance/*), so nothing here decides who may do what — the
// routes do. Two things differ from the web on purpose:
//
//   • The screenshot on a new request comes from the photo library
//     (expo-image-picker — a native module, so builds from 0.2.0 on).
//   • Paying is not a sheet of its own: Stripe's PaymentSheet is the card
//     form, so the Pay button hands straight to it (see app/finance.tsx).

import { useEffect, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';

import { fmtDate } from '@/lib/settle-payments';
import { feeOnTop, PAYMENT_FEE_ENABLED } from '@/lib/payment-fee';
import {
  afterAction,
  createRequest,
  failed,
  KIND_LABEL,
  MAX_REQUEST_PENCE,
  MIN_REQUEST_PENCE,
  owes,
  pounds,
  requestAction,
  setTrackedBalance,
  type FinanceFilter,
  type FinanceRequest,
  type RequestAction,
  type RequestMember,
  type PhoneFile,
  type SquadMember,
} from '@/lib/team-finance';
import * as ImagePicker from 'expo-image-picker';
import { DatePicker } from '~/components/date-time-pickers';
import { fonts, radius } from '~/theme';
import { useTheme } from '~/use-theme';

type Theme = ReturnType<typeof useTheme>;

// What /api/finance/requests accepts for a screenshot.
const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_IMAGE_BYTES = 5 * 1024 * 1024;

// ── The sheet itself ──────────────────────────────────────────────────
export function Sheet({
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <Pressable style={styles.scrim} onPress={onClose}>
          {/* Swallows taps so one on the sheet doesn't reach the scrim. */}
          <Pressable style={styles.sheet} onPress={() => {}}>
            <View style={styles.handle} />
            <View style={styles.header}>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.title} numberOfLines={2}>{title}</Text>
                {!!subtitle && <Text style={styles.subtitle}>{subtitle}</Text>}
              </View>
              <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close">
                <Ionicons name="close" size={22} color={theme.textSecondary} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={{ gap: 14, paddingBottom: 6 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
            {footer && <View style={{ paddingTop: 12 }}>{footer}</View>}
          </Pressable>
        </Pressable>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function Tick({ on, theme }: { on: boolean; theme: Theme }) {
  return (
    <View
      style={{
        width: 20,
        height: 20,
        borderRadius: 10,
        borderWidth: 2,
        borderColor: on ? theme.accent : theme.border,
        backgroundColor: on ? theme.accent : 'transparent',
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      {on && <Ionicons name="checkmark" size={12} color="#fff" />}
    </View>
  );
}

/** A tick row — who a request goes to, who shared a game. */
export function PickRow({ label, on, onPress }: { label: string; on: boolean; onPress: () => void }) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  return (
    <Pressable onPress={onPress} accessibilityRole="checkbox" accessibilityState={{ checked: on }} style={styles.pickRow}>
      <Tick on={on} theme={theme} />
      <Text style={styles.pickText} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

function sentOn(iso: string): string {
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

// ── One payment request ───────────────────────────────────────────────
// Everyone sees what it is for and where they stand on it. A leader also gets
// the payment status of everyone it was sent to — tick someone off who paid in
// cash, take a mistaken tick back, remind, or drop a player added by mistake.
// A payment made by card can't be unticked: that money arrived.
export function RequestDetailSheet({
  request: loaded,
  isLeader,
  userId,
  canPayByCard,
  cardBlockedReason,
  paying,
  saveCardSlot,
  onClose,
  onChanged,
  onPay,
}: {
  request: FinanceRequest;
  isLeader: boolean;
  userId: string;
  /** The team's linked account can take a card payment. */
  canPayByCard: boolean;
  cardBlockedReason: string;
  /** A card payment for this request is in progress. */
  paying: boolean;
  /** "Save this card", when it is on offer. */
  saveCardSlot?: ReactNode;
  onClose: () => void;
  /** Something was written — reload the dashboard. */
  onChanged: () => void | Promise<void>;
  onPay: (r: FinanceRequest) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // What the last action did, shown at once; the dashboard's reload replaces it.
  const [request, setRequest] = useState<FinanceRequest>(loaded);
  useEffect(() => setRequest(loaded), [loaded]);

  const act = async (action: RequestAction, playerId?: string) => {
    setBusy(`${action}:${playerId ?? ''}`);
    setError(null);
    const res = await requestAction(request.id, action, playerId);
    setBusy(null);
    if (failed(res)) {
      setError(res.error);
      return;
    }
    if (action === 'cancel') {
      onClose();
      void onChanged();
      return;
    }
    setRequest((r) => afterAction(r, action, playerId));
    void onChanged();
  };

  const mineOwes = owes(request.mine);
  const anyBusy = busy !== null;

  const memberRow = (m: RequestMember) => {
    const owed = owes(m);
    const isBusy = (a: RequestAction) => busy === `${a}:${m.playerId}`;
    return (
      <View key={m.playerId} style={styles.member}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.memberName} numberOfLines={1}>{m.playerId === userId ? 'You' : m.name}</Text>
            <Text style={styles.memberSub}>
              {owed === 0
                ? `${pounds(m.amountPence)} · ${m.paidVia === 'card' ? 'paid by card' : 'marked paid'}`
                : m.paidPence > 0
                  ? `${pounds(owed)} of ${pounds(m.amountPence)} still to pay`
                  : pounds(m.amountPence)}
            </Text>
          </View>
          {owed === 0 &&
            (m.paidVia === 'manual' ? (
              // A tick is undoable: cash counted twice, or the wrong row tapped.
              <Pressable onPress={() => act('mark_unpaid', m.playerId)} disabled={anyBusy} style={[styles.pill, styles.pillPaid]}>
                <Text style={[styles.pillText, { color: theme.accentInk }]}>{isBusy('mark_unpaid') ? 'Saving…' : 'Paid ✓'}</Text>
              </Pressable>
            ) : (
              <View style={[styles.pill, styles.pillPaid]}>
                <Text style={[styles.pillText, { color: theme.accentInk }]}>Paid ✓</Text>
              </View>
            ))}
        </View>
        {owed > 0 && (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
            <Pressable onPress={() => act('mark_paid', m.playerId)} disabled={anyBusy} style={[styles.pill, styles.pillMark]}>
              <Text style={[styles.pillText, { color: theme.accentInk }]}>{isBusy('mark_paid') ? 'Saving…' : 'Mark paid'}</Text>
            </Pressable>
            {m.playerId !== userId && (
              <Pressable onPress={() => act('remind', m.playerId)} disabled={anyBusy} style={[styles.pill, styles.pillRemind]}>
                <Text style={[styles.pillText, { color: theme.danger }]}>
                  {isBusy('remind') ? 'Sending…' : m.remindedAt ? 'Remind again' : 'Remind'}
                </Text>
              </Pressable>
            )}
            {m.paidPence === 0 && (
              <Pressable
                onPress={() => act('remove_member', m.playerId)}
                disabled={anyBusy}
                accessibilityLabel={`Remove ${m.name} from this request`}
                style={[styles.pill, styles.pillPlain]}>
                <Text style={[styles.pillText, { color: theme.textSecondary }]}>
                  {isBusy('remove_member') ? 'Removing…' : 'Remove'}
                </Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <Sheet title={request.title} subtitle={KIND_LABEL[request.kind]} onClose={paying ? () => {} : onClose}>
      <View style={styles.panel}>
        <Line label={request.kind === 'match_fee' ? 'Share' : 'Amount'} value={`${pounds(request.mine?.amountPence ?? request.amountPence)}${isLeader ? ' each' : ''}`} styles={styles} bold />
        {!!request.dueDate && <Line label="Due" value={fmtDate(request.dueDate)} styles={styles} />}
        <Line label="Sent" value={sentOn(request.createdAt)} styles={styles} />
      </View>

      {!!request.description && <Text style={styles.body}>{request.description}</Text>}

      {!!request.imageUrl && (
        <Pressable onPress={() => void Linking.openURL(request.imageUrl!)} accessibilityLabel="Open the attached screenshot">
          <Image source={{ uri: request.imageUrl }} alt="Attached to this request" contentFit="contain" style={styles.image} />
        </Pressable>
      )}

      {/* The viewer's own share. */}
      {request.mine &&
        (mineOwes > 0 ? (
          <View style={{ gap: 8 }}>
            <Pressable
              onPress={() => onPay(request)}
              disabled={!canPayByCard || paying}
              style={[styles.primary, (!canPayByCard || paying) && { opacity: 0.4 }]}>
              {paying ? <ActivityIndicator color="#fff" /> : <Text style={styles.primaryText}>Pay {pounds(mineOwes)}</Text>}
            </Pressable>
            {canPayByCard ? saveCardSlot : <Text style={styles.note}>{cardBlockedReason}</Text>}
          </View>
        ) : (
          <View style={styles.paidBox}>
            <Text style={styles.paidBoxText}>You&apos;ve paid this ✓</Text>
          </View>
        ))}

      {isLeader && (
        <View style={{ gap: 8 }}>
          <View style={styles.between}>
            <Text style={styles.sectionLabel}>Payment status</Text>
            <Text style={styles.sectionMeta}>
              {request.paidCount}/{request.memberCount} paid
              {request.outstandingPence > 0 ? ` · ${pounds(request.outstandingPence)} to come` : ''}
            </Text>
          </View>
          {request.kind === 'joining_fee' && request.captainExempt && (
            <Text style={styles.note}>The captain is exempt from the joining fee.</Text>
          )}
          {request.members.length === 0 ? (
            <Text style={[styles.note, { textAlign: 'center', paddingVertical: 12 }]}>Nobody is on this request any more.</Text>
          ) : (
            [...request.members].sort((a, b) => Number(owes(a) === 0) - Number(owes(b) === 0)).map(memberRow)
          )}
        </View>
      )}

      {!!error && <Text style={styles.error}>{error}</Text>}

      {isLeader &&
        (confirmCancel ? (
          <View style={styles.cancelBox}>
            <Text style={styles.body}>
              Cancel this request for everyone? Anything already paid stays in the balance; nobody will be asked for the rest.
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable onPress={() => setConfirmCancel(false)} style={[styles.secondary, { flex: 1 }]}>
                <Text style={styles.secondaryText}>Keep it</Text>
              </Pressable>
              <Pressable onPress={() => act('cancel')} disabled={anyBusy} style={[styles.danger, { flex: 1 }, anyBusy && { opacity: 0.6 }]}>
                <Text style={styles.primaryText}>{busy === 'cancel:' ? 'Cancelling…' : 'Cancel request'}</Text>
              </Pressable>
            </View>
          </View>
        ) : (
          <Pressable onPress={() => setConfirmCancel(true)} hitSlop={8} style={{ alignSelf: 'flex-start' }}>
            <Text style={[styles.link, { color: theme.danger }]}>Cancel this request</Text>
          </Pressable>
        ))}
    </Sheet>
  );
}

function Line({ label, value, styles, bold }: { label: string; value: string; styles: Styles; bold?: boolean }) {
  return (
    <View style={styles.between}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={[styles.lineValue, bold && { fontFamily: fonts.bold }]}>{value}</Text>
    </View>
  );
}

// ── The +: a new payment request, or the joining fee ──────────────────
// The two share a form because they are the same thing underneath — a title,
// an amount each, and who pays. A payment request goes to whoever is ticked;
// the joining fee goes to the whole squad and to everyone who joins later, and
// there is only ever one of it, so setting it again changes the fee.
type Mode = 'request' | 'fee';

export function CreateRequestSheet({
  teamId,
  squad,
  userId,
  joiningFee,
  onClose,
  onCreated,
}: {
  teamId: string;
  squad: SquadMember[];
  userId: string;
  /** The team's current joining fee, if it has one. */
  joiningFee: FinanceRequest | null;
  onClose: () => void;
  onCreated: () => void | Promise<void>;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [mode, setMode] = useState<Mode>('request');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [picked, setPicked] = useState<Set<string>>(() => new Set(squad.map((s) => s.playerId)));
  const [captainExempt, setCaptainExempt] = useState(false);
  const [image, setImage] = useState<PhoneFile | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // The photo library only (no camera). The server takes JPEG, PNG or WebP up
  // to 5 MB; quality below 1 makes iOS hand back a JPEG rather than a HEIC.
  const pickImage = async () => {
    setError(null);
    const picked = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.8 });
    if (picked.canceled || !picked.assets?.[0]) return;
    const a = picked.assets[0];
    const type = a.mimeType ?? (/\.png$/i.test(a.uri) ? 'image/png' : /\.webp$/i.test(a.uri) ? 'image/webp' : 'image/jpeg');
    if (!IMAGE_TYPES.includes(type)) return setError('The screenshot has to be a JPEG, PNG or WebP image.');
    if (a.fileSize != null && a.fileSize > MAX_IMAGE_BYTES) return setError('The screenshot is over 5 MB.');
    const ext = type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
    setImage({ uri: a.uri, type, name: a.fileName ?? `screenshot.${ext}` });
  };

  // Switching to the joining fee loads the one the team already has, so
  // "setting" it reads as changing a figure rather than starting again.
  // Only a tap on the switch does this — never an effect on `joiningFee`: Team
  // finance reloads every 15s (and on return from the photo library), each
  // reload is a new object, and re-running the reset wiped what was typed.
  const switchMode = (next: Mode) => {
    if (next === mode) return;
    setMode(next);
    if (next === 'fee') {
      setTitle(joiningFee?.title ?? 'Joining fee');
      setDescription(joiningFee?.description ?? '');
      setAmount(joiningFee ? (joiningFee.amountPence / 100).toFixed(2).replace(/\.00$/, '') : '');
      setDueDate(joiningFee?.dueDate ?? '');
      setCaptainExempt(joiningFee?.captainExempt ?? false);
    } else {
      setTitle('');
      setDescription('');
      setAmount('');
      setDueDate('');
    }
    setError(null);
  };

  const amountPence = amount ? Math.round(parseFloat(amount) * 100) : 0;
  const amountOk = Number.isFinite(amountPence) && amountPence >= MIN_REQUEST_PENCE && amountPence <= MAX_REQUEST_PENCE;
  const captain = squad.find((s) => s.isCaptain) ?? null;
  const captainName = captain ? (captain.playerId === userId ? 'you' : captain.name) : 'the captain';
  const recipients = mode === 'fee' ? squad.length - (captainExempt && captain ? 1 : 0) : picked.size;
  const ready = title.trim().length > 0 && amountOk && recipients > 0 && !sending;
  const allPicked = picked.size === squad.length;

  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async () => {
    if (!ready) return;
    setSending(true);
    setError(null);
    const res = await createRequest({
      teamId,
      kind: mode === 'fee' ? 'joining_fee' : 'general',
      title: title.trim(),
      description: description.trim() || undefined,
      amountPence,
      dueDate: dueDate || null,
      playerIds: mode === 'fee' ? undefined : Array.from(picked),
      captainExempt: mode === 'fee' ? captainExempt : undefined,
      image,
    });
    if (failed(res)) {
      setError(res.error);
      setSending(false);
      return;
    }
    await onCreated();
    onClose();
  };

  return (
    <Sheet
      title={mode === 'fee' ? (joiningFee ? 'Change the joining fee' : 'Set a joining fee') : 'New payment request'}
      subtitle={
        mode === 'fee'
          ? 'Asked of everyone in the squad, and anyone who joins later'
          : 'Ask your squad for money — kit, a tournament, a team dinner'
      }
      onClose={onClose}
      footer={
        <View style={{ gap: 8 }}>
          {!!error && <Text style={[styles.error, { textAlign: 'center' }]}>{error}</Text>}
          <Pressable onPress={submit} disabled={!ready} style={[styles.primary, !ready && { opacity: 0.4 }]}>
            <Text style={styles.primaryText}>
              {sending
                ? 'Sending…'
                : mode === 'fee'
                  ? joiningFee
                    ? 'Save joining fee'
                    : 'Set joining fee'
                  : `Send to ${recipients} player${recipients === 1 ? '' : 's'}`}
            </Text>
          </Pressable>
        </View>
      }>
      <View style={styles.segment}>
        {(
          [
            ['request', 'Payment request'],
            ['fee', 'Joining fee'],
          ] as const
        ).map(([id, text]) => (
          <Pressable key={id} onPress={() => switchMode(id)} style={[styles.segmentBtn, mode === id && { backgroundColor: theme.accent }]}>
            <Text style={[styles.segmentText, mode === id && { color: '#fff', fontFamily: fonts.bold }]}>{text}</Text>
          </Pressable>
        ))}
      </View>

      <View>
        <Text style={styles.label}>Title</Text>
        <TextInput
          value={title}
          onChangeText={setTitle}
          maxLength={80}
          placeholder={mode === 'fee' ? 'Joining fee' : 'e.g. Away kit'}
          placeholderTextColor={theme.textSecondary}
          style={styles.input}
        />
      </View>

      <View>
        <Text style={styles.label}>Description</Text>
        <TextInput
          value={description}
          onChangeText={setDescription}
          maxLength={1000}
          multiline
          placeholder="What it's for"
          placeholderTextColor={theme.textSecondary}
          style={[styles.input, { minHeight: 76, textAlignVertical: 'top' }]}
        />
      </View>

      <View style={{ flexDirection: 'row', gap: 12 }}>
        <View style={{ flex: 1 }}>
          <Text style={styles.label}>Amount each</Text>
          <View style={styles.amountRow}>
            <Text style={styles.pound}>£</Text>
            <TextInput
              value={amount}
              onChangeText={(v) => setAmount(v.replace(/[^0-9.]/g, ''))}
              keyboardType="decimal-pad"
              placeholder="0.00"
              placeholderTextColor={theme.textSecondary}
              style={styles.amountInput}
            />
          </View>
        </View>
        <View style={{ flex: 1 }}>
          <View style={styles.between}>
            <Text style={styles.label}>Due date</Text>
            {!!dueDate && (
              <Pressable onPress={() => setDueDate('')} hitSlop={8}>
                <Text style={[styles.label, { color: theme.textSecondary }]}>Clear</Text>
              </Pressable>
            )}
          </View>
          <DatePicker value={dueDate} onChange={setDueDate} />
        </View>
      </View>

      {amount !== '' && !amountOk && (
        <Text style={styles.error}>
          Between {pounds(MIN_REQUEST_PENCE)} and {pounds(MAX_REQUEST_PENCE)} each.
        </Text>
      )}
      {amountOk && (
        <Text style={styles.note}>
          {PAYMENT_FEE_ENABLED
            ? `Paying by card, each player pays ${pounds(amountPence + feeOnTop(amountPence))} — ${pounds(amountPence)} plus a ${pounds(feeOnTop(amountPence))} service fee. `
            : ''}
          Your team receives {pounds(amountPence)} each{recipients > 1 ? `, ${pounds(amountPence * recipients)} in all` : ''}.
        </Text>
      )}

      <View>
        <Text style={styles.label}>Screenshot (optional)</Text>
        {image ? (
          <View>
            <Image source={{ uri: image.uri }} alt="Screenshot to attach" contentFit="contain" style={styles.image} />
            <Pressable onPress={() => setImage(null)} style={styles.removeImage} hitSlop={6}>
              <Text style={styles.removeImageText}>Remove</Text>
            </Pressable>
          </View>
        ) : (
          <Pressable onPress={() => void pickImage()} style={styles.addImage}>
            <Ionicons name="image-outline" size={16} color={theme.textSecondary} />
            <Text style={styles.addImageText}>Add a screenshot — a receipt, a quote, the kit</Text>
          </Pressable>
        )}
      </View>

      {mode === 'fee' ? (
        <View style={{ gap: 10 }}>
          {captain && (
            <View style={[styles.panel, { flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
              <View style={{ flex: 1 }}>
                <Text style={styles.memberName}>Exempt the captain</Text>
                <Text style={styles.memberSub}>
                  {captainExempt
                    ? `${captainName === 'you' ? "You don't" : `${captainName} doesn't`} pay the joining fee.`
                    : `${captainName === 'you' ? 'You pay' : `${captainName} pays`} it like everyone else.`}
                </Text>
              </View>
              <Switch value={captainExempt} onValueChange={setCaptainExempt} trackColor={{ true: theme.accent, false: theme.border }} />
            </View>
          )}
          <Text style={[styles.note, styles.panel]}>
            The whole squad moves onto this fee{captainExempt ? ', except the captain' : ', the captain included'}. Anyone who has
            already paid a smaller fee owes the difference; nobody is refunded if you lower it
            {captainExempt ? ' or exempt the captain' : ''}. Until it&apos;s paid a player can&apos;t vote available for games.
          </Text>
        </View>
      ) : (
        <View>
          <View style={styles.between}>
            <Text style={styles.label}>Send to</Text>
            <Pressable onPress={() => setPicked(allPicked ? new Set() : new Set(squad.map((s) => s.playerId)))} hitSlop={8}>
              <Text style={[styles.label, { color: theme.accentInk }]}>{allPicked ? 'Clear all' : 'Select all'}</Text>
            </Pressable>
          </View>
          <View style={{ gap: 6 }}>
            {squad.map((p) => (
              <PickRow key={p.playerId} label={p.playerId === userId ? 'You' : p.name} on={picked.has(p.playerId)} onPress={() => toggle(p.playerId)} />
            ))}
          </View>
        </View>
      )}
    </Sheet>
  );
}

// ── Set the tracked balance to match the bank ─────────────────────────
export function SetBalanceSheet({
  teamId,
  currentPence,
  onClose,
  onSaved,
}: {
  teamId: string;
  currentPence: number;
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [value, setValue] = useState((currentPence / 100).toFixed(2));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const pence = Math.round(parseFloat(value) * 100);
  const valid = Number.isFinite(pence);

  const save = async () => {
    if (!valid) return;
    setSaving(true);
    setError(null);
    const res = await setTrackedBalance(teamId, pence);
    if (failed(res)) {
      setError(res.error);
      setSaving(false);
      return;
    }
    await onSaved();
    onClose();
  };

  return (
    <Sheet title="Set balance" subtitle="Enter what the team's bank account shows right now" onClose={onClose}>
      <View style={styles.amountRow}>
        <Text style={styles.pound}>£</Text>
        <TextInput
          value={value}
          // A bank balance can be overdrawn, so a leading minus is allowed.
          onChangeText={(v) => setValue(v.replace(/[^0-9.-]/g, ''))}
          keyboardType="numbers-and-punctuation"
          autoFocus
          accessibilityLabel="Bank balance in pounds"
          style={styles.amountInput}
        />
      </View>
      <Text style={styles.note}>
        The difference is recorded as a correction and the balance carries on tracking from there. No money moves.
      </Text>
      {!!error && <Text style={styles.error}>{error}</Text>}
      <Pressable onPress={save} disabled={!valid || saving} style={[styles.primary, (!valid || saving) && { opacity: 0.4 }]}>
        <Text style={styles.primaryText}>{saving ? 'Saving…' : 'Save balance'}</Text>
      </Pressable>
    </Sheet>
  );
}

// ── The dashboard's filter ────────────────────────────────────────────
export function FilterSheet({
  filter,
  onClose,
  onDone,
}: {
  filter: FinanceFilter;
  onClose: () => void;
  onDone: (f: FinanceFilter) => void;
}) {
  const theme = useTheme();
  const styles = makeStyles(theme);
  const [draft, setDraft] = useState<FinanceFilter>(filter);

  const radio = <T extends string>(value: T, current: T, label: string, pick: (v: T) => void) => (
    <Pressable
      key={value}
      onPress={() => pick(value)}
      accessibilityRole="radio"
      accessibilityState={{ selected: current === value }}
      style={styles.radio}>
      <View style={[styles.radioDot, current === value && { borderColor: theme.accent }]}>
        {current === value && <View style={styles.radioFill} />}
      </View>
      <Text style={styles.radioText}>{label}</Text>
    </Pressable>
  );

  return (
    <Sheet
      title="Filter"
      onClose={onClose}
      footer={
        <Pressable onPress={() => onDone(draft)} style={styles.primary}>
          <Text style={styles.primaryText}>Done</Text>
        </Pressable>
      }>
      <View>
        <Text style={styles.label}>Show</Text>
        {radio('active', draft.show, 'Active', (show) => setDraft({ ...draft, show }))}
        {radio('completed', draft.show, 'Completed', (show) => setDraft({ ...draft, show }))}
        {radio('all', draft.show, 'All', (show) => setDraft({ ...draft, show }))}
      </View>
      <View style={styles.rule}>
        <Text style={styles.label}>Sort by</Text>
        {radio('due', draft.sortBy, 'Due date', (sortBy) => setDraft({ ...draft, sortBy }))}
        {radio('sent', draft.sortBy, 'Send date', (sortBy) => setDraft({ ...draft, sortBy }))}
      </View>
      <View style={styles.rule}>
        {radio('oldest', draft.order, 'Oldest first', (order) => setDraft({ ...draft, order }))}
        {radio('newest', draft.order, 'Newest first', (order) => setDraft({ ...draft, order }))}
      </View>
    </Sheet>
  );
}

type Styles = ReturnType<typeof makeStyles>;

const makeStyles = (theme: Theme) =>
  StyleSheet.create({
    scrim: { flex: 1, backgroundColor: theme.scrim, justifyContent: 'flex-end' },
    sheet: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: 24,
      borderTopRightRadius: 24,
      paddingHorizontal: 20,
      paddingTop: 10,
      paddingBottom: 34,
      maxHeight: '90%',
    },
    handle: { alignSelf: 'center', width: 44, height: 4, borderRadius: 2, backgroundColor: theme.border, marginBottom: 14 },
    header: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 14 },
    title: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 18 },
    subtitle: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12, marginTop: 2 },
    panel: {
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 11,
      gap: 6,
    },
    between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
    lineLabel: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 12 },
    lineValue: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 12 },
    body: { color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 14, lineHeight: 20 },
    note: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, lineHeight: 16 },
    error: { color: theme.danger, fontFamily: fonts.medium, fontSize: 12 },
    link: { fontFamily: fonts.semibold, fontSize: 12 },
    image: { width: '100%', height: 220, borderRadius: radius.btn, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.panel },
    addImage: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingVertical: 16,
    },
    addImageText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    removeImage: {
      position: 'absolute',
      top: 8,
      right: 8,
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.pill,
      paddingHorizontal: 10,
      paddingVertical: 4,
    },
    removeImageText: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 11 },
    primary: { backgroundColor: theme.accent, borderRadius: radius.btn, paddingVertical: 14, alignItems: 'center' },
    primaryText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14 },
    secondary: { borderColor: theme.border, borderWidth: 1, borderRadius: radius.btn, paddingVertical: 10, alignItems: 'center', backgroundColor: theme.surface },
    secondaryText: { color: theme.textPrimary, fontFamily: fonts.bold, fontSize: 12 },
    danger: { backgroundColor: theme.danger, borderRadius: radius.btn, paddingVertical: 10, alignItems: 'center' },
    paidBox: {
      backgroundColor: theme.successBg,
      borderColor: theme.successBorder,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 12,
    },
    paidBoxText: { color: theme.accentInk, fontFamily: fonts.semibold, fontSize: 14 },
    cancelBox: {
      backgroundColor: '#FDECEC',
      borderColor: '#F5C2C2',
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 10,
    },
    sectionLabel: {
      color: theme.textSecondary,
      fontFamily: fonts.bold,
      fontSize: 11,
      textTransform: 'uppercase',
      letterSpacing: 0.6,
    },
    sectionMeta: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    member: {
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: radius.btn,
      paddingHorizontal: 14,
      paddingVertical: 11,
    },
    memberName: { color: theme.textPrimary, fontFamily: fonts.semibold, fontSize: 14 },
    memberSub: { color: theme.textSecondary, fontFamily: fonts.regular, fontSize: 11, marginTop: 1 },
    pill: { borderRadius: radius.pill, paddingHorizontal: 12, paddingVertical: 6, borderWidth: 1, borderColor: 'transparent' },
    pillText: { fontFamily: fonts.bold, fontSize: 11 },
    pillPaid: { backgroundColor: theme.successBg },
    pillMark: { backgroundColor: theme.successBg, borderColor: theme.successBorder },
    pillRemind: { backgroundColor: '#FDECEC' },
    pillPlain: { borderColor: theme.border },
    segment: {
      flexDirection: 'row',
      gap: 3,
      padding: 3,
      borderRadius: radius.btn,
      borderWidth: 1,
      borderColor: theme.border,
      backgroundColor: theme.surface,
    },
    segmentBtn: { flex: 1, alignItems: 'center', paddingVertical: 8, borderRadius: 9 },
    segmentText: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12 },
    label: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 12, marginBottom: 6 },
    input: {
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: theme.background,
      color: theme.textPrimary,
      fontFamily: fonts.regular,
      fontSize: 14,
    },
    amountRow: {
      flexDirection: 'row',
      alignItems: 'center',
      borderWidth: 1,
      borderColor: theme.border,
      borderRadius: radius.btn,
      paddingHorizontal: 12,
      backgroundColor: theme.background,
    },
    pound: { color: theme.textSecondary, fontFamily: fonts.semibold, fontSize: 14, marginRight: 4 },
    amountInput: { flex: 1, paddingVertical: 10, color: theme.textPrimary, fontFamily: fonts.regular, fontSize: 14 },
    pickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: theme.panel,
      borderColor: theme.border,
      borderWidth: 1,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
    },
    pickText: { flex: 1, color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 13 },
    radio: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 9 },
    radioDot: {
      width: 20,
      height: 20,
      borderRadius: 10,
      borderWidth: 2,
      borderColor: theme.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioFill: { width: 10, height: 10, borderRadius: 5, backgroundColor: theme.accent },
    radioText: { color: theme.textPrimary, fontFamily: fonts.medium, fontSize: 14 },
    rule: { borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10 },
  });
