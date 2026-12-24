import { createFileRoute, redirect } from "@tanstack/react-router";

import { AuthShell } from "@/components/auth-shell";
import { PermissionGate } from "@/components/role-area-gate";
import { TakeoffWebEditorHost } from "@/components/takeoff/web-editor-host";
import takeoffEditorCss from "../../takeoff-editor.css?url";

export const Route = createFileRoute("/takeoff/app/$workspaceId")({
  beforeLoad: async ({ context }) => {
    if (!context.userId) {
      throw redirect({ to: "/" });
    }
  },
  head: () => ({
    links: [
      { rel: "stylesheet", href: takeoffEditorCss },
      // A serifada só aparece no "fx" da barra de fórmulas da planilha.
      {
        rel: "stylesheet",
        href: "https://fonts.googleapis.com/css2?family=EB+Garamond:ital,wght@1,400..800&display=swap",
      },
    ],
  }),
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
