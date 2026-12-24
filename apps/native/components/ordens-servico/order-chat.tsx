import { useAuth } from "@clerk/expo";
import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useHeaderHeight } from "@react-navigation/elements";
import { useMutation } from "convex/react";
import { useMemo, useState } from "react";
import { FlatList, StyleSheet, Text, TextInput, View } from "react-native";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { OfflineBanner } from "@/components/campo/offline-banner";
import { EmptyState, IconButton, LoadingState, useToast } from "@/components/ui";
import { getErrorMessage } from "@/lib/errors";
import { dateTimeLabel } from "@/lib/service-order-agenda";
import { colors, radius, space, type } from "@/lib/field-theme";
import { PaperPlaneRightIcon } from "@/lib/icons";
import { useCachedQuery } from "@/lib/use-cached-query";
import { useOnline } from "@/lib/use-online";

/** Conversa da OS entre o técnico e o escritório. */
export function OrderChat({ orderId }: { orderId: Id<"serviceOrders"> }) {
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const toast = useToast();
  const online = useOnline();
  const { userId } = useAuth();
  const { data: messages, cacheChecked } = useCachedQuery(
    userId ? `os-conversa:${userId}:${orderId}` : null,
    api.serviceOrders.messages,
    { orderId }
  );
  const postMessage = useMutation(api.serviceOrders.postMessage);
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  // Lista invertida: a mais nova fica embaixo, junto do campo.
  const newestFirst = useMemo(() => [...(messages ?? [])].reverse(), [messages]);
  const canSend = online && !sending && text.trim() !== "";

  async function handleSend() {
    if (!canSend) return;
    setSending(true);
    try {
      await postMessage({ orderId, text: text.trim() });
      setText("");
    } catch (error) {
      toast.error(getErrorMessage(error, "A mensagem não foi enviada. Tente de novo."));
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={styles.screen}>
      <OfflineBanner detail="As mensagens voltam a enviar com o sinal." style={styles.banner} />
      {messages === undefined && !cacheChecked ? (
        <LoadingState />
      ) : newestFirst.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState title="Nenhuma mensagem" description="Escreva para combinar algo desta visita com o escritório." />
        </View>
      ) : (
        <FlatList
          inverted
          data={newestFirst}
          keyExtractor={(message) => message._id}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={styles.list}
          renderItem={({ item }) => (
            <View style={[styles.bubble, item.mine ? styles.mine : styles.theirs]}>
              {item.mine ? null : <Text style={[type.caption, { color: colors.primary }]}>{item.authorName}</Text>}
              <Text style={[type.body, { color: colors.text }]} selectable>
                {item.text}
              </Text>
              <Text style={styles.time}>{dateTimeLabel(item.createdAt)}</Text>
            </View>
          )}
        />
      )}
      <View style={[styles.composer, { paddingBottom: insets.bottom + space.sm }]}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder="Escreva uma mensagem"
          placeholderTextColor={colors.textMuted}
          accessibilityLabel="Mensagem"
          multiline
          maxLength={2000}
          style={styles.input}
        />
        <IconButton
          label="Enviar"
          tone="primary"
          size={48}
          disabled={!canSend}
          onPress={() => void handleSend()}
          icon={<PaperPlaneRightIcon size={20} color={colors.onPrimary} weight="fill" />}
        />
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  banner: { margin: space.screen, marginBottom: 0 },
  emptyWrap: { flex: 1, padding: space.screen },
  list: { padding: space.screen, gap: space.sm },
  bubble: { maxWidth: "82%", borderRadius: radius.md, paddingHorizontal: space.md, paddingVertical: space.sm, gap: 2 },
  mine: { alignSelf: "flex-end", backgroundColor: colors.primarySoft },
  theirs: { alignSelf: "flex-start", backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  time: { ...type.caption, color: colors.textSecondary, alignSelf: "flex-end" },
  composer: {
    flexDirection: "row",
    alignItems: "flex-end",
    gap: space.sm,
    paddingHorizontal: space.screen,
    paddingTop: space.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  input: {
    ...type.body,
    flex: 1,
    minHeight: 48,
    maxHeight: 140,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.controlBorder,
    color: colors.text,
    textAlignVertical: "center",
  },
});
