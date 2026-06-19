import { Capacitor, registerPlugin } from "@capacitor/core";
import { API_BASE } from "./apiBase";

type NativeUploadState = {
  status: "processing" | "done" | "error" | "missing";
  response?: string;
  error?: string;
  updatedAt?: number;
};

interface BackgroundUploadPlugin {
  startUpload(options: {
    key: string;
    url: string;
    base64: string;
    fileName: string;
    mimeType: string;
    fields: Record<string, string>;
    headers: Record<string, string>;
  }): Promise<NativeUploadState>;
  getUpload(options: { key: string }): Promise<NativeUploadState>;
}

const NativeBackgroundUpload = registerPlugin<BackgroundUploadPlugin>("BackgroundUpload");
export const NATIVE_UPLOAD_PREFIX = "native-upload:";

function nativeAvailable() {
  return Capacitor.isNativePlatform() && (Capacitor.getPlatform() === "ios" || Capacitor.getPlatform() === "android");
}

async function fileBase64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const chunkSize = 32 * 1024;
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(bytes.length, offset + chunkSize)));
  }
  return btoa(binary);
}

export async function startNativeBackgroundUpload(args: {
  key: string;
  file: File;
  today: string;
  mode?: "schedule" | "syllabus";
  headers: Record<string, string>;
}): Promise<boolean> {
  if (!nativeAvailable()) return false;
  await NativeBackgroundUpload.startUpload({
    key: args.key,
    url: `${API_BASE}/api/extract/jobs`,
    base64: await fileBase64(args.file),
    fileName: args.file.name || "upload",
    mimeType: args.file.type || "application/octet-stream",
    fields: { today: args.today, ...(args.mode ? { mode: args.mode } : {}) },
    headers: { ...args.headers, "X-SS-Job-Key": args.key },
  });
  return true;
}

export async function getNativeBackgroundUpload(id: string): Promise<NativeUploadState> {
  const key = id.startsWith(NATIVE_UPLOAD_PREFIX) ? id.slice(NATIVE_UPLOAD_PREFIX.length) : id;
  return NativeBackgroundUpload.getUpload({ key });
}
