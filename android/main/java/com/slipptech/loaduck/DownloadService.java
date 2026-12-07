package com.slipptech.loaduck;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.net.wifi.WifiManager;

import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;

/**
 * Keeps the process alive while yt-dlp is downloading and shows progress in
 * the notification shade (dataSync foreground service).
 */
public class DownloadService extends Service {

    private static final String ACTION_START = "com.slipptech.loaduck.DL_START";
    private static final String ACTION_REFRESH = "com.slipptech.loaduck.DL_REFRESH";

    private static volatile boolean running = false;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private boolean started = false;
    private boolean idleScheduled = false;
    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;

    private final Runnable stopIfIdle = new Runnable() {
        @Override
        public void run() {
            idleScheduled = false;
            DownloadManager dm = DownloadManager.peek();
            if (dm != null && dm.hasWork()) {
                acquireWake();
                handler.removeCallbacks(tick);
                handler.postDelayed(tick, 1000);
                return;
            }
            stopSelf();
        }
    };

    private void scheduleIdleStop() {
        if (idleScheduled) return;
        idleScheduled = true;
        handler.removeCallbacks(tick);
        handler.postDelayed(stopIfIdle, 5000);
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            DownloadManager dm = DownloadManager.peek();
            if (dm == null || !dm.hasWork()) {
                scheduleIdleStop();
                return;
            }
            updateNotification(dm);
            handler.postDelayed(this, 1000);
        }
    };

    public static void ensureRunning(Context ctx) {
        try {
            Intent i = new Intent(ctx, DownloadService.class);
            i.setAction(ACTION_START);
            ContextCompat.startForegroundService(ctx, i);
        } catch (Throwable ignored) {}
    }

    public static void refresh(Context ctx) {
        DownloadManager dm = DownloadManager.peek();
        if (dm != null && dm.hasWork()) {
            ensureRunning(ctx);
        } else if (running) {
            try {
                Intent i = new Intent(ctx, DownloadService.class);
                i.setAction(ACTION_REFRESH);
                ctx.startService(i);
            } catch (Throwable ignored) {}
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        running = true;
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!started) {
            started = true;
            try {
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(LoaduckApp.ID_PROGRESS,
                            LoaduckApp.progressNotification(this, "", 0),
                            ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
                } else {
                    startForeground(LoaduckApp.ID_PROGRESS,
                            LoaduckApp.progressNotification(this, "", 0));
                }
            } catch (Throwable ignored) {}
        }
        DownloadManager dm = DownloadManager.peek();
        if (dm == null || !dm.hasWork()) {
            scheduleIdleStop();
            return START_NOT_STICKY;
        }
        idleScheduled = false;
        handler.removeCallbacks(stopIfIdle);
        acquireWake();
        updateNotification(dm);
        handler.removeCallbacks(tick);
        handler.postDelayed(tick, 1000);
        return START_NOT_STICKY;
    }

    private void updateNotification(DownloadManager dm) {
        DownloadManager.Job j = dm.firstActive();
        if (j == null) return;
        int pct = (int) Math.round(j.pct);
        try {
            NotificationManagerCompat.from(this).notify(LoaduckApp.ID_PROGRESS,
                    LoaduckApp.progressNotification(this, j.title, pct));
        } catch (Throwable ignored) {}
    }

    private void acquireWake() {
        try {
            if (wakeLock != null && wakeLock.isHeld()) return;
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm == null) return;
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "LOADUCK:download");
            wakeLock.setReferenceCounted(false);
            wakeLock.acquire(30 * 60 * 1000L);
        } catch (Throwable ignored) {}
        try {
            if (wifiLock != null && wifiLock.isHeld()) return;
            WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
            if (wm == null) return;
            // FULL, not FULL_HIGH_PERF: the high-perf lock pins the Wi-Fi radio
            // at max power and on some chipsets that drops the link under load.
            wifiLock = wm.createWifiLock(WifiManager.WIFI_MODE_FULL, "LOADUCK:download");
            wifiLock.setReferenceCounted(false);
            wifiLock.acquire();
        } catch (Throwable ignored) {}
    }

    @Override
    public void onDestroy() {
        running = false;
        handler.removeCallbacksAndMessages(null);
        if (wakeLock != null) {
            try { wakeLock.release(); } catch (Throwable ignored) {}
            wakeLock = null;
        }
        if (wifiLock != null) {
            try { wifiLock.release(); } catch (Throwable ignored) {}
            wifiLock = null;
        }
        try { stopForeground(STOP_FOREGROUND_REMOVE); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }
}
