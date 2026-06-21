package com.getfasti.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.util.Base64;

import androidx.annotation.NonNull;
import androidx.work.BackoffPolicy;
import androidx.work.Constraints;
import androidx.work.Data;
import androidx.work.ExistingWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.OneTimeWorkRequest;
import androidx.work.WorkManager;
import androidx.work.Worker;
import androidx.work.WorkerParameters;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Iterator;
import java.util.UUID;
import java.util.concurrent.TimeUnit;

@CapacitorPlugin(name = "BackgroundUpload")
public class BackgroundUploadPlugin extends Plugin {
    static final String PREFS = "fasti_background_uploads";

    @PluginMethod
    public void startUpload(PluginCall call) {
        String key = call.getString("key", "");
        String url = call.getString("url", "");
        String base64 = call.getString("base64", "");
        if (key.isEmpty() || url.isEmpty() || base64.isEmpty()) {
            call.reject("Missing upload data");
            return;
        }

        try {
            SharedPreferences prefs = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            String existing = prefs.getString(key, null);
            if (existing != null && new JSONObject(existing).optString("status").equals("processing")) {
                call.resolve(stateObject(existing));
                return;
            }

            String boundary = "FastiBoundary" + UUID.randomUUID().toString().replace("-", "");
            File dir = new File(getContext().getFilesDir(), "background-uploads");
            if (!dir.exists() && !dir.mkdirs()) throw new IllegalStateException("Could not create upload directory");
            File body = new File(dir, key.replaceAll("[^a-zA-Z0-9._-]", "_") + ".multipart");
            byte[] fileBytes = Base64.decode(base64, Base64.DEFAULT);
            JSONObject fields = call.getObject("fields", new JSObject());
            try (BufferedOutputStream out = new BufferedOutputStream(new FileOutputStream(body))) {
                Iterator<String> names = fields.keys();
                while (names.hasNext()) {
                    String name = names.next();
                    write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"" + name + "\"\r\n\r\n" + fields.optString(name) + "\r\n");
                }
                write(out, "--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"" + safeName(call.getString("fileName", "upload")) + "\"\r\nContent-Type: " + call.getString("mimeType", "application/octet-stream") + "\r\n\r\n");
                out.write(fileBytes);
                write(out, "\r\n--" + boundary + "--\r\n");
            }

            JSONObject state = new JSONObject().put("status", "processing").put("updatedAt", System.currentTimeMillis());
            prefs.edit().putString(key, state.toString()).apply();
            Data input = new Data.Builder()
                .putString("key", key)
                .putString("url", url)
                .putString("bodyPath", body.getAbsolutePath())
                .putString("contentType", "multipart/form-data; boundary=" + boundary)
                .putString("headers", call.getObject("headers", new JSObject()).toString())
                .build();
            Constraints constraints = new Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build();
            OneTimeWorkRequest request = new OneTimeWorkRequest.Builder(UploadWorker.class)
                .setInputData(input)
                .setConstraints(constraints)
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 10, TimeUnit.SECONDS)
                .build();
            WorkManager.getInstance(getContext()).enqueueUniqueWork("fasti-upload-" + key, ExistingWorkPolicy.KEEP, request);
            call.resolve(stateObject(state.toString()));
        } catch (Exception error) {
            call.reject("Could not queue background upload", error);
        }
    }

    @PluginMethod
    public void getUpload(PluginCall call) {
        String key = call.getString("key", "");
        String raw = getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(key, null);
        call.resolve(raw == null ? new JSObject().put("status", "missing") : stateObject(raw));
    }

    private static JSObject stateObject(String raw) {
        try { return JSObject.fromJSONObject(new JSONObject(raw)); }
        catch (Exception ignored) { return new JSObject().put("status", "error").put("error", "Invalid upload state"); }
    }

    private static String safeName(String value) { return value.replace("\"", "").replace("\r", "").replace("\n", ""); }
    private static void write(BufferedOutputStream out, String value) throws Exception { out.write(value.getBytes(StandardCharsets.UTF_8)); }

    public static class UploadWorker extends Worker {
        public UploadWorker(@NonNull Context context, @NonNull WorkerParameters params) { super(context, params); }

        @NonNull
        @Override
        public Result doWork() {
            String key = getInputData().getString("key");
            File body = new File(String.valueOf(getInputData().getString("bodyPath")));
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(String.valueOf(getInputData().getString("url"))).openConnection();
                connection.setRequestMethod("POST");
                connection.setDoOutput(true);
                connection.setConnectTimeout(30_000);
                connection.setReadTimeout(120_000);
                connection.setFixedLengthStreamingMode(body.length());
                connection.setRequestProperty("Content-Type", String.valueOf(getInputData().getString("contentType")));
                JSONObject headers = new JSONObject(String.valueOf(getInputData().getString("headers")));
                Iterator<String> names = headers.keys();
                while (names.hasNext()) {
                    String name = names.next();
                    if (!name.equalsIgnoreCase("Content-Type")) connection.setRequestProperty(name, headers.optString(name));
                }
                try (BufferedInputStream in = new BufferedInputStream(new FileInputStream(body)); BufferedOutputStream out = new BufferedOutputStream(connection.getOutputStream())) {
                    byte[] chunk = new byte[64 * 1024];
                    int count;
                    while ((count = in.read(chunk)) >= 0) out.write(chunk, 0, count);
                }
                int status = connection.getResponseCode();
                ByteArrayOutputStream response = new ByteArrayOutputStream();
                BufferedInputStream responseIn = new BufferedInputStream(status >= 400 ? connection.getErrorStream() : connection.getInputStream());
                byte[] chunk = new byte[8192];
                int count;
                while ((count = responseIn.read(chunk)) >= 0) response.write(chunk, 0, count);
                responseIn.close();
                String responseText = response.toString(StandardCharsets.UTF_8.name());
                if (status >= 200 && status < 300) {
                    store(key, "done", responseText, null);
                    body.delete();
                    return Result.success();
                }
                if ((status == 408 || status >= 500) && getRunAttemptCount() < 5) return Result.retry();
                store(key, "error", null, responseText.isEmpty() ? "Upload failed (" + status + ")" : responseText);
                body.delete();
                return Result.failure();
            } catch (Exception error) {
                if (getRunAttemptCount() < 5) return Result.retry();
                store(key, "error", null, error.getMessage() == null ? "Upload failed" : error.getMessage());
                return Result.failure();
            } finally {
                if (connection != null) connection.disconnect();
            }
        }

        private void store(String key, String status, String response, String error) {
            try {
                JSONObject state = new JSONObject().put("status", status).put("updatedAt", System.currentTimeMillis());
                if (response != null) state.put("response", response);
                if (error != null) state.put("error", error);
                getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putString(key, state.toString()).apply();
            } catch (Exception ignored) {}
        }
    }
}
