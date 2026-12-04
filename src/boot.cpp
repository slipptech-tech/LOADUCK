// boot.cpp — экран проверки и обновления: при запуске смотрит последний релиз на GitHub.
#include "boot.h"
#include "update.h"
#include "pages.h"
#include "ui.h"
#include "icons.h"
#include "gfx.h"
#include "theme.h"
#include "lang.h"
#include "util.h"
#include "toast.h"

#include <Windows.h>

#include <algorithm>
#include <cmath>
#include <mutex>
#include <string>

namespace boot {

namespace {

using Clock = uint64_t;

Clock NowMs() { return GetTickCount64(); }

// Минимум, который экран проверки висит на старте: иначе при быстрой сети
// результат мелькает один кадр и выглядит как мигание.
constexpr Clock kMinCheckMs = 850;    // столько видно «Проверяем обновления…»
constexpr Clock kMinSplashMs = 1150;  // столько всего до разворачивания окна

enum class Phase {
    Checking,
    UpToDate,
    Available,
    Downloading,
    DownloadFailed,
    CheckFailed,
};

struct State {
    bool active = false;
    bool splash = false;          // окно стартовало в маленьком размере
    bool expandWanted = false;
    Phase phase = Phase::Checking;
    std::wstring latest;
    std::wstring error;
    std::shared_ptr<update::VersionProbe> probe;
    std::shared_ptr<update::DownloadState> dl;
    Clock startedAt = 0;
    Clock resultAt = 0;
    Clock continueAt = 0;
    bool transition = false;
    Clock transitionAt = 0;
};

constexpr unsigned kTransitionMs = 240;

State g;

bool ActiveJobs(const AppState& a) {
    for (auto& j : a.jobs) {
        JobState s = j->GetState();
        if (s == JobState::Running || s == JobState::Queued || s == JobState::Paused) return true;
    }
    return false;
}

void BeginDownload(AppState& a) {
    if (ActiveJobs(a)) {
        toast::Show(TR(L"Дождитесь завершения загрузок"), toast::Kind::Info, 3.2f);
        return;
    }
    g.phase = Phase::Downloading;
    g.error.clear();
    g.dl = update::StartExeDownload();
    ui::ResetAni(8900);
}

void LeaveSplash() {
    if (g.splash) g.expandWanted = true;
    else g.active = false;
}

} // namespace

void Start(AppState& a, bool showSplash) {
    (void)a;
    g = State();
    g.active = showSplash;
    g.splash = showSplash;
    g.phase = Phase::Checking;
    g.startedAt = NowMs();
    g.probe = update::StartProbe(2500);
}

bool Tick(AppState& a) {
    bool changed = false;

    if (g.transition && NowMs() - g.transitionAt >= kTransitionMs) {
        g.transition = false;
        g.active = false;
        changed = true;
    }

    if (g.phase == Phase::Checking && g.probe) {
        bool done = false;
        std::wstring tag;
        {
            std::lock_guard<std::mutex> lk(g.probe->mu);
            done = g.probe->done;
            tag = g.probe->latest;
        }
        // Даже если GitHub ответил за 50 мс, не «переключаемся» на результат
        // мгновенно: иначе анимация проверки не успевает появиться.
        if (done && NowMs() - g.startedAt >= kMinCheckMs) {
            g.probe.reset();
            g.latest = tag;
            g.resultAt = NowMs();
            if (tag.empty()) {
                g.phase = Phase::CheckFailed;
                g.continueAt = g.resultAt + 1800;
            } else if (update::CompareVersions(tag, update::LocalVersion()) > 0) {
                g.phase = Phase::Available;
            } else {
                g.phase = Phase::UpToDate;
                g.continueAt = std::max(g.startedAt + kMinSplashMs, g.resultAt + 900);
            }
            changed = true;
        }
    }

    if ((g.phase == Phase::UpToDate || g.phase == Phase::CheckFailed) &&
        g.active && g.splash && NowMs() >= g.continueAt) {
        g.expandWanted = true;
    }

    if (g.phase == Phase::Downloading && g.dl) {
        bool done = false, ok = false;
        std::wstring path;
        {
            std::lock_guard<std::mutex> lk(g.dl->mu);
            done = g.dl->done;
            ok = g.dl->ok;
            path = g.dl->path;
        }
        if (done) {
            g.dl.reset();
            if (ok && update::ApplyUpdateAndRestart(path)) {
                PostMessageW(a.hwnd, WM_CLOSE, 0, 0);
            } else {
                g.phase = Phase::DownloadFailed;
                g.error = ok ? TR(L"Не удалось запустить обновление")
                             : TR(L"Не удалось скачать обновление");
            }
            changed = true;
        }
    }

    return changed || g.active;
}

bool Active() { return g.active; }

bool ConsumeExpand() {
    bool v = g.expandWanted;
    g.expandWanted = false;
    return v;
}

void FinishSplash() {
    g.splash = false;
    g.transition = true;
    g.transitionAt = NowMs();
}

bool Transitioning() { return g.transition; }

float OverlayAlpha() {
    if (!g.transition) return 0.0f;
    float t = std::clamp((float)(NowMs() - g.transitionAt) / (float)kTransitionMs, 0.0f, 1.0f);
    float e = 1.0f - (1.0f - t) * (1.0f - t);
    return 1.0f - e;
}

void Prompt(AppState& a) {
    (void)a;
    if (g.phase != Phase::Available && g.phase != Phase::DownloadFailed &&
        g.phase != Phase::Downloading)
        return;
    g.active = true;
    g.splash = false;
    g.expandWanted = false;
    ui::ResetAni(8900);
}

bool UpdateAvailable() {
    return g.phase == Phase::Available || g.phase == Phase::Downloading ||
           g.phase == Phase::DownloadFailed;
}

std::wstring LatestVersion() {
    return g.latest.empty() ? update::LocalVersion() : g.latest;
}

std::wstring LocalVersion() { return update::LocalVersion(); }

// ── Отрисовка ─────────────────────────────────────────────────────────────

namespace {

void DrawContent(AppState& a, const RectF& r, float extraAlpha) {
    Renderer& R = GR();

    const float alpha = ui::Ani(8900, 1.0f, 7.0f) * extraAlpha;
    R.PushLayer(alpha);

    auto s = [](float v) { return gfx::S(v); };

    const float cx = r.cx();
    const float titleH = s(56);
    const float gapTitle = s(22);
    const float rowH = s(28);
    const float pillH = s(30);
    const float btnH = s(42);
    const float statusH = s(22);

    float total = titleH;
    switch (g.phase) {
        case Phase::Checking:
            total += gapTitle + statusH + s(34);
            break;
        case Phase::UpToDate:
        case Phase::CheckFailed:
            total += gapTitle + rowH * 2 + s(16) + pillH;
            break;
        case Phase::Available:
            total += gapTitle + rowH * 2 + s(16) + pillH + s(22) + btnH;
            break;
        case Phase::Downloading:
            total += gapTitle + rowH * 2 + s(22) + s(8) + s(12) + s(20);
            break;
        case Phase::DownloadFailed:
            total += gapTitle + rowH * 2 + s(16) + pillH + s(22) + btnH;
            break;
    }

    float y = r.y + (r.h - total) * 0.5f + (alpha - 1.0f) * s(10);

    R.Text(L"LOADUCK", 40.0f, 700, theme::text,
           RectF(cx - s(280), y, s(560), titleH), Align::Center, VAlign::Middle, false);
    y += titleH;

    auto row = [&](const wchar_t* label, const std::wstring& value, Color vc) {
        R.Text(TR(label), fonts::BODY, 400, theme::textMute,
               RectF(cx - s(150), y, s(132), rowH), Align::Right, VAlign::Middle, false);
        R.Text(value.empty() ? L"—" : value, fonts::BODY, 600, vc,
               RectF(cx - s(4), y, s(240), rowH), Align::Left, VAlign::Middle, true);
        y += rowH;
    };

    auto pill = [&](const std::wstring& text, Color c) {
        float tw = R.MeasureText(text, fonts::TINY, 600);
        float pw = std::min(tw + s(44), r.w - s(48));
        RectF box(cx - pw * 0.5f, y, pw, pillH);
        R.FillRound(box, pillH * 0.5f, Color(c.r, c.g, c.b, 30));
        R.Stroke(box, pillH * 0.5f, Color(c.r, c.g, c.b, 72), 1.0f);
        R.Ellipse(box.x + s(15), box.cy(), s(3.5f), s(3.5f), c);
        R.Text(text, fonts::TINY, 600, Mix(c, theme::text, 0.30f),
               RectF(box.x + s(26), box.y, box.w - s(34), box.h), Align::Left, VAlign::Middle, true);
        y += pillH;
    };

    if (g.phase == Phase::Checking) {
        y += gapTitle;
        std::wstring base = TR(L"Проверяем обновления");
        const int dots = 1 + (int)(ui::time * 2.2) % 3;
        float bw = R.MeasureText(base, fonts::BODY, 400);
        float dw = R.MeasureText(L"...", fonts::BODY, 400);
        float x0 = cx - (bw + dw) * 0.5f;
        R.Text(base, fonts::BODY, 400, theme::textDim,
               RectF(x0, y, bw + s(2), statusH), Align::Left, VAlign::Middle, false);
        R.Text(std::wstring((size_t)dots, L'.'), fonts::BODY, 400, theme::textDim,
               RectF(x0 + bw - s(4), y, dw + s(2), statusH), Align::Left, VAlign::Middle, false);
        ui::Spinner(RectF(cx - s(10), y + statusH + s(10), s(20), s(20)), theme::A1());
        R.Pop();
        return;
    }

    y += gapTitle;
    const bool latestIsNew = (g.phase == Phase::Available);
    row(L"Ваша версия", update::LocalVersion(), theme::text);
    row(L"Последняя версия", g.latest, latestIsNew ? theme::A1() : theme::text);

    if (g.phase == Phase::UpToDate) {
        y += s(16);
        pill(TR(L"У вас последняя версия"), theme::success);
    } else if (g.phase == Phase::Available) {
        y += s(16);
        pill(TR(L"Доступна версия ") + g.latest, theme::A1());
        y += s(22);
        const float bw1 = s(164), bw2 = s(116), bg = s(10);
        const float bx = cx - (bw1 + bw2 + bg) * 0.5f;
        if (ui::Button(8100, RectF(bx, y, bw1, btnH), TR(L"Обновить"), Icon::Download,
                       ui::Btn::Primary))
            BeginDownload(a);
        if (ui::Button(8101, RectF(bx + bw1 + bg, y, bw2, btnH), TR(L"Позже"),
                       Icon::None, ui::Btn::Ghost))
            LeaveSplash();
    } else if (g.phase == Phase::Downloading) {
        y += s(22);
        uint64_t received = 0, totalBytes = 0;
        if (g.dl) {
            std::lock_guard<std::mutex> lk(g.dl->mu);
            received = g.dl->received;
            totalBytes = g.dl->total;
        }
        if (totalBytes > 0) {
            float pct = std::clamp((float)((double)received / (double)totalBytes), 0.0f, 1.0f);
            ui::Progress(RectF(cx - s(170), y, s(340), s(8)), pct, theme::A1(), theme::A2());
            y += s(8) + s(12);
            std::wstring line = std::to_wstring((int)(pct * 100.0f)) + L"%  ·  " +
                                util::FormatBytes(received) + L" / " + util::FormatBytes(totalBytes);
            R.Text(line, fonts::SMALL, 400, theme::textDim,
                   RectF(cx - s(200), y, s(400), s(20)), Align::Center, VAlign::Middle, false);
        } else {
            ui::Spinner(RectF(cx - s(10), y, s(20), s(20)), theme::A1());
            R.Text(TR(L"Готовим загрузку…"), fonts::SMALL, 400, theme::textDim,
                   RectF(cx - s(200), y + s(24), s(400), s(20)), Align::Center, VAlign::Middle, false);
        }
    } else if (g.phase == Phase::DownloadFailed) {
        y += s(16);
        pill(g.error.empty() ? TR(L"Не удалось скачать обновление") : g.error, theme::warning);
        y += s(22);
        const float bw1 = s(164), bw2 = s(140), bg = s(10);
        const float bx = cx - (bw1 + bw2 + bg) * 0.5f;
        if (ui::Button(8102, RectF(bx, y, bw1, btnH), TR(L"Повторить"), Icon::Refresh,
                       ui::Btn::Secondary))
            BeginDownload(a);
        if (ui::Button(8103, RectF(bx + bw1 + bg, y, bw2, btnH), TR(L"Продолжить"),
                       Icon::None, ui::Btn::Ghost))
            LeaveSplash();
    } else {   // CheckFailed
        y += s(16);
        pill(TR(L"Не удалось проверить обновления"), theme::warning);
    }

    R.Pop();
}

} // namespace

void Draw(AppState& a, const RectF& r) {
    pages::DrawBackground(a, r);
    DrawContent(a, r, 1.0f);
}

void DrawOverlay(AppState& a, const RectF& r, float alpha) {
    DrawContent(a, r, alpha);
}

} // namespace boot
