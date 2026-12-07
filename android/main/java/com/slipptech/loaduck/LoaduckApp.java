package com.slipptech.loaduck;

import android.app.Application;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.yausername.ffmpeg.FFmpeg;
import com.yausername.youtubedl_android.YoutubeDL;

import java.io.File;

public class LoaduckApp extends Application {

    public static final String CHANNEL_PROGRESS = "loaduck_progress";
    public static final String CHANNEL_DONE = "loaduck_done";
    public static final int ID_PROGRESS = 1001;

    // Version of res/raw/ytdlp. Bump together with the asset so upgrades re-extract it.
    private static final String BUNDLED_YTDLP = "2026.10.26";
    private static final long YTDLP_CHECK_MS = 24L * 60 * 60 * 1000;

    private static LoaduckApp instance;
    private static Store store;
    private static volatile boolean engineReady = false;
    private static volatile String engineError = "";
    private static volatile String ytdlpVersion = "";

    public interface EngineListener {
        void onEngine(boolean ready, String error, String version);
    }

    private static volatile EngineListener engineListener;

    public static LoaduckApp get() { return instance; }
    public static Store store() { return store; }
    public static boolean isEngineReady() { return engineReady; }
    public static String engineError() { return engineError; }
    public static String ytdlpVersion() { return ytdlpVersion; }

    @Override
    public void onCreate() {
        super.onCreate();
        instance = this;
        store = new Store(this);
        createChannels();
        initEngine();
    }

    public static void setEngineListener(EngineListener l) {
        engineListener = l;
        if (l != null && (engineReady || !engineError.isEmpty()))
            l.onEngine(engineReady, engineError, ytdlpVersion);
    }

    private void initEngine() {
        Thread t = new Thread(() -> {
            String err = "";
            String version = "";
            boolean ok = false;
            boolean syncDue = !BUNDLED_YTDLP.equals(prefs().getString("ytdlpAsset", ""));
            if (syncDue) dropExtractedYtdlp();
            try {
                YoutubeDL.getInstance().init(getApplicationContext());
                try {
                    FFmpeg.getInstance().init(getApplicationContext());
                } catch (Throwable ff) {
                    // ffmpeg is only needed for merging; keep yt-dlp usable.
                    err = "ffmpeg: " + String.valueOf(ff.getMessage());
                }
                version = YoutubeDL.getInstance().version(getApplicationContext());
                ok = true;
            } catch (Throwable e) {
                err = String.valueOf(e.getMessage());
            }
            if (ok && syncDue && version != null && version.trim().startsWith(BUNDLED_YTDLP))
                prefs().edit().putString("ytdlpAsset", BUNDLED_YTDLP).apply();
            engineReady = ok;
            engineError = err;
            ytdlpVersion = version == null ? "" : version.trim();
            EngineListener l = engineListener;
            if (l != null) l.onEngine(engineReady, engineError, ytdlpVersion);
            if (ok) autoUpdateYtdlp();
        }, "loaduck-engine");
        t.setPriority(Thread.NORM_PRIORITY - 1);
        t.start();
    }

    private static SharedPreferences prefs() {
        return instance.getSharedPreferences("loaduck", Context.MODE_PRIVATE);
    }

    // Older installs keep the yt-dlp extracted at first run, so a new asset in the
    // APK would be ignored. Drop the extract once per bundled version.
    private void dropExtractedYtdlp() {
        File bin = new File(new File(getNoBackupFilesDir(), "youtubedl-android/yt-dlp"), "yt-dlp");
        try {
            if (bin.exists()) //noinspection ResultOfMethodCallIgnored
                bin.delete();
        } catch (Throwable ignored) {}
    }

    // yt-dlp goes stale fast and YouTube starts answering 403; refresh once a day.
    private void autoUpdateYtdlp() {
        Thread t = new Thread(() -> {
            try {
                long last = prefs().getLong("ytdlpCheckedAt", 0);
                if (System.currentTimeMillis() - last < YTDLP_CHECK_MS) return;
                DownloadManager dm = DownloadManager.peek();
                if (dm != null && dm.hasWork()) return;
                try {
                    YoutubeDL.getInstance().updateYoutubeDL(getApplicationContext(), YoutubeDL.UpdateChannel._STABLE);
                    refreshYtdlpVersion();
                } finally {
                    prefs().edit().putLong("ytdlpCheckedAt", System.currentTimeMillis()).apply();
                }
            } catch (Throwable ignored) {}
        }, "loaduck-ytdlp-update");
        t.setPriority(Thread.MIN_PRIORITY);
        t.start();
    }

    public static String refreshYtdlpVersion() {
        try {
            String v = YoutubeDL.getInstance().version(instance);
            if (v != null && !v.trim().isEmpty()) ytdlpVersion = v.trim();
        } catch (Throwable ignored) {}
        return ytdlpVersion;
    }

    private void createChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel progress = new NotificationChannel(
                CHANNEL_PROGRESS, "Downloads", NotificationManager.IMPORTANCE_LOW);
        progress.setDescription("Download progress");
        progress.setShowBadge(false);
        nm.createNotificationChannel(progress);

        NotificationChannel done = new NotificationChannel(
                CHANNEL_DONE, "Finished", NotificationManager.IMPORTANCE_DEFAULT);
        done.setDescription("Finished and failed downloads");
        nm.createNotificationChannel(done);
    }

    public static String tr(String ru, String en, String uk) {
        return Util.localized(store == null ? "ru" : store.getLanguage(), ru, en, uk);
    }

    public static Notification progressNotification(Context ctx, String title, int percent) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        return new NotificationCompat.Builder(ctx, CHANNEL_PROGRESS)
                .setSmallIcon(R.drawable.ic_stat_download)
                .setContentTitle(tr("Загрузка видео", "Downloading video", "Завантаження відео"))
                .setContentText(title == null ? "" : title)
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setProgress(100, Math.max(0, Math.min(100, percent)), percent <= 0)
                .build();
    }

    public static void notifyDone(Context ctx, String title, String quality, boolean ok, String message) {
        if (store == null || !store.getBool("notifications", true)) return;
        try {
            NotificationManagerCompat nm = NotificationManagerCompat.from(ctx);
            if (Build.VERSION.SDK_INT >= 33 && nm.areNotificationsEnabled() == false) return;
            Intent open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(ctx, (int) (System.currentTimeMillis() & 0x7fffffff),
                    open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String head = ok
                    ? tr("Загрузка завершена", "Download finished", "Завантаження завершено")
                    : tr("Ошибка загрузки", "Download error", "Помилка завантаження");
            String text = (title == null || title.isEmpty() ? "" : title);
            if (quality != null && !quality.isEmpty()) text += (text.isEmpty() ? "" : " · ") + quality;
            if (!ok && message != null && !message.isEmpty())
                text = (text.isEmpty() ? "" : text + "\n") + message;
            Notification n = new NotificationCompat.Builder(ctx, CHANNEL_DONE)
                    .setSmallIcon(R.drawable.ic_stat_download)
                    .setContentTitle(head)
                    .setContentText(text)
                    .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build();
            nm.notify((int) (System.currentTimeMillis() & 0x7fffffff), n);
        } catch (Throwable ignored) {}
    }
}
