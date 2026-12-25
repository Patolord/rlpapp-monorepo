import {
  formatAnswer,
  formatServiceOrderNumber,
  SERVICE_ORDER_OUTCOME_LABELS,
  SERVICE_ORDER_TYPE_LABELS,
} from "@rlpapp/shared/manutencao/serviceOrders";
import { competenceLabel, PMOC_RESULT_LABELS } from "@rlpapp/shared/manutencao/pmoc";
import { distinctSiteName } from "@rlpapp/shared/manutencao/sites";
import type { ReactNode } from "react";

import {
  shortDateTime,
  visitDuration,
  type VisitReport,
} from "@/lib/engenharia/service-orders";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-neutral-200 pt-4">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-neutral-500">{label}</dt>
      <dd className="font-medium">{children}</dd>
    </div>
  );
}

function Photos({ photos }: { photos: Array<{ _id: string; url: string }> }) {
  if (photos.length === 0) return null;
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 print:grid-cols-4">
      {photos.map((photo, index) => (
        <a key={photo._id} href={photo.url} target="_blank" rel="noreferrer">
          <img
            src={photo.url}
            alt={`Foto ${index + 1}`}
            className="aspect-square w-full rounded-md border object-cover"
          />
        </a>
      ))}
    </div>
  );
}

function SignatureBox({
  title,
  signature,
  fallbackName,
}: {
  title: string;
  signature: VisitReport["customerSignature"];
  fallbackName?: string | null;
}) {
  return (
    <div className="flex flex-1 flex-col items-center">
      <div className="flex h-24 w-full items-end justify-center border-b border-neutral-400">
        {signature ? (
          <svg
            viewBox={`0 0 ${signature.width} ${signature.height}`}
            className="h-full max-w-full"
            role="img"
            aria-label={`Assinatura: ${title}`}
          >
            <path
              d={signature.path}
              fill="none"
              stroke="#171717"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        ) : (
          <span className="pb-1 text-xs text-neutral-500">Sem assinatura</span>
        )}
      </div>
      <p className="pt-1 text-xs font-medium">{signature?.name ?? fallbackName ?? title}</p>
      <p className="text-xs text-neutral-500">{title}</p>
    </div>
  );
}

/** O relatório da visita, igual na tela e na impressão (ou PDF) para o cliente. */
export function ServiceOrderReport({ order }: { order: VisitReport }) {
  const answers = new Map(order.answers.map((answer) => [answer.questionId, answer]));
  const siteName = distinctSiteName(order);
  const photoUrls = new Map(order.photos.map((photo) => [photo._id as string, photo]));
  return (
    <article className="space-y-4 rounded-xl border bg-white p-6 text-sm text-neutral-900 print:rounded-none print:border-0 print:p-0">
      <header className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs text-neutral-500">RLP Engenharia</p>
          <h2 className="text-lg font-semibold">
            {formatServiceOrderNumber(order.number)} · {SERVICE_ORDER_TYPE_LABELS[order.type]}
          </h2>
        </div>
        {order.outcome ? (
          <p className="text-right text-sm font-semibold">
            {SERVICE_ORDER_OUTCOME_LABELS[order.outcome]}
          </p>
        ) : null}
      </header>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 print:grid-cols-3">
        <Fact label="Cliente">{order.customerName}</Fact>
        {siteName ? <Fact label="Local">{siteName}</Fact> : null}
        {order.planName ? (
          <Fact label="Plano de PMOC">
            {order.planName}
            {order.competence ? ` · ${competenceLabel(order.competence)}` : null}
          </Fact>
        ) : null}
        <Fact label="Endereço">{order.address ?? "Não informado"}</Fact>
        <Fact label="Técnico">{order.technicianName ?? "Sem técnico"}</Fact>
        {order.scheduledFor === undefined ? null : (
          <Fact label="Agendada para">
            {order.scheduledFor ? shortDateTime(order.scheduledFor) : "Aberta no local"}
          </Fact>
        )}
        <Fact label="Check-in">{order.checkIn ? shortDateTime(order.checkIn.at) : "–"}</Fact>
        <Fact label="Check-out">
          {order.checkOut ? shortDateTime(order.checkOut.at) : "–"}
          {order.checkIn && order.checkOut
            ? ` (${visitDuration(order.checkIn.at, order.checkOut.at)})`
            : null}
        </Fact>
      </dl>

      {order.description ? (
        <Section title="O que precisa ser feito">
          <p className="whitespace-pre-wrap">{order.description}</p>
        </Section>
      ) : null}

      {order.status === "completed" && order.form ? (
        <Section title={order.form.name}>
          <dl className="divide-y divide-neutral-200">
            {order.form.questions.map((question) => {
              const answer = answers.get(question.id);
              return (
                <div key={question.id} className="break-inside-avoid py-2">
                  <dt className="text-neutral-600">{question.label}</dt>
                  <dd className="font-medium whitespace-pre-wrap">
                    {question.kind === "photo" && answer?.photoIds?.length ? (
                      <Photos photos={answer.photoIds.flatMap((id) => photoUrls.get(id) ?? [])} />
                    ) : (
                      formatAnswer(question, answer)
                    )}
                  </dd>
                </div>
              );
            })}
          </dl>
        </Section>
      ) : null}

      {order.equipmentChecks.length > 0 ? (
        <Section title="Equipamentos conferidos">
          <div className="space-y-4">
            {order.equipmentChecks.map((check) => (
              <div key={check.equipmentId} className="break-inside-avoid space-y-1.5">
                <p className="font-semibold">
                  {check.equipmentLabel}
                  {check.environment ? (
                    <span className="font-normal text-neutral-500"> · {check.environment}</span>
                  ) : null}
                </p>
                <ul className="grid gap-x-6 sm:grid-cols-2 print:grid-cols-2">
                  {check.results.map((result) => (
                    <li
                      key={result.activityId}
                      className="flex justify-between gap-3 border-b border-neutral-100 py-1 text-xs"
                    >
                      <span>{result.label}</span>
                      <span
                        className={
                          result.result === "no" ? "font-semibold text-red-700" : "font-semibold"
                        }
                      >
                        {PMOC_RESULT_LABELS[result.result]}
                      </span>
                    </li>
                  ))}
                </ul>
                {check.results.length === 0 ? (
                  <p className="text-neutral-500">Não conferido nesta visita.</p>
                ) : null}
                {check.note ? <p className="whitespace-pre-wrap">{check.note}</p> : null}
                <Photos photos={check.photos} />
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {order.report ? (
        <Section title="Relatório">
          <p className="whitespace-pre-wrap">{order.report}</p>
        </Section>
      ) : null}

      {order.problems.length > 0 ? (
        <Section title="Problemas encontrados">
          <div className="space-y-4">
            {order.problems.map((problem, index) => (
              <div key={index} className="break-inside-avoid space-y-1.5">
                {problem.equipment || problem.stopped ? (
                  <p className="font-semibold">
                    {[problem.equipment, problem.stopped ? "Equipamento parado" : null]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                ) : null}
                <p className="whitespace-pre-wrap">{problem.description}</p>
                <Photos photos={problem.photos} />
              </div>
            ))}
          </div>
        </Section>
      ) : null}

      {order.pendingNote ? (
        <Section title="O que ficou pendente">
          <p className="whitespace-pre-wrap">{order.pendingNote}</p>
          {order.pendingResolvedAt ? (
            <p className="text-xs text-neutral-500">
              Resolvido em {shortDateTime(order.pendingResolvedAt)}
              {order.pendingResolvedByName ? ` por ${order.pendingResolvedByName}` : null}
            </p>
          ) : null}
        </Section>
      ) : null}

      {order.status === "completed" ? (
        <div className="flex break-inside-avoid gap-8 border-t border-neutral-200 pt-4">
          <SignatureBox
            title="Técnico"
            signature={order.technicianSignature}
            fallbackName={order.technicianName}
          />
          <SignatureBox title="Cliente" signature={order.customerSignature} />
        </div>
      ) : null}
    </article>
  );
}
