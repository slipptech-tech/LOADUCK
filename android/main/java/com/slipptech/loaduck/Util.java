package com.slipptech.loaduck;

import java.io.File;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class Util {

    private Util() {}

    public static String humanBytes(long bytes) {
        if (bytes <= 0) return "";
        double b = bytes;
        String[] units = {"Б", "КБ", "МБ", "ГБ", "ТБ"};
        int i = 0;
        while (b >= 1024.0 && i < units.length - 1) {
            b /= 1024.0;
            i++;
        }
        if (i == 0) return String.format(Locale.US, "%d %s", (long) b, units[i]);
        return String.format(Locale.US, b < 10 ? "%.1f %s" : "%.0f %s", b, units[i]);
    }

    public static String humanSpeed(double bytesPerSec) {
        if (bytesPerSec <= 0) return "";
        return humanBytes((long) bytesPerSec) + "/с";
    }

    public static String formatTime(int seconds) {
        if (seconds <= 0) return "";
        int h = seconds / 3600;
        int m = (seconds % 3600) / 60;
        int s = seconds % 60;
        if (h > 0) return String.format(Locale.US, "%d:%02d:%02d", h, m, s);
        return String.format(Locale.US, "%02d:%02d", m, s);
    }

    public static String formatEta(int seconds) {
        if (seconds <= 0) return "";
        if (seconds < 60) return seconds + " с";
        int m = seconds / 60;
        int s = seconds % 60;
        if (m < 60) return String.format(Locale.US, "%d:%02d", m, s);
        return String.format(Locale.US, "%d:%02d:%02d", m / 60, m % 60, s);
    }

    public static String formatCount(long n) {
        if (n < 1000) return Long.toString(n);
        if (n < 1_000_000) return String.format(Locale.US, "%.1f тыс.", n / 1000.0);
        if (n < 1_000_000_000) return String.format(Locale.US, "%.1f млн", n / 1_000_000.0);
        return String.format(Locale.US, "%.1f млрд", n / 1_000_000_000.0);
    }

    public static String formatDate(long epochSeconds) {
        if (epochSeconds <= 0) return "";
        SimpleDateFormat f = new SimpleDateFormat("dd.MM.yyyy HH:mm", Locale.getDefault());
        return f.format(new Date(epochSeconds * 1000L));
    }

    public static String cleanUrl(String s) {
        if (s == null) return "";
        s = s.trim();
        while (s.length() >= 2 && (s.startsWith("\"") && s.endsWith("\"") || s.startsWith("'") && s.endsWith("'"))) {
            s = s.substring(1, s.length() - 1).trim();
        }
        return s;
    }

    public static String extractUrl(String text) {
        if (text == null) return "";
        Matcher m = Pattern.compile("https?://[^\\s\"'<>]+").matcher(text);
        if (m.find()) return cleanUrl(m.group());
        m = Pattern.compile("(?:www\\.)?(?:youtube\\.com|youtu\\.be|tiktok\\.com|instagram\\.com|twitter\\.com|x\\.com|twitch\\.tv|soundcloud\\.com|vimeo\\.com|vk\\.com|vkvideo\\.ru)/[^\\s\"'<>]+").matcher(text);
        if (m.find()) return "https://" + m.group();
        return "";
    }

    public static String fileExt(String path) {
        if (path == null) return "";
        int dot = path.lastIndexOf('.');
        int slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
        if (dot <= slash) return "";
        return path.substring(dot + 1).toLowerCase(Locale.US);
    }

    public static String mimeFor(String path) {
        switch (fileExt(path)) {
            case "mp4": return "video/mp4";
            case "mkv": return "video/x-matroska";
            case "webm": return "video/webm";
            case "mov": return "video/quicktime";
            case "avi": return "video/x-msvideo";
            case "mp3": return "audio/mpeg";
            case "m4a": return "audio/mp4";
            case "aac": return "audio/aac";
            case "opus": return "audio/ogg";
            case "ogg": return "audio/ogg";
            case "wav": return "audio/wav";
            case "flac": return "audio/flac";
            case "jpg": case "jpeg": return "image/jpeg";
            case "png": return "image/png";
            case "webp": return "image/webp";
            case "srt": return "application/x-subrip";
            case "vtt": return "text/vtt";
            default: return "application/octet-stream";
        }
    }

    public static String normalizeChannel(String input) {
        String s = input == null ? "" : input.trim();
        if (s.isEmpty()) return "";
        if (s.startsWith("@")) return "https://www.youtube.com/" + s + "/videos";
        if (!s.contains("://") && !s.contains(".")) return "https://www.youtube.com/@" + s + "/videos";
        if (cleanUrl(s).contains("/watch")) return "";
        return s;
    }

    /** Same selector logic as the desktop engine. */
    public static String formatSelector(String quality, String container, String exactId, String codec) {
        if (exactId != null && !exactId.isEmpty()) return exactId + "+bestaudio/best";

        String q = quality == null ? "best" : quality;
        String c = container == null ? "mp4" : container.toLowerCase(Locale.US);
        if ("audio".equals(q)) return "bestaudio[ext=m4a]/bestaudio/best";

        String h = (!"best".equals(q) && !q.isEmpty()) ? "[height<=" + q + "]" : "";
        String cf = "";
        if ("h264".equals(codec)) cf = "[vcodec~='^(avc|h264)']";
        else if ("vp9".equals(codec)) cf = "[vcodec~='^vp0?9']";
        else if ("av1".equals(codec)) cf = "[vcodec~='^(av01|av1)']";

        String audio = "bestaudio";
        if ("mp4".equals(c)) audio = "bestaudio[ext=m4a]";
        else if ("webm".equals(c)) audio = "bestaudio[ext=webm]";

        String v = "bestvideo" + h + cf;
        return v + "+" + audio + "/" + v + "+bestaudio/best" + h;
    }

    public static String safeName(String name) {
        if (name == null) return "";
        return name.replaceAll("[\\\\/:*?\"<>|]", "_");
    }

    public static boolean fileExists(String path) {
        return path != null && !path.isEmpty() && new File(path).isFile();
    }

    public static long fileSize(String path) {
        if (path == null || path.isEmpty()) return 0;
        File f = new File(path);
        return f.isFile() ? f.length() : 0;
    }

    public static String localized(String lang, String ru, String en, String uk) {
        if ("en".equals(lang)) return en;
        if ("uk".equals(lang)) return uk;
        return ru;
    }
}
