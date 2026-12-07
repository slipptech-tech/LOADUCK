package com.slipptech.loaduck;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Environment;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

public final class Store {

    private static final String PREFS = "loaduck";
    private static final String PREF_SETTINGS = "settings_json";

    private final Context ctx;
    private final SharedPreferences sp;
    private final File historyFile;
    private final JSONObject settings = new JSONObject();
    private JSONArray history = new JSONArray();

    public Store(Context ctx) {
        this.ctx = ctx.getApplicationContext();
        this.sp = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        this.historyFile = new File(this.ctx.getFilesDir(), "history.json");
        load();
    }

    public File defaultDownloadDir() {
        File ext = ctx.getExternalFilesDir(Environment.DIRECTORY_MOVIES);
        File base = ext != null ? ext : new File(ctx.getFilesDir(), "Movies");
        return new File(base, "LOADUCK");
    }

    private JSONObject defaults() throws JSONException {
        JSONObject d = new JSONObject();
        d.put("downloadDir", defaultDownloadDir().getAbsolutePath());
        d.put("fileTemplate", "%(title)s.%(ext)s");
        d.put("defaultQuality", "best");
        d.put("defaultContainer", "mp4");
        d.put("audioFormat", "mp3");
        d.put("shareQuality", "default");
        d.put("maxParallel", 2);
        d.put("embedMeta", true);
        d.put("embedThumbnail", true);
        d.put("embedSubs", false);
        d.put("writeSubs", false);
        d.put("notifications", true);
        d.put("preferH264", true);
        d.put("codec", "auto");
        d.put("fastMode", true);
        d.put("checkAppUpdates", true);
        d.put("lang", "ru");
        d.put("accent", "Утка");
        d.put("cookiesFile", "");
        d.put("cookiesName", "");
        d.put("onboarded", false);
        d.put("lastSeenVersion", "");
        return d;
    }

    private synchronized void load() {
        try {
            JSONObject d = defaults();
            String raw = sp.getString(PREF_SETTINGS, null);
            JSONObject saved = raw != null ? new JSONObject(raw) : new JSONObject();
            for (java.util.Iterator<String> it = d.keys(); it.hasNext(); ) {
                String k = it.next();
                settings.put(k, saved.has(k) ? saved.get(k) : d.get(k));
            }
            // Settings keys written by newer builds survive an older install.
            for (java.util.Iterator<String> it = saved.keys(); it.hasNext(); ) {
                String k = it.next();
                if (!settings.has(k)) settings.put(k, saved.get(k));
            }
            clampSettings();
        } catch (Exception ignored) {
            try {
                JSONObject d = defaults();
                for (java.util.Iterator<String> it = d.keys(); it.hasNext(); ) {
                    String k = it.next();
                    settings.put(k, d.get(k));
                }
            } catch (JSONException ignored2) {}
        }
        loadHistory();
        ensureDownloadDir();
    }

    private void clampSettings() {
        try {
            int mp = settings.optInt("maxParallel", 2);
            settings.put("maxParallel", Math.max(1, Math.min(8, mp)));
            String q = settings.optString("defaultQuality", "best");
            if (!q.equals("best") && !q.equals("audio")) {
                try { Integer.parseInt(q); } catch (Exception e) { settings.put("defaultQuality", "best"); }
            }
            String c = settings.optString("defaultContainer", "mp4");
            if (!c.equals("mp4") && !c.equals("mkv") && !c.equals("webm") && !c.equals("auto"))
                settings.put("defaultContainer", "mp4");
            String codec = settings.optString("codec", "auto");
            if (!codec.equals("h264") && !codec.equals("vp9") && !codec.equals("av1") && !codec.equals("auto"))
                settings.put("codec", "auto");
            String af = settings.optString("audioFormat", "mp3");
            if (!af.equals("mp3") && !af.equals("m4a") && !af.equals("opus")
                    && !af.equals("wav") && !af.equals("flac"))
                settings.put("audioFormat", "mp3");
            String lang = settings.optString("lang", "ru");
            if (!lang.equals("ru") && !lang.equals("en") && !lang.equals("uk")) settings.put("lang", "ru");
            String dir = settings.optString("downloadDir", "");
            if (dir.isEmpty()) settings.put("downloadDir", defaultDownloadDir().getAbsolutePath());
        } catch (JSONException ignored) {}
    }

    private void loadHistory() {
        try {
            if (!historyFile.exists()) return;
            FileInputStream in = new FileInputStream(historyFile);
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = in.read(buf)) > 0) bos.write(buf, 0, n);
            in.close();
            JSONArray arr = new JSONArray(new String(bos.toByteArray(), StandardCharsets.UTF_8));
            JSONArray out = new JSONArray();
            for (int i = 0; i < arr.length() && out.length() < 400; i++) {
                JSONObject e = arr.optJSONObject(i);
                if (e != null && !e.optString("url").isEmpty()) out.put(e);
            }
            history = out;
        } catch (Exception ignored) {}
    }

    private synchronized void saveHistory() {
        try {
            FileOutputStream out = new FileOutputStream(historyFile);
            out.write(history.toString().getBytes(StandardCharsets.UTF_8));
            out.close();
        } catch (Exception ignored) {}
    }

    public synchronized void saveSettings() {
        sp.edit().putString(PREF_SETTINGS, settings.toString()).apply();
    }

    public synchronized JSONObject getSettings() {
        try {
            return new JSONObject(settings.toString());
        } catch (JSONException e) {
            return new JSONObject();
        }
    }

    public synchronized void patchSettings(JSONObject patch) {
        if (patch == null) return;
        for (java.util.Iterator<String> it = patch.keys(); it.hasNext(); ) {
            String k = it.next();
            try {
                settings.put(k, patch.get(k));
            } catch (JSONException ignored) {}
        }
        clampSettings();
        saveSettings();
        ensureDownloadDir();
    }

    public synchronized String getString(String key, String def) {
        return settings.optString(key, def);
    }

    public synchronized int getInt(String key, int def) {
        return settings.optInt(key, def);
    }

    public synchronized boolean getBool(String key, boolean def) {
        return settings.optBoolean(key, def);
    }

    public synchronized void setString(String key, String value) {
        try {
            settings.put(key, value);
            saveSettings();
        } catch (JSONException ignored) {}
    }

    public synchronized File downloadDir() {
        File f = new File(getString("downloadDir", defaultDownloadDir().getAbsolutePath()));
        if (!f.exists()) //noinspection ResultOfMethodCallIgnored
            f.mkdirs();
        return f;
    }

    private void ensureDownloadDir() {
        File f = downloadDir();
        if (!f.exists()) //noinspection ResultOfMethodCallIgnored
            f.mkdirs();
    }

    public synchronized String getLanguage() {
        return settings.optString("lang", "ru");
    }

    // ── History ──────────────────────────────────────────────────────────

    public synchronized void addHistory(JSONObject item) {
        if (item == null) return;
        String url = item.optString("url");
        if (url.isEmpty()) return;
        try {
            JSONArray next = new JSONArray();
            for (int i = 0; i < history.length(); i++) {
                JSONObject e = history.optJSONObject(i);
                if (e != null && !url.equals(e.optString("url"))) next.put(e);
            }
            next.put(0, item);
            JSONArray capped = new JSONArray();
            for (int i = 0; i < next.length() && i < 400; i++) capped.put(next.get(i));
            history = capped;
            saveHistory();
        } catch (JSONException ignored) {}
    }

    public synchronized void removeHistory(String url) {
        JSONArray next = new JSONArray();
        for (int i = 0; i < history.length(); i++) {
            JSONObject e = history.optJSONObject(i);
            if (e != null && !url.equals(e.optString("url"))) next.put(e);
        }
        history = next;
        saveHistory();
    }

    public synchronized void clearHistory() {
        history = new JSONArray();
        saveHistory();
    }

    public synchronized JSONArray getHistory() {
        JSONArray out = new JSONArray();
        for (int i = 0; i < history.length(); i++) {
            JSONObject e = history.optJSONObject(i);
            if (e == null) continue;
            try {
                JSONObject copy = new JSONObject(e.toString());
                String path = copy.optString("filePath");
                copy.put("exists", Util.fileExists(path));
                if (copy.optLong("size", 0) == 0 && Util.fileExists(path))
                    copy.put("size", Util.fileSize(path));
                out.put(copy);
            } catch (JSONException ignored) {}
        }
        return out;
    }

    public synchronized int historyCount() {
        return history.length();
    }

    public synchronized long historyBytes() {
        long total = 0;
        for (int i = 0; i < history.length(); i++) {
            JSONObject e = history.optJSONObject(i);
            if (e != null) total += e.optLong("size", 0);
        }
        return total;
    }

    public synchronized void resetSettings() {
        try {
            String keepDir = settings.optString("downloadDir", defaultDownloadDir().getAbsolutePath());
            JSONObject d = defaults();
            d.put("downloadDir", keepDir);
            for (java.util.Iterator<String> it = settings.keys(); it.hasNext(); ) {
                String k = it.next();
                if (k.startsWith("_")) continue;
            }
            for (java.util.Iterator<String> it = d.keys(); it.hasNext(); ) {
                String k = it.next();
                settings.put(k, d.get(k));
            }
            saveSettings();
        } catch (JSONException ignored) {}
    }
}
