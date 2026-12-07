package com.slipptech.loaduck;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.Handler;
import android.os.Looper;
import android.provider.DocumentsContract;
import android.provider.OpenableColumns;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class Bridge {

    public static final int REQ_COOKIES = 7001;
    public static final int REQ_FOLDER = 7002;
    public static final int REQ_NOTIF = 7003;

    private final MainActivity act;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService bg = Executors.newCachedThreadPool();
    private final ExecutorService statsPool = Executors.newFixedThreadPool(2);
    private final AtomicInteger probeSeq = new AtomicInteger();
    private final AtomicInteger channelSeq = new AtomicInteger();
    private volatile String probeId = "";
    private volatile String channelId = "";
    private volatile boolean probeCanceled = false;

    Bridge(MainActivity act) {
        this.act = act;
    }

    // ── Helpers ─────────────────────────────────────────────────────────

    private Store store() { return LoaduckApp.store(); }

    void emit(String type, JSONObject payload) {
        final String js = "window.LU&&window.LU.event&&window.LU.event("
                + JSONObject.quote(type) + "," + JSONObject.quote(payload.toString()) + ");";
        ui.post(() -> {
            if (act.webView != null) act.webView.evaluateJavascript(js, null);
        });
    }

    private void emit(String type, String key, Object value) {
        JSONObject o = new JSONObject();
        try { o.put(key, value); } catch (Exception ignored) {}
        emit(type, o);
    }

    private void toast(String text, String kind) {
        JSONObject o = new JSONObject();
        try {
            o.put("text", text);
            o.put("kind", kind);
        } catch (Exception ignored) {}
        emit("toast", o);
    }

    @JavascriptInterface
    public String bootstrap() {
        JSONObject o = new JSONObject();
        try {
            o.put("settings", store().getSettings());
            o.put("jobs", DownloadManager.get(act).jobsJson());
            o.put("history", store().getHistory());
            o.put("engine", DownloadManager.get(act).engineStatus());
            o.put("appVersion", appVersion());
            o.put("ytdlpVersion", LoaduckApp.ytdlpVersion());
            o.put("lang", store().getLanguage());
            o.put("downloadDir", store().downloadDir().getAbsolutePath());
            o.put("dataDir", act.getFilesDir().getAbsolutePath());
            o.put("notif", notificationsAllowed());
            o.put("allFiles", allFilesAllowed());
            o.put("sdk", Build.VERSION.SDK_INT);
            o.put("intake", act.takePendingUrl());
            o.put("probeRunning", !probeId.isEmpty());
        } catch (Exception ignored) {}
        return o.toString();
    }

    private String appVersion() {
        try {
            return act.getPackageManager().getPackageInfo(act.getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "1.6.1";
        }
    }

    private boolean notificationsAllowed() {
        if (Build.VERSION.SDK_INT < 33) return true;
        return ContextCompat.checkSelfPermission(act, Manifest.permission.POST_NOTIFICATIONS)
                == PackageManager.PERMISSION_GRANTED;
    }

    private boolean allFilesAllowed() {
        if (Build.VERSION.SDK_INT < 30) return true;
        try {
            return Environment.isExternalStorageManager();
        } catch (Throwable t) {
            return false;
        }
    }

    // ── Settings ────────────────────────────────────────────────────────

    @JavascriptInterface
    public String settings() {
        return store().getSettings().toString();
    }

    @JavascriptInterface
    public String saveSettings(String json) {
        JSONObject res = new JSONObject();
        try {
            store().patchSettings(new JSONObject(json == null ? "{}" : json));
            res.put("ok", true);
            res.put("settings", store().getSettings());
            res.put("downloadDir", store().downloadDir().getAbsolutePath());
            DownloadManager.get(act).pump();
        } catch (Exception e) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {}
        }
        return res.toString();
    }

    @JavascriptInterface
    public String resetSettings() {
        store().resetSettings();
        JSONObject res = new JSONObject();
        try {
            res.put("ok", true);
            res.put("settings", store().getSettings());
            res.put("downloadDir", store().downloadDir().getAbsolutePath());
        } catch (Exception ignored) {}
        return res.toString();
    }

    // ── Probe ───────────────────────────────────────────────────────────

    @JavascriptInterface
    public void probe(String input) {
        final String url = Util.extractUrl(input);
        JSONObject bad = new JSONObject();
        if (url.isEmpty()) {
            try {
                bad.put("ok", false);
                bad.put("error", LoaduckApp.tr("Это не похоже на ссылку",
                        "This does not look like a link", "Це не схоже на посилання"));
            } catch (Exception ignored) {}
            emit("probe", bad);
            return;
        }
        probeCanceled = false;
        final String id = "probe-" + probeSeq.incrementAndGet();
        String old = probeId;
        probeId = id;
        if (!old.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(old); } catch (Throwable ignored) {}
        }
        bg.execute(() -> {
            JSONObject res = doProbe(url, id);
            if (id.equals(probeId)) {
                probeId = "";
                emit("probe", res);
            }
        });
    }

    @JavascriptInterface
    public void cancelProbe() {
        probeCanceled = true;
        String id = probeId;
        probeId = "";
        if (!id.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(id); } catch (Throwable ignored) {}
        }
    }

    private JSONObject doProbe(String url, String id) {
        JSONObject res = new JSONObject();
        try {
            if (!waitEngine(res)) return res;
            String cookieArg = cookiePath();

            JSONObject j = runJson(buildProbeArgs(url, cookieArg), id, true);
            if (j == null && !cookieArg.isEmpty() && !probeCanceled)
                j = runJson(buildProbeArgs(url, ""), id, false);
            if (j == null) {
                if (probeCanceled) {
                    res.put("ok", false);
                    res.put("canceled", true);
                } else {
                    res.put("ok", false);
                    res.put("error", lastError.isEmpty() ? "yt-dlp: error" : lastError);
                }
                return res;
            }
            if (probeCanceled) {
                res.put("ok", false);
                res.put("canceled", true);
                return res;
            }
            res.put("ok", true);
            res.put("info", parseInfo(j, url));
        } catch (Throwable t) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(t.getMessage()));
            } catch (Exception ignored) {}
        }
        return res;
    }

    private String lastError = "";

    private YoutubeDLRequest buildProbeArgs(String url, String cookies) {
        YoutubeDLRequest req = new YoutubeDLRequest(url);
        req.addOption("--no-playlist");
        req.addOption("--no-warnings");
        req.addOption("--no-color");
        req.addOption("-J");
        if (!cookies.isEmpty()) req.addOption("--cookies", cookies);
        return req;
    }

    private JSONObject runJson(YoutubeDLRequest req, String id, boolean withCookies) {
        try {
            YoutubeDLResponse r = YoutubeDL.getInstance().execute(req, id);
            if (r == null) return null;
            if (r.getExitCode() != 0 || r.getOut() == null || r.getOut().trim().isEmpty()) {
                lastError = errorTail(r.getErr());
                if (lastError.isEmpty()) lastError = "yt-dlp exit code " + r.getExitCode();
                if (withCookies) lastError = appendCookieHint(lastError, true);
                return null;
            }
            return new JSONObject(r.getOut());
        } catch (Throwable t) {
            lastError = String.valueOf(t.getMessage());
            return null;
        }
    }

    private static String errorTail(String err) {
        if (err == null) return "";
        int p = err.lastIndexOf("ERROR:");
        String s = p >= 0 ? err.substring(p) : err.trim();
        if (s.length() > 600) s = s.substring(s.length() - 600);
        return s.trim();
    }

    private static String appendCookieHint(String msg, boolean cookies) {
        String low = msg.toLowerCase();
        if (!low.contains("not a bot") && !low.contains("confirm you") && !low.contains("cookies"))
            return msg;
        String hint = cookies
                ? LoaduckApp.tr("Куки не помогли: выберите cookies.txt заново.",
                "Cookies did not help: pick cookies.txt again.",
                "Куки не допомогли: виберіть cookies.txt заново.")
                : LoaduckApp.tr("Откройте «Настройки» → «Куки из браузера» и выберите cookies.txt.",
                "Open Settings → Browser cookies and pick cookies.txt.",
                "Відкрийте «Налаштування» → «Куки з браузера» і виберіть cookies.txt.");
        return msg + "\n\n" + hint;
    }

    private boolean waitEngine(JSONObject res) {
        for (int i = 0; i < 450; i++) {
            if (LoaduckApp.isEngineReady()) return true;
            if (!LoaduckApp.engineError().isEmpty()) {
                try {
                    res.put("ok", false);
                    res.put("error", LoaduckApp.engineError());
                } catch (Exception ignored) {}
                return false;
            }
            android.os.SystemClock.sleep(200);
        }
        try {
            res.put("ok", false);
            res.put("error", "engine timeout");
        } catch (Exception ignored) {}
        return false;
    }

    private JSONObject parseInfo(JSONObject j, String url) throws Exception {
        JSONObject info = new JSONObject();
        String id = j.optString("id", "");
        String title = j.optString("title", "");
        info.put("id", id);
        info.put("title", title);
        info.put("uploader", j.optString("uploader", ""));
        info.put("extractor", j.optString("extractor", ""));
        info.put("extractorKey", j.optString("extractor_key", ""));
        info.put("webpageUrl", j.optString("webpage_url", url));
        info.put("url", url);
        info.put("description", j.optString("description", ""));
        info.put("duration", j.optDouble("duration", 0));
        info.put("durationText", j.optString("duration_string", ""));
        info.put("viewCount", j.optLong("view_count", 0));
        info.put("likeCount", j.optLong("like_count", 0));
        info.put("isLive", j.optBoolean("is_live", false));
        info.put("isPlaylist", "playlist".equals(j.optString("_type", "")));
        info.put("playlistCount", j.optInt("playlist_count", 0));

        String thumb = j.optString("thumbnail", "");
        if (thumb.isEmpty()) {
            JSONArray th = j.optJSONArray("thumbnails");
            String best = "";
            if (th != null) {
                for (int i = 0; i < th.length(); i++) {
                    JSONObject t = th.optJSONObject(i);
                    if (t == null) continue;
                    String u = t.optString("url", "");
                    if (u.isEmpty()) continue;
                    if (u.contains("maxres")) { best = u; break; }
                    if (u.length() > best.length()) best = u;
                }
            }
            thumb = best;
        }
        if (thumb.isEmpty() && !id.isEmpty())
            thumb = "https://i.ytimg.com/vi/" + id + "/hqdefault.jpg";
        info.put("thumbnail", thumb);

        JSONArray formats = new JSONArray();
        JSONArray heights = new JSONArray();
        JSONArray heights264 = new JSONArray();
        List<Integer> hs = new ArrayList<>();
        List<Integer> hs264 = new ArrayList<>();
        boolean hasH264 = false, hasVP9 = false, hasAV1 = false;

        JSONArray fmts = j.optJSONArray("formats");
        if (fmts != null) {
            for (int i = 0; i < fmts.length(); i++) {
                JSONObject f = fmts.optJSONObject(i);
                if (f == null) continue;
                String fid = f.optString("format_id", "");
                if (fid.isEmpty()) continue;
                String vcodec = f.optString("vcodec", "");
                String acodec = f.optString("acodec", "");
                boolean hasVideo = !vcodec.isEmpty() && !"none".equals(vcodec);
                boolean hasAudio = !acodec.isEmpty() && !"none".equals(acodec);
                if (!hasVideo && !hasAudio) continue;
                JSONObject mf = new JSONObject();
                mf.put("id", fid);
                mf.put("ext", f.optString("ext", ""));
                mf.put("proto", f.optString("protocol", ""));
                mf.put("vcodec", vcodec);
                mf.put("acodec", acodec);
                mf.put("resolution", f.optString("resolution", ""));
                mf.put("note", f.optString("format_note", ""));
                mf.put("height", f.optInt("height", 0));
                mf.put("width", f.optInt("width", 0));
                mf.put("fps", f.optDouble("fps", 0));
                long size = f.optLong("filesize", 0);
                if (size == 0) size = f.optLong("filesize_approx", 0);
                mf.put("filesize", size);
                mf.put("tbr", f.optDouble("tbr", 0));
                mf.put("hasVideo", hasVideo);
                mf.put("hasAudio", hasAudio);
                mf.put("combined", hasVideo && hasAudio);
                formats.put(mf);
                int h = f.optInt("height", 0);
                if (h > 0 && hasVideo) {
                    if (!hs.contains(h)) hs.add(h);
                    String vc = vcodec.toLowerCase();
                    if (vc.startsWith("avc")) {
                        hasH264 = true;
                        if (!hs264.contains(h)) hs264.add(h);
                    } else if (vc.startsWith("vp9") || vc.startsWith("vp09")) hasVP9 = true;
                    else if (vc.startsWith("av01") || vc.startsWith("av1")) hasAV1 = true;
                }
            }
        }
        hs.sort((a, b) -> b - a);
        hs264.sort((a, b) -> b - a);
        for (int h : hs) heights.put(h);
        for (int h : hs264) heights264.put(h);
        info.put("formats", formats);
        info.put("heights", heights);
        info.put("heightsH264", heights264);
        info.put("hasH264", hasH264);
        info.put("hasVP9", hasVP9);
        info.put("hasAV1", hasAV1);
        return info;
    }

    // ── Channel ─────────────────────────────────────────────────────────

    @JavascriptInterface
    public void channel(String input) {
        final String url = Util.normalizeChannel(input);
        JSONObject bad = new JSONObject();
        if (url.isEmpty()) {
            try {
                bad.put("ok", false);
                bad.put("error", LoaduckApp.tr("Это не похоже на канал",
                        "This does not look like a channel", "Це не схоже на канал"));
            } catch (Exception ignored) {}
            emit("channel", bad);
            return;
        }
        final String id = "channel-" + channelSeq.incrementAndGet();
        String old = channelId;
        channelId = id;
        if (!old.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(old); } catch (Throwable ignored) {}
        }
        bg.execute(() -> {
            JSONObject res = doChannel(url, id);
            if (id.equals(channelId)) {
                channelId = "";
                emit("channel", res);
            }
        });
    }

    @JavascriptInterface
    public void cancelChannel() {
        String id = channelId;
        channelId = "";
        if (!id.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(id); } catch (Throwable ignored) {}
        }
    }

    private JSONObject doChannel(String url, String id) {
        JSONObject res = new JSONObject();
        try {
            if (!waitEngine(res)) return res;
            String cookies = cookiePath();
            JSONObject j = null;
            String err = "";
            for (int attempt = 0; attempt < 2; attempt++) {
                YoutubeDLRequest req = new YoutubeDLRequest(url);
                req.addOption("--flat-playlist");
                req.addOption("--no-warnings");
                req.addOption("--no-color");
                req.addOption("--dump-single-json");
                req.addOption("--playlist-end", 80);
                String use = attempt == 0 ? cookies : "";
                if (!use.isEmpty()) req.addOption("--cookies", use);
                try {
                    YoutubeDLResponse r = YoutubeDL.getInstance().execute(req, id);
                    if (r != null && r.getExitCode() == 0 && r.getOut() != null
                            && !r.getOut().trim().isEmpty() && !r.getOut().trim().startsWith("null")) {
                        j = new JSONObject(r.getOut());
                        break;
                    }
                    if (r != null) {
                        err = errorTail(r.getErr());
                        if (err.isEmpty()) err = "yt-dlp exit code " + r.getExitCode();
                    }
                } catch (Throwable t) {
                    err = String.valueOf(t.getMessage());
                }
                if (use.isEmpty()) break;
            }
            if (j == null) {
                res.put("ok", false);
                res.put("error", appendCookieHint(err, !cookies.isEmpty()));
                return res;
            }
            JSONObject ch = parseChannel(j, url);
            if (ch.optString("title", "").isEmpty() && ch.optJSONArray("videos").length() == 0) {
                res.put("ok", false);
                res.put("error", LoaduckApp.tr("Канал не найден или он пуст",
                        "Channel not found or it is empty", "Канал не знайдено або він порожній"));
                return res;
            }
            res.put("ok", true);
            res.put("channel", ch);
        } catch (Throwable t) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(t.getMessage()));
            } catch (Exception ignored) {}
        }
        return res;
    }

    private JSONObject parseChannel(JSONObject j, String url) throws Exception {
        String title = j.optString("channel", "");
        if (title.isEmpty()) title = j.optString("title", "");
        if (title.isEmpty()) title = j.optString("uploader", "");
        for (String tail : new String[]{" - Videos", " - видео", " - Shorts", " - shorts"}) {
            if (title.length() > tail.length() && title.endsWith(tail)) {
                title = title.substring(0, title.length() - tail.length());
                break;
            }
        }
        String handle = j.optString("uploader_id", "");
        if (handle.isEmpty()) handle = j.optString("channel_id", "");
        String chUrl = j.optString("channel_url", "");
        if (chUrl.isEmpty()) chUrl = j.optString("webpage_url", url);
        long followers = j.optLong("channel_follower_count", 0);

        String avatar = "";
        JSONArray th = j.optJSONArray("thumbnails");
        if (th != null) {
            for (int i = 0; i < th.length(); i++) {
                JSONObject t = th.optJSONObject(i);
                if (t == null) continue;
                String u = t.optString("url", "");
                if (u.isEmpty()) continue;
                long w = t.optLong("width", 0);
                if (avatar.isEmpty() || w > 0) avatar = u;
            }
        }
        if (avatar.contains("googleusercontent.com") || avatar.contains("ggpht.com")) {
            int cut = -1;
            for (int p = avatar.length() - 1; p >= 0; p--) {
                if (avatar.charAt(p) != '=' || p + 2 >= avatar.length()) continue;
                char kind = avatar.charAt(p + 1);
                if ((kind == 's' || kind == 'w' || kind == 'h') && Character.isDigit(avatar.charAt(p + 2))) {
                    cut = p;
                    break;
                }
            }
            if (cut >= 0) avatar = avatar.substring(0, cut) + "=s240-c-k-c0x00ffffff-no-rj";
        }

        JSONArray videos = new JSONArray();
        JSONArray entries = j.optJSONArray("entries");
        if (entries != null) {
            for (int i = 0; i < entries.length(); i++) {
                JSONObject e = entries.optJSONObject(i);
                if (e == null) continue;
                String vid = e.optString("id", "");
                String vurl = e.optString("url", "");
                String vtitle = e.optString("title", "");
                if (vtitle.isEmpty() || vurl.isEmpty()) continue;
                JSONObject v = new JSONObject();
                v.put("id", vid);
                v.put("url", vurl);
                v.put("title", vtitle);
                v.put("duration", e.optDouble("duration", 0));
                v.put("views", e.optLong("view_count", 0));
                v.put("likes", e.optLong("like_count", 0));
                String vthumb = "";
                if ("Youtube".equals(e.optString("ie_key", "")) && vid.length() >= 11) {
                    vthumb = "https://i.ytimg.com/vi/" + vid + "/mqdefault.jpg";
                } else {
                    JSONArray eth = e.optJSONArray("thumbnails");
                    if (eth != null) {
                        for (int k = 0; k < eth.length(); k++) {
                            JSONObject t = eth.optJSONObject(k);
                            if (t == null) continue;
                            String u = t.optString("url", "");
                            if (u.isEmpty()) continue;
                            if (vthumb.isEmpty() || t.optLong("width", 0) > 320) vthumb = u;
                        }
                    }
                }
                v.put("thumbnail", vthumb);
                videos.put(v);
            }
        }

        JSONObject ch = new JSONObject();
        ch.put("title", title);
        ch.put("handle", handle);
        ch.put("url", chUrl);
        ch.put("avatar", avatar);
        ch.put("description", j.optString("description", ""));
        ch.put("followers", followers);
        ch.put("followersKnown", followers > 0);
        ch.put("videos", videos);
        return ch;
    }

    // ── Video stats (likes/views for channel rows) ──────────────────────

    @JavascriptInterface
    public void videoStats(String url) {
        statsPool.execute(() -> {
            JSONObject res = new JSONObject();
            try {
                if (LoaduckApp.isEngineReady()) {
                    YoutubeDLRequest req = new YoutubeDLRequest(url);
                    req.addOption("--no-playlist");
                    req.addOption("--no-warnings");
                    req.addOption("--no-color");
                    req.addOption("-J");
                    String cookies = cookiePath();
                    if (!cookies.isEmpty()) req.addOption("--cookies", cookies);
                    YoutubeDLResponse r = YoutubeDL.getInstance().execute(req, "stats-" + probeSeq.incrementAndGet());
                    if (r != null && r.getExitCode() == 0 && r.getOut() != null) {
                        JSONObject j = new JSONObject(r.getOut());
                        res.put("ok", true);
                        res.put("url", url);
                        res.put("likes", j.optLong("like_count", 0));
                        res.put("views", j.optLong("view_count", 0));
                    }
                }
            } catch (Throwable ignored) {}
            try {
                if (!res.has("ok")) { res.put("ok", false); res.put("url", url); }
            } catch (Exception ignored) {}
            emit("vstats", res);
        });
    }

    // ── Jobs ────────────────────────────────────────────────────────────

    @JavascriptInterface
    public String enqueue(String json) {
        try {
            return DownloadManager.get(act).enqueue(new JSONObject(json)).toString();
        } catch (Exception e) {
            return "{\"ok\":false,\"error\":\"bad request\"}";
        }
    }

    @JavascriptInterface
    public String jobs() {
        return DownloadManager.get(act).jobsJson().toString();
    }

    @JavascriptInterface
    public void pause(long id) { DownloadManager.get(act).pause(id); }

    @JavascriptInterface
    public void resume(long id) { DownloadManager.get(act).resume(id); }

    @JavascriptInterface
    public void cancel(long id) { DownloadManager.get(act).cancel(id); }

    @JavascriptInterface
    public void retry(long id) { DownloadManager.get(act).resume(id); }

    @JavascriptInterface
    public void removeJob(long id) { DownloadManager.get(act).remove(id); }

    @JavascriptInterface
    public void clearFinished() { DownloadManager.get(act).clearFinished(); }

    // ── History ─────────────────────────────────────────────────────────

    @JavascriptInterface
    public String history() { return store().getHistory().toString(); }

    @JavascriptInterface
    public void clearHistory() { store().clearHistory(); }

    @JavascriptInterface
    public void removeHistory(String url) { store().removeHistory(url); }

    // ── Files ───────────────────────────────────────────────────────────

    @JavascriptInterface
    public void openUrl(String url) {
        if (url == null || url.isEmpty()) return;
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(i);
        } catch (Throwable t) {
            toast(LoaduckApp.tr("Не удалось открыть ссылку", "Could not open the link",
                    "Не вдалося відкрити посилання"), "error");
        }
    }

    @JavascriptInterface
    public void openFile(String path) {
        File f = new File(path == null ? "" : path);
        if (!f.isFile()) {
            toast(LoaduckApp.tr("Файл не найден", "File not found", "Файл не знайдено"), "error");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, Util.mimeFor(f.getName()));
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(i);
        } catch (Throwable t) {
            toast(LoaduckApp.tr("Нет приложения для этого файла",
                    "No app can open this file", "Немає застосунку для цього файлу"), "error");
        }
    }

    @JavascriptInterface
    public void shareFile(String path) {
        File f = new File(path == null ? "" : path);
        if (!f.isFile()) {
            toast(LoaduckApp.tr("Файл не найден", "File not found", "Файл не знайдено"), "error");
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", f);
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType(Util.mimeFor(f.getName()));
            i.putExtra(Intent.EXTRA_STREAM, uri);
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            act.startActivity(Intent.createChooser(i,
                    LoaduckApp.tr("Отправить файл", "Share the file", "Надіслати файл")));
        } catch (Throwable t) {
            toast(LoaduckApp.tr("Не удалось отправить файл", "Could not share the file",
                    "Не вдалося надіслати файл"), "error");
        }
    }

    @JavascriptInterface
    public void openDownloadFolder() {
        File dir = store().downloadDir();
        try {
            Uri uri = FileProvider.getUriForFile(act, act.getPackageName() + ".fileprovider", dir);
            Intent i = new Intent(Intent.ACTION_VIEW);
            i.setDataAndType(uri, "resource/folder");
            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            act.startActivity(i);
        } catch (Throwable t) {
            toast(dir.getAbsolutePath(), "info");
        }
    }

    @JavascriptInterface
    public void copyText(String text) {
        try {
            ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) {
                cm.setPrimaryClip(ClipData.newPlainText("LOADUCK", text == null ? "" : text));
                toast(LoaduckApp.tr("Скопировано", "Copied", "Скопійовано"), "success");
            }
        } catch (Throwable ignored) {}
    }

    @JavascriptInterface
    public String pasteText() {
        try {
            ClipboardManager cm = (ClipboardManager) act.getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData clip = cm.getPrimaryClip();
                if (clip != null && clip.getItemCount() > 0) {
                    CharSequence t = clip.getItemAt(0).coerceToText(act);
                    return t == null ? "" : t.toString();
                }
            }
        } catch (Throwable ignored) {}
        return "";
    }

    @JavascriptInterface
    public void shareText(String text) {
        try {
            Intent i = new Intent(Intent.ACTION_SEND);
            i.setType("text/plain");
            i.putExtra(Intent.EXTRA_TEXT, text == null ? "" : text);
            act.startActivity(Intent.createChooser(i,
                    LoaduckApp.tr("Отправить ссылку", "Share the link", "Надіслати посилання")));
        } catch (Throwable ignored) {}
    }

    // ── Cookies / folder pickers ────────────────────────────────────────

    private String cookiePath() {
        String p = store().getString("cookiesFile", "");
        return Util.fileExists(p) ? p : "";
    }

    @JavascriptInterface
    public void pickCookies() {
        Intent i = new Intent(Intent.ACTION_GET_CONTENT);
        i.setType("*/*");
        i.addCategory(Intent.CATEGORY_OPENABLE);
        try {
            act.startActivityForResult(i, REQ_COOKIES);
        } catch (Throwable t) {
            toast(LoaduckApp.tr("Не удалось открыть выбор файла", "Could not open the file picker",
                    "Не вдалося відкрити вибір файлу"), "error");
        }
    }

    @JavascriptInterface
    public void clearCookies() {
        String p = store().getString("cookiesFile", "");
        if (!p.isEmpty()) {
            File f = new File(p);
            if (f.isFile()) //noinspection ResultOfMethodCallIgnored
                f.delete();
        }
        JSONObject patch = new JSONObject();
        try {
            patch.put("cookiesFile", "");
            patch.put("cookiesName", "");
            store().patchSettings(patch);
        } catch (Exception ignored) {}
        emit("cookies", store().getSettings());
    }

    @JavascriptInterface
    public void pickFolder() {
        Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT_TREE);
        i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_GRANT_WRITE_URI_PERMISSION
                | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try {
            act.startActivityForResult(i, REQ_FOLDER);
        } catch (Throwable t) {
            toast(LoaduckApp.tr("Не удалось открыть выбор папки", "Could not open the folder picker",
                    "Не вдалося відкрити вибір теки"), "error");
        }
    }

    @JavascriptInterface
    public boolean requestAllFiles() {
        if (Build.VERSION.SDK_INT < 30) return true;
        if (allFilesAllowed()) return true;
        try {
            Intent i = new Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION,
                    Uri.parse("package:" + act.getPackageName()));
            act.startActivity(i);
        } catch (Throwable t) {
            try {
                act.startActivity(new Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION));
            } catch (Throwable ignored) {}
        }
        return false;
    }

    @JavascriptInterface
    public boolean allFiles() { return allFilesAllowed(); }

    @JavascriptInterface
    public void requestNotifications() {
        if (Build.VERSION.SDK_INT < 33) return;
        if (notificationsAllowed()) return;
        ActivityCompat.requestPermissions(act,
                new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
    }

    void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (resultCode != Activity.RESULT_OK || data == null) return;
        if (requestCode == REQ_COOKIES) {
            Uri uri = data.getData();
            if (uri == null) return;
            bg.execute(() -> importCookies(uri));
        } else if (requestCode == REQ_FOLDER) {
            Uri uri = data.getData();
            if (uri == null) return;
            bg.execute(() -> importFolder(uri));
        }
    }

    private void importCookies(Uri uri) {
        JSONObject res = new JSONObject();
        try {
            String name = "cookies.txt";
            try (Cursor c = act.getContentResolver().query(uri, new String[]{OpenableColumns.DISPLAY_NAME},
                    null, null, null)) {
                if (c != null && c.moveToFirst()) {
                    String n = c.getString(0);
                    if (n != null && !n.isEmpty()) name = n;
                }
            }
            File dest = new File(act.getFilesDir(), "cookies.txt");
            try (InputStream in = act.getContentResolver().openInputStream(uri);
                 FileOutputStream out = new FileOutputStream(dest)) {
                if (in == null) throw new java.io.IOException("stream");
                byte[] buf = new byte[16384];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            JSONObject patch = new JSONObject();
            patch.put("cookiesFile", dest.getAbsolutePath());
            patch.put("cookiesName", name);
            store().patchSettings(patch);
            res.put("ok", true);
            res.put("name", name);
            toast(LoaduckApp.tr("Куки загружены: ", "Cookies loaded: ", "Куки завантажено: ") + name,
                    "success");
        } catch (Throwable t) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(t.getMessage()));
            } catch (Exception ignored) {}
            toast(LoaduckApp.tr("Не удалось прочитать файл куков",
                    "Could not read the cookies file", "Не вдалося прочитати файл куків"), "error");
        }
        res = store().getSettings();
        emit("cookies", res);
    }

    private void importFolder(Uri uri) {
        String path = treeToPath(uri);
        JSONObject res = new JSONObject();
        try {
            if (path == null || path.isEmpty()) {
                toast(LoaduckApp.tr("Android не отдаёт путь к этой папке. Выберите «Загрузки» или внутреннюю память.",
                        "Android does not expose this folder path. Pick Downloads or internal storage.",
                        "Android не віддає шлях до цієї теки. Виберіть «Завантаження» або внутрішню пам'ять."), "error");
                res.put("ok", false);
                res.put("error", "no path");
                emit("folder", res);
                return;
            }
            File dir = new File(path);
            if (!dir.isDirectory() && !dir.mkdirs())
                throw new java.io.IOException("mkdir");
            File probe = new File(dir, ".loaduck_write_test");
            if (!probe.createNewFile() && !probe.exists())
                throw new java.io.IOException("no write permission");
            //noinspection ResultOfMethodCallIgnored
            probe.delete();
            JSONObject patch = new JSONObject();
            patch.put("downloadDir", dir.getAbsolutePath());
            store().patchSettings(patch);
            res.put("ok", true);
            res.put("path", dir.getAbsolutePath());
            toast(LoaduckApp.tr("Папка загрузок изменена", "Download folder changed",
                    "Теку завантажень змінено"), "success");
        } catch (Throwable t) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(t.getMessage()));
            } catch (Exception ignored) {}
            toast(LoaduckApp.tr("Нет доступа к папке. Разрешите «Все файлы» в настройках.",
                    "No access to the folder. Allow all files in Settings.",
                    "Немає доступу до теки. Дозвольте «Усі файли» в налаштуваннях."), "error");
        }
        try {
            res.put("settings", store().getSettings());
            res.put("downloadDir", store().downloadDir().getAbsolutePath());
        } catch (Exception ignored) {}
        emit("folder", res);
    }

    private static String treeToPath(Uri uri) {
        try {
            String docId = DocumentsContract.getTreeDocumentId(uri);
            if (docId == null) return null;
            int colon = docId.indexOf(':');
            if (colon < 0) return null;
            String vol = docId.substring(0, colon);
            String rel = docId.substring(colon + 1);
            String base;
            if ("primary".equalsIgnoreCase(vol)) {
                base = Environment.getExternalStorageDirectory().getAbsolutePath();
            } else {
                base = "/storage/" + vol;
            }
            return rel.isEmpty() ? base : base + "/" + rel;
        } catch (Throwable t) {
            return null;
        }
    }

    // ── Components ──────────────────────────────────────────────────────

    @JavascriptInterface
    public void updateYtdlp() {
        bg.execute(() -> {
            JSONObject res = new JSONObject();
            try {
                YoutubeDL.UpdateStatus st = YoutubeDL.getInstance().updateYoutubeDL(
                        act.getApplicationContext(), YoutubeDL.UpdateChannel._STABLE);
                res.put("ok", true);
                res.put("status", st == null ? "" : st.name());
                res.put("version", LoaduckApp.refreshYtdlpVersion());
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", String.valueOf(t.getMessage()));
                } catch (Exception ignored) {}
            }
            emit("update", res);
        });
    }

    @JavascriptInterface
    public String engineStatus() { return DownloadManager.get(act).engineStatus().toString(); }

    @JavascriptInterface
    public String appInfo() {
        JSONObject o = new JSONObject();
        try {
            o.put("version", appVersion());
            o.put("ytdlp", LoaduckApp.ytdlpVersion());
            o.put("engineReady", LoaduckApp.isEngineReady());
            o.put("engineError", LoaduckApp.engineError());
            o.put("downloadDir", store().downloadDir().getAbsolutePath());
            o.put("allFiles", allFilesAllowed());
            o.put("notif", notificationsAllowed());
        } catch (Exception ignored) {}
        return o.toString();
    }

    // ── App updates ─────────────────────────────────────────────────────

    @JavascriptInterface
    public void checkAppUpdate() {
        bg.execute(() -> emit("appUpdate", AppUpdater.check(act)));
    }

    @JavascriptInterface
    public void listAppReleases() {
        bg.execute(() -> {
            JSONObject res = new JSONObject();
            try {
                res.put("ok", true);
                res.put("current", appVersion());
                res.put("releases", AppUpdater.releases(act));
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("error", String.valueOf(t.getMessage()));
                } catch (Exception ignored) {}
            }
            emit("appReleases", res);
        });
    }

    @JavascriptInterface
    public void downloadAppUpdate(String url, String fileName, String version) {
        bg.execute(() -> {
            JSONObject res = new JSONObject();
            try {
                File f = AppUpdater.download(act, url, fileName, (done, total) -> {
                    JSONObject p = new JSONObject();
                    try {
                        p.put("version", version);
                        p.put("downloaded", done);
                        p.put("total", total);
                        p.put("pct", total > 0 ? Math.min(100, 100.0 * done / total) : 0);
                    } catch (Exception ignored) {}
                    emit("appUpdateProgress", p);
                });
                res.put("ok", true);
                res.put("version", version);
                res.put("path", f.getAbsolutePath());
                res.put("file", f.getName());
                res.put("size", f.length());
            } catch (Throwable t) {
                try {
                    res.put("ok", false);
                    res.put("version", version);
                    res.put("error", String.valueOf(t.getMessage()));
                } catch (Exception ignored) {}
            }
            emit("appUpdateReady", res);
        });
    }

    @JavascriptInterface
    public void installAppUpdate(String path) {
        JSONObject res = new JSONObject();
        try {
            File cache = act.getCacheDir().getCanonicalFile();
            File apk = new File(path == null ? "" : path).getCanonicalFile();
            if (!apk.getName().toLowerCase().endsWith(".apk")
                    || !apk.getPath().startsWith(cache.getPath() + File.separator))
                throw new Exception("bad update path");
            if (!apk.exists()) throw new Exception("update file missing");
            boolean opened = AppUpdater.install(act, apk);
            res.put("ok", opened);
            res.put("status", opened ? "opened" : "permission");
        } catch (Throwable t) {
            try {
                res.put("ok", false);
                res.put("status", "error");
                res.put("error", String.valueOf(t.getMessage()));
            } catch (Exception ignored) {}
        }
        emit("appInstall", res);
    }
}
