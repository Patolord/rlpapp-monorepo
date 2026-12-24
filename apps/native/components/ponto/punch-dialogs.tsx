import { PunchCamera } from "@/components/ponto/punch-camera";
import { PunchPromptSheet } from "@/components/ponto/punch-prompt-sheet";
import { ReceiptModal } from "@/components/ponto/punch-receipt";
import type { Punch } from "@/components/ponto/use-punch";
import { ConfirmDialog } from "@/components/ui";

/** O que a marcação abre por cima da tela: câmera, perguntas e comprovante. */
export function PunchDialogs({ dialogs }: { dialogs: Punch["dialogs"] }) {
  const { prompt, confirm } = dialogs;
  return (
    <>
      <PunchCamera visible={dialogs.cameraOpen} onClose={dialogs.closeCamera} onCapture={dialogs.capture} />
      <PunchPromptSheet
        prompt={prompt?.prompt ?? null}
        nowMinute={prompt?.nowMinute ?? 24 * 60}
        onChoose={dialogs.choose}
        onClose={dialogs.closePrompt}
      />
      <ConfirmDialog
        open={confirm !== null}
        title="Registrar mesmo assim?"
        description={confirm?.description}
        confirmLabel="Registrar assim"
        onCancel={dialogs.closeConfirm}
        onConfirm={dialogs.acceptConfirm}
      />
      <ReceiptModal receipt={dialogs.receipt} onClose={dialogs.closeReceipt} />
    </>
  );
}
