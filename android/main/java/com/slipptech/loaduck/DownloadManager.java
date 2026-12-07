package com.slipptech.loaduck;

import android.content.Context;
import android.os.SystemClock;

import com.yausername.youtubedl_android.YoutubeDL;
import com.yausername.youtubedl_android.YoutubeDLRequest;
import com.yausername.youtubedl_android.YoutubeDLResponse;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import kotlin.Unit;
import kotlin.jvm.functions.Function3;

/**
 * Download queue. Mirrors the desktop Job semantics: pause keeps the partial
 * file, resume continues with --continue, cookies are retried without them.
 */
public final class DownloadManager {

    public static final class Job {
        public final long id;
        public final String url;
        public String title;
        public String thumbnail;
        public String qualityLabel;
        public String formatSel;
        public String outDir;
        public String template;
        public boolean audioOnly;
        public String audioFormat;
        public boolean mergeTo;
        public String container;
        public boolean embedMeta;
        public boolean embedThumb;
        public boolean writeSubs;
        public boolean embedSubs;
        public String cookiesFile;
        public int rateLimit;
        public final long createdAt;

        public volatile String state = "queued";
        public volatile String stage = "queued";
        public volatile double pct = 0;
        public volatile double speed = 0;
        public volatile int eta = 0;
        public volatile long downloaded = 0;
        public volatile long total = 0;
        public volatile long approx = 0;
        public volatile String file = "";
        public volatile String error = "";
        public volatile String processId = "";
        public volatile boolean cancelRequested = false;
        public volatile boolean paused = false;
        public volatile boolean notified = false;
        public volatile long startedAt = 0;
        public volatile int attempt = 0;

        Job(long id, JSONObject o) {
            this.id = id;
            this.url = o.optString("url", "").trim();
            this.title = o.optString("title", "");
            this.thumbnail = o.optString("thumbnail", "");
            this.qualityLabel = o.optString("qualityLabel", "");
            this.formatSel = o.optString("formatSel", "");
            this.outDir = o.optString("outDir", "");
            this.template = o.optString("template", "%(title)s.%(ext)s");
            this.audioOnly = o.optBoolean("audioOnly", false);
            this.audioFormat = o.optString("audioFormat", "mp3");
            this.mergeTo = o.optBoolean("mergeTo", true);
            this.container = o.optString("container", "mp4");
            this.embedMeta = o.optBoolean("embedMeta", true);
            this.embedThumb = o.optBoolean("embedThumbnail", true);
            this.writeSubs = o.optBoolean("writeSubs", false);
            this.embedSubs = o.optBoolean("embedSubs", false);
            this.cookiesFile = o.optString("cookiesFile", "");
            this.rateLimit = o.optInt("rateLimit", 0);
            this.createdAt = System.currentTimeMillis() / 1000L;
        }

        public JSONObject toJson() {
            JSONObject j = new JSONObject();
            try {
                j.put("id", id);
                j.put("url", url);
                j.put("title", title);
                j.put("thumbnail", thumbnail);
                j.put("quality", qualityLabel);
                j.put("audioOnly", audioOnly);
                j.put("state", state);
                j.put("stage", stage);
                j.put("pct", pct);
                j.put("speed", speed);
                j.put("eta", eta);
                j.put("downloaded", downloaded);
                j.put("total", total);
                j.put("approx", approx);
                j.put("file", file);
                j.put("error", error);
                j.put("createdAt", createdAt);
            } catch (Exception ignored) {}
            return j;
        }
    }

    private static DownloadManager instance;

    public static synchronized DownloadManager get(Context ctx) {
        if (instance == null) instance = new DownloadManager(ctx.getApplicationContext());
        return instance;
    }

    public static synchronized DownloadManager peek() { return instance; }

    private final Context ctx;
    private final Store store;
    private final ExecutorService pool = Executors.newCachedThreadPool();
    private final List<Job> jobs = new ArrayList<>();
    private final Object lock = new Object();
    private final AtomicLong ids = new AtomicLong(1);

    private DownloadManager(Context ctx) {
        this.ctx = ctx;
        this.store = LoaduckApp.store();
    }

    // ── Queue ───────────────────────────────────────────────────────────

    public JSONObject enqueue(JSONObject o) {
        JSONObject res = new JSONObject();
        try {
            String url = Util.extractUrl(o.optString("url", ""));
            if (url.isEmpty()) url = Util.cleanUrl(o.optString("url", ""));
            if (url.isEmpty()) {
                res.put("ok", false);
                res.put("error", "empty_url");
                return res;
            }
            Job j;
            synchronized (lock) {
                for (Job t : jobs) {
                    if (t.url.equals(url) && isActiveState(t.state)) {
                        res.put("ok", false);
                        res.put("error", "duplicate");
                        res.put("id", t.id);
                        return res;
                    }
                }
                o.put("url", url);
                if (o.optString("outDir", "").isEmpty())
                    o.put("outDir", store.downloadDir().getAbsolutePath());
                if (o.optString("template", "").isEmpty())
                    o.put("template", store.getString("fileTemplate", "%(title)s.%(ext)s"));
                if (o.optString("cookiesFile", "").isEmpty())
                    o.put("cookiesFile", store.getString("cookiesFile", ""));
                j = new Job(ids.getAndIncrement(), o);
                jobs.add(j);
            }
            res.put("ok", true);
            res.put("id", j.id);
            DownloadService.ensureRunning(ctx);
            pump();
        } catch (Exception e) {
            try {
                res.put("ok", false);
                res.put("error", String.valueOf(e.getMessage()));
            } catch (Exception ignored) {}
        }
        return res;
    }

    public void pump() {
        synchronized (lock) {
            int max = Math.max(1, store.getInt("maxParallel", 2));
            int running = 0;
            for (Job j : jobs) if ("running".equals(j.state)) running++;
            for (Job j : jobs) {
                if (running >= max) break;
                if (!"queued".equals(j.state)) continue;
                j.state = "running";
                j.stage = "prep";
                j.pct = 0;
                j.error = "";
                j.cancelRequested = false;
                j.paused = false;
                j.notified = false;
                running++;
                pool.execute(() -> run(j));
            }
        }
        DownloadService.refresh(ctx);
    }

    public void pause(long id) {
        Job j = find(id);
        if (j == null) return;
        String pid;
        synchronized (lock) {
            if (!"running".equals(j.state) && !"queued".equals(j.state)) return;
            j.cancelRequested = true;
            j.paused = true;
            j.state = "paused";
            j.stage = "paused";
            pid = j.processId;
        }
        if (pid != null && !pid.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(pid); } catch (Throwable ignored) {}
        }
        DownloadService.refresh(ctx);
    }

    public void resume(long id) {
        Job j = find(id);
        if (j == null) return;
        synchronized (lock) {
            if (!("paused".equals(j.state) || "canceled".equals(j.state) || "failed".equals(j.state))) return;
            if (isEngineMissing()) return;
            j.state = "queued";
            j.stage = "queued";
            j.error = "";
            j.pct = 0;
            j.speed = 0;
            j.eta = 0;
            j.cancelRequested = false;
            j.paused = false;
            j.notified = false;
        }
        DownloadService.ensureRunning(ctx);
        pump();
    }

    public void cancel(long id) {
        Job j = find(id);
        if (j == null) return;
        String pid;
        synchronized (lock) {
            if (!isActiveState(j.state)) {
                if ("queued".equals(j.state)) {
                    j.state = "canceled";
                    j.stage = "canceled";
                }
                return;
            }
            j.cancelRequested = true;
            j.paused = false;
            j.state = "canceled";
            j.stage = "canceled";
            pid = j.processId;
        }
        if (pid != null && !pid.isEmpty()) {
            try { YoutubeDL.getInstance().destroyProcessById(pid); } catch (Throwable ignored) {}
        }
        DownloadService.refresh(ctx);
    }

    public void remove(long id) {
        Job j = find(id);
        if (j == null) return;
        cancel(id);
        synchronized (lock) { jobs.remove(j); }
        DownloadService.refresh(ctx);
    }

    public void clearFinished() {
        synchronized (lock) {
            jobs.removeIf(j -> "done".equals(j.state) || "failed".equals(j.state) || "canceled".equals(j.state));
        }
        DownloadService.refresh(ctx);
    }

    public JSONArray jobsJson() {
        List<Job> copy;
        synchronized (lock) { copy = new ArrayList<>(jobs); }
        copy.sort(Comparator.comparingLong((Job a) -> a.createdAt).reversed());
        JSONArray arr = new JSONArray();
        for (Job j : copy) arr.put(j.toJson());
        return arr;
    }

    public List<Job> snapshot() {
        synchronized (lock) { return new ArrayList<>(jobs); }
    }

    public int activeCount() {
        int n = 0;
        synchronized (lock) {
            for (Job j : jobs)
                if ("running".equals(j.state) || "queued".equals(j.state)) n++;
        }
        return n;
    }

    public Job firstActive() {
        synchronized (lock) {
            for (Job j : jobs)
                if ("running".equals(j.state)) return j;
            for (Job j : jobs)
                if ("queued".equals(j.state)) return j;
        }
        return null;
    }

    public boolean hasWork() { return activeCount() > 0; }

    private Job find(long id) {
        synchronized (lock) {
            for (Job j : jobs) if (j.id == id) return j;
        }
        return null;
    }

    private static boolean isActiveState(String s) {
        return "running".equals(s) || "queued".equals(s);
    }

    // ── Execution ───────────────────────────────────────────────────────

    private boolean isEngineMissing() {
        return !LoaduckApp.isEngineReady() && !LoaduckApp.engineError().isEmpty();
    }

    private void run(Job j) {
        if (!waitEngine()) {
            finishWithError(j, LoaduckApp.engineError().isEmpty()
                    ? "engine_timeout" : LoaduckApp.engineError());
            return;
        }

        String outDir = j.outDir.isEmpty() ? store.downloadDir().getAbsolutePath() : j.outDir;
        File dir = new File(outDir);
        if (!dir.exists()) //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
        String outPath = new File(dir, j.template).getAbsolutePath();

        j.startedAt = System.currentTimeMillis();
        j.attempt++;
        final String processId = "loaduck-" + j.id + "-" + j.attempt;
        j.processId = processId;
        j.state = "running";
        j.stage = "prep";
        j.pct = 0;
        j.speed = 0;
        j.eta = 0;
        j.downloaded = 0;
        j.total = 0;
        j.approx = 0;
        j.error = "";

        YoutubeDLRequest req = new YoutubeDLRequest(j.url);
        req.addOption("--no-playlist");
        req.addOption("--no-warnings");
        req.addOption("--no-color");
        req.addOption("--newline");
        req.addOption("--progress");
        req.addOption("--progress-template", "download:LUPD@@%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s");
        req.addOption("--progress-template", "postprocess:LUPP@@%(progress.status)s");
        req.addOption("--concurrent-fragments", "8");
        req.addOption("--retries", "10");
        req.addOption("--fragment-retries", "10");
        req.addOption("--socket-timeout", "30");
        // A fresh job must replace an older file of the same name: otherwise the
        // user re-downloads at a new quality and silently gets the old file back.
        // Resume/retry keeps --continue so paused downloads still continue.
        if (j.attempt <= 1) req.addOption("--force-overwrites");
        else req.addOption("--continue");
        req.addOption("-o", outPath);
        if (!j.formatSel.isEmpty()) req.addOption("-f", j.formatSel);
        if (!j.audioOnly) {
            req.addOption("-S", "res,fps,br,size");
            req.addOption("--http-chunk-size", "10M");
        }
        if (j.audioOnly) {
            req.addOption("-x");
            req.addOption("--audio-format", j.audioFormat);
        } else if (j.mergeTo && !j.container.isEmpty() && !"auto".equals(j.container)) {
            req.addOption("--merge-output-format", j.container);
        }
        if (j.embedMeta) req.addOption("--embed-metadata");
        if (j.embedThumb) req.addOption("--embed-thumbnail");
        if (j.writeSubs) {
            req.addOption("--write-subs");
            req.addOption("--sub-langs", "ru,en");
        }
        if (j.embedSubs) {
            req.addOption("--embed-subs");
            req.addOption("--sub-langs", "ru,en");
        }
        boolean withCookies = false;
        if (!j.cookiesFile.isEmpty() && Util.fileExists(j.cookiesFile)) {
            req.addOption("--cookies", j.cookiesFile);
            withCookies = true;
        }
        if (j.rateLimit > 0) req.addOption("--limit-rate", j.rateLimit + "K");
        req.addOption("--print", "before_dl:LU@@APX@@%(filesize,filesize_approx)s");
        req.addOption("--print", "after_move:LU@@FILE@@%(filepath)s");

        Function3<Float, Long, String, Unit> cb = new Function3<Float, Long, String, Unit>() {
            @Override
            public Unit invoke(Float percent, Long eta, String line) {
                onLine(j, percent == null ? 0f : percent, eta == null ? 0L : eta, line);
                return Unit.INSTANCE;
            }
        };

        String errText = "";
        int code = -1;
        String failure = "";
        try {
            YoutubeDLResponse r = YoutubeDL.getInstance().execute(req, processId, cb);
            if (r != null) {
                code = r.getExitCode();
                errText = r.getErr() == null ? "" : r.getErr();
                if (j.file.isEmpty()) {
                    String out = r.getOut();
                    if (out != null) extractFile(j, out);
                }
            }
        } catch (YoutubeDL.CanceledException ce) {
            code = -2;
        } catch (Throwable t) {
            failure = String.valueOf(t.getMessage());
            code = -1;
        }

        j.processId = "";

        if (j.cancelRequested) {
            j.state = j.paused ? "paused" : "canceled";
            j.stage = j.paused ? "paused" : "canceled";
            j.speed = 0;
            j.eta = 0;
            DownloadService.refresh(ctx);
            pump();
            return;
        }

        if (j.file.isEmpty()) {
            // Some extractors skip the after_move hook when the file already
            // existed; fall back to the freshest media file in the folder.
            String found = newestMediaFile(dir, j.startedAt);
            if (!found.isEmpty()) j.file = found;
        }

        if (code == 0 && (j.file.isEmpty() || Util.fileExists(j.file))) {
            finishOk(j, false);
            return;
        }

        // A download can finish while post-processing (metadata, cover) fails.
        if (!j.file.isEmpty() && Util.fileExists(j.file)) {
            finishOk(j, true);
            return;
        }

        String msg = extractError(errText);
        if (msg.isEmpty()) msg = failure;
        if (msg.isEmpty()) msg = "yt-dlp exit code " + code;
        if (withCookies && looksLikeCookieProblem(errText)) {
            // Retry once without cookies, exactly like the desktop build.
            msg = "";
            j.stage = "retry_nocookies";
            j.error = "";
            YoutubeDLRequest retry = new YoutubeDLRequest(j.url);
            retry.addOption("--no-playlist");
            retry.addOption("--no-warnings");
            retry.addOption("--no-color");
            retry.addOption("--newline");
            retry.addOption("--progress");
            retry.addOption("--progress-template", "download:LUPD@@%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s");
            retry.addOption("--progress-template", "postprocess:LUPP@@%(progress.status)s");
            retry.addOption("--concurrent-fragments", "8");
            retry.addOption("--retries", "10");
            retry.addOption("--fragment-retries", "10");
            retry.addOption("--socket-timeout", "30");
            retry.addOption("--continue");
            retry.addOption("-o", outPath);
            if (!j.formatSel.isEmpty()) retry.addOption("-f", j.formatSel);
            if (!j.audioOnly) {
                retry.addOption("-S", "res,fps,br,size");
                retry.addOption("--http-chunk-size", "10M");
            }
            if (j.audioOnly) {
                retry.addOption("-x");
                retry.addOption("--audio-format", j.audioFormat);
            } else if (j.mergeTo && !j.container.isEmpty() && !"auto".equals(j.container)) {
                retry.addOption("--merge-output-format", j.container);
            }
            if (j.embedMeta) retry.addOption("--embed-metadata");
            if (j.embedThumb) retry.addOption("--embed-thumbnail");
            if (j.writeSubs) {
                retry.addOption("--write-subs");
                retry.addOption("--sub-langs", "ru,en");
            }
            if (j.embedSubs) {
                retry.addOption("--embed-subs");
                retry.addOption("--sub-langs", "ru,en");
            }
            if (j.rateLimit > 0) retry.addOption("--limit-rate", j.rateLimit + "K");
            retry.addOption("--print", "before_dl:LU@@APX@@%(filesize,filesize_approx)s");
            retry.addOption("--print", "after_move:LU@@FILE@@%(filepath)s");

            j.attempt++;
            String pid2 = "loaduck-" + j.id + "-" + j.attempt;
            j.processId = pid2;
            j.pct = 0;
            try {
                YoutubeDLResponse r2 = YoutubeDL.getInstance().execute(retry, pid2, cb);
                code = r2 == null ? -1 : r2.getExitCode();
                errText = r2 == null || r2.getErr() == null ? "" : r2.getErr();
                if (j.file.isEmpty()) extractFile(j, r2 == null ? "" : r2.getOut());
            } catch (Throwable t) {
                code = -1;
                failure = String.valueOf(t.getMessage());
            }
            j.processId = "";
            if (j.cancelRequested) {
                j.state = j.paused ? "paused" : "canceled";
                j.stage = j.paused ? "paused" : "canceled";
                DownloadService.refresh(ctx);
                pump();
                return;
            }
            if (j.file.isEmpty()) {
                String found = newestMediaFile(dir, j.startedAt);
                if (!found.isEmpty()) j.file = found;
            }
            if (code == 0 && !j.file.isEmpty() && Util.fileExists(j.file)) {
                finishOk(j, false);
                return;
            }
            if (!j.file.isEmpty() && Util.fileExists(j.file)) {
                finishOk(j, true);
                return;
            }
            msg = extractError(errText);
            if (msg.isEmpty()) msg = failure.isEmpty() ? "yt-dlp exit code " + code : failure;
        }

        if (withCookies && (msg.toLowerCase().contains("not a bot")
                || msg.toLowerCase().contains("confirm you") || msg.toLowerCase().contains("cookies"))) {
            msg += "\n\n" + LoaduckApp.tr(
                    "Куки не помогли: выберите файл cookies.txt заново. YouTube просит подтверждение входа при слишком частых запросах.",
                    "Cookies did not help: pick cookies.txt again. YouTube asks to confirm sign-in when a single address makes too many requests.",
                    "Куки не допомогли: виберіть файл cookies.txt заново. YouTube просить підтвердити вхід, коли з однієї адреси забагато запитів.");
        }
        finishWithError(j, msg);
    }

    private boolean waitEngine() {
        for (int i = 0; i < 450; i++) {
            if (LoaduckApp.isEngineReady()) return true;
            if (!LoaduckApp.engineError().isEmpty()) return false;
            SystemClock.sleep(200);
        }
        return LoaduckApp.isEngineReady();
    }

    private void onLine(Job j, float percent, long eta, String line) {
        if (line == null) return;
        if (line.startsWith("LUPD@@")) {
            String[] p = line.substring("LUPD@@".length()).split("\\|", -1);
            if (p.length >= 5) {
                long done = parseLong(p[0]);
                long total = parseLong(p[1]);
                if (total <= 0) total = parseLong(p[2]);
                j.downloaded = Math.max(0, done);
                if (total > 0) j.total = total;
                else if (j.total <= 0 && j.approx > 0) j.total = j.approx;
                double sp = parseDouble(p[3]);
                if (sp > 0) j.speed = sp;
                long e = parseLong(p[4]);
                if (e > 0) j.eta = (int) Math.min(Integer.MAX_VALUE, e);
                if (j.total > 0) j.pct = Math.min(100, 100.0 * j.downloaded / j.total);
                else if (j.pct < 99) j.pct = Math.min(99, j.pct + 0.02);
                j.stage = "download";
            }
            return;
        }
        if (line.startsWith("LUPP@@")) {
            j.stage = "saving";
            j.pct = Math.max(j.pct, 99);
            j.speed = 0;
            return;
        }
        if (line.startsWith("LU@@FILE@@")) {
            j.file = line.substring("LU@@FILE@@".length()).trim();
            return;
        }
        if (line.startsWith("LU@@APX@@")) {
            long v = parseSize(line.substring("LU@@APX@@".length()).trim());
            if (v > 0) {
                j.approx += v;
                if (j.total == 0) j.total = j.approx;
            }
            return;
        }
        if (line.contains("[download]")) {
            if (percent > 0 || j.pct == 0) j.pct = Math.max(0, Math.min(100, percent));
            if (eta > 0) j.eta = (int) eta;
            Matcher m = Pattern.compile("at\\s+([\\d.]+)\\s*([KMG])i?B/s").matcher(line);
            if (m.find()) {
                double v = Double.parseDouble(m.group(1));
                switch (m.group(2)) {
                    case "K": v *= 1024L; break;
                    case "M": v *= 1024L * 1024L; break;
                    case "G": v *= 1024L * 1024L * 1024L; break;
                    default: break;
                }
                j.speed = v;
            }
            Matcher t = Pattern.compile("of\\s+~?\\s*([\\d.]+)\\s*([KMG])i?B").matcher(line);
            if (t.find() && j.total == 0) j.total = parseSize(t.group(1) + t.group(2) + "B");
            if (j.total > 0 && j.downloaded == 0 && j.pct > 0)
                j.downloaded = (long) (j.total * j.pct / 100.0);
            j.stage = "download";
            if (j.eta <= 0) {
                Matcher e = Pattern.compile("ETA\\s+(\\d+):(\\d+)").matcher(line);
                if (e.find()) j.eta = Integer.parseInt(e.group(1)) * 60 + Integer.parseInt(e.group(2));
            }
            return;
        }
        if (line.contains("[Merger]")) { j.stage = "merge"; j.pct = Math.max(j.pct, 99); }
        else if (line.contains("[ExtractAudio]")) { j.stage = "audio"; j.pct = Math.max(j.pct, 99); }
        else if (line.contains("[EmbedThumbnail]") || line.contains("[Metadata]")) { j.stage = "saving"; j.pct = Math.max(j.pct, 99); }
        else if (line.contains("[Subtitle") || line.contains("[SubtitlesConvertor]")) { j.stage = "subs"; j.pct = Math.max(j.pct, 99); }
        else if (line.contains("[Fixup") || line.contains("[MoveFiles]") || line.contains("[VideoConvertor]")) { j.stage = "saving"; j.pct = Math.max(j.pct, 99); }
    }

    private static void extractFile(Job j, String out) {
        if (out == null) return;
        for (String line : out.split("\\r?\\n")) {
            int p = line.indexOf("LU@@FILE@@");
            if (p >= 0) {
                String v = line.substring(p + "LU@@FILE@@".length()).trim();
                if (!v.isEmpty()) j.file = v;
            }
        }
    }

    private void finishOk(Job j, boolean warning) {
        long size = Util.fileSize(j.file);
        j.state = "done";
        j.stage = warning ? "done_nometa" : "done";
        j.pct = 100;
        j.speed = 0;
        j.eta = 0;
        if (size > 0) j.total = size;
        j.downloaded = size;
        if (warning && j.error.isEmpty())
            j.error = LoaduckApp.tr("Готово без метаданных", "Done without metadata", "Готово без метаданих");

        JSONObject h = new JSONObject();
        try {
            h.put("url", j.url);
            h.put("title", j.title);
            h.put("filePath", j.file);
            h.put("size", size);
            h.put("quality", j.qualityLabel);
            h.put("date", System.currentTimeMillis() / 1000L);
            h.put("thumbnail", j.thumbnail);
            h.put("audio", j.audioOnly);
        } catch (Exception ignored) {}
        store.addHistory(h);

        if (!j.notified) {
            j.notified = true;
            LoaduckApp.notifyDone(ctx, j.title, j.qualityLabel, true, "");
        }
        DownloadService.refresh(ctx);
        pump();
    }

    private void finishWithError(Job j, String msg) {
        j.state = "failed";
        j.stage = "error";
        j.speed = 0;
        j.eta = 0;
        if (msg == null || msg.isEmpty()) msg = "error";
        if (msg.length() > 900) msg = msg.substring(msg.length() - 900);
        j.error = msg;
        if (!j.notified) {
            j.notified = true;
            LoaduckApp.notifyDone(ctx, j.title, j.qualityLabel, false, msg);
        }
        DownloadService.refresh(ctx);
        pump();
    }

    private static String extractError(String err) {
        if (err == null) return "";
        int p = err.lastIndexOf("ERROR:");
        String s = p >= 0 ? err.substring(p) : err.trim();
        if (s.length() > 900) s = s.substring(s.length() - 900);
        return s.trim();
    }

    private static boolean looksLikeCookieProblem(String err) {
        if (err == null) return false;
        String low = err.toLowerCase();
        return low.contains("not a bot") || low.contains("confirm you") || low.contains("cookies");
    }

    private static long parseLong(String s) {
        if (s == null) return 0;
        s = s.trim();
        if (s.isEmpty() || "NA".equalsIgnoreCase(s) || "none".equalsIgnoreCase(s)) return 0;
        try { return (long) Double.parseDouble(s); } catch (Exception e) { return 0; }
    }

    private static double parseDouble(String s) {
        if (s == null) return 0;
        s = s.trim();
        if (s.isEmpty() || "NA".equalsIgnoreCase(s) || "none".equalsIgnoreCase(s)) return 0;
        try { return Double.parseDouble(s); } catch (Exception e) { return 0; }
    }

    private static long parseSize(String s) {
        if (s == null) return 0;
        Matcher m = Pattern.compile("([\\d.]+)\\s*([KMG])?i?B?").matcher(s);
        if (!m.find()) return 0;
        try {
            double v = Double.parseDouble(m.group(1));
            String u = m.group(2);
            if (u != null) {
                if (u.equals("K")) v *= 1024L;
                else if (u.equals("M")) v *= 1024L * 1024L;
                else if (u.equals("G")) v *= 1024L * 1024L * 1024L;
            }
            return (long) v;
        } catch (Exception e) {
            return 0;
        }
    }

    private static String newestMediaFile(File dir, long sinceMillis) {
        File[] files = dir.listFiles();
        if (files == null) return "";
        String best = "";
        long bestLen = -1;
        for (File f : files) {
            if (!f.isFile()) continue;
            String ext = Util.fileExt(f.getName());
            if (!ext.matches("mp4|mkv|webm|mov|avi|mp3|m4a|aac|opus|ogg|wav|flac")) continue;
            if (f.lastModified() < sinceMillis - 5000) continue;
            if (f.length() > bestLen) {
                bestLen = f.length();
                best = f.getAbsolutePath();
            }
        }
        return best;
    }

    // ── Components ──────────────────────────────────────────────────────

    public JSONObject engineStatus() {
        JSONObject o = new JSONObject();
        try {
            o.put("ready", LoaduckApp.isEngineReady());
            o.put("error", LoaduckApp.engineError());
            o.put("version", LoaduckApp.ytdlpVersion());
        } catch (Exception ignored) {}
        return o;
    }
}
