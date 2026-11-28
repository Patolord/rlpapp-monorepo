import { createFileRoute, redirect } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PermissionGate } from "@/components/role-area-gate";
import { TakeoffWebEditorHost } from "@/components/takeoff/web-editor-host";

export const Route = createFileRoute("/takeoff/app/$workspaceId")({
  beforeLoad: async ({ context }) => {
    if (!context.userId) {
      throw redirect({ to: "/" });
    }
  },
  component: TakeoffWorkspaceEditorRoute,
});

function TakeoffWorkspaceEditorRoute() {
  const { workspaceId } = Route.useParams();
  return (
    <AuthShell>
      <PermissionGate permissions={["takeoff.use"]}>
        <TakeoffWebEditorHost workspaceId={workspaceId === "novo" ? null : workspaceId} />
      </PermissionGate>
    </AuthShell>
  );
}
