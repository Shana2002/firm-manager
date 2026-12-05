import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { api } from '../lib/api';
import { uploadAttachment } from '../lib/attachments';
import { kindLabels, settlementLabels, statusLabels } from '../lib/collection-labels';
import { pickFromLibrary, takePhoto } from '../lib/images';
import { roleLabel } from '../lib/roles';
import { colors } from '../lib/theme';
import type {
  CollectionKind,
  CollectionLedgerOption,
  CollectionPaymentAccount,
  CollectionSettlement,
  CollectionStatus,
  CollectionTransactionSummary,
  Organization,
} from '../lib/types';

interface SubmissionScreenProps {
  organization: Organization;
  email: string;
  onSwitch: () => void;
  onSignOut: () => void;
}

interface CollectionOptions {
  ledgers: CollectionLedgerOption[];
  paymentAccounts: CollectionPaymentAccount[];
}

const amountPattern = /^(0|[1-9][0-9]{0,11})(\.[0-9]{1,2})?$/;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function settlementOptions(kind: CollectionKind): CollectionSettlement[] {
  return kind === 'expense' ? ['unpaid', 'paid_company', 'paid_owner'] : ['unpaid', 'received'];
}

function statusColor(status: CollectionStatus): string {
  if (status === 'approved') {
    return colors.ok;
  }
  if (status === 'rejected') {
    return colors.danger;
  }

  return colors.warn;
}

export function SubmissionScreen({
  organization,
  email,
  onSwitch,
  onSignOut,
}: SubmissionScreenProps) {
  const [options, setOptions] = useState<CollectionOptions>({
    ledgers: [],
    paymentAccounts: [],
  });
  const [recent, setRecent] = useState<CollectionTransactionSummary[]>([]);
  const [kind, setKind] = useState<CollectionKind>('expense');
  const [amount, setAmount] = useState('');
  const [billingDate, setBillingDate] = useState(today());
  const [description, setDescription] = useState('');
  const [partyName, setPartyName] = useState('');
  const [suggestedLedgerId, setSuggestedLedgerId] = useState('');
  const [settlement, setSettlement] = useState<CollectionSettlement>('unpaid');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [images, setImages] = useState<string[]>([]);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [picker, setPicker] = useState<'ledger' | 'account' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);

    try {
      const [collectionOptions, list] = await Promise.all([
        api.get<CollectionOptions>(`/organizations/${organization.id}/collection-options`),
        api.get<CollectionTransactionSummary[]>(`/organizations/${organization.id}/transactions`),
      ]);

      setOptions(collectionOptions);
      setRecent(list);
      setPaymentAccountId((current) => current || collectionOptions.paymentAccounts[0]?.id || '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load submissions');
    }
  }, [organization.id]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const availableLedgers = options.ledgers.filter((ledger) => ledger.type === kind);
  const needsPaymentAccount = settlement === 'paid_company' || settlement === 'received';
  const selectedLedger = availableLedgers.find((ledger) => ledger.id === suggestedLedgerId);
  const selectedAccount = options.paymentAccounts.find(
    (account) => account.id === paymentAccountId,
  );

  function changeKind(next: CollectionKind) {
    setKind(next);
    setSuggestedLedgerId('');
    setSettlement('unpaid');
    setPaymentAccountId('');
  }

  async function addImage(source: 'camera' | 'library') {
    setError(null);

    try {
      const picked = source === 'camera' ? await takePhoto() : await pickFromLibrary();
      const uris = Array.isArray(picked) ? picked : picked ? [picked] : [];
      setImages((current) => [...current, ...uris].slice(0, 5));
    } catch (imageError) {
      setError(imageError instanceof Error ? imageError.message : 'Could not add image');
    }
  }

  async function handleSubmit() {
    setBusy(true);
    setError(null);
    setNotice(null);

    try {
      if (!amountPattern.test(amount) || /^0(\.0{1,2})?$/.test(amount)) {
        throw new Error('Enter a positive amount with at most 2 decimals');
      }
      if (!billingDate.match(/^\d{4}-\d{2}-\d{2}$/)) {
        throw new Error('Use YYYY-MM-DD for the billing date');
      }
      if (!description.trim()) {
        throw new Error('Add a description');
      }
      if (needsPaymentAccount && !paymentAccountId) {
        throw new Error('Select a payment account');
      }

      const payload = {
        kind,
        billingDate,
        description: description.trim(),
        amount,
        suggestedLedgerId: suggestedLedgerId || null,
        settlement,
        paymentAccountId: needsPaymentAccount ? paymentAccountId : null,
        partyName: partyName.trim() || null,
      };

      let transactionId = draftId;

      if (transactionId) {
        await api.post(`/transactions/${transactionId}`, payload);
      } else {
        const created = await api.post<{ id: string }>(
          `/organizations/${organization.id}/transactions`,
          { ...payload, submit: false },
        );
        transactionId = created.id;
        setDraftId(transactionId);
      }

      for (let index = 0; index < images.length; index += 1) {
        const uri = images[index]!;
        const uploaded = await uploadAttachment(
          organization.firmId,
          organization.id,
          transactionId,
          uri,
        );
        await api.post(`/transactions/${transactionId}/attachments`, uploaded);
        setImages((current) => current.filter((item) => item !== uri));
      }

      await api.post(`/transactions/${transactionId}/submit`);

      setNotice('Sent to your accountant.');
      setAmount('');
      setDescription('');
      setPartyName('');
      setSuggestedLedgerId('');
      setSettlement('unpaid');
      setPaymentAccountId('');
      setImages([]);
      setDraftId(null);
      await load();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : 'Could not submit');
    } finally {
      setBusy(false);
    }
  }

  return (
    <SafeAreaView style={styles.root}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>Client portal</Text>
        <Text style={styles.title}>{organization.name}</Text>
        <Text style={styles.lede}>
          {organization.firmName} · {organization.currency} · {roleLabel(organization.role)}
        </Text>

        {error ? (
          <View style={[styles.notice, styles.noticeError]}>
            <Text style={styles.noticeText}>{error}</Text>
          </View>
        ) : null}
        {notice ? (
          <View style={[styles.notice, styles.noticeOk]}>
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <Text style={styles.cardTitle}>New submission</Text>

          <View style={styles.row}>
            {(['expense', 'income'] as const).map((value) => (
              <Pressable
                key={value}
                style={[styles.chip, kind === value && styles.chipActive]}
                onPress={() => changeKind(value)}
                disabled={busy}
              >
                <Text style={[styles.chipText, kind === value && styles.chipTextActive]}>
                  {kindLabels[value]}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.label}>Amount ({organization.currency})</Text>
          <TextInput
            value={amount}
            onChangeText={setAmount}
            keyboardType="decimal-pad"
            placeholder="0.00"
            placeholderTextColor={colors.muted}
            style={styles.input}
            editable={!busy}
          />

          <Text style={styles.label}>Billing date</Text>
          <TextInput
            value={billingDate}
            onChangeText={setBillingDate}
            placeholder="YYYY-MM-DD"
            placeholderTextColor={colors.muted}
            style={styles.input}
            editable={!busy}
          />

          <Text style={styles.label}>Description</Text>
          <TextInput
            value={description}
            onChangeText={setDescription}
            placeholder="What was this for?"
            placeholderTextColor={colors.muted}
            style={styles.input}
            editable={!busy}
          />

          <Text style={styles.label}>Suggested ledger</Text>
          <Pressable style={styles.input} onPress={() => setPicker('ledger')} disabled={busy}>
            <Text style={selectedLedger ? styles.inputText : styles.placeholder}>
              {selectedLedger
                ? `${selectedLedger.code} · ${selectedLedger.name}`
                : 'Other / not sure'}
            </Text>
          </Pressable>

          <Text style={styles.label}>Payment status</Text>
          <View style={styles.row}>
            {settlementOptions(kind).map((value) => (
              <Pressable
                key={value}
                style={[styles.chip, settlement === value && styles.chipActive]}
                onPress={() => {
                  setSettlement(value);
                  if (value !== 'paid_company' && value !== 'received') {
                    setPaymentAccountId('');
                  }
                }}
                disabled={busy}
              >
                <Text style={[styles.chipText, settlement === value && styles.chipTextActive]}>
                  {settlementLabels[value]}
                </Text>
              </Pressable>
            ))}
          </View>

          {needsPaymentAccount ? (
            <>
              <Text style={styles.label}>Payment account</Text>
              <Pressable style={styles.input} onPress={() => setPicker('account')} disabled={busy}>
                <Text style={selectedAccount ? styles.inputText : styles.placeholder}>
                  {selectedAccount ? selectedAccount.name : 'Select an account'}
                </Text>
              </Pressable>
            </>
          ) : null}

          <Text style={styles.label}>Vendor / customer (optional)</Text>
          <TextInput
            value={partyName}
            onChangeText={setPartyName}
            style={styles.input}
            editable={!busy}
          />

          <Text style={styles.label}>Receipt images</Text>
          <View style={styles.row}>
            <Pressable
              style={styles.secondary}
              onPress={() => void addImage('camera')}
              disabled={busy}
            >
              <Text style={styles.secondaryText}>Camera</Text>
            </Pressable>
            <Pressable
              style={styles.secondary}
              onPress={() => void addImage('library')}
              disabled={busy}
            >
              <Text style={styles.secondaryText}>Gallery</Text>
            </Pressable>
          </View>

          {images.length > 0 ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.thumbs}>
              {images.map((uri) => (
                <Pressable
                  key={uri}
                  onPress={() => setImages((current) => current.filter((item) => item !== uri))}
                >
                  <Image source={{ uri }} style={styles.thumb} />
                  <Text style={styles.thumbRemove}>Remove</Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}

          <Pressable
            style={[styles.primary, busy && styles.disabled]}
            onPress={() => void handleSubmit()}
            disabled={busy}
          >
            {busy ? (
              <ActivityIndicator color={colors.surfaceStrong} />
            ) : (
              <Text style={styles.primaryText}>Submit for review</Text>
            )}
          </Pressable>
        </View>

        <View style={styles.card}>
          <Text style={styles.cardTitle}>Recent submissions</Text>
          {recent.length === 0 ? (
            <Text style={styles.muted}>No submissions yet.</Text>
          ) : (
            recent.slice(0, 10).map((item) => (
              <View key={item.id} style={styles.recentRow}>
                <View style={styles.recentMain}>
                  <Text style={styles.recentTitle}>{item.description}</Text>
                  <Text style={styles.muted}>
                    {item.billingDate} · {kindLabels[item.kind]}
                  </Text>
                </View>
                <View style={styles.recentSide}>
                  <Text style={styles.recentAmount}>{item.amount}</Text>
                  <Text style={[styles.recentStatus, { color: statusColor(item.status) }]}>
                    {statusLabels[item.status]}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>

        <Pressable style={styles.secondary} onPress={onSwitch}>
          <Text style={styles.secondaryText}>Switch organization</Text>
        </Pressable>
        <Text style={styles.email}>{email}</Text>
        <Pressable style={styles.linkButton} onPress={onSignOut}>
          <Text style={styles.linkText}>Sign out</Text>
        </Pressable>
      </ScrollView>

      <Modal visible={picker !== null} transparent animationType="slide">
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              {picker === 'ledger' ? 'Suggested ledger' : 'Payment account'}
            </Text>
            <ScrollView style={styles.modalList}>
              {picker === 'ledger' ? (
                <>
                  <Pressable
                    style={styles.modalItem}
                    onPress={() => {
                      setSuggestedLedgerId('');
                      setPicker(null);
                    }}
                  >
                    <Text style={styles.inputText}>Other / not sure</Text>
                  </Pressable>
                  {availableLedgers.map((ledger) => (
                    <Pressable
                      key={ledger.id}
                      style={styles.modalItem}
                      onPress={() => {
                        setSuggestedLedgerId(ledger.id);
                        setPicker(null);
                      }}
                    >
                      <Text style={styles.inputText}>
                        {ledger.code} · {ledger.name}
                      </Text>
                    </Pressable>
                  ))}
                </>
              ) : (
                options.paymentAccounts.map((account) => (
                  <Pressable
                    key={account.id}
                    style={styles.modalItem}
                    onPress={() => {
                      setPaymentAccountId(account.id);
                      setPicker(null);
                    }}
                  >
                    <Text style={styles.inputText}>{account.name}</Text>
                  </Pressable>
                ))
              )}
            </ScrollView>
            <Pressable style={styles.secondary} onPress={() => setPicker(null)}>
              <Text style={styles.secondaryText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 20, paddingBottom: 40 },
  eyebrow: {
    color: colors.accent,
    fontSize: 12,
    fontWeight: '800',
    letterSpacing: 2,
    textTransform: 'uppercase',
    marginBottom: 8,
  },
  title: { color: colors.ink, fontSize: 30, fontWeight: '800', letterSpacing: -1 },
  lede: { color: colors.muted, fontSize: 14, marginTop: 6, marginBottom: 16 },
  notice: { borderRadius: 12, padding: 12, marginBottom: 12 },
  noticeError: { backgroundColor: colors.dangerSoft },
  noticeOk: { backgroundColor: colors.okSoft },
  noticeText: { color: colors.ink, fontSize: 13, lineHeight: 19 },
  card: {
    backgroundColor: colors.surface,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: 16,
    padding: 16,
    marginBottom: 16,
    gap: 8,
  },
  cardTitle: { color: colors.ink, fontSize: 20, fontWeight: '800', marginBottom: 4 },
  label: { color: colors.ink, fontSize: 12, fontWeight: '700', marginTop: 6 },
  input: {
    backgroundColor: colors.surfaceStrong,
    borderColor: colors.lineStrong,
    borderWidth: 1,
    borderRadius: 10,
    color: colors.ink,
    fontSize: 15,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  inputText: { color: colors.ink, fontSize: 15 },
  placeholder: { color: colors.muted, fontSize: 15 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 4 },
  chip: {
    borderWidth: 1,
    borderColor: colors.lineStrong,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  chipActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  chipText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  chipTextActive: { color: colors.accentDark },
  primary: {
    backgroundColor: colors.accent,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    marginTop: 12,
  },
  primaryText: { color: colors.surfaceStrong, fontSize: 16, fontWeight: '800' },
  secondary: {
    backgroundColor: colors.accentSoft,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: 12,
    marginTop: 8,
    flex: 1,
  },
  secondaryText: { color: colors.accentDark, fontSize: 14, fontWeight: '800' },
  disabled: { opacity: 0.55 },
  thumbs: { marginTop: 8 },
  thumb: { width: 84, height: 84, borderRadius: 10, marginRight: 8 },
  thumbRemove: { color: colors.danger, fontSize: 11, textAlign: 'center', marginTop: 2 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 19 },
  recentRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    gap: 8,
  },
  recentMain: { flex: 1 },
  recentTitle: { color: colors.ink, fontSize: 14, fontWeight: '700' },
  recentSide: { alignItems: 'flex-end' },
  recentAmount: { color: colors.ink, fontSize: 14, fontWeight: '800' },
  recentStatus: { fontSize: 11, fontWeight: '800', textTransform: 'uppercase' },
  email: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 16 },
  linkButton: { alignItems: 'center', paddingVertical: 10 },
  linkText: { color: colors.muted, fontSize: 14, fontWeight: '700' },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(23, 33, 43, 0.35)',
    justifyContent: 'flex-end',
  },
  modalCard: {
    maxHeight: '70%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 12,
  },
  modalTitle: { color: colors.ink, fontSize: 18, fontWeight: '800' },
  modalList: { maxHeight: 300 },
  modalItem: { paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: colors.line },
});
