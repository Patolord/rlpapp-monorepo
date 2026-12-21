import type { FormQuestion } from "@rlpapp/shared/manutencao/serviceOrders";

import { VisitPhotosField } from "@/components/ordens-servico/visit-photos-field";
import { ChoiceChips, ChoiceGroup, Field } from "@/components/ui";
import type { VisitAnswer } from "@/lib/service-visits";

/** Uma pergunta do formulário, com o campo que o tipo dela pede. */
export function QuestionField({
  clientId,
  question,
  answer,
  error,
  onChange,
}: {
  clientId: string;
  question: FormQuestion;
  answer: VisitAnswer | undefined;
  error?: string;
  onChange: (answer: VisitAnswer) => void;
}) {
  const label = question.required ? question.label : `${question.label} (opcional)`;
  const options = (question.options ?? []).map((option) => ({ value: option, label: option }));
  switch (question.kind) {
    case "yes_no":
      return (
        <ChoiceGroup
          label={label}
          value={answer?.text ?? null}
          options={[
            { value: "yes", label: "Sim" },
            { value: "no", label: "Não" },
          ]}
          onChange={(text) => onChange({ text })}
          error={error}
        />
      );
    case "choice":
      return (
        <ChoiceGroup
          label={label}
          value={answer?.options?.[0] ?? null}
          columns={1}
          options={options}
          onChange={(option) => onChange({ options: [option] })}
          error={error}
        />
      );
    case "multi_choice":
      return (
        <ChoiceChips
          label={label}
          values={answer?.options ?? []}
          options={options}
          onChange={(selected) => onChange({ options: selected })}
          error={error}
        />
      );
    case "photo":
      return (
        <VisitPhotosField
          clientId={clientId}
          label={label}
          photos={answer?.photos ?? []}
          onChange={(photos) => onChange({ photos })}
          error={error}
        />
      );
    case "text":
    case "long_text":
    case "number":
      return (
        <Field
          label={label}
          value={answer?.text ?? ""}
          onChangeText={(text) => onChange({ text })}
          multiline={question.kind === "long_text"}
          // Uma medição pode ter mais de um valor ("12,5 / 18,0"): teclado de números com sinais.
          keyboardType={question.kind === "number" ? "numbers-and-punctuation" : "default"}
          maxLength={4000}
          error={error}
        />
      );
  }
}
