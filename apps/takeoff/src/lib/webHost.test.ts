import { afterEach, describe, expect, it } from "vitest";
import { getConvexSiteUrl, getConvexUrl, getWebUrl } from "./account/config";
import { assetUrl, configureWebHost, isWebMode } from "./webHost";
import {
  clearRememberedCloudPdfs,
  cloudPdfPath,
  cloudPdfStorageId,
  getRememberedCloudPdfName,
  getRememberedCloudPdfUrl,
  isCloudPdfPath,
  rememberCloudPdf,
} from "./webPdfCache";

describe("webHost & webPdfCache", () => {
  afterEach(() => {
    configureWebHost(null);
    clearRememberedCloudPdfs();
  });

  it("configura URLs dinâmicas e prefixo de assets quando em modo web", () => {
    expect(isWebMode()).toBe(false);
    expect(assetUrl("/logo-rlp.png")).toBe("/logo-rlp.png");

    configureWebHost({
      convexUrl: "https://preview-123.convex.cloud",
      webUrl: "https://rlpapp-preview.vercel.app",
      assetBaseUrl: "/takeoff-assets/",
      getJwt: async () => "jwt-token",
      getUser: () => ({ name: "Ana", email: "ana@rlpeng.com.br" }),
    });

    expect(isWebMode()).toBe(true);
    expect(getConvexUrl()).toBe("https://preview-123.convex.cloud");
    expect(getConvexSiteUrl()).toBe("https://preview-123.convex.site");
    expect(getWebUrl()).toBe("https://rlpapp-preview.vercel.app");
    expect(assetUrl("/logo-rlp.png")).toBe("/takeoff-assets/logo-rlp.png");
    expect(assetUrl("fonts/LiberationSans-Regular.ttf")).toBe(
      "/takeoff-assets/fonts/LiberationSans-Regular.ttf",
    );
  });

  it("identifica e memoriza URIs cloud://<storageId>", () => {
    const path = cloudPdfPath("kg2abc123");
    expect(path).toBe("cloud://kg2abc123");
    expect(isCloudPdfPath(path)).toBe(true);
    expect(isCloudPdfPath("/tmp/planta.pdf")).toBe(false);
    expect(isCloudPdfPath(null)).toBe(false);
    expect(cloudPdfStorageId(path)).toBe("kg2abc123");
    expect(cloudPdfStorageId("cloud://")).toBeNull();

    rememberCloudPdf("kg2abc123", "https://storage.example/signed", "1o-pav.pdf");
    expect(getRememberedCloudPdfUrl("kg2abc123")).toBe("https://storage.example/signed");
    expect(getRememberedCloudPdfName("kg2abc123")).toBe("1o-pav.pdf");
  });
});
