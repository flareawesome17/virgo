import { useState } from 'react';
import { Modal, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';
import { CheckIcon, CopyIcon, DownloadIcon, ShieldCheckIcon } from 'lucide-react-native';
import { cssInterop } from 'nativewind';
import { payMethodName, type MoneyPayMethod } from '@/src/api';
import { FormHeader } from '@/components/FormHeader';
import { InsetFrame } from '@/components/InsetFrame';
import { PayAction, PayQr } from '@/components/money/PayQr';
import { ToastInModal } from '@/components/ToastHost';
import { CAN_HANDLE_FILES, copyPayNumber, savePayQr, useScreenAwake } from '@/src/lib/pay-method-actions';
import { toast } from '@/src/lib/toast';

cssInterop(ShieldCheckIcon, { className: { target: 'style', nativeStyleToProp: { color: true } } });

/**
 * Somebody else's way to pay, full size: opened from a pay card in a chat or
 * from a booking. The QR on white, the name and number, and Copy and Save —
 * saved, it can be uploaded in GCash, Maya or a bank app on this same phone.
 */
export function PayQrModal({
  visible,
  method,
  title,
  onClose,
}: {
  visible: boolean;
  method: MoneyPayMethod | null;
  /** "How to pay Mika". */
  title: string;
  onClose: () => void;
}) {
  const { width } = useWindowDimensions();
  const reduceMotion = useReducedMotion();
  const [copied, setCopied] = useState(false);
  const [saving, setSaving] = useState(false);
  useScreenAwake(visible);
  if (!method) return null;

  const copy = async () => {
    await copyPayNumber(method);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };
  const save = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (await savePayQr(method)) {
        toast('QR code saved to Photos. Upload it in your GCash, Maya or bank app to pay.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType={reduceMotion ? 'fade' : 'slide'}
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <InsetFrame modal edges={['top', 'bottom']}>
        <FormHeader title={title} onClose={onClose} />

        <ScrollView className="flex-1" contentContainerClassName="items-center px-5 pt-4 pb-4">
          <PayQr
            method={method}
            size={method.qr?.url ? Math.min(width - 64, 320) : 160}
            radius={20}
            label="No QR saved"
          />
          <Text className="text-muted-foreground text-meta font-semibold mt-4">{payMethodName(method)}</Text>
          {method.accountName ? (
            <Text className="text-foreground text-title font-bold mt-1 text-center">{method.accountName}</Text>
          ) : null}
          {method.accountNumber ? (
            <Text
              selectable
              className="text-foreground text-title font-semibold mt-0.5 text-center"
              style={{ fontVariant: ['tabular-nums'] }}
            >
              {method.accountNumber}
            </Text>
          ) : null}
          {method.accountName ? (
            <View className="flex-row gap-2 mt-3 px-2">
              <ShieldCheckIcon size={15} className="text-muted-foreground mt-0.5" />
              {/* The name inside the sentence: at its end, "Ana R." made two full stops. */}
              <Text className="flex-1 text-muted-foreground text-meta">
                Before you send, check that the name {method.accountName} shows in your app.
              </Text>
            </View>
          ) : null}
          {method.qr?.url ? (
            <Text className="text-muted-foreground text-meta text-center mt-3 px-4">
              Paying from this phone? Save the QR, then in GCash, Maya or your bank app tap Scan and choose it.
            </Text>
          ) : null}
        </ScrollView>

        <View className="flex-row justify-center gap-3 px-5 pt-2 pb-3">
          <PayAction
            icon={copied ? CheckIcon : CopyIcon}
            label={copied ? 'Copied' : 'Copy number'}
            onPress={() => void copy()}
          />
          {CAN_HANDLE_FILES && method.qr?.url ? (
            <PayAction
              icon={DownloadIcon}
              label={saving ? 'Saving…' : 'Save to Photos'}
              busy={saving}
              onPress={() => void save()}
            />
          ) : null}
        </View>
      </InsetFrame>
      <ToastInModal active={visible} />
    </Modal>
  );
}
