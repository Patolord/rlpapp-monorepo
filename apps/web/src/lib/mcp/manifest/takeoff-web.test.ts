import { describe, expect, test } from "vitest";

import { stripTakeoffWorkspaceForMcp } from "./takeoff-web";

describe("stripTakeoffWorkspaceForMcp", () => {
  test("remove storage ids e a URL do JSON, e acrescenta appPath", () => {
    const stripped = stripTakeoffWorkspaceForMcp({
      id: "ws1",
      name: "Obra",
      projectStorageId: "kg2secret",
      projectUrl: "https://files.example/project.json",
      files: [
        {
          id: "file1",
          storageId: "kg2pdf",
          fileName: "planta.pdf",
          url: "https://files.example/planta.pdf",
        },
      ],
    }) as {
      id: string;
      appPath: string;
      projectStorageId?: unknown;
      projectUrl?: unknown;
      files: Array<{ storageId?: unknown; fileName: string; url: string }>;
    };

    expect(stripped.id).toBe("ws1");
    expect(stripped.appPath).toBe("/takeoff/app/ws1");
    expect(stripped.projectStorageId).toBeUndefined();
    expect(stripped.projectUrl).toBeUndefined();
    expect(stripped.files).toEqual([
      {
        id: "file1",
        fileName: "planta.pdf",
        url: "https://files.example/planta.pdf",
      },
    ]);
  });
});
