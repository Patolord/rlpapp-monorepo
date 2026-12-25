import type { api } from "@rlpapp/backend/convex/_generated/api";
import { PMOC_RESULT_LABELS } from "@rlpapp/shared/manutencao/pmoc";
import { formatAnswer } from "@rlpapp/shared/manutencao/serviceOrders";
import type { FunctionReturnType } from "convex/server";
import { Image } from "expo-image";
import { ScrollView, StyleSheet, Text, View } from "react-native";

import { SignatureImage } from "@/components/ordens-servico/signature-field";
import { KeyValueList, SectionTitle, Surface } from "@/components/ui";
import { colors, radius, space, type } from "@/lib/field-theme";

type OrderDetail = NonNullable<FunctionReturnType<typeof api.serviceOrders.get>>;

/** O que foi registrado na visita, só para leitura. */
export function OrderResult({ order }: { order: OrderDetail }) {
  const answers = new Map(order.answers.map((answer) => [answer.questionId, answer]));
  const signatures = [
    { label: "Cliente", signature: order.customerSignature },
    { label: "Técnico", signature: order.technicianSignature },
  ];
  return (
    <>
      {order.equipmentChecks.length > 0 ? (
        <View style={styles.group}>
          <SectionTitle title="Equipamentos conferidos" style={styles.title} />
          {order.equipmentChecks.map((check) => (
            <Surface key={check.equipmentId} style={styles.check}>
              <Text style={[type.bodyStrong, { color: colors.text }]}>{check.equipmentLabel}</Text>
              <Text style={styles.meta}>
                {(["yes", "no", "na"] as const)
                  .map((result) => ({ result, count: check.results.filter((item) => item.result === result).length }))
                  .filter(({ count }) => count > 0)
                  .map(({ result, count }) => `${count} ${PMOC_RESULT_LABELS[result]}`)
                  .join(" · ") || "Não conferido"}
              </Text>
              {check.results
                .filter((item) => item.result === "no")
                .map((item) => (
                  <Text key={item.activityId} style={[type.bodySm, { color: colors.warning }]}>
                    Não: {item.label}
                  </Text>
                ))}
              {check.note ? <Text style={[type.body, { color: colors.text }]}>{check.note}</Text> : null}
              <Photos photos={check.photos} />
            </Surface>
          ))}
        </View>
      ) : null}

      {order.form ? (
        <View style={styles.group}>
          <SectionTitle title={order.form.name} style={styles.title} />
          <KeyValueList
            items={order.form.questions
              .filter((question) => question.kind !== "photo")
              .map((question) => ({ label: question.label, value: formatAnswer(question, answers.get(question.id)) }))}
          />
        </View>
      ) : null}
      {order.report ? <KeyValueList items={[{ label: "Relatório", value: order.report }]} /> : null}

      {order.problems.length > 0 ? (
        <View style={styles.group}>
          <SectionTitle title="Problemas encontrados" style={styles.title} />
          {order.problems.map((problem, index) => (
            <Surface key={index} style={styles.check}>
              <Text style={[type.bodyStrong, { color: colors.text }]}>{problem.description}</Text>
              {problem.equipment || problem.stopped ? (
                <Text style={styles.meta}>
                  {[problem.equipment, problem.stopped ? "Parado" : null].filter(Boolean).join(" · ")}
                </Text>
              ) : null}
              <Photos photos={problem.photos} />
            </Surface>
          ))}
        </View>
      ) : null}

      {order.photos.length > 0 ? (
        <View style={styles.group}>
          <SectionTitle title="Fotos" style={styles.title} />
          <Photos photos={order.photos} />
        </View>
      ) : null}

      {signatures.some(({ signature }) => signature) ? (
        <View style={styles.group}>
          <SectionTitle title="Assinaturas" style={styles.title} />
          {signatures.map(({ label, signature }) =>
            signature ? (
              <Surface key={label} style={styles.check}>
                <SignatureImage signature={signature} />
                <Text style={styles.meta}>{signature.name ? `${label}: ${signature.name}` : label}</Text>
              </Surface>
            ) : null
          )}
        </View>
      ) : null}
    </>
  );
}

function Photos({ photos }: { photos: OrderDetail["photos"] }) {
  if (photos.length === 0) return null;
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.photos}>
      {photos.map((photo, index) => (
        <Image
          key={photo._id}
          source={{ uri: photo.url, cacheKey: photo._id }}
          style={styles.photo}
          contentFit="cover"
          accessibilityLabel={`Foto ${index + 1}`}
        />
      ))}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  group: { gap: space.sm },
  title: { paddingHorizontal: 0, paddingBottom: 0, paddingTop: space.sm },
  check: { gap: space.xs },
  meta: { ...type.bodySm, color: colors.textSecondary },
  photos: { gap: space.sm },
  photo: { width: 160, height: 160, borderRadius: radius.sm, backgroundColor: colors.surfaceMuted },
});
