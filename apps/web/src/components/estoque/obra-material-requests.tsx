import { api } from "@rlpapp/backend/convex/_generated/api";
import type { Id } from "@rlpapp/backend/convex/_generated/dataModel";
import type { FunctionReturnType } from "convex/server";
import {
  inventoryRequestDisplayStatus,
  remainingToSend,
  requestItemProgressLabel,
} from "@rlpapp/shared/estoque/requests";
import { useMutation } from "convex/react";
import { Check, CheckCheck, Truck, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { InventoryMovementDialog } from "@/components/estoque/inventory-movement-dialog";
import { InventoryRequestBadge } from "@/components/estoque/inventory-request-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getErrorMessage } from "@/lib/errors";
import { formatMaterialLabel } from "@/lib/material-import";

type Access = FunctionReturnType<typeof api.inventory.getAccess>;
type Project = FunctionReturnType<typeof api.inventory.listProjects>[number];
type RequestRow = FunctionReturnType<
  typeof api.inventoryRequests.listOfficeRequests
>[number];

export function ObraMaterialRequests({
  requests,
  access,
  projects,
  emptyText,
}: {
  requests: RequestRow[];
  access: Access;
  projects: Project[];
  emptyText: string;
}) {
  const reviewRequest = useMutation(api.inventoryRequests.reviewRequest);
  const closePartiallySent = useMutation(
    api.inventoryRequests.closePartiallySent
  );
  const [selected, setSelected] = useState<RequestRow | null>(null);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [fulfillRequest, setFulfillRequest] = useState<RequestRow | null>(null);

  async function submitReview() {
    if (!selected || !reason.trim()) {
      toast.error("Informe a justificativa");
      return;
    }
    setSubmitting(true);
    try {
      await reviewRequest({
        requestId: selected._id,
        decision,
        reason,
      });
      toast.success(
        decision === "approve" ? "Pedido aprovado" : "Pedido recusado"
      );
      setSelected(null);
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao analisar o pedido"));
    } finally {
      setSubmitting(false);
    }
  }

  async function closeRequest(request: RequestRow) {
    if (
      !window.confirm(
        "Encerrar o pedido sem enviar o restante? O que já saiu continua registrado."
      )
    ) {
      return;
    }
    try {
      await closePartiallySent({ requestId: request._id });
      toast.success("Pedido encerrado");
    } catch (error) {
      toast.error(getErrorMessage(error, "Erro ao encerrar o pedido"));
    }
  }

  if (requests.length === 0) {
    return (
      <Card>
        <CardContent className="py-12 text-center text-sm text-muted-foreground">
          {emptyText}
        </CardContent>
      </Card>
    );
  }

  return (
    <>
      <div className="grid gap-4">
        {requests.map((request) => {
          const partiallySent =
            inventoryRequestDisplayStatus(request) === "partially_sent";
          return (
            <Card key={request._id}>
              <CardHeader>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <CardTitle className="text-base">
                      {request.projectName}
                    </CardTitle>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {request.requestedByName} ·{" "}
                      {new Date(request.createdAt).toLocaleString("pt-BR")}
                    </p>
                  </div>
                  <InventoryRequestBadge request={request} />
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                {request.items.map((item) => {
                  const progress = requestItemProgressLabel(item);
                  return (
                    <p key={item._id} className="text-sm">
                      {item.quantity.toLocaleString("pt-BR")} {item.unit ?? ""}{" "}
                      {formatMaterialLabel(item.materialName, item.variantLabel)}
                      {item.markedDepleted ? " · acabou no campo" : ""}
                      {progress ? (
                        <span className="text-muted-foreground"> · {progress}</span>
                      ) : null}
                    </p>
                  );
                })}
                {request.reviewNotes ? (
                  <p className="text-sm text-muted-foreground">
                    {request.reviewNotes}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {request.status === "pending" &&
                    access.canReviewMaterialRequests && (
                      <>
                        <Button
                          size="sm"
                          onClick={() => {
                            setSelected(request);
                            setDecision("approve");
                            setReason("");
                          }}
                        >
                          <Check />
                          Aprovar
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => {
                            setSelected(request);
                            setDecision("reject");
                            setReason("");
                          }}
                        >
                          <X />
                          Recusar
                        </Button>
                      </>
                    )}
                  {request.status === "approved" &&
                    access.canFulfillMaterialRequests && (
                      <Button
                        size="sm"
                        onClick={() => setFulfillRequest(request)}
                      >
                        <Truck />
                        {partiallySent ? "Enviar o restante" : "Enviar para a obra"}
                      </Button>
                    )}
                  {partiallySent && access.canFulfillMaterialRequests && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => void closeRequest(request)}
                    >
                      <CheckCheck />
                      Encerrar pedido
                    </Button>
                  )}
                </div>
              </CardContent>
            </Card>
          );
        })}
      </div>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {decision === "approve" ? "Aprovar pedido" : "Recusar pedido"}
            </DialogTitle>
            <DialogDescription>
              A aprovação não movimenta estoque. O Estoque envia depois.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="justificativa">Justificativa</Label>
            <Textarea
              id="justificativa"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Por que este pedido pode ou não ser atendido"
            />
          </div>
          <DialogFooter>
            <Button
              variant={decision === "reject" ? "destructive" : "default"}
              onClick={() => void submitReview()}
              disabled={submitting}
            >
              {submitting ? "Salvando..." : "Confirmar decisão"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {fulfillRequest && (
        <FulfillRequestDialog
          request={fulfillRequest}
          access={access}
          projects={projects}
          onClose={() => setFulfillRequest(null)}
        />
      )}
    </>
  );
}

function FulfillRequestDialog({
  request,
  access,
  projects,
  onClose,
}: {
  request: RequestRow;
  access: Access;
  projects: Project[];
  onClose: () => void;
}) {
  return (
    <InventoryMovementDialog
      access={access}
      projects={projects}
      fixedProjectId={request.projectId as Id<"projects">}
      scope="central"
      requestId={request._id}
      prefillLines={request.items
        .filter((item) => remainingToSend(item) > 0)
        .map((item) => ({
          materialId: item.materialId,
          name: item.materialName,
          variantLabel: item.variantLabel,
          unit: item.unit,
          quantity: remainingToSend(item),
        }))}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      trigger={null}
    />
  );
}
