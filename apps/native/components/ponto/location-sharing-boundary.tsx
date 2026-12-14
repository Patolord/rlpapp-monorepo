import React from "react";

import { stopLocationSharing } from "@/lib/location-sharing";

/**
 * Cerca a localização em serviço: se algo nela quebrar (consulta recusada,
 * backend sem a função), some só ela. A marcação de ponto e o resto do app
 * seguem como sempre, e o compartilhamento é desligado por segurança.
 */
export class LocationSharingBoundary extends React.Component<
  {
    children: React.ReactNode;
    /** Mudou (outra conta entrou): tenta de novo. */
    resetKey?: string | null;
  },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(): void {
    void stopLocationSharing(null);
  }

  componentDidUpdate(previous: { resetKey?: string | null }): void {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render(): React.ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
