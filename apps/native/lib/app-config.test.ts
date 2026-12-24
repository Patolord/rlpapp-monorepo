import { expect, test } from "vitest";

import { expo } from "../app.json";

// LGPD/CLT (@rlpapp/shared/rh/liveLocation): a posição em serviço segue com a
// permissão "durante o uso". A permissão "sempre" nunca é pedida.
test("o app não pede localização em segundo plano", () => {
  const background = "android.permission.ACCESS_BACKGROUND_LOCATION";
  expect(expo.android.blockedPermissions).toContain(background);
  expect(expo.android.permissions).not.toContain(background);

  const location = expo.plugins.find((plugin) => plugin[0] === "expo-location");
  expect(location?.[1]).toMatchObject({ isAndroidBackgroundLocationEnabled: false });
});

// Um binário só recebe atualização OTA da mesma versão: é o que impede JS novo
// de chegar a um build sem o módulo nativo dele. Por isso, mudança nativa (módulo,
// plugin, permissão) sobe `expo.version` e pede binário novo antes da OTA.
test("a atualização OTA fica presa à versão do binário", () => {
  expect(expo.runtimeVersion).toEqual({ policy: "appVersion" });
});
