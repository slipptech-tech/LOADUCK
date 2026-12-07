package com.slipptech.loaduck;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Fetches APK releases from GitHub and installs them. Releases live in the
 * LOADUCK repository; an asset is considered an Android build when its name
 * contains "loaduck-android" (or at least ends with .apk).
 */
public final class AppUpdater {

    public static final String REPO = "slipptech-tech/LOADUCK";
    private static final String API = "https://api.github.com/repos/" + REPO + "/releases?per_page=50";
    private static final Pattern VERSION = Pattern.compile("(\\d+(?:\\.\\d+){1,3})");

    public interface Progress {
        void on(long done, long total);
    }

    private AppUpdater() {}

    public static JSONObject check(Context ctx) {
        JSONObject res = new JSONObject();
        try {
            String current = currentVersion(ctx);
            JSONArray releases = fetchReleases();
            res.put("ok", true);
            res.put("current", current);
            res.put("update", false);
            if (releases.length() > 0) {
                JSONObject latest = releases.getJSONObject(0);
                res.put("latest", latest);
                res.put("update", compare(latest.optString("version"), current) > 0);
            }
        } catch (Exception e) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {}
        }
        return res;
    }

    public static JSONArray releases(Context ctx) throws Exception {
        JSONArray all = fetchReleases();
        String current = currentVersion(ctx);
        for (int i = 0; i < all.length(); i++) {
            JSONObject r = all.optJSONObject(i);
            if (r == null) continue;
            r.put("current", current.equals(r.optString("version")));
            r.put("newer", compare(r.optString("version"), current) > 0);
        }
        return all;
    }

    private static String currentVersion(Context ctx) {
        try {
            return ctx.getPackageManager().getPackageInfo(ctx.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "0";
        }
    }

    private static JSONArray fetchReleases() throws Exception {
        HttpURLConnection c = open(API);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("GitHub HTTP " + code);
            StringBuilder sb = new StringBuilder();
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            String line;
            while ((line = r.readLine()) != null) sb.append(line).append('\n');
            r.close();
            return parse(new JSONArray(sb.toString()));
        } finally {
            c.disconnect();
        }
    }

    private static JSONArray parse(JSONArray raw) throws Exception {
        List<JSONObject> found = new ArrayList<>();
        for (int i = 0; i < raw.length(); i++) {
            JSONObject rel = raw.optJSONObject(i);
            if (rel == null || rel.optBoolean("draft", false)) continue;
            String tag = rel.optString("tag_name", "");
            JSONArray assets = rel.optJSONArray("assets");
            if (assets == null) continue;
            JSONObject apk = null;
            JSONObject fallback = null;
            for (int a = 0; a < assets.length(); a++) {
                JSONObject asset = assets.optJSONObject(a);
                if (asset == null) continue;
                String name = asset.optString("name", "");
                String low = name.toLowerCase();
                if (!low.endsWith(".apk")) continue;
                if (fallback == null) fallback = asset;
                if (low.contains("loaduck-android") || low.contains("loaduck_android")) {
                    apk = asset;
                    break;
                }
            }
            if (apk == null) apk = fallback;
            if (apk == null) continue;
            String file = apk.optString("name", "");
            String version = versionIn(file);
            if (version.isEmpty()) version = versionIn(tag);
            if (version.isEmpty()) continue;
            JSONObject o = new JSONObject();
            o.put("version", version);
            o.put("tag", tag);
            o.put("name", rel.optString("name", tag));
            o.put("date", rel.optString("published_at", ""));
            String notes = rel.optString("body", "");
            if (notes.length() > 1500) notes = notes.substring(0, 1500) + "…";
            o.put("notes", notes);
            o.put("url", apk.optString("browser_download_url", ""));
            o.put("file", file);
            o.put("size", apk.optLong("size", 0));
            o.put("prerelease", rel.optBoolean("prerelease", false));
            if (!o.optString("url").isEmpty()) found.add(o);
        }
        Collections.sort(found, new Comparator<JSONObject>() {
            @Override
            public int compare(JSONObject a, JSONObject b) {
                return AppUpdater.compare(b.optString("version"), a.optString("version"));
            }
        });
        JSONArray out = new JSONArray();
        for (JSONObject o : found) out.put(o);
        return out;
    }

    private static String versionIn(String s) {
        if (s == null) return "";
        Matcher m = VERSION.matcher(s);
        return m.find() ? m.group(1) : "";
    }

    /** Numeric version compare: >0 when a is newer than b. */
    static int compare(String a, String b) {
        String[] pa = (a == null ? "" : a).trim().split("\\.");
        String[] pb = (b == null ? "" : b).trim().split("\\.");
        int n = Math.max(pa.length, pb.length);
        for (int i = 0; i < n; i++) {
            int x = i < pa.length ? parseInt(pa[i]) : 0;
            int y = i < pb.length ? parseInt(pb[i]) : 0;
            if (x != y) return x > y ? 1 : -1;
        }
        return 0;
    }

    private static int parseInt(String s) {
        try {
            return Integer.parseInt(s.replaceAll("[^0-9]", ""));
        } catch (Exception e) {
            return 0;
        }
    }

    public static File download(Context ctx, String url, String fileName, Progress cb) throws Exception {
        File dir = new File(ctx.getCacheDir(), "updates");
        if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        String safe = fileName == null ? "" : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
        if (!safe.toLowerCase().endsWith(".apk")) safe = "loaduck-update.apk";
        File out = new File(dir, safe);
        File part = new File(dir, safe + ".part");

        HttpURLConnection c = open(url);
        try {
            int code = c.getResponseCode();
            if (code != 200) throw new Exception("HTTP " + code);
            long total = c.getContentLengthLong();
            InputStream in = c.getInputStream();
            FileOutputStream fos = new FileOutputStream(part);
            byte[] buf = new byte[65536];
            long done = 0;
            long last = 0;
            int n;
            while ((n = in.read(buf)) > 0) {
                fos.write(buf, 0, n);
                done += n;
                long now = System.currentTimeMillis();
                if (cb != null && (now - last > 300 || (total > 0 && done >= total))) {
                    last = now;
                    cb.on(done, total);
                }
            }
            fos.flush();
            fos.close();
            in.close();
            if (out.exists()) //noinspection ResultOfMethodCallIgnored
                out.delete();
            if (!part.renameTo(out)) throw new Exception("rename failed");
            if (cb != null) cb.on(done, total > 0 ? total : done);
            return out;
        } finally {
            c.disconnect();
        }
    }

    /** @return true when the system installer was opened. */
    public static boolean install(Context ctx, File apk) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageManager pm = ctx.getPackageManager();
            if (!pm.canRequestPackageInstalls()) {
                try {
                    Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:" + ctx.getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(i);
                } catch (Throwable ignored) {}
                return false;
            }
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        Intent i = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
        ctx.startActivity(i);
        return true;
    }

    private static HttpURLConnection open(String url) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "LOADUCK-Android");
        c.setRequestProperty("Accept", "application/vnd.github+json");
        return c;
    }
}
