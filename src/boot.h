// boot.h — экран проверки обновлений при запуске и индикатор в боковой панели.
#pragma once

#include "app.h"

namespace boot {

// Запускает фоновую проверку последнего релиза на GitHub.
// showSplash — показать экран проверки вместо основного интерфейса.
void Start(AppState& a, bool showSplash);

// Тик состояния. true — кадр нужно перерисовать.
bool Tick(AppState& a);

// Сейчас вместо основного интерфейса рисуется экран проверки.
bool Active();

// Стартовый экран отработал — окно можно развернуть до основного размера.
bool ConsumeExpand();

// Окно уже развернулось: плавно гасим экран проверки поверх основного интерфейса.
void FinishSplash();

// Идёт затухание экрана проверки поверх основного интерфейса.
bool Transitioning();
float OverlayAlpha();

// Рисует экран проверки/обновления на весь клиент.
void Draw(AppState& a, const RectF& r);

// Рисует только содержимое (без фона) — слой затухания над основным интерфейсом.
void DrawOverlay(AppState& a, const RectF& r, float alpha);

// Открыть экран обновления из боковой панели (когда проверка уже была).
void Prompt(AppState& a);

bool UpdateAvailable();
std::wstring LatestVersion();
std::wstring LocalVersion();

} // namespace boot
