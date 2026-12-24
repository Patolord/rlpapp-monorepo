import { api } from "@rlpapp/backend/convex/_generated/api";
import { PERMISSION_LABELS } from "@rlpapp/shared/auth/permissions";
import {
  LIVE_LOCATION_MAX_STRETCH_MS,
  LIVE_LOCATION_NOTICE,
  LIVE_LOCATION_NOTICE_VERSION,
} from "@rlpapp/shared/rh/liveLocation";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { usePackedQuery } from "@/hooks/use-packed-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

const MAX_STRETCH_HOURS = LIVE_LOCATION_MAX_STRETCH_MS / (60 * 60 * 1000);
const VIEW_PERMISSION = PERMISSION_LABELS["rh.ponto.localizacao"];

function Rule({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-sm font-semibold">{title}</dt>
      <dd className="text-sm text-muted-foreground">{children}</dd>
    </div>
  );
}

/**
 * Explica ao RH, em palavras simples, as regras da localização em serviço
 * (quando compartilha, o que fica guardado, quando para, quem vê), mostra o
 * aviso que a pessoa lê no app e o que conferir antes de ligar. O liga/desliga
 * de cada pessoa fica na lista "Quem bate ponto".
 */
export function LiveLocationCard() {
  const people = usePackedQuery(api.timeClock.listClockPeople, {});
  const [noticeOpen, setNoticeOpen] = useState(false);

  const sharing = (people ?? []).filter((person) => person.clocksIn && person.sharesLocation);
  const waiting = sharing.filter((person) => person.locationNoticeAt === null).length;

  return (
    <Card>
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base">Localização em serviço</CardTitle>
          <span className="text-sm text-muted-foreground">
            {people === undefined
              ? "…"
              : sharing.length === 0
                ? "Desligada para todos"
                : `Ligada para ${sharing.length} pessoa(s)${
                    waiting > 0 ? ` · ${waiting} aguardando ciência` : ""
                  }`}
          </span>
        </div>
        <p className="text-sm text-muted-foreground">
          O app pode compartilhar a posição de quem está em serviço, para o mapa mostrar a equipe
          de campo em tempo real. Vem desligada: você liga pessoa por pessoa, na coluna
          “Localização em serviço” da lista acima, e nada é enviado antes de a pessoa ler o aviso
          no app e dar ciência.
        </p>
      </CardHeader>
      <CardContent className="space-y-5">
        <dl className="grid gap-x-8 gap-y-4 md:grid-cols-2">
          <Rule title="Quando compartilha">
            Só em serviço: da entrada (ou da volta do almoço) até a saída para o almoço ou o fim
            do expediente. No almoço, nas folgas e fora do expediente o app não lê a localização.
          </Rule>
          <Rule title="O que fica guardado">
            Só a última posição de cada pessoa, substituída a cada envio. Não existe histórico de
            trajeto.
          </Rule>
          <Rule title="Quando para">
            A posição é apagada na saída para o almoço e no fim do expediente. Se a pessoa
            esquecer de marcar a saída, o compartilhamento para sozinho {MAX_STRETCH_HOURS} horas
            depois da última marcação e nunca passa da meia-noite.
          </Rule>
          <Rule title="Quem vê">
            Só quem tem a permissão “{VIEW_PERMISSION}”, no Mapa e em Ponto → Agora. A pessoa vê
            no app, a qualquer momento, se a localização está sendo compartilhada.
          </Rule>
        </dl>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="outline" size="sm" onClick={() => setNoticeOpen(true)}>
            Ver o aviso que a pessoa lê no app
          </Button>
          <p className="text-sm text-muted-foreground">
            O ponto não depende disto: quem não compartilha marca o ponto normalmente.
          </p>
        </div>

        <div className="rounded-md border border-border bg-muted/40 px-4 py-3">
          <h3 className="text-sm font-semibold">Antes de ligar</h3>
          <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm marker:text-muted-foreground">
            <li>Avise a equipe por escrito, numa política interna ou num termo de ciência.</li>
            <li>Ligue só para quem trabalha em campo.</li>
            <li>
              Dê a permissão “{VIEW_PERMISSION}” só a quem acompanha a equipe, em{" "}
              <Link to="/configuracoes/usuarios" className="text-primary hover:underline">
                Configurações → Usuários
              </Link>
              .
            </li>
            <li>Em celular pessoal, combine o uso com a pessoa.</li>
          </ul>
        </div>

        <p className="text-xs text-muted-foreground">
          Base legal: legítimo interesse do empregador (LGPD, art. 7º, IX). O que a equipe pode
          consultar sobre o tratamento está na{" "}
          <Link to="/politica-privacidade" className="text-primary hover:underline">
            Política de Privacidade
          </Link>
          .
        </p>
      </CardContent>

      <LiveLocationNoticeDialog open={noticeOpen} onClose={() => setNoticeOpen(false)} />
    </Card>
  );
}

/** O aviso de ciência, palavra por palavra como aparece no app. */
function LiveLocationNoticeDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-h-[calc(100svh-2rem)] max-w-xl overflow-y-auto">
        <DialogHeader className="pr-6">
          <DialogTitle>O aviso que a pessoa lê no app</DialogTitle>
          <DialogDescription>
            O compartilhamento só começa depois que a pessoa lê este texto no app e toca em “
            {LIVE_LOCATION_NOTICE.acknowledge}”. Versão {LIVE_LOCATION_NOTICE_VERSION} do aviso.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4 rounded-lg border border-border bg-card p-4">
          <div className="space-y-1.5">
            <h3 className="text-base font-semibold">{LIVE_LOCATION_NOTICE.title}</h3>
            <p className="text-sm">{LIVE_LOCATION_NOTICE.intro}</p>
          </div>
          <dl className="space-y-3">
            {LIVE_LOCATION_NOTICE.items.map((item) => (
              <div key={item.title} className="space-y-0.5">
                <dt className="text-sm font-semibold">{item.title}</dt>
                <dd className="text-sm text-muted-foreground">{item.text}</dd>
              </div>
            ))}
          </dl>
          {/* O rótulo do botão do app, sem cara de botão: aqui ele não faz nada. */}
          <p className="border-t border-border pt-3 text-sm text-muted-foreground">
            Botão de ciência no app:{" "}
            <span className="font-medium text-foreground">
              “{LIVE_LOCATION_NOTICE.acknowledge}”
            </span>
          </p>
        </div>
      </DialogContent>
    </Dialog>
  );
}
