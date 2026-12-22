import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import { useAction, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { suggestedDueAt } from "@/lib/atendimentos/case-time";
import { fromDateTimeInput, toDateTimeInput } from "@/lib/engenharia/service-orders";
import { getErrorMessage } from "@/lib/errors";

import { CaseDialog, CheckField, PersonSelect } from "./case-fields";

export type CaseDetailData = NonNullable<FunctionReturnType<typeof api.whatsappCases.get>>;

const SUBJECT_MAX = 120;
const TEXT_MAX = 2000;

function DueField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-2">
      <Label htmlFor="case-due">Prazo</Label>
      <Input
        id="case-due"
        type="datetime-local"
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function SubjectFields({
  subject,
  summary,
  onSubject,
  onSummary,
}: {
  subject: string;
  summary: string;
  onSubject: (value: string) => void;
  onSummary: (value: string) => void;
}) {
  return (
    <>
      <div className="space-y-2">
        <Label htmlFor="case-subject">Assunto</Label>
        <Input
          id="case-subject"
          value={subject}
          maxLength={SUBJECT_MAX}
          placeholder="Ex.: Ar do escritório não gela"
          onChange={(event) => onSubject(event.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="case-summary">Resumo do pedido</Label>
        <Textarea
          id="case-summary"
          rows={4}
          value={summary}
          maxLength={TEXT_MAX}
          onChange={(event) => onSummary(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">
          Quem não atende esta linha lê só este resumo, sem ver a conversa.
        </p>
      </div>
    </>
  );
}

export function OpenCaseDialog({
  conversationId,
  contactName,
  notifyBlocked,
  onOpened,
  onClose,
}: {
  conversationId: number;
  contactName: string;
  notifyBlocked: string | null;
  onOpened: () => void;
  onClose: () => void;
}) {
  const me = useQuery(api.users.getCurrentUser);
  const open = useAction(api.whatsappCases.open);
  const [subject, setSubject] = useState("");
  const [summary, setSummary] = useState("");
  const [chosen, setChosen] = useState<Id<"users"> | null>(null);
  const [due, setDue] = useState(() => toDateTimeInput(suggestedDueAt(Date.now())));
  const [notifyCustomer, setNotifyCustomer] = useState(true);
  const assigneeId = chosen ?? me?._id ?? null;
  const dueAt = fromDateTimeInput(due);

  return (
    <CaseDialog
      title="Abrir atendimento"
      description={`${contactName}. O número do protocolo sai ao abrir.`}
      action="Abrir atendimento"
      success="Atendimento aberto"
      ready={subject.trim() !== "" && assigneeId !== null && dueAt !== null}
      onClose={onClose}
      onSubmit={async () => {
        if (!assigneeId || dueAt === null) return null;
        const result = await open({
          chatwootConversationId: conversationId,
          subject,
          summary,
          assigneeId,
          dueAt,
          notifyCustomer: notifyCustomer && !notifyBlocked,
        });
        onOpened();
        return result.warning;
      }}
    >
      <SubjectFields
        subject={subject}
        summary={summary}
        onSubject={setSubject}
        onSummary={setSummary}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="case-assignee">Responsável</Label>
          <PersonSelect id="case-assignee" value={assigneeId} onChange={setChosen} />
        </div>
        <DueField value={due} onChange={setDue} />
      </div>
      <CheckField
        id="case-notify"
        title="Avisar o cliente no WhatsApp"
        checked={notifyCustomer}
        onChange={setNotifyCustomer}
        blocked={notifyBlocked}
        label="“Seu atendimento foi registrado sob o protocolo…”"
      />
    </CaseDialog>
  );
}

type ActionDialogProps = {
  detail: CaseDetailData;
  onDone: () => void;
  onClose: () => void;
};

export function EditCaseDialog({ detail, onDone, onClose }: ActionDialogProps) {
  const update = useAction(api.whatsappCases.update);
  const [subject, setSubject] = useState(detail.subject);
  const [summary, setSummary] = useState(detail.summary ?? "");
  const initialDue = toDateTimeInput(detail.dueAt);
  const [due, setDue] = useState(initialDue);
  // O campo não guarda segundos: sem mexer nele, vale o prazo exato de antes.
  const dueAt = due === initialDue ? detail.dueAt : fromDateTimeInput(due);

  return (
    <CaseDialog
      title={`Alterar ${detail.protocol}`}
      action="Salvar"
      success="Atendimento alterado"
      ready={subject.trim() !== "" && dueAt !== null}
      onClose={onClose}
      onSubmit={async () => {
        if (dueAt === null) return;
        await update({ caseId: detail._id, subject, summary, dueAt });
        onDone();
      }}
    >
      <SubjectFields
        subject={subject}
        summary={summary}
        onSubject={setSubject}
        onSummary={setSummary}
      />
      <DueField value={due} onChange={setDue} />
    </CaseDialog>
  );
}

export function TransferCaseDialog({ detail, onDone, onClose }: ActionDialogProps) {
  const transfer = useAction(api.whatsappCases.transfer);
  const [assigneeId, setAssigneeId] = useState<Id<"users"> | null>(null);
  const [note, setNote] = useState("");

  return (
    <CaseDialog
      title="Passar para outra pessoa"
      description="Ela recebe um aviso e vê o resumo e o seu recado. A conversa continua na linha em que chegou."
      action="Passar atendimento"
      success="Atendimento passado adiante"
      ready={assigneeId !== null && note.trim() !== ""}
      onClose={onClose}
      onSubmit={async () => {
        if (!assigneeId) return;
        await transfer({ caseId: detail._id, assigneeId, note });
        onDone();
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="case-next">Para quem</Label>
        <PersonSelect
          id="case-next"
          value={assigneeId}
          onChange={setAssigneeId}
          exclude={detail.assigneeId}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="case-note">Recado</Label>
        <Textarea
          id="case-note"
          rows={4}
          value={note}
          maxLength={TEXT_MAX}
          placeholder="O que o cliente pediu e o que falta fazer"
          onChange={(event) => setNote(event.target.value)}
        />
      </div>
    </CaseDialog>
  );
}

export function CloseCaseDialog({
  detail,
  attendsLine,
  notifyBlocked,
  onDone,
  onClose,
}: ActionDialogProps & { attendsLine: boolean; notifyBlocked: string | null }) {
  const me = useQuery(api.users.getCurrentUser);
  const close = useAction(api.whatsappCases.close);
  const sendEmail = useAction(api.whatsappCases.emailConversation);
  const [emailMe, setEmailMe] = useState(false);
  const emailBlocked = !attendsLine
    ? "Só quem atende a linha pode receber a conversa."
    : me?.email
      ? null
      : "Seu usuário não tem email no cadastro.";
  const [resolution, setResolution] = useState("");
  const [notifyCustomer, setNotifyCustomer] = useState(false);

  return (
    <CaseDialog
      title={`Encerrar ${detail.protocol}`}
      description="Se o cliente voltar com o mesmo assunto, dá para reabrir."
      action="Encerrar"
      success="Atendimento encerrado"
      ready={resolution.trim() !== ""}
      onClose={onClose}
      onSubmit={async () => {
        const result = await close({
          caseId: detail._id,
          resolution,
          notifyCustomer: notifyCustomer && !notifyBlocked,
        });
        let emailWarning: string | null = null;
        if (emailMe && !emailBlocked && me) {
          // O atendimento já está encerrado: uma falha aqui vira aviso, não erro.
          try {
            await sendEmail({ caseId: detail._id, recipientId: me._id });
          } catch (error) {
            emailWarning = `O email não saiu. ${getErrorMessage(error, "Tente de novo pelo botão Registrar por email.")}`;
          }
        }
        onDone();
        return [result.warning, emailWarning].filter(Boolean).join(" ") || null;
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="case-resolution">O que foi resolvido</Label>
        <Textarea
          id="case-resolution"
          rows={4}
          value={resolution}
          maxLength={TEXT_MAX}
          onChange={(event) => setResolution(event.target.value)}
        />
      </div>
      <CheckField
        id="case-close-notify"
        title="Avisar o cliente no WhatsApp"
        checked={notifyCustomer}
        onChange={setNotifyCustomer}
        blocked={notifyBlocked}
        label="O cliente recebe o protocolo e o texto acima."
      />
      <CheckField
        id="case-close-email"
        title="Receber a conversa no meu email"
        checked={emailMe}
        onChange={setEmailMe}
        blocked={emailBlocked}
        label="Registro interno. O cliente não recebe."
      />
    </CaseDialog>
  );
}

export function ReopenCaseDialog({ detail, onDone, onClose }: ActionDialogProps) {
  const reopen = useAction(api.whatsappCases.reopen);
  const [due, setDue] = useState(() => toDateTimeInput(suggestedDueAt(Date.now())));
  const dueAt = fromDateTimeInput(due);
  return (
    <CaseDialog
      title={`Reabrir ${detail.protocol}`}
      description={`Volta para a fila de ${detail.assigneeName}, com o mesmo protocolo.`}
      action="Reabrir"
      success="Atendimento reaberto"
      ready={dueAt !== null}
      onClose={onClose}
      onSubmit={async () => {
        if (dueAt === null) return;
        await reopen({ caseId: detail._id, dueAt });
        onDone();
      }}
    >
      <DueField value={due} onChange={setDue} />
    </CaseDialog>
  );
}

export function EmailCaseDialog({ detail, onDone, onClose }: ActionDialogProps) {
  const me = useQuery(api.users.getCurrentUser);
  const send = useAction(api.whatsappCases.emailConversation);
  const [chosen, setChosen] = useState<Id<"users"> | null>(null);
  const recipientId = chosen ?? (me?.email ? me._id : null);
  return (
    <CaseDialog
      title="Registrar por email"
      description="Registro interno: o Chatwoot envia a conversa inteira com o cliente, sem as notas internas. O cliente não recebe."
      action="Enviar"
      success="Envio pedido ao Chatwoot"
      ready={recipientId !== null}
      onClose={onClose}
      onSubmit={async () => {
        if (!recipientId) return;
        await send({ caseId: detail._id, recipientId });
        onDone();
      }}
    >
      <div className="space-y-2">
        <Label htmlFor="case-email">Quem recebe</Label>
        <PersonSelect id="case-email" value={recipientId} onChange={setChosen} needsEmail />
      </div>
    </CaseDialog>
  );
}
